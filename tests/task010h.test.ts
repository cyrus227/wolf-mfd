import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  AlertEngine, formatEtaSpeech, isShipPowerOff,
} from '../src/main/engine/alertEngine';
import { formatDebugLog, normalizeLiveState } from '../src/main/debugLog';
import {
  formatEmoteLabel, resolveControlSlots, SHIP_MFD_CONTROL_SLOTS,
} from '../src/shared/actionsCatalog';
import { simQuantumTravel } from '../src/shared/simulator';
import {
  AppState, DEFAULT_OFF_CUES, TelemetrySnapshot, TriggerableActionInfo,
  VOICE_CUES, defaultSettings, emptySnapshot, mergeSettings,
} from '../src/shared/types';
import { ShipMfdView } from '../src/renderer/mfd/ShipMfdView';
import {
  SuitHudView, emoteIconKey, resolveEmoteSlot,
} from '../src/renderer/mfd/SuitHudView';

// TASK-010H: alert/voice rules, 4+4 power/core deck, 12-slot emote cards.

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

function makeState(
  mutate?: (s: TelemetrySnapshot) => void,
  actions: TriggerableActionInfo[] = [],
): AppState {
  return {
    settings: defaultSettings(),
    snapshot: snap(mutate),
    actionsState: {
      available: true, actions, discoveredAt: 0, error: null, lastResult: null,
    },
  } as unknown as AppState;
}

const keys = (alerts: { key: string }[]) => alerts.map((a) => a.key);

describe('TASK-010H isShipPowerOff localized names', () => {
  it('電力核心/電力 off -> power off; shield 0% suppressed', () => {
    const ship = snap((s) => {
      s.ship.subsystems = [
        { name: '電力核心', on: false },
        { name: '引擎', on: true },
      ];
    }).ship;
    expect(isShipPowerOff(ship)).toBe(true);
    const ship2 = snap((s) => {
      s.ship.subsystems = [{ name: '電力', on: false }, { name: '引擎', on: true }];
    }).ship;
    expect(isShipPowerOff(ship2)).toBe(true);

    const engine = new AlertEngine();
    const at = (now: number) => engine.evaluate(snap((s) => {
      s.ship.masterMode = 'SCM';
      s.ship.masterModeSpooled = true;
      s.ship.shields = [0, 0, 0, 0];
      s.ship.subsystems = [
        { name: '電力核心', on: false },
        { name: '引擎', on: true },
      ];
    }, now), defaultSettings(), now);
    expect(keys(at(0))).not.toContain('shields_critical');
    expect(keys(at(5000))).not.toContain('shields_critical');
  });
});

describe('TASK-010H actions catalog real names', () => {
  it('power_toggle_* resolve; power does not steal; coupled/gSafe real names', () => {
    const resolved = resolveControlSlots(SHIP_MFD_CONTROL_SLOTS, [
      act('v_power_toggle_thrusters'),
      act('v_power_toggle_weapons'),
      act('v_power_toggle_shields'),
      act('v_ifcs_toggle_vector_decoupling'),
      act('v_ifcs_toggle_gforce_safety'),
    ]);
    const byId = new Map(resolved.map((r) => [r.slot.id, r]));
    expect(byId.get('subEngines')?.action?.actionName)
      .toBe('v_power_toggle_thrusters');
    expect(byId.get('subWeapons')?.action?.actionName)
      .toBe('v_power_toggle_weapons');
    expect(byId.get('subShieldGenerators')?.action?.actionName)
      .toBe('v_power_toggle_shields');
    // v_power_toggle absent: anchored power pattern must not steal weapons.
    expect(byId.get('power')?.action).toBeNull();
    expect(byId.get('coupled')?.action?.actionName)
      .toBe('v_ifcs_toggle_vector_decoupling');
    expect(byId.get('coupled')?.slot.labelZh).toBe('Coupled');
    expect(byId.get('gSafe')?.action?.actionName)
      .toBe('v_ifcs_toggle_gforce_safety');
    expect(byId.get('gSafe')?.slot.labelZh).toBe('G-Safe');
  });
});

describe('TASK-010H deploy_landing_gear 5min cooldown + ship change', () => {
  it('suppressed at t+4m, fires after 5m; ship change resets', () => {
    const engine = new AlertEngine();
    const mk = (now: number, shipName = 'Cutlass Black') => snap((s) => {
      s.shipName = shipName;
      s.ship.gearDown = false;
      s.ship.radarAltitudeM = 30;
      s.ship.speedMps = 20;
      s.ship.verticalSpeedMps = -2;
    }, now);
    engine.evaluate(mk(0), defaultSettings(), 0);
    expect(keys(engine.evaluate(mk(2000), defaultSettings(), 2000)))
      .toContain('deploy_landing_gear');
    expect(keys(engine.evaluate(mk(242_000), defaultSettings(), 242_000)))
      .not.toContain('deploy_landing_gear');
    expect(keys(engine.evaluate(mk(303_000), defaultSettings(), 303_000)))
      .toContain('deploy_landing_gear');

    // Ship change clears cooldown: fires immediately on the new ship.
    const engine2 = new AlertEngine();
    engine2.evaluate(mk(0), defaultSettings(), 0);
    expect(keys(engine2.evaluate(mk(2000), defaultSettings(), 2000)))
      .toContain('deploy_landing_gear');
    engine2.evaluate(mk(3000, 'Constellation Taurus'), defaultSettings(), 3000);
    expect(keys(engine2.evaluate(
      mk(5000, 'Constellation Taurus'), defaultSettings(), 5000,
    ))).toContain('deploy_landing_gear');
  });
});

describe('TASK-010H QT ETA speech + 30s skip', () => {
  it('formatEtaSpeech has no Quantum jump engaged prefix', () => {
    expect(formatEtaSpeech(125)).toBe('ETA 2 minutes 5 seconds.');
    expect(formatEtaSpeech(42)).toBe('ETA 42 seconds.');
  });

  it('ETA announced within 10s skips 30s threshold; 10s still plays', () => {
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
    const traveling = at('traveling', 35, 1000)
      .filter((a) => a.key === 'qt_traveling');
    expect(traveling[0].speechEnOverride).toBe('ETA 35 seconds.');
    // eta 29 at t+6s: 30s threshold skipped (ETA just announced).
    expect(keys(at('traveling', 29, 7000))).not.toContain('qt_t_minus');
    // eta 10 later: still emits.
    const t10 = at('traveling', 10, 26_000)
      .filter((a) => a.key === 'qt_t_minus');
    expect(t10).toHaveLength(1);
    expect(t10[0].speechEnOverride).toBe('10 seconds.');
  });

  it('aligning null destination -> traveling destination keeps 30s skip', () => {
    const engine = new AlertEngine();
    const at = (
      state: string, eta: number | null, dest: string | null, now: number,
    ) => engine.evaluate(
      snap((s) => {
        s.ship.masterMode = 'NAVIGATION';
        s.ship.quantumTravel = simQuantumTravel(state as never, {
          etaSeconds: eta, destinationName: dest,
        });
      }, now), defaultSettings(), now,
    );
    at('aligning', null, null, 0);
    const traveling = at('traveling', 35, 'Hurston', 1000)
      .filter((a) => a.key === 'qt_traveling');
    expect(traveling[0].speechEnOverride).toBe('ETA 35 seconds.');
    // Destination null -> 'Hurston' on first traveling tick must not wipe
    // qtEtaAnnouncedAt: eta 29 at t+6s still skips the 30s threshold.
    expect(keys(at('traveling', 29, 'Hurston', 7000)))
      .not.toContain('qt_t_minus');
    const t10 = at('traveling', 10, 'Hurston', 26_000)
      .filter((a) => a.key === 'qt_t_minus');
    expect(t10).toHaveLength(1);
  });
});

describe('TASK-010H ship_boarding_status fuel threshold', () => {
  const board = (h2: number, qt: number, hull: number) => {
    const engine = new AlertEngine();
    const at = (inShip: boolean, now: number) => engine.evaluate(snap((s) => {
      s.inShip = inShip;
      s.ship.h2FuelPercent = h2;
      s.ship.qtFuelPercent = qt;
      s.ship.hullPercent = hull;
    }, now), defaultSettings(), now);
    at(false, 0);
    return at(true, 1000).filter((a) => a.key === 'ship_boarding_status');
  };

  it('H2 95 + QT 92 + hull 100 -> silent', () => {
    expect(board(95, 92, 100)).toEqual([]);
  });

  it('H2 85 + QT 95 + hull 100 -> announces only H2', () => {
    const out = board(85, 95, 100);
    expect(out).toHaveLength(1);
    expect(out[0].detail).toContain('H2 85%');
    expect(out[0].detail).not.toContain('QT');
    expect(out[0].speechEnOverride).toContain('Hydrogen fuel at 85 percent.');
    expect(out[0].speechEnOverride).not.toContain('Quantum fuel');
  });
});

describe('TASK-010H engines_still_on', () => {
  it('cue registered default ON, version 4 (TASK-010P)', () => {
    const meta = VOICE_CUES.find((c) => c.key === 'engines_still_on');
    expect(meta?.labelZh).toBe('下船引擎未關');
    expect(meta?.categoryZh).toBe('座艙狀態回報');
    expect(meta?.speechEn).toBe('Engines.');
    expect(DEFAULT_OFF_CUES.has('engines_still_on')).toBe(false);
    expect(defaultSettings().cueEnabled.engines_still_on).toBe(true);
    expect(defaultSettings().cueDefaultsVersion).toBe(4);
  });

  const exit = (landed: boolean | null, enginesOn: boolean) => {
    const engine = new AlertEngine();
    const at = (inShip: boolean, now: number) => engine.evaluate(snap((s) => {
      s.inShip = inShip;
      s.actorLeftSeat = !inShip; // TASK-010S2 leave-seat event
      s.ship.isLanded = landed;
      s.ship.annunciators.thr = enginesOn ? 'nominal' : 'off';
      s.ship.subsystems = [{ name: '引擎', on: enginesOn }];
    }, now), defaultSettings(), now);
    at(true, 0);
    return at(false, 1000).filter((a) => a.key === 'engines_still_on');
  };

  it('landed + engines ON + exit -> emits Engines.', () => {
    const out = exit(true, true);
    expect(out).toHaveLength(1);
    expect(out[0].level).toBe('INFO');
    expect(out[0].speechEnOverride).toBe('Engines.');
    expect(out[0].voiceClips).toEqual(['engines']);
  });

  it('not landed -> silent; engines OFF -> silent', () => {
    expect(exit(false, true)).toEqual([]);
    expect(exit(true, false)).toEqual([]);
    expect(exit(null, true)).toEqual([]);
  });
});

describe('TASK-010H debug live state extension', () => {
  it('combatFocus/qt/subsystems whitelisted, capped, truncated', () => {
    const normalized = normalizeLiveState({
      gameState: 'IN_GAME', menuOpen: false, masterMode: 'SCM',
      vtol: false, powerOff: false, combatFocus: true,
      qt: {
        state: 'traveling', spoolPercent: 100,
        calibrationPercent: 99, etaSeconds: 42,
        destinationName: 'ShouldNotAppear',
      },
      subsystems: [
        { name: '電力核心', on: true, extra: 'ShouldNotAppear2' },
        ...Array.from({ length: 20 }, (_, i) => ({
          name: `sub-${i}-${'x'.repeat(40)}`, on: null,
        })),
      ],
    } as never);
    expect(normalized.combatFocus).toBe(true);
    expect(normalized.qt).toEqual({
      state: 'traveling', spoolPercent: 100,
      calibrationPercent: 99, etaSeconds: 42,
    });
    expect(normalized.subsystems).toHaveLength(16);
    expect(normalized.subsystems[0]).toEqual({ name: '電力核心', on: true });
    expect(normalized.subsystems[1].name.length).toBeLessThanOrEqual(32);

    const log = formatDebugLog({
      version: '0.1.49', generatedAt: '2026-12-22T00:00:00Z', platform: 'win32',
      windowBounds: null, contentBounds: null, website: 'n/a',
      consoleMessages: [], bridge: {}, grpc: {},
      liveState: normalized,
      devServerUrl: null, port5173Note: 'packaged',
    });
    expect(log).toContain('"combatFocus": true');
    expect(log).toContain('"etaSeconds": 42');
    expect(log).not.toContain('ShouldNotAppear');
  });
});

describe('TASK-010H Ship MFD 4+4 deck render', () => {
  it('power-4 row above core, no duplicates in subsystems', () => {
    const html = renderToStaticMarkup(React.createElement(ShipMfdView, {
      state: makeState((s) => {
        s.ship.subsystems = [
          { name: '電力核心', on: true },
          { name: '武器', on: true },
          { name: '引擎', on: false },
          { name: '護盾產生器', on: true },
          { name: '冷卻', on: true },
        ];
      }, [
        act('v_power_toggle'), act('v_power_toggle_weapons'),
        act('v_power_toggle_thrusters'), act('v_power_toggle_shields'),
      ]),
    }));
    const deck = html.slice(
      html.indexOf('power-4-row'), html.indexOf('cm-weapons-strip'),
    );
    expect(html.indexOf('power-4-row')).toBeGreaterThan(-1);
    expect(html.indexOf('power-4-row')).toBeLessThan(html.indexOf('>GEAR<'));
    expect(html).not.toContain('ship-control-strips');
    for (const label of ['電力核心', '武器', '引擎', '護盾']) {
      expect(deck).toContain(label);
    }
    // Deck labels appear once in the deck; subsystems list keeps only 冷卻.
    const subsystems = html.slice(html.indexOf('SUBSYSTEMS'));
    expect(subsystems).toContain('冷卻');
    expect(subsystems).not.toContain('電力核心');
    expect(subsystems).not.toContain('武器');
    expect(subsystems).not.toContain('引擎');
    expect(subsystems).not.toContain('護盾產生器');
    expect(html).not.toContain('>電力<');
  });
});

describe('TASK-010H Suit emote slots', () => {
  it('formatEmoteLabel strips Emote prefix', () => {
    expect(formatEmoteLabel('emote_salute')).toBe('Salute');
    expect(formatEmoteLabel('v_emote_wave')).toBe('Wave');
    expect(formatEmoteLabel('emote_dance_party')).toBe('Dance Party');
  });

  it('default emoteSlots length 12, slot0 Salute, rest null; merge normalizes', () => {
    const slots = defaultSettings().emoteSlots;
    expect(slots).toHaveLength(12);
    expect(slots[0]).toBe('Salute');
    expect(slots.slice(1)).toEqual(Array(11).fill(null));
    expect(mergeSettings({ emoteSlots: ['Wave'] }).emoteSlots)
      .toEqual(['Wave', ...Array(11).fill(null)]);
    expect(mergeSettings({
      emoteSlots: Array.from({ length: 20 }, () => 'Wave'),
    }).emoteSlots).toHaveLength(12);
    expect(mergeSettings({
      emoteSlots: [42, '', '  Dance  '] as never,
    }).emoteSlots.slice(0, 3)).toEqual([null, null, 'Dance']);
    expect(mergeSettings({}).emoteSlots[0]).toBe('Salute');
  });

  it('resolveEmoteSlot exact + label fallback; icon keys', () => {
    const emotes = [act('v_emote_salute', 'emote'), act('emote_wave', 'emote')];
    expect(resolveEmoteSlot('Salute', emotes)?.actionName)
      .toBe('v_emote_salute');
    expect(resolveEmoteSlot('emote_wave', emotes)?.actionName)
      .toBe('emote_wave');
    expect(resolveEmoteSlot('Dance', emotes)).toBeNull();
    expect(resolveEmoteSlot(null, emotes)).toBeNull();
    expect(emoteIconKey('Salute')).toBe('salute');
    expect(emoteIconKey('Wave')).toBe('wave');
    expect(emoteIconKey('Dance')).toBe('dance');
    expect(emoteIconKey('Whatever')).toBe('smile');
  });

  it('renders 12 slot cards without the word Emote in labels', () => {
    const html = renderToStaticMarkup(React.createElement(SuitHudView, {
      state: makeState(undefined, [
        act('v_emote_salute', 'emote'), act('v_emote_wave', 'emote'),
        act('v_emote_dance', 'emote'),
      ]),
    }));
    expect(html.match(/emote-slot-card/g)).toHaveLength(12);
    expect(html).toContain('Salute');
    expect(html).not.toContain('Emote Salute');
    expect(html).not.toContain('Emote Wave');
    expect(html).not.toContain('v_emote_salute');
  });

  it('hidden in simulator with no emotes discovered', () => {
    const state = makeState((s) => { s.source = 'simulator'; }, []);
    const html = renderToStaticMarkup(
      React.createElement(SuitHudView, { state }),
    );
    expect(html).not.toContain('emote-section');
  });
});

describe('TASK-010H wolf.css deck + emote cards', () => {
  const css = readFileSync(
    new URL('../src/renderer/styles/wolf.css', import.meta.url), 'utf8',
  );
  const m4 = css.slice(css.indexOf('TASK-010H'));

  it('4-row deck, 4x3 emote grid, popup, no clip-path/external', () => {
    expect(m4).toContain('.power-core-deck');
    expect(m4).toContain('grid-template-rows: repeat(4, 1fr)');
    expect(m4).toContain('.power-core-deck .button-box');
    expect(m4).toContain('grid-template-columns: repeat(4, 1fr)');
    expect(m4).toContain('.emote-slot-card');
    expect(m4).toContain('.emote-popup');
    expect(m4).toContain('@media (prefers-reduced-motion: reduce)');
    expect(m4).not.toContain('clip-path');
    expect(m4).not.toMatch(/https?:\/\//);
  });
});
