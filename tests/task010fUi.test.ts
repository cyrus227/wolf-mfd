import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AlertEngine } from '../src/main/engine/alertEngine';
import {
  AppState, TriggerableActionInfo, defaultSettings, emptySnapshot,
} from '../src/shared/types';
import { simQuantumTravel } from '../src/shared/simulator';
import {
  ActionButton, DANGEROUS_HOLD_MS, createHoldConfirm,
  toggleStateForAction, toggleStateForSlot,
} from '../src/renderer/mfd/ActionButton';
import {
  CircleDial, EnvArcGauge, ThermometerGauge,
} from '../src/renderer/mfd/components';
import { ShipMfdView, formatQtArrivalClock } from '../src/renderer/mfd/ShipMfdView';
import { SuitHudView } from '../src/renderer/mfd/SuitHudView';
import { ControlsView } from '../src/renderer/mfd/ControlsView';
import { ConnectionSection } from '../src/renderer/mfd/settings/ConnectionSection';

// TASK-010F M2 UI overhaul + AlertEngine P2 shield suppression fixes.

const act = (
  actionName: string, category = 'vehicle', holdable = false,
): TriggerableActionInfo => ({ actionName, category, holdable });

function makeState(
  mutate?: (s: ReturnType<typeof emptySnapshot>) => void,
  actions: TriggerableActionInfo[] = [],
): AppState {
  const snapshot = emptySnapshot(0);
  snapshot.source = 'grpc';
  snapshot.connected = true;
  snapshot.inShip = true;
  mutate?.(snapshot);
  return {
    settings: defaultSettings(),
    snapshot,
    actionsState: {
      available: true, actions, discoveredAt: 0, error: null, lastResult: null,
    },
  } as unknown as AppState;
}

const render = (el: React.ReactElement) => renderToStaticMarkup(el);

describe('AlertEngine P2 shield suppression guards', () => {
  const shieldKeys = (alerts: { key: string }[]) => alerts
    .map((a) => a.key)
    .filter((k) => k.startsWith('shields_') || k === 'shield_face_down');
  const at = (
    engine: AlertEngine, mode: string, shields: number, now: number,
  ) => engine.evaluate(makeState((s) => {
    s.ship.masterMode = mode;
    s.ship.masterModeSpooled = true;
    s.ship.shields = [shields, shields, shields, shields];
  }).snapshot, defaultSettings(), now);

  it('開機即 NAV 0%（從未見正值）-> 切 SCM latch 後仍 0% 維持靜音', () => {
    const engine = new AlertEngine();
    expect(shieldKeys(at(engine, 'NAVIGATION', 0, 0))).toEqual([]);
    expect(shieldKeys(at(engine, 'NAVIGATION', 0, 2000))).toEqual([]);
    // NAV -> SCM latch: no timeout, steady 0% silent indefinitely
    expect(shieldKeys(at(engine, 'SCM', 0, 4000))).toEqual([]);
    expect(shieldKeys(at(engine, 'SCM', 0, 13000))).toEqual([]);
    // latch 不得誤標 seenPositive：zeroMute 靜音，仍無警報
    expect(shieldKeys(at(engine, 'SCM', 0, 14100))).toEqual([]);
    expect(shieldKeys(at(engine, 'SCM', 0, 14800))).toEqual([]);
    expect(shieldKeys(at(engine, 'SCM', 0, 20000))).toEqual([]);
  });

  it('曾見 >0% 後 NAV 0% -> 切 SCM latch 靜音；回充跌 >5% 才警報', () => {
    const engine = new AlertEngine();
    // NAV 滿盾：抑制期間正值標記 seenPositive
    expect(shieldKeys(at(engine, 'NAVIGATION', 100, 0))).toEqual([]);
    // NAV 0% 不觸發 zeroMute/shieldWasLow
    expect(shieldKeys(at(engine, 'NAVIGATION', 0, 2000))).toEqual([]);
    // NAV -> SCM latch: steady 0% silent with no timeout
    expect(shieldKeys(at(engine, 'SCM', 0, 4000))).toEqual([]);
    expect(shieldKeys(at(engine, 'SCM', 0, 13000))).toEqual([]);
    expect(shieldKeys(at(engine, 'SCM', 0, 60000))).toEqual([]);
    // Recharge then >5% drop unmutes; critical drop warns at once.
    expect(shieldKeys(at(engine, 'SCM', 50, 61000))).toEqual([]);
    expect(shieldKeys(at(engine, 'SCM', 0, 62000))).toContain('shield_face_down'); // TASK-010O directional
  });

  it('NAV 0% -> SCM latch 內回滿 100% -> 無 shields_restored 誤報', () => {
    const engine = new AlertEngine();
    at(engine, 'NAVIGATION', 0, 0);
    at(engine, 'SCM', 100, 2000);
    expect(shieldKeys(at(engine, 'SCM', 100, 5000))).toEqual([]);
    expect(shieldKeys(at(engine, 'SCM', 100, 9000))).toEqual([]);
    expect(shieldKeys(at(engine, 'SCM', 100, 12000))).toEqual([]);
  });

  it('NAV -> SCM_GUNS（非 NAV）同樣啟動 transition latch', () => {
    const engine = new AlertEngine();
    at(engine, 'NAVIGATION', 100, 0);
    expect(shieldKeys(at(engine, 'SCM_GUNS', 0, 2000))).toEqual([]);
    expect(shieldKeys(at(engine, 'SCM_GUNS', 0, 11000))).toEqual([]);
    expect(shieldKeys(at(engine, 'SCM_GUNS', 0, 60000))).toEqual([]);
  });
});

describe('dangerous hold-confirm controller', () => {
  function fakeTimers() {
    let now = 0;
    let nextId = 1;
    const timers = new Map<number, { fn: () => void; at: number }>();
    return {
      now: () => now,
      setTimer: (fn: () => void, ms: number) => {
        const id = nextId++;
        timers.set(id, { fn, at: now + ms });
        return id;
      },
      clearTimer: (id: unknown) => { timers.delete(id as number); },
      advance: (ms: number) => {
        const target = now + ms;
        for (;;) {
          const due = [...timers.entries()]
            .filter(([, t]) => t.at <= target)
            .sort((a, b) => a[1].at - b[1].at)[0];
          if (!due) break;
          timers.delete(due[0]);
          now = due[1].at;
          due[1].fn();
        }
        now = target;
      },
    };
  }

  it('放開於 1000ms -> 0 次；按滿 2000ms -> 1 次且 elapsed >= 2000', () => {
    const clock = fakeTimers();
    const calls: number[] = [];
    const hold = createHoldConfirm({
      holdMs: DANGEROUS_HOLD_MS,
      onConfirm: (elapsed) => calls.push(elapsed),
      now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
    });
    hold.start();
    clock.advance(1000);
    hold.cancel();
    clock.advance(3000);
    expect(calls).toEqual([]);

    hold.start();
    clock.advance(1999);
    expect(calls).toEqual([]);
    clock.advance(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toBeGreaterThanOrEqual(2000);
    hold.cancel();
    clock.advance(3000);
    expect(calls).toHaveLength(1);
  });

  it('dispose 後不觸發', () => {
    const clock = fakeTimers();
    const calls: number[] = [];
    const hold = createHoldConfirm({
      onConfirm: (elapsed) => calls.push(elapsed),
      now: clock.now, setTimer: clock.setTimer, clearTimer: clock.clearTimer,
    });
    hold.start();
    hold.dispose();
    clock.advance(5000);
    expect(calls).toEqual([]);
  });
});

describe('gauges', () => {
  it('CircleDial null/NaN -> --；warn/crit 色彩', () => {
    const nullHtml = render(React.createElement(CircleDial, { label: 'H2', value: null }));
    expect(nullHtml).toContain('--');
    expect(nullHtml).toContain('>H2<');
    const nanHtml = render(React.createElement(CircleDial, { label: 'QT', value: Number.NaN }));
    expect(nanHtml).toContain('--');
    const crit = render(React.createElement(CircleDial, {
      label: 'BST', value: 5, warnBelow: 25, critBelow: 10,
    }));
    expect(crit).toContain('crit-glow');
    expect(crit).toContain('5%');
    const warn = render(React.createElement(CircleDial, {
      label: 'SPL', value: 20, warnBelow: 25, critBelow: 10,
    }));
    expect(warn).toContain('var(--warn)');
  });

  it('ThermometerGauge 數值與 null', () => {
    const html = render(React.createElement(ThermometerGauge, {
      label: 'BODY', value: 37.1, min: 30, max: 42,
    }));
    expect(html).toContain('37.1°C');
    const nullHtml = render(React.createElement(ThermometerGauge, {
      label: 'AMBIENT', value: null, min: -50, max: 60,
    }));
    expect(nullHtml).toContain('--');
  });

  it('EnvArcGauge 數值/單位/null/crit', () => {
    const html = render(React.createElement(EnvArcGauge, {
      label: 'GRAVITY', value: 1.02, unit: 'G', min: 0, max: 3, decimals: 2,
    }));
    expect(html).toContain('1.02');
    expect(html).toContain('>G<');
    const crit = render(React.createElement(EnvArcGauge, {
      label: 'RAD', value: 900, unit: 'RAD', min: 0, max: 1000, crit: true,
    }));
    expect(crit).toContain('crit-glow');
    const nullHtml = render(React.createElement(EnvArcGauge, {
      label: 'PRESSURE', value: null, unit: 'kPa', min: 0, max: 120,
    }));
    expect(nullHtml).toContain('--');
  });
});

describe('ActionButton render', () => {
  it('toggle LED 綠/熄；momentary 無 LED；危險 HOLD 2s + friendly label', () => {
    const on = render(React.createElement(ActionButton, {
      actionName: 'v_lights_toggle', isActive: true, onTrigger: () => undefined,
    }));
    expect(on).toContain('led-on');
    expect(on).toContain('Lights');
    expect(on).not.toContain('v_lights_toggle');
    const off = render(React.createElement(ActionButton, {
      actionName: 'v_lights_toggle', isActive: false, onTrigger: () => undefined,
    }));
    expect(off).toContain('action-led');
    expect(off).not.toContain('led-on');
    const momentary = render(React.createElement(ActionButton, {
      actionName: 'v_attack1', onTrigger: () => undefined,
    }));
    expect(momentary).not.toContain('action-led');
    const dangerous = render(React.createElement(ActionButton, {
      actionName: 'v_eject', onTrigger: () => undefined,
    }));
    expect(dangerous).toContain('HOLD 2s');
    expect(dangerous).toContain('Eject');
    expect(dangerous).toContain('action-hold-fill');
    expect(dangerous).not.toContain('v_eject');
  });

  it('toggle state mapping', () => {
    const state = makeState((s) => {
      s.ship.lightsEnabled = true;
      s.ship.ifcs.esp = false;
      s.ship.weapons.gimbalsLocked = true;
    });
    expect(toggleStateForSlot('lights', state.snapshot)).toBe(true);
    expect(toggleStateForSlot('esp', state.snapshot)).toBe(false);
    expect(toggleStateForSlot('turret1', state.snapshot)).toBeNull();
    expect(toggleStateForAction('v_weapon_gimbal_lock', state.snapshot)).toBe(true);
    expect(toggleStateForAction('v_attack1', state.snapshot)).toBeNull();
  });
});

describe('Ship MFD M2', () => {
  it('無 HULL DMG / 無 .note；H2/QT/BST dials；flags 去重', () => {
    const state = makeState((s) => {
      s.ship.h2FuelPercent = 82;
      s.ship.qtFuelPercent = 64;
      s.ship.boostPercent = 100;
      s.ship.lightsEnabled = true;
      s.ship.doorsOpen = false;
      s.ship.ifcs.coupled = true;
      s.ship.ifcs.esp = true;
    }, [act('v_lights_toggle')]);
    const html = render(React.createElement(ShipMfdView, { state }));
    expect(html).not.toContain('HULL DMG');
    expect(html).not.toContain('受損速率');
    expect(html).not.toContain('class="note');
    expect(html).toContain('>H2<');
    expect(html).toContain('82%');
    expect(html).toContain('>BST<');
    expect(html).toContain('flight-grid');
    // duplicate flags removed (LED on buttons instead)
    expect(html).not.toContain('LIGHTS ON');
    expect(html).not.toContain('DOORS CLOSED');
    expect(html).toContain('>CPLD<'); // TASK-010J2A ifcs in deck
    expect(html).toContain('led-on');
  });

  it('QT CAL/SPL arcs + ETA 只顯示時長（無牆鐘時間，TASK-010H2）', () => {
    const state = makeState((s) => {
      s.ship.masterMode = 'NAVIGATION';
      s.ship.quantumTravel = simQuantumTravel('traveling', {
        spoolPercent: 100, calibrationPercent: 98,
        destinationName: 'Daymar', etaSeconds: 42, remainingDistanceM: 1000,
      });
    });
    const html = render(React.createElement(ShipMfdView, { state }));
    expect(html).toContain('>CAL<');
    expect(html).toContain('>SPL<');
    expect(html.indexOf('>CAL<')).toBeLessThan(html.indexOf('>SPL<'));
    expect(html).toContain('<b>42s</b>');
    expect(html).not.toMatch(/42s · \d{2}:\d{2}:\d{2}/);
    expect(formatQtArrivalClock(null)).toBeNull();
    expect(formatQtArrivalClock(0)).toBeNull();
    const base = new Date(2026, 0, 1, 21, 4, 36).getTime();
    expect(formatQtArrivalClock(42, base)).toBe('21:05:18');
  });
});

describe('Suit HUD M2', () => {
  it('vitals dials + 溫度計 + env arcs + O2 OK；無 .note', () => {
    const state = makeState((s) => {
      s.character.healthPercent = 100;
      s.character.oxygenPercent = 95;
      s.character.hydrationPercent = 88;
      s.character.nutritionPercent = 76;
      s.character.bodyTempC = 37.1;
      s.environment.ambientTempC = 21;
      s.environment.gravityG = 1;
      s.environment.pressureKpa = 101;
      s.environment.radiation = 5;
      s.environment.breathableAtmosphere = true;
      s.character.locomotion = 'on_foot';
    });
    const html = render(React.createElement(SuitHudView, { state }));
    for (const label of ['>HP<', '>O2<', '>H2O<', '>FOOD<']) {
      expect(html).toContain(label);
    }
    expect(html).toContain('37.1°C');
    expect(html).toContain('thermo-gauge');
    expect(html).toContain('env-arc-gauge');
    expect(html).toContain('O2 OK');
    expect(html).toContain('ON FOOT');
    expect(html).not.toContain('class="note');
    // TASK-010H: grpc + actions available shows 12-slot emote cards.
    expect(html).toContain('emote-section');
    expect(html.match(/emote-slot-card/g)).toHaveLength(12);
  });

  it('TOXIC lamp；emotes 在 Suit HUD、Controls 排除 emote 與 ping', () => {
    const actions = [
      act('v_emote_wave', 'emote'), act('v_invoke_ping'),
      act('v_custom_thing', 'misc'),
    ];
    const state = makeState((s) => {
      s.environment.breathableAtmosphere = false;
    }, actions);
    const suit = render(React.createElement(SuitHudView, { state }));
    expect(suit).toContain('TOXIC');
    expect(suit).toContain('emote-section');
    // TASK-010H: labels strip the Emote prefix; unassigned emotes live
    // in the right-click popup, not the slot grid.
    expect(suit).not.toContain('Emote Wave');
    expect(suit).toContain('Salute');
    expect(suit).not.toContain('v_emote_wave');
    const controls = render(React.createElement(ControlsView, { state }));
    expect(controls).not.toContain('Emote Wave');
    expect(controls).not.toContain('Invoke Ping');
    expect(controls).toContain('Custom Thing');
    expect(controls).toContain('controls-status-pill');
    expect(controls).not.toContain('controls-banner');
  });
});

describe('ConnectionSection copy + CSS layout', () => {
  it('預設啟用 + 長按 2 秒文案，無舊 opt-in/永久阻擋', () => {
    const state = makeState();
    const html = render(React.createElement(ConnectionSection, {
      settings: state.settings,
      connection: {
        grpcState: 'disabled', grpcMessage: '', gameLogState: 'disabled',
        gameLogPath: '', gameLogMessage: '', customAudioDir: '', userDataDir: '',
      },
      localization: { state: 'not-found', lang: null, mappedContracts: 0, message: '' },
      snapshot: state.snapshot,
      update: () => undefined,
      actionsState: state.actionsState,
      connectionPanel: {
        open: true, onToggle: () => undefined,
        registerPanel: () => undefined, panelRef: () => undefined,
      },
    } as never));
    expect(html).toContain('預設啟用；需在 SC 5.0 遊戲內開啟 Telemetry Actions');
    expect(html).toContain('需長按 2 秒確認');
    expect(html).not.toContain('opt-in，預設關閉');
    expect(html).not.toContain('永久阻擋');
    expect(html).toContain('type="password"');
  });

  it('wolf.css portrait 50/50 + dial svg override + reduced motion', () => {
    const css = readFileSync(
      new URL('../src/renderer/styles/wolf.css', import.meta.url), 'utf8',
    );
    const m2 = css.slice(css.indexOf('TASK-010F'));
    expect(m2).toContain('@media (min-width: 640px) and (max-width: 1159px)');
    expect(m2).toContain('.grid-3.ship-fit > .cockpit-panel { grid-column: 1 / -1; }');
    expect(m2).toContain('grid-template-rows: minmax(0, 1fr) minmax(0, 1fr)');
    expect(m2).toContain('.panel .circle-dial-svg');
    expect(m2).toContain('max-height: none');
    expect(m2).toContain('@media (prefers-reduced-motion: reduce)');
    expect(m2).toContain('.action-flash { animation: none; }');
    expect(m2).not.toContain('clip-path');
    expect(m2).not.toMatch(/https?:\/\//);
  });
});
