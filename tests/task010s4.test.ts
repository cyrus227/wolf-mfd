import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DIAG_RING_CAPACITY, DiagRingBuffer, clearDiagRingBuffer,
  formatDebugLog, getDiagEntries, recordDiag, redactDiagLine,
  redactDiagPath, sanitizeDiagValue,
} from '../src/main/debugLog';
import { mapGrpcMessage } from '../src/main/telemetry/grpcClient';
import {
  captureDiagDeathLogLine, isDiagDeathLogLine,
} from '../src/main/telemetry/gameLogWatcher';
import {
  AlertEngine, shieldsBelowFull,
} from '../src/main/engine/alertEngine';
import {
  AUEC_LABEL_PRESETS, LEDGER_LABEL_PRESETS, RecorderView,
  collapseSimilarEvents,
} from '../src/renderer/mfd/RecorderView';
import { OnboardingGuide } from '../src/renderer/mfd/OnboardingGuide';
import {
  ActivityEvent, AppState, TelemetrySnapshot, defaultSettings,
  emptySnapshot,
} from '../src/shared/types';

// TASK-010S4: diagnostic ring buffer, onboarding stacking, topbar
// uniform/narrow fix, turret hatch removal, hoverbike shield mute,
// recorder polish.

const read = (p: string) => readFileSync(
  new URL(`../${p}`, import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');
const render = (el: React.ReactElement) => renderToStaticMarkup(el);

beforeEach(() => clearDiagRingBuffer());

function snap(
  mutate?: (s: TelemetrySnapshot) => void, now = 0,
): TelemetrySnapshot {
  const s = emptySnapshot(now);
  s.source = 'grpc';
  s.connected = true;
  s.inShip = true;
  s.shipName = 'Example Bike';
  s.ship.masterMode = null;
  s.ship.isLanded = false;
  s.ship.shields = [100];
  s.ship.shieldLevelPercent = 100;
  s.ship.hullPercent = 100;
  s.character.oxygenPercent = 90;
  mutate?.(s);
  return s;
}

const shieldFrame = (
  engine: AlertEngine, pct: number, now: number,
  inShip: boolean | null = true,
) => engine.evaluate(snap((s) => {
  s.inShip = inShip;
  s.ship.shields = [pct];
  s.ship.shieldLevelPercent = pct;
}, now), defaultSettings(), now)
  .map((a) => a.key)
  .filter((k) => k.startsWith('shields_'));

describe('TASK-010S4 diagnostic ring buffer', () => {
  it('bounded: oldest entries evicted at capacity', () => {
    const ring = new DiagRingBuffer(3);
    for (let i = 0; i < 5; i++) ring.push('k', `entry-${i}`, i * 2000);
    expect(ring.size).toBe(3);
    expect(ring.entries().map((e) => e.detail))
      .toEqual(['entry-2', 'entry-3', 'entry-4']);
    expect(DIAG_RING_CAPACITY).toBe(200);
  });

  it('identical kind+detail within 1s deduped, later kept', () => {
    const ring = new DiagRingBuffer();
    ring.push('k', 'same', 0);
    ring.push('k', 'same', 500);
    ring.push('k', 'same', 1500);
    expect(ring.size).toBe(2);
  });

  it('detail truncated and secrets redacted at capture', () => {
    recordDiag('k', `token=abc123 ${'x'.repeat(900)}`, 0);
    const [entry] = getDiagEntries();
    expect(entry.detail).not.toContain('abc123');
    expect(entry.detail.length).toBeLessThanOrEqual(600);
  });

  it('redactDiagPath keeps only parent dir + basename', () => {
    expect(redactDiagPath('C:\\Games\\StarCitizen\\PTU\\Game.log'))
      .toBe('<path>/PTU/Game.log');
    expect(redactDiagPath('/home/someone/games/LIVE/Game.log'))
      .toBe('<path>/LIVE/Game.log');
    expect(redactDiagPath('')).toBe('');
  });

  it('redactDiagLine strips names, paths, IPs, emails', () => {
    const line = redactDiagLine(
      "<Actor Death> 'ExampleName' killed by \"OtherName\" "
      + 'at C:\\Users\\someone\\Game.log ip 192.168.1.20 '
      + 'mail a@example.com nickname=ExampleName',
    );
    expect(line).toContain('<Actor Death>');
    expect(line).not.toContain('ExampleName');
    expect(line).not.toContain('OtherName');
    expect(line).not.toContain('someone');
    expect(line).not.toContain('192.168.1.20');
    expect(line).not.toContain('a@example.com');
  });

  it('sanitizeDiagValue keeps event type, redacts PII keys/ids', () => {
    const out = sanitizeDiagValue([{
      type: 2, player_name: 'ExampleName', accountId: 12345,
      nested: { type: 'ACTOR_DEAD', handle: 'ExampleName' },
    }]) as Record<string, unknown>[];
    expect(out[0].type).toBe(2);
    expect(out[0].player_name).toBe('[REDACTED]');
    expect(out[0].accountId).toBe('[REDACTED]');
    const nested = out[0].nested as Record<string, unknown>;
    expect(nested.type).toBe('ACTOR_DEAD');
    expect(nested.handle).toBe('[REDACTED]');
    expect(JSON.stringify(out)).not.toContain('ExampleName');
  });

  it('formatDebugLog diagnostics section: redacted path + entries', () => {
    recordDiag('grpc-events', 'events=[{"type":2}]', 1000);
    const log = formatDebugLog({
      version: '0.0.0', generatedAt: 'now', platform: 'win32',
      windowBounds: null, contentBounds: null, website: null,
      consoleMessages: [], bridge: null, grpc: null,
      devServerUrl: null, port5173Note: '',
      diagnostics: {
        gameLogPath: 'D:\\Games\\StarCitizen\\PTU\\Game.log',
        entries: getDiagEntries(),
      },
    });
    expect(log).toContain('[diagnostics]');
    expect(log).toContain('<path>/PTU/Game.log');
    expect(log).not.toContain('D:\\Games');
    expect(log).toContain('grpc-events');
  });
});

describe('TASK-010S4 diag capture hooks', () => {
  it('mapGrpcMessage captures raw non-empty events.events', () => {
    const mapped = mapGrpcMessage({
      events: { events: [{ type: 2, player_name: 'ExampleName' }] },
    }, 5000);
    expect(mapped.actorDead).toBe(true);
    const entries = getDiagEntries()
      .filter((e) => e.kind === 'grpc-events');
    expect(entries).toHaveLength(1);
    expect(entries[0].detail).toContain('"type":2');
    expect(entries[0].detail).not.toContain('ExampleName');
  });

  it('empty events list captures nothing', () => {
    mapGrpcMessage({ events: { events: [] } }, 5000);
    expect(getDiagEntries()).toHaveLength(0);
  });

  it('death/kill/suicide/respawn lines captured, others ignored', () => {
    expect(isDiagDeathLogLine('<Actor Death> x')).toBe(true);
    expect(isDiagDeathLogLine('CActor::Kill x')).toBe(true);
    expect(isDiagDeathLogLine('Suicide detected')).toBe(true);
    expect(isDiagDeathLogLine('Respawn at hospital')).toBe(true);
    expect(isDiagDeathLogLine('Contract Accepted: x')).toBe(false);
    expect(captureDiagDeathLogLine(
      "<Actor Death> 'ExampleName'", 1000,
    )).toBe(true);
    expect(captureDiagDeathLogLine('unrelated line', 2000)).toBe(false);
    const entries = getDiagEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].kind).toBe('gamelog-death-line');
    expect(entries[0].detail).not.toContain('ExampleName');
  });

  it('seat/ship transition + engines skip reasons recorded', () => {
    const engine = new AlertEngine();
    const at = (
      inShip: boolean, now: number, leftSeat = false,
      landed: boolean | null = false,
    ) => engine.evaluate(snap((s) => {
      s.inShip = inShip;
      s.actorLeftSeat = leftSeat;
      s.ship.isLanded = landed;
      s.ship.annunciators.thr = 'off';
      s.ship.subsystems = [{ name: '引擎', on: false }];
    }, now), defaultSettings(), now);
    at(true, 0);
    at(false, 1000, true);
    const kinds = getDiagEntries().map((e) => e.kind);
    expect(kinds).toContain('seat-ship-transition');
    const engines = getDiagEntries()
      .find((e) => e.kind === 'engines-still-on');
    expect(engines?.detail).toContain('skipped');
    expect(engines?.detail).toContain('not-landed');
    expect(engines?.detail).toContain('engines-off-or-unknown');
  });

  it('engines fired outcome recorded', () => {
    const engine = new AlertEngine();
    const at = (inShip: boolean, now: number) => engine.evaluate(
      snap((s) => {
        s.inShip = inShip;
        s.actorLeftSeat = !inShip;
        s.ship.isLanded = true;
        s.ship.annunciators.thr = 'nominal';
        s.ship.subsystems = [{ name: '引擎', on: true }];
      }, now), defaultSettings(), now,
    );
    at(true, 0);
    const out = at(false, 1000);
    expect(out.map((a) => a.key)).toContain('engines_still_on');
    const engines = getDiagEntries()
      .find((e) => e.kind === 'engines-still-on');
    expect(engines?.detail).toContain('fired');
  });

  it('combatFocus logs engines skip, not fired (review R1)', () => {
    const engine = new AlertEngine();
    const settings = { ...defaultSettings(), combatFocus: true };
    const at = (inShip: boolean, now: number) => engine.evaluate(
      snap((s) => {
        s.inShip = inShip;
        s.actorLeftSeat = !inShip;
        s.ship.isLanded = true;
        s.ship.annunciators.thr = 'nominal';
        s.ship.subsystems = [{ name: '引擎', on: true }];
      }, now), settings, now,
    );
    at(true, 0);
    const out = at(false, 1000);
    // INFO alert filtered by combatFocus: user hears nothing.
    expect(out.map((a) => a.key)).not.toContain('engines_still_on');
    const engines = getDiagEntries()
      .filter((e) => e.kind === 'engines-still-on');
    expect(engines).toHaveLength(1);
    expect(engines[0].detail).toContain('skipped:combat-focus');
    expect(engines[0].detail).toContain('combatFocus=true');
    expect(engines[0].detail).not.toContain('fired');
  });

  it('shipName/locomotion change logged, steady frame silent (review R1)', () => {
    const engine = new AlertEngine();
    const at = (
      shipName: string, locomotion: string, now: number,
    ) => engine.evaluate(snap((s) => {
      s.shipName = shipName;
      s.character.locomotion = locomotion;
      s.ship.gearDown = true;
      s.ship.speedMps = 0;
    }, now), defaultSettings(), now);
    at('Example Bike', 'seated', 0);
    // Steady frame: no transition entry.
    at('Example Bike', 'seated', 1000);
    expect(getDiagEntries()
      .filter((e) => e.kind === 'seat-ship-transition')).toHaveLength(0);
    // 1-frame flip away and back: both flips logged with prev/new.
    at('Example Ship', 'seated', 2000);
    at('Example Bike', 'on_foot', 3000);
    const transitions = getDiagEntries()
      .filter((e) => e.kind === 'seat-ship-transition');
    expect(transitions).toHaveLength(2);
    expect(transitions[0].detail).toContain('shipName=Example Ship');
    expect(transitions[0].detail).toContain('prevShipName=Example Bike');
    expect(transitions[0].detail).toContain('locomotion=seated');
    expect(transitions[0].detail).toContain('gearDown=true');
    expect(transitions[0].detail).toContain('speedMps=0');
    expect(transitions[0].detail).toContain('combatFocus=false');
    expect(transitions[1].detail).toContain('shipName=Example Bike');
    expect(transitions[1].detail).toContain('prevShipName=Example Ship');
    expect(transitions[1].detail).toContain('locomotion=on_foot');
    expect(transitions[1].detail).toContain('prevLocomotion=seated');
  });

  it('runtime/ipc wiring: death source + diagnostics export', () => {
    const runtime = read('src/main/runtime.ts');
    expect(runtime).toContain("'gamelog-death'");
    expect(runtime).toContain("'grpc-actor-dead'");
    expect(runtime).toContain('player-death-trigger');
    const ipc = read('src/main/ipcHandlers.ts');
    expect(ipc).toContain('getDiagEntries(Date.now())');
    expect(ipc).toContain('gameLogPath: runtime.gameLogPath');
  });
});

describe('TASK-010S4 onboarding stacking', () => {
  it('card is sibling of backdrop, not trapped inside it', () => {
    const html = render(React.createElement(OnboardingGuide, {
      onClose: () => undefined,
    }));
    expect(html).toContain('onboarding-overlay');
    expect(html).toContain('onboarding-card');
    // Empty backdrop element closes before the card opens.
    expect(html.indexOf('onboarding-overlay'))
      .toBeLessThan(html.indexOf('onboarding-card'));
    const guide = read('src/renderer/mfd/OnboardingGuide.tsx');
    expect(guide).toContain('<div className="onboarding-overlay" aria-hidden="true" />');
  });

  it('card z-index 1002 above highlight 1001; window controls auto', () => {
    const css = read('src/renderer/styles/wolf.css');
    const block = css.slice(css.indexOf('TASK-010S4'));
    expect(block).toContain('.onboarding-card');
    expect(block).toContain('z-index: 1002');
    expect(block).toContain('position: fixed');
    expect(css).toContain('z-index: 1001');
    expect(block).toContain('.window-controls');
    expect(block).toContain('pointer-events: auto');
  });
});

describe('TASK-010S4 topbar uniform + narrow window', () => {
  const css = read('src/renderer/styles/wolf.css');
  const block = css.slice(css.indexOf('TASK-010S4'));

  it('all five icon buttons share one 32px box', () => {
    for (const cls of [
      '.combat-focus-btn', '.mute-btn', '.grid-lock-btn',
      '.mark-btn', '.tab-btn',
    ]) {
      expect(block, cls).toContain(cls);
    }
    expect(block).toContain('width: 32px; height: 32px; padding: 0;');
  });

  it('narrow rule uses 560px, reserves window-controls corner', () => {
    expect(block).toContain('@media (max-width: 560px)');
    expect(block).toContain('padding-right: 124px');
    expect(block).toContain('.topbar-right-cluster { margin-right: 0; }');
    expect(block).toContain('margin-right: -113px');
  });

  it('no late 639px block appended', () => {
    expect(block).not.toContain('@media (max-width: 639px)');
    const last639 = css.lastIndexOf('@media (max-width: 639px)');
    expect(css.slice(last639)).toContain('grid-template-columns: 1fr !important');
  });
});

describe('TASK-010S4 turret hatch removal', () => {
  const ship = read('src/renderer/mfd/ShipMfdView.tsx');

  it('turret group never unsupported; VTOL/XFORM/LAMP intact', () => {
    expect(ship).toContain("slot.group === 'turrets'");
    expect(ship).toContain("slot.id === 'vtol'");
    expect(ship).toContain("slot.id === 'transform'");
    expect(ship).toContain("slot.id === 'nightVision'");
    expect(ship).toContain('btn-unsupported');
    // Deck hard-optional hatch (VTOL/XFORM/LAMP tiles) unchanged.
    expect(ship).toContain("tile.gridId === 'sys-transform'");
    expect(ship).toContain("tile.gridId === 'ifcs-lamp'");
  });

  it('actionsEnabled gate still drives disabled state', () => {
    expect(ship).toContain('actionsEnabled: state.settings.actionsEnabled === true');
    expect(ship).toContain('isControlButtonEnabled(input)');
  });
});

describe('TASK-010S4 hoverbike shield recharge mute', () => {
  it('shieldsBelowFull: reading required, any face counts', () => {
    expect(shieldsBelowFull({ shieldLevelPercent: 50, shields: [] })).toBe(true);
    expect(shieldsBelowFull({ shieldLevelPercent: 100, shields: [100, 40] })).toBe(true);
    expect(shieldsBelowFull({ shieldLevelPercent: 100, shields: [100] })).toBe(false);
    expect(shieldsBelowFull({ shieldLevelPercent: null, shields: [] })).toBe(false);
    expect(shieldsBelowFull({ shieldLevelPercent: 99.5, shields: [99.5] })).toBe(false);
  });

  it('entry below full latches: no shields_critical while recharging', () => {
    const engine = new AlertEngine();
    shieldFrame(engine, 100, 0, false); // on foot
    // Hoverbike entry: isLanded false, masterMode null, shield 5%.
    expect(shieldFrame(engine, 5, 1000)).toEqual([]);
    expect(shieldFrame(engine, 5, 3000)).toEqual([]); // past debounce
    expect(shieldFrame(engine, 30, 10000)).toEqual([]);
    expect(shieldFrame(engine, 90, 30000)).toEqual([]);
    // Full clears the latch silently; a later real drop warns.
    expect(shieldFrame(engine, 100, 31000)).toEqual([]);
    shieldFrame(engine, 5, 32000);
    expect(shieldFrame(engine, 5, 33000)).toContain('shields_critical');
  });

  it('entry at full shields does not latch', () => {
    const engine = new AlertEngine();
    shieldFrame(engine, 100, 0, false);
    shieldFrame(engine, 100, 1000);
    shieldFrame(engine, 5, 2000);
    expect(shieldFrame(engine, 5, 3000)).toContain('shields_critical');
  });

  it('first observation in ship (no entry edge) does not latch', () => {
    const engine = new AlertEngine();
    shieldFrame(engine, 5, 0);
    expect(shieldFrame(engine, 5, 1000)).toContain('shields_critical');
  });

  it('leaving the ship clears the latch', () => {
    const engine = new AlertEngine();
    shieldFrame(engine, 100, 0, false);
    shieldFrame(engine, 5, 1000); // entry latch
    shieldFrame(engine, 5, 2000, false); // leave: clear
    shieldFrame(engine, 100, 3000); // re-enter full: no latch
    shieldFrame(engine, 5, 4000);
    expect(shieldFrame(engine, 5, 5000)).toContain('shields_critical');
  });

  it('reset() (disconnect) clears the latch', () => {
    const engine = new AlertEngine();
    shieldFrame(engine, 100, 0, false);
    shieldFrame(engine, 5, 1000); // entry latch
    engine.reset();
    shieldFrame(engine, 5, 2000);
    expect(shieldFrame(engine, 5, 3000)).toContain('shields_critical');
  });

  it('entry with unknown shields latches on first below-full reading', () => {
    const engine = new AlertEngine();
    shieldFrame(engine, 100, 0, false);
    // Entry frame: no shield reading yet.
    engine.evaluate(snap((s) => {
      s.ship.shields = [];
      s.ship.shieldLevelPercent = null;
    }, 1000), defaultSettings(), 1000);
    expect(shieldFrame(engine, 5, 2000)).toEqual([]);
    expect(shieldFrame(engine, 5, 4000)).toEqual([]);
  });

  it('entry unknown then full reading cancels pending (drop warns)', () => {
    const engine = new AlertEngine();
    shieldFrame(engine, 100, 0, false);
    engine.evaluate(snap((s) => {
      s.ship.shields = [];
      s.ship.shieldLevelPercent = null;
    }, 1000), defaultSettings(), 1000);
    shieldFrame(engine, 100, 1500);
    shieldFrame(engine, 5, 2000);
    expect(shieldFrame(engine, 5, 3000)).toContain('shields_critical');
  });

  it('>5% drop from mute-window peak unmutes (real hit)', () => {
    const engine = new AlertEngine();
    shieldFrame(engine, 100, 0, false);
    shieldFrame(engine, 20, 1000); // entry latch
    shieldFrame(engine, 60, 5000); // peak 60
    shieldFrame(engine, 5, 6000); // hit: unmute
    expect(shieldFrame(engine, 5, 7000)).toContain('shields_critical');
  });
});

function makeState(): AppState {
  return {
    settings: defaultSettings(),
    snapshot: emptySnapshot(0),
    currentSession: {
      id: 'cur', startedAt: 0, endedAt: null, shipName: 'Example Ship',
      startAuec: 1000, endAuec: 2000, netAuec: 1000,
      auecPerHour: null, hourlyEarnings: [], activeDurationMs: 0,
      paused: false, maxSpeedMps: 0, maxG: 0, alertCount: 0,
      lastLocation: 'Example Port',
      locationsVisited: ['Example Port', 'Example Station'],
      lastContractTitle: null, shardLabel: 'ASIA Shard 001',
      minServerFps: null, runs: [],
      events: [{
        id: 'e1', timestamp: 1000, type: 'AUEC_CHANGE',
        title: 'aUEC 支出 -100', auecDelta: -100, label: '購物',
      }],
    },
    sessions: [{
      id: 'hist', startedAt: 0, endedAt: 1000, shipName: 'Example Ship',
      startAuec: 0, endAuec: 0, netAuec: 0, auecPerHour: null,
      hourlyEarnings: [], maxSpeedMps: 0, maxG: 0, alertCount: 0,
      runs: [],
      events: [1, 2, 3].map((i) => ({
        id: `h${i}`, timestamp: i * 1000, type: 'ALERT' as const,
        title: 'CAUTION 護盾偏低',
      })),
    }],
    activeRun: null,
    updater: {
      state: 'up-to-date', currentVersion: '0.0.0', latestVersion: null,
      notes: '', dependenciesChanged: false, message: '',
      lastCheckedAt: null, backupVersion: null,
    },
    connection: {
      grpcState: 'disabled', grpcMessage: '', gameLogState: 'disabled',
      gameLogPath: '', gameLogMessage: '', customAudioDir: '',
      userDataDir: '',
    },
    localization: { state: 'not-found', lang: null, mappedContracts: 0, message: '' },
    shipData: {
      patch: null, fetchedAt: '', sources: [], shipCount: 0,
      withDecelCount: 0, shipNames: [], latestPatch: null,
      updateState: 'idle', message: '',
    },
    actionsState: {
      available: false, actions: [], discoveredAt: null, error: null,
      lastResult: null,
    },
    bridge: {
      enabled: false, running: false, port: 2943,
      apiBase: 'http://127.0.0.1:2943', lastRequestAt: null,
      lastImportAt: null, message: '',
    },
    websiteImport: null,
    topContract: null,
    topPlaystyle: null,
    blackboxSummary: { count: 0, latest: null, capturing: false },
  } as unknown as AppState;
}

describe('TASK-010S4 recorder polish', () => {
  it('CURRENT SESSION drops balance/shard/visited from UI only', () => {
    const html = render(React.createElement(RecorderView, {
      state: makeState(),
    }));
    expect(html).toContain('CURRENT SESSION');
    expect(html).not.toContain('目前 aUEC 餘額');
    expect(html).not.toContain('到訪位置');
    expect(html).not.toContain('ASIA Shard 001');
    // Data/exports intact: session fields still recorded/exported.
    const store = read('src/main/recorder/sessionStore.ts');
    expect(store).toContain('locationsVisited');
    expect(store).toContain('shardLabel');
    expect(store).toContain('locations_visited');
  });

  it('label combobox: exact 7 presets + free-text input', () => {
    expect(LEDGER_LABEL_PRESETS).toBe(AUEC_LABEL_PRESETS);
    expect([...AUEC_LABEL_PRESETS]).toEqual([
      '合約獎勵', '購物', '販售', '船艦維護', '跑商採礦', '罰單費用', '其他',
    ]);
    const html = render(React.createElement(RecorderView, {
      state: makeState(),
    }));
    // TASK-010S4B: custom dark combobox, no native datalist.
    expect(html).toContain('label-combobox-wrap');
    expect(html).toContain('label-combobox');
    expect(html).toContain('label-combobox-toggle');
    expect(html).toContain('aria-label="展開標籤清單"');
    expect(html).toContain('autoComplete="off"');
    expect(html).not.toContain('<datalist');
    const view = read('src/renderer/mfd/RecorderView.tsx');
    expect(view).not.toContain('<datalist');
    expect(view).toContain('label-combobox-menu');
    expect(view).toContain('role="listbox"');
    expect(view).toContain('label-combobox-option');
    expect(view).toContain('role="option"');
    expect(view).toContain('AUEC_LABEL_PRESETS.map');
    expect(html).not.toContain('加油／維修');
  });

  it('collapseSimilarEvents: consecutive runs only, totals summed', () => {
    const ev = (
      id: string, title: string, label?: string, delta?: number,
    ): ActivityEvent => ({
      id, timestamp: 0, type: 'AUEC_CHANGE', title, label,
      auecDelta: delta,
    });
    const groups = collapseSimilarEvents([
      ev('1', 'aUEC 支出 -100', '購物', -100),
      ev('2', 'aUEC 支出 -50', '購物', -50),
      ev('3', 'aUEC 收入 +10', '販售', 10),
      ev('4', 'aUEC 支出 -20', '購物', -20),
    ]);
    expect(groups).toHaveLength(3);
    expect(groups[0].count).toBe(2);
    expect(groups[0].totalDelta).toBe(-150);
    expect(groups[1].count).toBe(1);
    expect(groups[2].count).toBe(1);
    expect(collapseSimilarEvents([])).toEqual([]);
  });

  it('HISTORY scrollable with expandable session rows', () => {
    const html = render(React.createElement(RecorderView, {
      state: makeState(),
    }));
    expect(html).toContain('history-scroll');
    expect(html).toContain('history-expand-btn');
    const css = read('src/renderer/styles/wolf.css');
    const block = css.slice(css.indexOf('TASK-010S4'));
    expect(block).toContain('.history-scroll');
    expect(block).toContain('max-height: 320px');
    expect(block).toContain('overflow-y: auto');
    const view = read('src/renderer/mfd/RecorderView.tsx');
    expect(view).toContain('collapseSimilarEvents');
    expect(view).toContain('×{g.count}');
    expect(view).toContain('history-group-btn');
  });
});

describe('TASK-010S4 CSS hygiene', () => {
  it('no mixed line endings in wolf.css', () => {
    const raw = readFileSync(
      new URL('../src/renderer/styles/wolf.css', import.meta.url), 'utf8',
    );
    expect(raw.includes('\r\n') && /(^|[^\r])\n/.test(raw)).toBe(false);
  });
});
