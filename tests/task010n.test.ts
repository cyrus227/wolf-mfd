import { readFileSync } from 'node:fs';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { readWolfCss } from './helpers/readWolfCss';
import { AlertEngine } from '../src/main/engine/alertEngine';
import { parseGameLogLine } from '../src/main/telemetry/gameLogWatcher';
import { mapGrpcMessage } from '../src/main/telemetry/grpcClient';
import { WolfRuntime } from '../src/main/runtime';
import { SettingsStore } from '../src/main/settingsStore';
import { ShipDataStore } from '../src/main/shipDataStore';
import { SessionFileStore } from '../src/main/recorder/sessionStore';
import { BlackBoxRecorder } from '../src/main/blackbox';
import {
  CONTROLS_TAB_SLOTS, resolveControlSlots,
} from '../src/shared/actionsCatalog';
import { simQuantumTravel } from '../src/shared/simulator';
import {
  AppState, TelemetrySnapshot, TriggerableActionInfo,
  defaultSettings, emptySnapshot,
} from '../src/shared/types';
import { App } from '../src/renderer/mfd/App';
import { ControlsView } from '../src/renderer/mfd/ControlsView';
import { QtHalfArcs, ShipMfdView } from '../src/renderer/mfd/ShipMfdView';
import { CircleDial } from '../src/renderer/mfd/components';
import { I18N_DICT } from '../src/shared/i18n';

// TASK-010N: real-machine polish fixes from TASK-010M1/M2A/M2B.

const read = (p: string) => readFileSync(
  new URL(`../${p}`, import.meta.url), 'utf8',
);
const render = (el: React.ReactElement) => renderToStaticMarkup(el);
const settings = () => defaultSettings();
const keys = (alerts: { key: string }[]) => alerts.map((a) => a.key);
const act = (actionName: string): TriggerableActionInfo => ({
  actionName, category: 'vehicle', holdable: false,
});

function snap(
  mutate?: (s: TelemetrySnapshot) => void, now = 0,
): TelemetrySnapshot {
  const s = emptySnapshot(now);
  s.source = 'grpc';
  s.connected = true;
  s.inShip = true;
  s.shipName = 'Cutlass Black';
  s.ship.masterMode = 'SCM';
  s.ship.masterModeSpooled = true;
  s.ship.shields = [100, 100, 100, 100];
  s.ship.shieldLevelPercent = 100;
  s.ship.hullPercent = 100;
  s.ship.gearDown = false;
  s.ship.isLanded = false;
  s.character.oxygenPercent = 90;
  mutate?.(s);
  return s;
}

function makeState(
  mutate?: (state: AppState) => void,
  actions: TriggerableActionInfo[] = [],
): AppState {
  const state = {
    settings: defaultSettings(),
    snapshot: snap(),
    connection: {
      grpcState: 'disabled', grpcMessage: '', gameLogState: 'disabled',
      gameLogPath: '', gameLogMessage: '', customAudioDir: '', userDataDir: '',
    },
    localization: { state: 'not-found', lang: null, mappedContracts: 0, message: '' },
    shipData: {
      patch: null, fetchedAt: '', sources: [], shipCount: 0, withDecelCount: 0,
      shipNames: [], latestPatch: null, updateState: 'idle', message: '',
    },
    actionsState: {
      available: true, actions, discoveredAt: 0, error: null, lastResult: null,
    },
  } as unknown as AppState;
  mutate?.(state);
  return state;
}

describe('TASK-010N topbar tooltips, tab order, server light', () => {
  it('no-drag on chips/dots/aUEC; server dot styles; CSS hygiene', () => {
    const raw = readWolfCss();
    expect(raw.includes('\r\n') && /(^|[^\r])\n/.test(raw)).toBe(false);
    const css = raw.replace(/\r\n/g, '\n');
    const block = css.slice(css.indexOf('TASK-010N'));
    for (const selector of [
      '.topbar .status-chip', '.topbar .conn-dot',
      '.topbar .server-degraded-dot', '.topbar .server-status-dot',
      '.topbar .topbar-auec',
    ]) {
      expect(block, selector).toContain(selector);
    }
    expect(block).toContain('-webkit-app-region: no-drag;');
    for (const state of ['ok', 'warn', 'severe', 'off']) {
      expect(block).toContain(`.server-status-dot.${state}`);
    }
    expect(block).toContain('.btn-unsupported');
    expect(block).toContain('opacity: 0.45;');
    expect(block).toContain('color: var(--text-muted);');
    expect(block).toContain(
      'repeating-linear-gradient(\n    -45deg, transparent 0 5px, rgba(160, 175, 195, 0.14) 5px 7px\n  )',
    );
    expect(block).toContain('.hull-vbar-tip, .bar-tip { box-shadow: 0 0 0 1px #000000; }');
    expect(block).not.toContain('clip-path');
    expect(block).not.toMatch(/https?:\/\//);
    expect(block).not.toContain('@media (max-width: 639px)');
    expect(css).toContain('.tabs { flex-wrap: nowrap;');
  });

  it('App SSR: aUEC before controls tab; server dot off state', () => {
    const html = render(React.createElement(App));
    expect(html).toContain('server-status-dot off');
    const right = html.slice(html.indexOf('tabs-right'));
    expect(right.indexOf('topbar-auec'))
      .toBeLessThan(right.indexOf('aria-label="控制"'));
    const app = read('src/renderer/mfd/App.tsx');
    // TASK-019A: server status copy resolves through i18n; zh-TW
    // dictionary preserves the exact legacy strings.
    expect(app).toContain("state === 'severe' ? t(lang, 'app.serverSevere')");
    expect(app).toContain("t(lang, 'app.serverFpsLine'");
    expect(app).toContain("t(lang, 'app.packetLossLine'");
    expect(I18N_DICT['zh-TW']['app.serverSevere']).toBe('伺服器嚴重降級');
    expect(I18N_DICT['zh-TW']['app.serverFpsLine'])
      .toBe('Server FPS：{value}');
    expect(I18N_DICT['zh-TW']['app.packetLossLine'])
      .toBe('Packet Loss：{value}');
  });
});

describe('TASK-010N player_death latch + Game.log', () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length) {
      fs.rmSync(dirs.pop()!, { recursive: true, force: true });
    }
  });
  const makeRuntime = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-task010n-'));
    dirs.push(dir);
    const blackbox = new BlackBoxRecorder(path.join(dir, 'blackbox'));
    blackbox.loadExisting();
    const runtime = new WolfRuntime({
      userDataDir: dir,
      customAudioDir: path.join(dir, 'custom-audio'),
      settingsStore: new SettingsStore(path.join(dir, 'settings.json')),
      shipDataStore: new ShipDataStore(path.join(dir, 'ship-data.json')),
      fileStore: new SessionFileStore(path.join(dir, 'sessions')),
      blackbox,
    });
    runtime.initHistoryAndSession(1_700_000_000_000);
    return runtime;
  };

  it('1-frame ACTOR_DEAD latched until tick, CRITICAL', () => {
    const T0 = 1_700_000_000_000;
    const runtime = makeRuntime();
    runtime.onGrpcSnapshot(snap((s) => { s.actorDead = true; }, T0));
    runtime.onGrpcSnapshot(snap((s) => { s.actorDead = false; }, T0 + 52));
    runtime.tick(T0 + 250);
    const alerts = runtime.drainPendingAlerts()
      .filter((a) => a.key === 'player_death');
    expect(alerts).toHaveLength(1);
    expect(alerts[0].level).toBe('CRITICAL');
    // Latch consumed: next tick does not re-emit (also 20s dedupe).
    runtime.tick(T0 + 500);
    expect(runtime.drainPendingAlerts()
      .filter((a) => a.key === 'player_death')).toHaveLength(0);
  });

  it('<Actor Death> wins over CActor::Kill; plain kill stays KILL', () => {
    const death = parseGameLogLine(
      "<2026-01-01T00:00:00Z> [Notice] <Actor Death> CActor::Kill: 'PlayerOne' killed by 'PirateNPC'",
      1000,
    );
    expect(death?.type).toBe('DEATH');
    const kill = parseGameLogLine(
      "<2026-01-01T00:00:00Z> [Notice] <CActor::Kill> 'PlayerOne' killed 'PirateNPC' with weapon",
      1000,
    );
    expect(kill?.type).toBe('KILL');
  });
});

describe('TASK-010N engines_still_on landed fallback', () => {
  it('gearDown + speed 0 + engines on emits on exit within 5s', () => {
    const engine = new AlertEngine();
    engine.evaluate(snap((s) => {
      s.ship.isLanded = false;
      s.ship.gearDown = true;
      s.ship.speedMps = 0;
      s.ship.annunciators.thr = 'nominal';
      s.ship.subsystems = [{ name: '引擎', on: true }];
    }, 0), settings(), 0);
    const out = engine.evaluate(
      snap((s) => { s.inShip = false; s.actorLeftSeat = true; }, 1000),
      settings(), 1000,
    );
    expect(keys(out)).toContain('engines_still_on');

    const moving = new AlertEngine();
    moving.evaluate(snap((s) => {
      s.ship.isLanded = false;
      s.ship.gearDown = true;
      s.ship.speedMps = 30;
      s.ship.annunciators.thr = 'nominal';
      s.ship.subsystems = [{ name: '引擎', on: true }];
    }, 0), settings(), 0);
    expect(keys(moving.evaluate(
      snap((s) => { s.inShip = false; s.actorLeftSeat = true; }, 1000),
      settings(), 1000,
    ))).not.toContain('engines_still_on');
  });
});

describe('TASK-010N collision post-hit low-speed override', () => {
  it('hit 10s: speed 30 fires 12s and 189s, silent at 190s', () => {
    const engine = new AlertEngine();
    engine.evaluate(snap(undefined, 0), settings(), 0);
    const frame = (now: number, hit = false) => snap((s) => {
      s.ship.annunciators.prox = 'major_on';
      s.ship.speedMps = 30;
      if (hit) s.ship.annunciators.hit = 'major_on';
    }, now);
    engine.evaluate(frame(10_000, true), settings(), 10_000);
    expect(keys(engine.evaluate(frame(12_000), settings(), 12_000)))
      .toContain('proximity_warning');
    expect(keys(engine.evaluate(frame(189_000), settings(), 189_000)))
      .toContain('proximity_warning');
    expect(keys(engine.evaluate(frame(190_000), settings(), 190_000)))
      .not.toContain('proximity_warning');
  });
});

describe('TASK-010N VTOL suppression watches all power sources', () => {
  const run = (
    toggle: (s: TelemetrySnapshot) => void, vtolAt: number,
    baseOver?: (s: TelemetrySnapshot) => void,
  ) => {
    const engine = new AlertEngine();
    const base = (now: number, over?: (s: TelemetrySnapshot) => void) =>
      snap((s) => {
        s.ship.vtol = false;
        s.ship.annunciators.pwr = 'nominal';
        s.ship.annunciators.thr = 'nominal';
        s.ship.subsystems = [
          { name: '電力核心', on: true },
          { name: '引擎', on: true },
        ];
        baseOver?.(s);
        over?.(s);
      }, now);
    engine.evaluate(base(0), settings(), 0);
    engine.evaluate(base(1000, toggle), settings(), 1000);
    return keys(engine.evaluate(base(vtolAt, (s) => {
      toggle(s);
      s.ship.vtol = true;
    }), settings(), vtolAt));
  };

  it('powerplant subsystem toggle suppresses <=500ms, allows >500ms', () => {
    // Powerplant off -> on (off state itself gates VTOL callout).
    const toggle = (s: TelemetrySnapshot) => {
      s.ship.subsystems[0].on = true;
    };
    const baseOff = (s: TelemetrySnapshot) => {
      s.ship.subsystems[0].on = false;
    };
    expect(run(toggle, 1400, baseOff)).not.toContain('vtol_engaged');
    expect(run(toggle, 1600, baseOff)).toContain('vtol_engaged');
  });

  it('thr annunciator toggle suppresses <=500ms, allows >500ms', () => {
    const toggle = (s: TelemetrySnapshot) => {
      s.ship.annunciators.thr = 'off';
    };
    expect(run(toggle, 1500)).not.toContain('vtol_engaged');
    expect(run(toggle, 1501)).toContain('vtol_engaged');
  });

  it('runtime notifyPowerAction covers power_all/engines toggles', () => {
    const runtime = read('src/main/runtime.ts');
    expect(runtime).toContain("result.actionName === 'v_power_all_toggle'");
    expect(runtime).toContain("result.actionName === 'v_engines_toggle'");
  });
});

describe('TASK-010N controls matching, discovery, error pill', () => {
  it('pip never grabs single/fading; proximity never grabs landing', () => {
    const resolved = resolveControlSlots(CONTROLS_TAB_SLOTS, [
      act('v_weapon_use_single_pips_toggle'),
      act('v_weapon_use_fading_pips_toggle'),
      act('v_ifcs_toggle_proximity_assist_landing'),
    ]);
    expect(resolved.find((r) => r.slot.id === 'pip')?.action).toBeNull();
    expect(resolved.find((r) => r.slot.id === 'proximityAssist')?.action)
      .toBeNull();

    const good = resolveControlSlots(CONTROLS_TAB_SLOTS, [
      act('v_weapon_use_lag_pips_toggle'),
      act('v_ifcs_toggle_proximity_assist'),
      act('v_weapon_toggle_gimbals_locked'),
    ]);
    expect(good.find((r) => r.slot.id === 'pip')?.action?.actionName)
      .toBe('v_weapon_use_lag_pips_toggle');
    expect(good.find((r) => r.slot.id === 'proximityAssist')
      ?.action?.actionName).toBe('v_ifcs_toggle_proximity_assist');
    expect(good.find((r) => r.slot.id === 'gimbalLock')?.action?.actionName)
      .toBe('v_weapon_toggle_gimbals_locked');
  });

  it('grpcClient debounced re-discovery on seat/ship change', () => {
    const src = read('src/main/telemetry/grpcClient.ts');
    expect(src).toContain('scheduleDiscoveryRefresh');
    expect(src).toContain('enteredSeat || shipChanged');
    expect(src).toContain('}, 1500);');
    expect(src).toContain('if (v.enabled === false) return undefined;');
  });

  it('Availability enabled:false maps to null', () => {
    const s = mapGrpcMessage({
      vehicle: { state: { flight: { settings: {
        ifcs_cruise_mode: { enabled: false, active: true },
        ifcs_esp: { enabled: true, active: true },
      } } } },
    }, 0, 19);
    expect(s.ship.ifcs.cruise).toBeNull();
    expect(s.ship.ifcs.esp).toBe(true);
  });

  it('ControlsView error pill + unsupported slot hatch', () => {
    const html = render(React.createElement(ControlsView, {
      state: makeState((state) => {
        state.actionsState.lastResult = {
          ok: false, status: 'MAP_INACTIVE',
          actionName: 'v_ifcs_toggle_esp', holdMs: 0,
          message: 'map inactive',
        };
      }, [act('v_weapon_use_lag_pips_toggle')]),
    }));
    expect(html).toContain('controls-error-pill');
    expect(html).toContain('v_ifcs_toggle_esp');
    expect(html).toContain('MAP_INACTIVE');
    // pip resolved; other slots unsupported in live ship.
    expect(html).toContain('btn-unsupported');
  });
});

describe('TASK-010N ship view polish', () => {
  it('no OPERATOR pill, no spotlight dim, QT destination shortened', () => {
    const html = render(React.createElement(ShipMfdView, {
      state: makeState((state) => {
        state.snapshot.character.operatorMode = 'mining';
        state.snapshot.ship.quantumTravel = simQuantumTravel('traveling', {
          etaSeconds: 60,
          destinationName: "People's Service Station Alpha",
        });
        state.snapshot.ship.doorsLocked = true;
      }),
    }));
    expect(html).not.toContain('OPERATOR ');
    expect(html).not.toContain('operator-badge');
    expect(html).toContain('LOCKED');
    expect(html).not.toContain('panel-spotlight-dim');
    expect(html).toContain('PSS Alpha');
    expect(html).toContain('title="People&#x27;s Service Station Alpha"');
  });

  it('meter tip black border underlay on SVG tips', () => {
    const dial = render(React.createElement(CircleDial, {
      label: 'H2', value: 50,
    }));
    expect(dial).toContain('meter-tip-border');
    expect(dial.indexOf('meter-tip-border'))
      .toBeLessThan(dial.indexOf('class="meter-tip"'));
    const arcs = render(React.createElement(QtHalfArcs, {
      calibrationPercent: 50, spoolPercent: 50,
    }));
    expect(arcs.split('meter-tip-border').length - 1).toBe(2);
  });

  it('unsupported deck tiles grey hatch + disabled in live ship', () => {
    const html = render(React.createElement(ShipMfdView, {
      state: makeState((state) => {
        // Optional fields absent on this ship.
        state.snapshot.ship.vtol = null;
        state.snapshot.ship.vtolState = null;
        state.snapshot.ship.transformation = null;
      }, [act('v_toggle_landing_system')]),
    }));
    expect(html).toContain('btn-unsupported');
    const vtol = html.match(/<button[^>]*btn-unsupported[^>]*>[\s\S]*?VTOL/);
    expect(vtol).not.toBeNull();
    expect(vtol![0]).toContain('disabled');
  });
});
