import { readFileSync } from 'node:fs';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { readWolfCss } from './helpers/readWolfCss';
import {
  AUEC_MERGE_WINDOW_MS, SessionRecorder, computeHourlyEarnings,
} from '../src/main/recorder/sessionStore';
import { WolfRuntime } from '../src/main/runtime';
import { SettingsStore } from '../src/main/settingsStore';
import { ShipDataStore } from '../src/main/shipDataStore';
import { SessionFileStore } from '../src/main/recorder/sessionStore';
import { BlackBoxRecorder } from '../src/main/blackbox';
import { ONBOARDING_STEPS } from '../src/renderer/mfd/OnboardingGuide';
import { SettingsView } from '../src/renderer/mfd/SettingsView';
import {
  AppState, TelemetrySnapshot, defaultSettings, emptySnapshot,
  mergeSettings,
} from '../src/shared/types';

// TASK-010S3: hourly pause/persistence, aUEC merge, onboarding 5 steps.

const read = (p: string) => readFileSync(
  new URL(`../${p}`, import.meta.url), 'utf8',
);

function grpcSnap(now: number, mutate?: (s: TelemetrySnapshot) => void) {
  const s = emptySnapshot(now);
  s.source = 'grpc';
  s.connected = true;
  s.gameState = 'IN_GAME';
  s.inShip = true;
  s.shipName = 'Cutlass Black';
  s.ship.shields = [100, 100, 100, 100];
  s.ship.hullPercent = 100;
  s.character.oxygenPercent = 90;
  mutate?.(s);
  return s;
}

describe('TASK-010S3 aUEC sliding-window merge', () => {
  const recWith = (events: [number, number][]) => {
    const rec = new SessionRecorder();
    rec.start(0, null, 100000);
    let bal = 100000;
    for (const [at, delta] of events) {
      bal += delta;
      rec.addEvent({
        id: `e-${at}`, timestamp: at, type: 'AUEC_CHANGE',
        title: 'x', auecDelta: delta, auecBalance: bal, label: '未分類',
      });
    }
    return rec.current!.events.filter((e) => e.type === 'AUEC_CHANGE');
  };

  it('export + same-direction within 60s merges, window resets', () => {
    expect(AUEC_MERGE_WINDOW_MS).toBe(60_000);
    const merged = recWith([[0, 1000], [50_000, 2000], [100_000, 3000]]);
    expect(merged).toHaveLength(1);
    expect(merged[0].auecDelta).toBe(6000);
    expect(merged[0].updatedAt).toBe(100_000);
    expect(merged[0].timestamp).toBe(100_000);
  });

  it('exactly 60s merges; 60s+1ms does not', () => {
    expect(recWith([[0, 100], [60_000, 100]])).toHaveLength(1);
    expect(recWith([[0, 100], [60_001, 100]])).toHaveLength(2);
  });

  it('never merges increase with decrease; negatives merge together', () => {
    expect(recWith([[0, 1000], [10_000, -500]])).toHaveLength(2);
    const neg = recWith([[0, -1000], [10_000, -500]]);
    expect(neg).toHaveLength(1);
    expect(neg[0].auecDelta).toBe(-1500);
  });

  it('never merges into labelEdited event', () => {
    const rec = new SessionRecorder();
    rec.start(0, null, 0);
    rec.addEvent({
      id: 'a', timestamp: 0, type: 'AUEC_CHANGE', title: 'x',
      auecDelta: 100, label: 'Cargo', labelEdited: true,
    });
    rec.addEvent({
      id: 'b', timestamp: 10_000, type: 'AUEC_CHANGE', title: 'x',
      auecDelta: 100, label: '未分類',
    });
    expect(rec.current!.events.filter((e) => e.type === 'AUEC_CHANGE'))
      .toHaveLength(2);
  });
});

describe('TASK-010S3 hourly active-time pause', () => {
  it('activeDurationMs accumulates only connected+ungated', () => {
    const rec = new SessionRecorder();
    rec.start(0, null, 100000);
    rec.update(grpcSnap(0, (s) => { s.walletAuec = 100000; }));
    rec.update(grpcSnap(600_000, (s) => { s.walletAuec = 100000; }));
    expect(rec.current!.activeDurationMs).toBe(600_000);
    // LOADING frame pauses; next in-game frame starts fresh interval.
    rec.update(grpcSnap(1_200_000, (s) => {
      s.gameState = 'LOADING'; s.walletAuec = 100000;
    }));
    rec.update(grpcSnap(1_800_000, (s) => { s.walletAuec = 100000; }));
    rec.update(grpcSnap(2_400_000, (s) => { s.walletAuec = 100000; }));
    expect(rec.current!.activeDurationMs).toBe(1_200_000);
    // Disconnected pauses too.
    rec.update(grpcSnap(3_000_000, (s) => {
      s.connected = false; s.walletAuec = 100000;
    }));
    rec.update(grpcSnap(3_600_000, (s) => { s.walletAuec = 100000; }));
    expect(rec.current!.activeDurationMs).toBe(1_200_000);
  });

  it('hourly settlement needs a full active hour, not wall hour', () => {
    const rec = new SessionRecorder();
    rec.start(0, null, 100000);
    rec.update(grpcSnap(0, (s) => { s.walletAuec = 100000; }));
    rec.update(grpcSnap(1_800_000, (s) => { s.walletAuec = 160000; }));
    // Wall 2h but active 30min: no settlement.
    expect(computeHourlyEarnings(rec.current!, 7_200_000)).toHaveLength(0);
    rec.update(grpcSnap(3_600_000, (s) => { s.walletAuec = 160000; }));
    const hourly = computeHourlyEarnings(rec.current!, 7_200_000);
    expect(hourly).toHaveLength(1);
    expect(hourly[0].netAuec).toBe(60000);
  });
});

describe('TASK-010S3 runtime pause/persistence/newSession', () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
  });
  const makeRuntime = (dir: string) => {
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
    return runtime;
  };
  const T0 = 1_700_000_000_000;

  it('quit pauses+flushes; restart restores activeDurationMs; newSession archives', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-task010s3-'));
    dirs.push(dir);
    const runtime = makeRuntime(dir);
    runtime.initHistoryAndSession(T0);
    runtime.onGrpcSnapshot(grpcSnap(T0, (s) => { s.walletAuec = 100000; }));
    runtime.tick(T0);
    runtime.onGrpcSnapshot(grpcSnap(T0 + 600_000, (s) => { s.walletAuec = 110000; }));
    runtime.tick(T0 + 600_000);
    expect(runtime.currentSession!.activeDurationMs).toBe(600_000);
    // LOADING pauses.
    runtime.onGrpcSnapshot(grpcSnap(T0 + 1_200_000, (s) => {
      s.gameState = 'LOADING'; s.walletAuec = 110000;
    }));
    runtime.tick(T0 + 1_200_000);
    runtime.onGrpcSnapshot(grpcSnap(T0 + 1_800_000, (s) => { s.walletAuec = 110000; }));
    runtime.tick(T0 + 1_800_000);
    expect(runtime.currentSession!.activeDurationMs).toBe(600_000);

    const sessionId = runtime.currentSession!.id;
    runtime.finishOnQuit(T0 + 1_800_000);
    expect(runtime.history).toHaveLength(0);

    const restarted = makeRuntime(dir);
    restarted.initHistoryAndSession(T0 + 7_200_000);
    expect(restarted.currentSession!.id).toBe(sessionId);
    expect(restarted.currentSession!.activeDurationMs).toBe(600_000);

    const fresh = restarted.newSession(T0 + 7_200_000);
    expect(fresh.activeDurationMs).toBe(0);
    expect(restarted.history.map((s) => s.id)).toEqual([sessionId]);
    expect(restarted.history[0].activeDurationMs).toBe(600_000);
  });

  it('IPC + preload + RecorderView button wiring', () => {
    expect(read('src/main/ipcHandlers.ts')).toContain("'recorder:newSession'");
    expect(read('src/preload/index.ts')).toContain('recorder:newSession');
    const view = read('src/renderer/mfd/RecorderView.tsx');
    expect(view).toContain("t(lang, 'recorder.newSession')");
    expect(view).toContain('newSession()');
    expect(view).toContain('activeDurationMs');
  });
});

describe('TASK-010S3 onboarding 5 steps', () => {
  it('step tab/panel mapping', () => {
    expect(ONBOARDING_STEPS.map((s) => [s.id, s.tab, s.panel ?? null])).toEqual([
      ['connection', 'settings', 'connection'],
      ['voice', 'settings', 'voice'],
      ['window', 'settings', 'window'],
      ['focus-mute', 'auto', null],
      ['edit', 'auto', null],
    ]);
  });

  it('SettingsView: 6 panels, collapsed by default, tourPanel expands', () => {
    const state = {
      settings: defaultSettings(),
      snapshot: grpcSnap(0),
      updater: {
        state: 'up-to-date', currentVersion: '0.0.0', latestVersion: null,
        notes: '', dependenciesChanged: false, message: '',
        lastCheckedAt: null, backupVersion: null,
      },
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
        available: false, actions: [], discoveredAt: null, error: null,
        lastResult: null,
      },
    } as unknown as AppState;
    const html = renderToStaticMarkup(React.createElement(SettingsView, {
      state, update: () => undefined,
    }));
    expect(html.match(/<section class="panel"/g)).toHaveLength(7);
    expect(html).not.toContain('aria-expanded="true"');
    expect(html).toContain('data-tour="panel-connection"');
    expect(html).toContain('data-tour="panel-voice"');
    expect(html).toContain('data-tour="panel-window"');
    const tour = renderToStaticMarkup(React.createElement(SettingsView, {
      state, update: () => undefined, tourPanel: 'voice' as const,
    }));
    expect(tour.match(/class="panel-toggle" aria-expanded="true"/g)).toHaveLength(1);
  });

  it('onboardingDone never resets on upgrade', () => {
    expect(mergeSettings({ onboardingDone: true }).onboardingDone).toBe(true);
    // Pre-onboarding settings file: existing install, no guide reset.
    expect(mergeSettings({ voiceVolume: 0.5 }).onboardingDone).toBe(true);
    expect(mergeSettings({}).onboardingDone).toBe(false);
    expect(mergeSettings({ onboardingDone: false }).onboardingDone).toBe(false);
    expect(mergeSettings(null).onboardingDone).toBe(false);
  });

  it('App navigates tab/panel per guide step', () => {
    const app = read('src/renderer/mfd/App.tsx');
    expect(app).toContain('onStepChange');
    expect(app).toContain('setTab(step.tab)');
    expect(app).toContain('tourPanel={guideOpen ? tourPanel : null}');
  });
});

describe('TASK-010S3 review round 1', () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  it('paused flag lifecycle + RecorderView paused/progress UI', () => {
    const rec = new SessionRecorder();
    rec.start(0, null, 100000);
    expect(rec.current!.paused).toBe(true);
    rec.update(grpcSnap(0, (s) => { s.walletAuec = 100000; }));
    expect(rec.current!.paused).toBe(false);
    rec.pauseActive();
    expect(rec.current!.paused).toBe(true);
    const view = read('src/renderer/mfd/RecorderView.tsx');
    expect(view).toContain("t(lang, 'recorder.pausedSuffix')");
    expect(view).toContain("t(lang, 'recorder.hourlyProgress'");
    expect(view).toContain('/ 60:00');
    expect(view).toContain('(cur.activeDurationMs ?? 0) % 3_600_000');
  });

  it('simulator/none snapshots never count active time', () => {
    const rec = new SessionRecorder();
    rec.start(0, null, 0);
    const sim = grpcSnap(0); sim.source = 'simulator';
    rec.update(sim);
    const sim2 = grpcSnap(600_000); sim2.source = 'simulator';
    rec.update(sim2);
    expect(rec.current!.activeDurationMs).toBe(0);
    expect(rec.current!.paused).toBe(true);
  });

  it('Hour-1 income at activeDurationMs 0 counts in net', () => {
    const rec = new SessionRecorder();
    rec.start(0, null, 100000);
    rec.update(grpcSnap(0, (s) => { s.walletAuec = 160000; }));
    rec.addActiveTime(3_600_000);
    const hourly = computeHourlyEarnings(rec.current!, 3_600_000);
    expect(hourly).toHaveLength(1);
    expect(hourly[0].startAuec).toBe(100000);
    expect(hourly[0].netAuec).toBe(60000);
  });

  it('merge updates timestamp + activeDurationMs', () => {
    const rec = new SessionRecorder();
    rec.start(0, null, 0);
    rec.addEvent({
      id: 'a', timestamp: 0, type: 'AUEC_CHANGE', title: 'x',
      auecDelta: 100, label: '未分類', activeDurationMs: 0,
    });
    rec.addEvent({
      id: 'b', timestamp: 30_000, type: 'AUEC_CHANGE', title: 'x',
      auecDelta: 200, label: '未分類', activeDurationMs: 30_000,
    });
    const ev = rec.current!.events[0];
    expect(ev.auecDelta).toBe(300);
    expect(ev.timestamp).toBe(30_000);
    expect(ev.updatedAt).toBe(30_000);
    expect(ev.activeDurationMs).toBe(30_000);
  });

  it('newSession while simulator active does not seed sim ship/wallet', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-task010s3r-'));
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
    runtime.setSimulatorScenario('ship-flight' as never);
    runtime.tick(1_700_000_000_000);
    const fresh = runtime.newSession(1_700_000_060_000);
    expect(fresh.shipName).toBeNull();
    expect(fresh.startAuec).toBeNull();
    expect(fresh.paused).toBe(true);
  });

  it('settingsStore corrupt file: backed up, onboardingDone kept true', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-settings-'));
    dirs.push(dir);
    const file = path.join(dir, 'settings.json');
    fs.writeFileSync(file, '{corrupt json', 'utf8');
    const store = new SettingsStore(file);
    expect(store.settings.onboardingDone).toBe(true);
    const backups = fs.readdirSync(dir)
      .filter((f) => f.includes('.corrupt-'));
    expect(backups).toHaveLength(1);
    expect(fs.readFileSync(path.join(dir, backups[0]), 'utf8'))
      .toBe('{corrupt json');
    // Background update does not reset onboardingDone.
    store.update({ voiceVolume: 0.5 });
    expect(store.settings.onboardingDone).toBe(true);
  });

  it('closeGuide race guard + scrollIntoView guard + css stacking', () => {
    const app = read('src/renderer/mfd/App.tsx');
    expect(app).toContain('guideAutoShownRef.current = true');
    expect(app).toContain('onboarding-active');
    const guide = read('src/renderer/mfd/OnboardingGuide.tsx');
    expect(guide).toContain('scrollIntoView?.');
    const css = readWolfCss();
    expect(css).toContain('.mfd-root.onboarding-active .content');
    expect(css).toContain('z-index: auto');
  });
});
