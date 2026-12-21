import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  AlertEngine, SHIELD_MODE_TRANSITION_GRACE_MS, formatEtaSpeech, isQtSpoolReady,
} from '../src/main/engine/alertEngine';
import { formatDebugLog, normalizeLiveState } from '../src/main/debugLog';
import {
  isDangerousAction, resolveControlSlots, SHIP_MFD_CONTROL_SLOTS,
} from '../src/shared/actionsCatalog';
import { simQuantumTravel } from '../src/shared/simulator';
import {
  AppState, TelemetrySnapshot, TriggerableActionInfo,
  defaultSettings, emptySnapshot, isTelemetryGated, telemetryStandbyLabel,
} from '../src/shared/types';
import { ShipMfdView } from '../src/renderer/mfd/ShipMfdView';
import { ControlsView } from '../src/renderer/mfd/ControlsView';

// TASK-010G: M3 logic fixes + Ship MFD layout repair (768x1318).

const act = (actionName: string, category = 'vehicle'): TriggerableActionInfo => ({
  actionName, category, holdable: false,
});

function snap(
  mutate?: (s: TelemetrySnapshot) => void, now = 0,
): TelemetrySnapshot {
  const s = emptySnapshot(now);
  s.source = 'grpc';
  s.connected = true;
  s.inShip = true;
  s.shipName = 'Cutlass Black';
  s.ship.shields = [100, 100, 100, 100];
  s.ship.hullPercent = 100;
  s.character.oxygenPercent = 90;
  mutate?.(s);
  return s;
}

const keys = (alerts: { key: string }[]) => alerts.map((a) => a.key);
const shieldKeys = (alerts: { key: string }[]) => keys(alerts)
  .filter((k) => k.startsWith('shields_') || k === 'shield_face_down');

describe('TASK-010G menuOpen never gates', () => {
  it('IN_GAME + menuOpen -> not gated; FRONT_END/LOADING -> gated', () => {
    expect(isTelemetryGated({ source: 'grpc', gameState: 'IN_GAME' })).toBe(false);
    const menu = snap((s) => { s.gameState = 'IN_GAME'; s.menuOpen = true; });
    expect(isTelemetryGated(menu)).toBe(false);
    expect(telemetryStandbyLabel(menu)).toBeNull();
    expect(isTelemetryGated(snap((s) => { s.gameState = 'FRONT_END'; }))).toBe(true);
    expect(isTelemetryGated(snap((s) => { s.gameState = 'LOADING'; }))).toBe(true);
    expect(isTelemetryGated(snap((s) => {
      s.source = 'simulator'; s.gameState = 'FRONT_END';
    }))).toBe(false);
  });
});

describe('TASK-010G shield grace 10s + damage bypass', () => {
  const at = (
    engine: AlertEngine, mode: string, shields: number, now: number,
  ) => engine.evaluate(snap((s) => {
    s.ship.masterMode = mode;
    s.ship.masterModeSpooled = true;
    s.ship.shields = [shields, shields, shields, shields];
  }, now), defaultSettings(), now);

  it('grace is 10s: steady 0% at t+8s still suppressed, alerts after grace', () => {
    expect(SHIELD_MODE_TRANSITION_GRACE_MS).toBe(10_000);
    const engine = new AlertEngine();
    at(engine, 'NAVIGATION', 100, 0);
    expect(shieldKeys(at(engine, 'SCM', 0, 1000))).toEqual([]);
    expect(shieldKeys(at(engine, 'SCM', 0, 9000))).toEqual([]); // t+8s
    at(engine, 'SCM', 0, 11_500);
    expect(shieldKeys(at(engine, 'SCM', 0, 12_200))).toContain('shields_critical');
  });

  it('damage during grace cancels it immediately', () => {
    const engine = new AlertEngine();
    at(engine, 'NAVIGATION', 100, 0);
    expect(shieldKeys(at(engine, 'SCM', 100, 1000))).toEqual([]);
    // t+2s: 100 -> 80 = taking a hit, grace cancelled.
    expect(shieldKeys(at(engine, 'SCM', 80, 3000))).toEqual([]);
    // Subsequent drop below critical alerts without waiting for 10s.
    at(engine, 'SCM', 5, 4000);
    expect(shieldKeys(at(engine, 'SCM', 5, 4700))).toContain('shields_critical');
  });

  it('small jitter (<=0.5) below critical during grace does not cancel', () => {
    const engine = new AlertEngine();
    at(engine, 'NAVIGATION', 100, 0);
    // SCM at 10% (at critical threshold), jitter to 9.6% (below
    // shieldCriticalPercent): <=0.5 drop must NOT cancel the 10s grace,
    // so even past the 500ms debounce there is no shields_critical.
    expect(shieldKeys(at(engine, 'SCM', 10, 1000))).toEqual([]);
    expect(shieldKeys(at(engine, 'SCM', 9.6, 3000))).toEqual([]);
    expect(shieldKeys(at(engine, 'SCM', 9.6, 4000))).toEqual([]);
    expect(shieldKeys(at(engine, 'SCM', 9.6, 10_900))).toEqual([]);
  });
});

describe('TASK-010G ship power OFF/ON guards', () => {
  it('power OFF -> ON shields 0->100: no spurious shields_restored', () => {
    const engine = new AlertEngine();
    const at = (shields: number, powerOff: boolean, now: number) => engine.evaluate(
      snap((s) => {
        s.ship.masterMode = 'SCM';
        s.ship.shields = [shields, shields, shields, shields];
        if (powerOff) s.ship.annunciators.pwr = 'off';
      }, now), defaultSettings(), now,
    );
    at(20, false, 0); // shieldWasLow = true
    at(0, true, 1000); // power off: guard resets shieldWasLow
    at(100, false, 2000); // power on, shields full
    expect(keys(at(100, false, 4500))).not.toContain('shields_restored');
    expect(keys(at(100, false, 8000))).not.toContain('shields_restored');
  });

  it('power OFF -> ON vtol toggle: no spurious vtol_*; later real toggle fires', () => {
    const engine = new AlertEngine();
    const at = (vtol: boolean, powerOff: boolean, now: number) => engine.evaluate(
      snap((s) => {
        s.ship.masterMode = 'SCM';
        s.ship.vtol = vtol;
        if (powerOff) s.ship.annunciators.pwr = 'off';
      }, now), defaultSettings(), now,
    );
    at(false, false, 0);
    at(false, true, 1000);
    expect(keys(at(true, false, 2000))).not.toContain('vtol_engaged');
    expect(keys(at(false, false, 3000))).toContain('vtol_disengaged');
  });

  it('power OFF -> ON gradual recharge: zero shields_critical/restored', () => {
    const engine = new AlertEngine();
    const at = (shields: number, powerOff: boolean, now: number) => engine.evaluate(
      snap((s) => {
        s.ship.masterMode = 'SCM';
        s.ship.masterModeSpooled = true;
        s.ship.shields = [shields, shields, shields, shields];
        if (powerOff) s.ship.annunciators.pwr = 'off';
      }, now), defaultSettings(), now,
    );
    const seen: string[] = [];
    seen.push(...shieldKeys(at(0, true, 0))); // power OFF, shields 0%
    seen.push(...shieldKeys(at(0, false, 1000))); // power ON t+0, still 0%
    seen.push(...shieldKeys(at(0, false, 2000))); // past debounce, still 0%
    seen.push(...shieldKeys(at(20, false, 5000))); // t+4s recharge 20%
    seen.push(...shieldKeys(at(50, false, 12_000))); // t+11s, grace over
    seen.push(...shieldKeys(at(100, false, 16_000))); // t+15s full
    seen.push(...shieldKeys(at(100, false, 19_000))); // held 3s
    expect(seen).toEqual([]);
  });
});

describe('TASK-010G QT voice', () => {
  it('isQtSpoolReady requires spool AND calibration >= 99.5', () => {
    const ship = (spoolPercent: number, calibrationPercent: number) => ({
      quantumTravel: simQuantumTravel('idle', { spoolPercent, calibrationPercent }),
    });
    expect(isQtSpoolReady(ship(100, 50))).toBe(false);
    expect(isQtSpoolReady(ship(50, 100))).toBe(false);
    expect(isQtSpoolReady(ship(100, 100))).toBe(true);
    expect(isQtSpoolReady(ship(99.5, 99.5))).toBe(true);
    expect(isQtSpoolReady({ quantumTravel: null })).toBe(false);
    expect(isQtSpoolReady({
      quantumTravel: {
        ...simQuantumTravel('idle'), calibrationPercent: null,
      } as never,
    })).toBe(false);
  });

  it('formatEtaSpeech durations', () => {
    expect(formatEtaSpeech(125)).toBe('Quantum jump engaged. ETA 2 minutes 5 seconds.');
    expect(formatEtaSpeech(42)).toBe('Quantum jump engaged. ETA 42 seconds.');
    expect(formatEtaSpeech(60)).toBe('Quantum jump engaged. ETA 1 minute.');
    expect(formatEtaSpeech(61)).toBe('Quantum jump engaged. ETA 1 minute 1 second.');
    expect(formatEtaSpeech(1)).toBe('Quantum jump engaged. ETA 1 second.');
  });

  it('qt_traveling announces ETA; qt_t_minus 5..1 suppressChime, 30/10 do not', () => {
    const engine = new AlertEngine();
    const at = (state: string, eta: number | null, now: number) => engine.evaluate(
      snap((s) => {
        s.ship.masterMode = 'NAVIGATION';
        s.ship.quantumTravel = simQuantumTravel(state as never, {
          etaSeconds: eta, destinationName: 'Daymar',
        });
      }, now), defaultSettings(), now,
    );
    at('aligning', null, 0);
    const traveling = at('traveling', 125, 1000)
      .filter((a) => a.key === 'qt_traveling');
    expect(traveling).toHaveLength(1);
    expect(traveling[0].speechEnOverride)
      .toBe('Quantum jump engaged. ETA 2 minutes 5 seconds.');

    const t30 = at('traveling', 29, 2000).filter((a) => a.key === 'qt_t_minus');
    expect(t30[0].suppressChime).toBeFalsy();
    const t10 = at('traveling', 9, 3000).filter((a) => a.key === 'qt_t_minus');
    expect(t10[0].suppressChime).toBeFalsy();
    const t5 = at('traveling', 5, 4000).filter((a) => a.key === 'qt_t_minus');
    expect(t5[0].suppressChime).toBe(true);
    const t1 = at('traveling', 1, 5000).filter((a) => a.key === 'qt_t_minus');
    expect(t1[0].suppressChime).toBe(true);
  });
});

describe('TASK-010G dangerous classification', () => {
  it('v_flightready is not dangerous; eject/self-destruct/jettison are', () => {
    expect(isDangerousAction('v_flightready')).toBe(false);
    expect(isDangerousAction('v_eject')).toBe(true);
    expect(isDangerousAction('v_self_destruct')).toBe(true);
    expect(isDangerousAction('v_jettison_cargo')).toBe(true);
    expect(isDangerousAction('v_emergency_exit')).toBe(true);
  });
});

describe('TASK-010G debug log live state', () => {
  const input = {
    version: '0.1.49', generatedAt: '2026-12-21T00:00:00Z', platform: 'win32',
    windowBounds: null, contentBounds: { width: 768, height: 1318 },
    website: 'n/a', consoleMessages: [], bridge: {}, grpc: {},
    devServerUrl: null, port5173Note: 'packaged',
  };

  it('live state section carries only safe fields', () => {
    const log = formatDebugLog({
      ...input,
      liveState: {
        gameState: 'IN_GAME', menuOpen: true, masterMode: 'SCM',
        vtol: false, powerOff: false,
        // PII smuggled past the type must be dropped by the whitelist.
        playerName: 'ShouldNotAppear', passphrase: 'ShouldNotAppear2',
      } as never,
    });
    expect(log).toContain('[live state]');
    expect(log).toContain('"gameState": "IN_GAME"');
    expect(log).toContain('"menuOpen": true');
    expect(log).toContain('"masterMode": "SCM"');
    expect(log).toContain('"powerOff": false');
    expect(log).not.toContain('ShouldNotAppear');
  });

  it('normalizeLiveState coerces types and defaults null', () => {
    expect(normalizeLiveState(null)).toEqual({
      gameState: null, menuOpen: null, masterMode: null,
      vtol: null, powerOff: null,
    });
    expect(normalizeLiveState({
      gameState: 42, menuOpen: 'yes', masterMode: 'NAVIGATION',
      vtol: true, powerOff: true,
    } as never)).toEqual({
      gameState: null, menuOpen: null, masterMode: 'NAVIGATION',
      vtol: true, powerOff: true,
    });
  });
});

function makeState(
  mutate?: (s: TelemetrySnapshot) => void,
  actions: TriggerableActionInfo[] = [],
): AppState {
  const snapshot = snap(mutate);
  return {
    settings: defaultSettings(),
    snapshot,
    actionsState: {
      available: true, actions, discoveredAt: 0, error: null, lastResult: null,
    },
  } as unknown as AppState;
}

describe('TASK-010G Ship MFD render', () => {
  it('SHIP heading, TUR card left of DECOY, no 系統/IFCS labels, no feedback', () => {
    const html = renderToStaticMarkup(React.createElement(ShipMfdView, {
      state: makeState(undefined, [
        act('v_turret_remote_1'), act('v_turret_remote_2'), act('v_turret_remote_3'),
      ]),
    }));
    expect(html).toContain(' SHIP</h2>');
    expect(html).not.toContain('SHLD / HULL');
    expect(html.indexOf('TUR')).toBeGreaterThan(-1);
    expect(html.indexOf('TUR')).toBeLessThan(html.indexOf('DECOY'));
    expect(html).toContain('>1<');
    expect(html).toContain('>2<');
    expect(html).toContain('>3<');
    expect(html).not.toContain('系統');
    expect(html).not.toContain('IFCS');
    expect(html).not.toContain('action-feedback');
    expect(html).not.toContain('action-btn-sub');
  });

  it('subsystems with trigger actions become buttons; others stay info rows; power deduped', () => {
    const html = renderToStaticMarkup(React.createElement(ShipMfdView, {
      state: makeState((s) => {
        s.ship.subsystems = [
          { name: '電力核心', on: true },
          { name: '引擎', on: false },
          { name: '武器', on: true },
        ];
      }, [act('v_power_toggle'), act('v_engines_toggle')]),
    }));
    // 電力核心 + 引擎 have discovered actions -> buttons; 武器 has none -> info row.
    expect(html.match(/subsystem-btn/g)).toHaveLength(2);
    expect(html).toContain('電力核心');
    expect(html).toContain('引擎');
    expect(html).toContain('subsystem-row');
    // Systems strip no longer duplicates the power button.
    expect(html).not.toContain('>電力<');
  });

  it('subsystem without discovered action keeps strip button (no dedup)', () => {
    const html = renderToStaticMarkup(React.createElement(ShipMfdView, {
      state: makeState((s) => {
        s.ship.subsystems = [{ name: '電力核心', on: true }];
      }, []),
    }));
    // No v_power_toggle discovered: info row in SUBSYSTEMS, 電力 button
    // still present in the systems strip.
    expect(html).not.toContain('subsystem-btn');
    expect(html).toContain('電力核心');
    expect(html).toContain('>電力<');
  });

  it('subsystem slots resolve only discovered toggle actions', () => {
    const resolved = resolveControlSlots(SHIP_MFD_CONTROL_SLOTS, [
      act('v_engines_toggle'), act('v_weapon_gimbal_mode'), act('v_attack1'),
    ]);
    const byId = new Map(resolved.map((r) => [r.slot.id, r.action?.actionName]));
    expect(byId.get('subEngines')).toBe('v_engines_toggle');
    expect(byId.get('subWeapons')).toBeUndefined();
  });

  it('ControlsView: no feedback bar, no button subtext', () => {
    const html = renderToStaticMarkup(React.createElement(ControlsView, {
      state: makeState(undefined, [act('v_weapon_pip_toggle', 'weapons')]),
    }));
    expect(html).not.toContain('controls-feedback');
    expect(html).not.toContain('action-btn-sub');
    expect(html).toContain('Lag/Lead PIP');
  });
});

describe('TASK-010G wolf.css layout repair', () => {
  const css = readFileSync(
    new URL('../src/renderer/styles/wolf.css', import.meta.url), 'utf8',
  );
  const m3 = css.slice(css.indexOf('TASK-010G'));

  it('50/50 specificity, single-row tabs, QT container-bounded dials', () => {
    expect(m3).toContain('.grid-3.ship-fit > .panel.flight-panel { grid-column: auto; }');
    expect(m3).toContain('.grid-3.ship-fit > .panel.cockpit-panel { grid-column: 1 / -1; }');
    expect(m3).toContain('@media (max-width: 900px)');
    expect(m3).toContain('.tabs { flex-wrap: nowrap;');
    expect(m3).toContain('width: min(104px, 42cqw, 58cqh)');
    expect(m3).toContain('gap: clamp(10px, 2vw, 22px)');
    // cqh shield-slot width must live inside the fit-mode media block.
    const fitBlock = m3.slice(m3.indexOf('.qt-slot { container-type: size; }'));
    expect(fitBlock).toContain('.shield-hull-row:not(.is-qt) .shield-qt-slot');
    expect(m3).toContain('.ship-fit .cockpit-panel .subsystem-list { row-gap: 4px; }');
    expect(m3).not.toContain('clip-path');
    expect(m3).not.toMatch(/https?:\/\//);
  });

  it('legacy stacking / overlap / feedback rules are gone', () => {
    expect(css).not.toContain('.grid-3.ship-fit > .panel:first-child');
    expect(css).not.toContain('.flight-panel > div:last-child');
    expect(css).not.toContain('.action-feedback');
    expect(css).not.toContain('.controls-feedback');
    expect(css).not.toContain('.action-btn-sub');
    expect(css).not.toContain('.control-strip-label');
  });

  it('buttons bordered, info cards borderless with underline', () => {
    expect(m3).toContain('.flight-cell, .estimate-cell, .cm-cell, .shield-face');
    expect(m3).toContain('border-bottom: 1px solid var(--hairline)');
    expect(m3).toContain('.subsystem-btn');
    expect(m3).toContain('border: 1px solid var(--hairline-strong)');
    expect(m3).toContain('@media (prefers-reduced-motion: reduce)');
  });
});
