import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { WolfRuntime } from '../src/main/runtime';
import { SettingsStore } from '../src/main/settingsStore';
import { ShipDataStore } from '../src/main/shipDataStore';
import { SessionFileStore } from '../src/main/recorder/sessionStore';
import { BlackBoxRecorder } from '../src/main/blackbox';
import { KeyBindingsStore } from '../src/main/keyBindings';
import {
  FlightSession, TelemetrySnapshot, WebsiteImportSummary, emptySnapshot,
} from '../src/shared/types';
import { CockpitButtonId, CockpitKeyBinding, KeySendMode, KeySendResult } from '../src/shared/keyBindings';

const T0 = 1_700_000_000_000;
const dirs: string[] = [];

afterEach(() => {
  while (dirs.length) {
    fs.rmSync(dirs.pop()!, { recursive: true, force: true });
  }
});

interface Harness {
  dir: string;
  runtime: WolfRuntime;
  settingsStore: SettingsStore;
  fileStore: SessionFileStore;
  blackbox: BlackBoxRecorder;
  sendKey: ReturnType<typeof vi.fn>;
  broadcasts: boolean[];
}

function makeRuntime(seed?: (h: Omit<Harness, 'runtime'>) => void): Harness {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-runtime-'));
  dirs.push(dir);
  const settingsStore = new SettingsStore(path.join(dir, 'settings.json'));
  const shipDataStore = new ShipDataStore(path.join(dir, 'ship-data.json'));
  const fileStore = new SessionFileStore(path.join(dir, 'sessions'));
  const blackbox = new BlackBoxRecorder(path.join(dir, 'blackbox'));
  blackbox.loadExisting();
  const sendKey = vi.fn(async (
    button: CockpitButtonId, _binding: CockpitKeyBinding, mode: KeySendMode,
  ): Promise<KeySendResult> => ({ ok: true, message: 'sent (fake)', mode, button, at: T0 }));
  const broadcasts: boolean[] = [];
  const partial = { dir, settingsStore, fileStore, blackbox, sendKey, broadcasts };
  seed?.(partial);
  const runtime = new WolfRuntime({
    userDataDir: dir,
    customAudioDir: path.join(dir, 'custom-audio'),
    settingsStore,
    shipDataStore,
    fileStore,
    blackbox,
    keyBindingsStore: new KeyBindingsStore(),
    sendKey,
    onBroadcast: (force) => { broadcasts.push(force); },
  });
  runtime.initHistoryAndSession(T0);
  return { ...partial, runtime };
}

function grpcSnap(now: number, patch?: (snap: TelemetrySnapshot) => void): TelemetrySnapshot {
  const snap = emptySnapshot(now);
  snap.source = 'grpc';
  snap.connected = true;
  snap.hz = 19;
  snap.inShip = true;
  snap.shipName = 'Cutlass Black';
  snap.walletAuec = 100_000;
  patch?.(snap);
  return snap;
}

describe('WolfRuntime', () => {
  it('1. gRPC fresh (<3000ms) 優先、stale (>=3000ms) fallback Simulator、Simulator off 空 snapshot', () => {
    const { runtime } = makeRuntime();
    runtime.setSimulatorScenario('ship_cruise');
    runtime.onGrpcSnapshot(grpcSnap(T0));

    expect(runtime.tick(T0 + 2999).source).toBe('grpc');
    expect(runtime.tick(T0 + 3000).source).toBe('simulator');

    runtime.setSimulatorScenario(null);
    const empty = runtime.tick(T0 + 3000);
    expect(empty.source).toBe('none');
    expect(empty.connected).toBe(false);
    expect(empty.shipName).toBeNull();
    expect(empty.walletAuec).toBeNull();
  });

  it('2. Simulator isolation：sim snapshot 不寫 SessionRecorder/BlackBox；test-* 與 sim activity 不觸發 BlackBox', () => {
    const { runtime, blackbox } = makeRuntime();
    runtime.setSimulatorScenario('ship_cruise');
    const sim = runtime.tick(T0);
    expect(sim.source).toBe('simulator');
    // 模擬 aUEC/船名/極速不得混入實測 session。
    expect(runtime.currentSession?.startAuec).toBeNull();
    expect(runtime.currentSession?.shipName).toBeNull();
    expect(runtime.currentSession?.maxSpeedMps).toBe(0);
    expect(runtime.currentSession?.events).toEqual([]);
    expect(blackbox.count).toBe(0);
    expect(blackbox.capturing).toBe(false);

    // 模擬載具摧毀事件不觸發黑盒子擷取。
    runtime.triggerSimulatorEvent('vehicle-destroy', T0 + 1000);
    expect(blackbox.count).toBe(0);
    expect(blackbox.capturing).toBe(false);

    // test-* CRITICAL 警報（實機來源下）不觸發黑盒子擷取。
    runtime.setSimulatorScenario(null);
    runtime.onGrpcSnapshot(grpcSnap(T0 + 2000));
    runtime.tick(T0 + 2000);
    runtime.pushAlert({
      id: `test-${T0 + 2000}`, key: 'pull_up', level: 'CRITICAL',
      titleEn: 'PULL UP (TEST)', titleZh: 'GPWS 拉起（測試）',
      detail: 'overlay test', value: null, timestamp: T0 + 2000,
    });
    expect(blackbox.count).toBe(0);
    expect(blackbox.capturing).toBe(false);
  });

  it('3. tick 填 estimates，並合併 detectedShipName / logShard（shardSource gamelog）', () => {
    const { runtime } = makeRuntime();
    runtime.onDetectedShipName('Cutlass Black');
    runtime.onLogShard({ shardId: 'shard-090', shardName: 'pub_test_090' });

    let snap: TelemetrySnapshot | null = null;
    for (let i = 0; i < 3; i++) {
      const now = T0 + i * 3000;
      runtime.onGrpcSnapshot(grpcSnap(now, (s) => {
        s.shipName = null;
        s.ship.radarAltitudeM = 500;
        s.ship.verticalSpeedMps = -20;
        s.ship.speedMps = 100;
        s.ship.shields = [80, 85];
        s.ship.hullPercent = 100;
        s.ship.h2FuelPercent = 50 - i;
        s.character.oxygenPercent = 90 - i;
      }));
      snap = runtime.tick(now);
    }

    expect(snap!.shipName).toBe('Cutlass Black');
    expect(snap!.shardId).toBe('shard-090');
    expect(snap!.shardName).toBe('pub_test_090');
    expect(snap!.shardSource).toBe('gamelog');
    expect(snap!.estimates.touchdownSec).toBe(25);
    expect(snap!.estimates.brakingMarginSec).not.toBeNull();
    expect(snap!.estimates.horizontalBrakingDistM).not.toBeNull();
    expect(snap!.estimates.brakingShipName).toBe('Cutlass Black');
    expect(snap!.estimates.brakingShipSource).toBe('dataset');
    expect(snap!.estimates.oxygenMinutes).not.toBeNull();
    expect(snap!.estimates.oxygenMinutes!).toBeGreaterThan(0);
    expect(snap!.estimates.fuelMinutes).not.toBeNull();
    expect(runtime.lastSnapshot).toBe(snap);
  });

  it('4. MISSION_ACCEPTED 匹配 contractBlueprintDrops → INFO blueprint_drop_reminder + blueprintReminder', () => {
    const { runtime } = makeRuntime();
    const summary: WebsiteImportSummary = {
      blueprintsObtained: 1, blueprintsTotal: 2, trackedItems: null,
      contractsAccepted: null, contractsCompleted: null, contractsFailed: null,
      estimatedIncomeAuec: null, playtimeHours: null,
      blueprintNames: [], trackedItemNames: [],
      contractBlueprintDrops: [{
        contract: 'Test Contract',
        blueprints: [
          { name: 'Blueprint A', found: false },
          { name: 'Blueprint B', found: true },
        ],
      }],
      updatedAt: T0,
    };
    runtime.setWebsiteImport(summary);
    runtime.onActivity({
      id: 'accept-1', timestamp: T0 + 1000, type: 'MISSION_ACCEPTED',
      title: '接取合約', missionName: 'test contract',
    });

    const alerts = runtime.drainPendingAlerts();
    const reminder = alerts.find((a) => a.key === 'blueprint_drop_reminder');
    expect(reminder).toBeDefined();
    expect(reminder!.level).toBe('INFO');
    expect(reminder!.value).toBe(1);
    expect(runtime.blueprintReminder).toEqual({
      contract: 'Test Contract', missingCount: 1,
      missingNames: ['Blueprint A'], at: T0 + 1000,
    });
    expect(runtime.buildState([], T0 + 1000).blueprintReminder?.missingCount).toBe(1);
  });

  it('5. pressCockpitButton：未啟用 / Simulator / unknown 拒絕；busy/cooldown 無 queue；grpc valid 只送一次', async () => {
    const { runtime, settingsStore, sendKey } = makeRuntime();

    // keySendEnabled false（唯讀預設）拒絕。
    const disabled = await runtime.pressCockpitButton('gear', T0);
    expect(disabled.ok).toBe(false);
    expect(sendKey).not.toHaveBeenCalled();

    settingsStore.update({ keySendEnabled: true });

    // Simulator source 拒絕。
    runtime.setSimulatorScenario('ship_cruise');
    runtime.tick(T0);
    const sim = await runtime.pressCockpitButton('gear', T0);
    expect(sim.ok).toBe(false);
    expect(sendKey).not.toHaveBeenCalled();

    // unknown button 拒絕。
    const unknown = await runtime.pressCockpitButton('nope', T0);
    expect(unknown.ok).toBe(false);
    expect(unknown.button).toBe('unknown');
    expect(sendKey).not.toHaveBeenCalled();

    // grpc valid：只呼叫 sendKey 一次。
    runtime.setSimulatorScenario(null);
    runtime.onGrpcSnapshot(grpcSnap(T0 + 1000));
    runtime.tick(T0 + 1000);
    const ok = await runtime.pressCockpitButton('gear', T0 + 1000);
    expect(ok.ok).toBe(true);
    expect(sendKey).toHaveBeenCalledTimes(1);
    expect(sendKey.mock.calls[0][0]).toBe('gear');
    expect(runtime.lastKeySend?.ok).toBe(true);

    // cooldown 內拒絕、不排隊。
    const cooling = await runtime.pressCockpitButton('gear', T0 + 1100);
    expect(cooling.ok).toBe(false);
    expect(sendKey).toHaveBeenCalledTimes(1);

    // busy（上一鍵未完成）拒絕、不排隊；完成後不再補送。
    let release!: (r: KeySendResult) => void;
    sendKey.mockImplementationOnce((button: CockpitButtonId, _b: CockpitKeyBinding, mode: KeySendMode) =>
      new Promise<KeySendResult>((resolve) => { release = resolve; })
        .then(() => ({ ok: true, message: 'sent (fake)', mode, button, at: T0 + 2000 })));
    const pending = runtime.pressCockpitButton('gear', T0 + 2000);
    const busy = await runtime.pressCockpitButton('vtol', T0 + 2100);
    expect(busy.ok).toBe(false);
    expect(sendKey).toHaveBeenCalledTimes(2);
    release({ ok: true, message: 'sent (fake)', mode: 'postmessage', button: 'gear', at: T0 + 2000 });
    await expect(pending).resolves.toMatchObject({ ok: true });
    expect(sendKey).toHaveBeenCalledTimes(2);
  });

  it('6. updateEventLabel current + historical；finishOnQuit 持久化 finished session 並清 unfinished current file', () => {
    const historical: FlightSession = {
      id: 'hist-1', startedAt: T0 - 7_200_000, endedAt: T0 - 3_600_000,
      shipName: null, startAuec: 1000, endAuec: 2000, netAuec: 1000,
      auecPerHour: null, hourlyEarnings: [], maxSpeedMps: 0, maxG: 0,
      alertCount: 0, runs: [],
      events: [{
        id: 'hist-ev-1', timestamp: T0 - 5_000_000, type: 'AUEC_CHANGE',
        title: 'aUEC 收入', auecDelta: 1000, label: '未分類',
      }],
    };
    const { dir, runtime, fileStore } = makeRuntime((h) => {
      h.fileStore.saveHistory([historical]);
    });
    expect(runtime.history.map((s) => s.id)).toEqual(['hist-1']);

    // current session 事件標籤。
    runtime.onActivity({
      id: 'cur-ev-1', timestamp: T0 + 1000, type: 'AUEC_CHANGE',
      title: 'aUEC 收入', auecDelta: 500, label: '未分類',
    });
    const currentId = runtime.currentSession!.id;
    expect(runtime.updateEventLabel(currentId, 'cur-ev-1', '  Cargo  ')).toBe(true);
    const curEv = runtime.currentSession!.events.find((e) => e.id === 'cur-ev-1')!;
    expect(curEv.label).toBe('Cargo');
    expect(curEv.labelEdited).toBe(true);
    const currentFile = path.join(dir, 'sessions', 'current-session.json');
    expect(fs.existsSync(currentFile)).toBe(true);
    expect(fs.readFileSync(currentFile, 'utf8')).toContain('Cargo');

    // historical session 事件標籤並持久化。
    expect(runtime.updateEventLabel('hist-1', 'hist-ev-1', 'Salvage')).toBe(true);
    const histEv = runtime.history[0].events.find((e) => e.id === 'hist-ev-1')!;
    expect(histEv.label).toBe('Salvage');
    expect(histEv.labelEdited).toBe(true);
    expect(fileStore.loadHistory()[0].events[0].label).toBe('Salvage');

    // finishOnQuit：finished session 入歷史持久化，unfinished current file 清除。
    const done = runtime.finishOnQuit(T0 + 60_000);
    expect(done?.id).toBe(currentId);
    expect(done?.endedAt).toBe(T0 + 60_000);
    expect(runtime.currentSession).toBeNull();
    expect(runtime.history.map((s) => s.id)).toEqual([currentId, 'hist-1']);
    const persisted = fileStore.loadHistory();
    expect(persisted.map((s) => s.id)).toEqual([currentId, 'hist-1']);
    expect(persisted[0].endedAt).toBe(T0 + 60_000);
    expect(fs.existsSync(currentFile)).toBe(false);
  });

  it('7. setWebsiteImport 持久化 website-import.json，新 instance loadWebsiteImport 還原', () => {
    const { runtime, dir } = makeRuntime();
    const summary: WebsiteImportSummary = {
      blueprintsObtained: 1, blueprintsTotal: 2, trackedItems: 3,
      contractsAccepted: 4, contractsCompleted: 5, contractsFailed: 0,
      estimatedIncomeAuec: 12345, playtimeHours: 6.5,
      blueprintNames: ['Blueprint A'], trackedItemNames: ['Item A'],
      contractBlueprintDrops: [{
        contract: 'Test Contract',
        blueprints: [{ name: 'Blueprint A', found: false }],
      }],
      updatedAt: T0,
    };
    runtime.setWebsiteImport(summary);

    const file = path.join(dir, 'website-import.json');
    expect(fs.existsSync(file)).toBe(true);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(summary);

    const fresh = new WolfRuntime({
      userDataDir: dir,
      customAudioDir: path.join(dir, 'custom-audio'),
      settingsStore: new SettingsStore(path.join(dir, 'settings.json')),
      shipDataStore: new ShipDataStore(path.join(dir, 'ship-data.json')),
      fileStore: new SessionFileStore(path.join(dir, 'sessions')),
      blackbox: new BlackBoxRecorder(path.join(dir, 'blackbox')),
      keyBindingsStore: new KeyBindingsStore(),
    });
    expect(fresh.loadWebsiteImport()).toEqual(summary);
    expect(fresh.websiteImport?.updatedAt).toBe(T0);
  });
});
