import { readFileSync } from 'node:fs';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HEAVY_STATE_KEYS, buildSlimOverlayState, mergeHeavyFields,
  stripUnchangedHeavyFields,
} from '../src/shared/statePayload';
import {
  AppState, FlightSession, defaultSettings, emptySnapshot,
} from '../src/shared/types';
import { WolfRuntime } from '../src/main/runtime';
import { SettingsStore } from '../src/main/settingsStore';
import { ShipDataStore } from '../src/main/shipDataStore';
import {
  MAX_HISTORY_SESSIONS, SessionFileStore,
} from '../src/main/recorder/sessionStore';
import {
  GameLogWatcher, MAX_POLL_CHUNK_BYTES, MAX_REMAINDER_BYTES,
} from '../src/main/telemetry/gameLogWatcher';

// TASK-013 electron-ram-optimization: delta/slim IPC payloads, gated
// foreground monitor, idle renderer work, backend memory caps.

const read = (p: string) => readFileSync(
  new URL(`../${p}`, import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');

const dirs: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  while (dirs.length) {
    fs.rmSync(dirs.pop()!, { recursive: true, force: true });
  }
});

function tmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-task013-'));
  dirs.push(dir);
  return dir;
}

function makeFullState(): AppState {
  const session = { id: 's1' } as unknown as FlightSession;
  return {
    shipData: {
      patch: '5.0', fetchedAt: '2026-12-24', sources: ['test'],
      shipCount: 2, withDecelCount: 1,
      shipNames: ['Cutlass Black', 'RAFT'], latestPatch: '5.0',
      updateState: 'up-to-date', message: 'ok',
    },
    snapshot: emptySnapshot(1000),
    settings: defaultSettings(),
    connection: {
      grpcState: 'connected', grpcMessage: '', gameLogState: 'watching',
      gameLogPath: '', gameLogMessage: '', customAudioDir: '',
      userDataDir: '',
    },
    recentAlerts: [{
      id: 'a1', key: 'shields_critical', level: 'CRITICAL',
      titleEn: 'x', titleZh: 'x', detail: '', value: null, timestamp: 1,
    }],
    newAlerts: [{
      id: 'a2', key: 'shields_critical', level: 'CRITICAL',
      titleEn: 'y', titleZh: 'y', detail: '', value: null, timestamp: 2,
    }],
    currentSession: session,
    sessions: [session],
    activeRun: { id: 'r1' } as unknown as AppState['activeRun'],
    bridge: {
      enabled: false, running: false, port: 2943,
      apiBase: 'http://127.0.0.1:2943', lastRequestAt: null,
      lastImportAt: null, message: '',
    },
    websiteImport: {
      blueprintsObtained: 1, blueprintsTotal: 2, trackedItems: null,
      contractsAccepted: null, contractsCompleted: null,
      contractsFailed: null, estimatedIncomeAuec: null,
      playtimeHours: null, blueprintNames: ['bp'],
      trackedItemNames: [], contractBlueprintDrops: [], updatedAt: 3,
    },
    localization: {
      state: 'not-found', lang: null, mappedContracts: 0, message: '',
    },
    topContract: null,
    topPlaystyle: null,
    blackboxSummary: {
      count: 5, latest: { id: 'bb1' } as never, capturing: true,
    },
    blueprintReminder: null,
    updater: {
      state: 'idle', currentVersion: '0.2.0', latestVersion: null,
      notes: '', dependenciesChanged: false, message: '',
      lastCheckedAt: null, backupVersion: null,
    },
    actionsState: {
      available: true,
      actions: [{ actionName: 'v_power_toggle' } as never],
      discoveredAt: 4, error: null, lastResult: null,
    },
    gameForeground: true,
    overlayEditMode: true,
  };
}

describe('TASK-013 buildSlimOverlayState', () => {
  it('zeroes heavy fields, preserves overlay-read fields, no mutation', () => {
    const full = makeFullState();
    const slim = buildSlimOverlayState(full);
    expect(slim.sessions).toEqual([]);
    expect(slim.currentSession).toBeNull();
    expect(slim.activeRun).toBeNull();
    expect(slim.shipData.shipNames).toEqual([]);
    expect(slim.shipData.patch).toBe('5.0');
    expect(slim.actionsState.actions).toEqual([]);
    expect(slim.actionsState.available).toBe(true);
    expect(slim.recentAlerts).toEqual([]);
    expect(slim.websiteImport).toBeNull();
    expect(slim.blackboxSummary).toEqual({ count: 0, latest: null });
    // Preserved (same references where applicable).
    expect(slim.overlayEditMode).toBe(true);
    expect(slim.gameForeground).toBe(true);
    expect(slim.settings).toBe(full.settings);
    expect(slim.newAlerts).toBe(full.newAlerts);
    expect(slim.snapshot).toBe(full.snapshot);
    expect(slim.connection).toBe(full.connection);
    // Original untouched.
    expect(full.sessions).toHaveLength(1);
    expect(full.shipData.shipNames).toHaveLength(2);
    expect(full.actionsState.actions).toHaveLength(1);
    expect(full.websiteImport).not.toBeNull();
  });
});

describe('TASK-013 strip/merge heavy fields round-trip', () => {
  it('first includes all, unchanged omits all, replaced includes one', () => {
    const full = makeFullState();

    const first = stripUnchangedHeavyFields(full, {});
    expect(first.omitted).toEqual([]);
    for (const key of HEAVY_STATE_KEYS) {
      expect(first.payload[key]).toBe(full[key]);
    }
    const merged1 = mergeHeavyFields(first.payload, {});
    expect(merged1.state.sessions).toBe(full.sessions);
    expect(merged1.state.shipData).toBe(full.shipData);

    const second = stripUnchangedHeavyFields(full, first.nextCache);
    expect(second.omitted).toEqual([...HEAVY_STATE_KEYS]);
    for (const key of HEAVY_STATE_KEYS) {
      expect(key in second.payload).toBe(false);
    }
    // Non-heavy fields still flow every tick.
    expect(second.payload.snapshot).toBe(full.snapshot);
    expect(second.payload.newAlerts).toBe(full.newAlerts);
    const merged2 = mergeHeavyFields(second.payload, merged1.nextCache);
    expect(merged2.state.sessions).toBe(full.sessions);
    expect(merged2.state.shipData).toBe(full.shipData);
    expect(merged2.state.actionsState).toBe(full.actionsState);
    expect(merged2.state.websiteImport).toBe(full.websiteImport);

    const replaced: AppState = { ...full, sessions: [] };
    const third = stripUnchangedHeavyFields(replaced, second.nextCache);
    expect(third.omitted).toEqual(['shipData', 'actionsState', 'websiteImport']);
    expect(third.payload.sessions).toBe(replaced.sessions);
    const merged3 = mergeHeavyFields(third.payload, merged2.nextCache);
    expect(merged3.state.sessions).toBe(replaced.sessions);
    expect(merged3.state.shipData).toBe(full.shipData);

    // Inputs not mutated.
    expect(full.sessions).toHaveLength(1);
    expect(first.nextCache.sessions).toBe(full.sessions);
  });
});

describe('TASK-013 runtime stable heavy references', () => {
  it('buildState() twice: identical sessions/shipData/actions/website', () => {
    const dir = tmpDir();
    const runtime = new WolfRuntime({
      userDataDir: dir,
      settingsStore: new SettingsStore(path.join(dir, 'settings.json')),
      shipDataStore: new ShipDataStore(path.join(dir, 'ship-data.json')),
      fileStore: new SessionFileStore(path.join(dir, 'sessions')),
    });
    runtime.initHistoryAndSession(1_700_000_000_000);
    const a = runtime.buildState([], 1_700_000_000_000);
    const b = runtime.buildState([], 1_700_000_001_000);
    expect(b.sessions).toBe(a.sessions);
    expect(b.shipData).toBe(a.shipData);
    expect(b.shipData.shipNames).toBe(a.shipData.shipNames);
    expect(b.actionsState).toBe(a.actionsState);
    expect(b.websiteImport).toBe(a.websiteImport);
    // Delta strip on the second state omits every heavy field.
    const first = stripUnchangedHeavyFields(a, {});
    const second = stripUnchangedHeavyFields(b, first.nextCache);
    expect(second.omitted).toEqual([...HEAVY_STATE_KEYS]);
  });
});

describe('TASK-013 GameLogWatcher caps', () => {
  function writeLog(): string {
    const file = path.join(tmpDir(), 'Game.log');
    fs.writeFileSync(file, '[Notice] boot\n');
    return file;
  }

  it('poll reads at most MAX_POLL_CHUNK_BYTES, later lines not skipped', () => {
    vi.useFakeTimers();
    const file = writeLog();
    const events: string[] = [];
    const watcher = new GameLogWatcher((e) => events.push(e.type));
    expect(watcher.start(file)).toBe(true);
    const filler = `${'f'.repeat(1023)}\n`;
    fs.appendFileSync(
      file,
      filler.repeat(1100) + '<Actor Death> marker\n', // > 1 MB appended
    );
    vi.advanceTimersByTime(1600); // one poll: bounded 1 MB chunk
    expect(events).toEqual([]);
    vi.advanceTimersByTime(1600); // next poll consumes the rest
    watcher.stop();
    expect(events).toEqual(['DEATH']);
    expect(MAX_POLL_CHUNK_BYTES).toBe(1024 * 1024);
  });

  it('newline-free remainder capped at MAX_REMAINDER_BYTES', () => {
    vi.useFakeTimers();
    const file = writeLog();
    const watcher = new GameLogWatcher(() => undefined);
    expect(watcher.start(file)).toBe(true);
    fs.appendFileSync(file, 'y'.repeat(MAX_REMAINDER_BYTES * 4));
    vi.advanceTimersByTime(1600);
    watcher.stop();
    const remainder = (watcher as unknown as { remainder: string }).remainder;
    expect(remainder.length).toBeLessThanOrEqual(MAX_REMAINDER_BYTES);
    expect(MAX_REMAINDER_BYTES).toBe(64 * 1024);
  });
});

describe('TASK-013 SessionFileStore history cap', () => {
  it('loadHistory returns at most MAX_HISTORY_SESSIONS of 250 stored', () => {
    const store = new SessionFileStore(path.join(tmpDir(), 'sessions'));
    const sessions = Array.from({ length: 250 }, (_, i) => ({
      id: `s${i}`, startedAt: i, endedAt: i + 1, shipName: null,
      startAuec: null, endAuec: null, netAuec: null, auecPerHour: null,
      hourlyEarnings: [], maxSpeedMps: 0, maxG: 0, alertCount: 0,
      events: [], runs: [],
    })) as unknown as FlightSession[];
    store.saveHistory(sessions);
    const loaded = store.loadHistory();
    expect(MAX_HISTORY_SESSIONS).toBe(200);
    expect(loaded).toHaveLength(200);
    expect(loaded[0].id).toBe('s0');
    expect(loaded[199].id).toBe('s199');
  });
});

describe('TASK-013 source contracts', () => {
  it('windows.ts: spellcheck false on both windows', () => {
    const src = read('src/main/windows.ts');
    expect(src.match(/spellcheck: false/g)).toHaveLength(2);
    expect(src).toContain('thickFrame: false');
    expect(src).toContain('focusable: false');
  });

  it('index.ts: disk cache, gated monitor, slim/delta broadcast', () => {
    const src = read('src/main/index.ts');
    expect(src).toContain(
      "app.commandLine.appendSwitch('disk-cache-size', '10485760')",
    );
    // Cache switch is set before app.whenReady().
    expect(src.indexOf('disk-cache-size'))
      .toBeLessThan(src.indexOf('app.whenReady()'));
    expect(src).toContain('function syncForegroundMonitor()');
    expect(src).toContain("snap?.source === 'grpc' && snap.connected");
    expect(src).toContain('foregroundMonitor?.start()');
    expect(src).toContain('foregroundMonitor?.stop()');
    // No unconditional startup start of the PowerShell monitor.
    expect(src).not.toContain('\n  foregroundMonitor.start();');
    expect(src).toContain('buildSlimOverlayState(state)');
    expect(src).toContain('stripUnchangedHeavyFields(');
    expect(src).toContain('lastOverlaySentVisible');
    expect(src).toContain('state.newAlerts.length > 0');
    expect(src).toContain("windows.mfd.on('show'");
    expect(src).toContain("windows.mfd.on('restore'");
    expect(src).toContain('now - lastMfdFullHeavyAt >= 5000');
    expect(src).toContain("webContents.on('did-finish-load'");
    // TASK-010R/012A invariants preserved.
    expect(src).toContain('new ForegroundWindowMonitor');
    expect(src).toContain('gameForeground: foregroundMonitor?.isForeground()');
    expect(src).toContain('function syncOverlayVisibility()');
    expect(src).toContain('windows?.setOverlayVisible(visible)');
  });

  it('preload reconstructs full state via mergeHeavyFields and stays sandbox-safe (only electron runtime import)', () => {
    const src = read('src/preload/index.ts');
    expect(src).toContain('mergeHeavyFields(raw, heavyStateCache)');
    expect(src).toContain('heavyStateCache = merged.nextCache');
    // Electron sandbox:true preload cannot require() relative modules.
    // Every runtime import (non `import type`) must be `'electron'`.
    const runtimeImports = [...src.matchAll(/^\s*import\s+(?!type\b)[\s\S]*?\sfrom\s+['"]([^'"]+)['"]/gm)]
      .map((m) => m[1]);
    expect(runtimeImports).toEqual(['electron']);
  });

  it('RecorderView gates 1 Hz timer on activeRun', () => {
    const src = read('src/renderer/mfd/RecorderView.tsx');
    expect(src).toContain('const hasActiveRun = Boolean(state.activeRun);');
    expect(src).toContain('if (!hasActiveRun) return undefined;');
    expect(src).toContain('}, [hasActiveRun]);');
  });

  it('SuitHudView pauses EcgCanvas RAF only when document hidden', () => {
    const src = read('src/renderer/mfd/SuitHudView.tsx');
    // TASK-016: visibility-only pause; bpm null/0 keeps sweeping the
    // flatline instead of freezing on a static frame.
    expect(src).toContain('shouldRunEcgSweep(document.hidden)');
    expect(src).toContain("document.addEventListener('visibilitychange'");
    expect(src).toContain("document.removeEventListener('visibilitychange'");
    expect(src).toContain('cancelAnimationFrame(raf)');
    expect(src).not.toContain('bpmRef.current === null || bpmRef.current <= 0');
    expect(src).not.toContain('staticFrame');
  });
});
