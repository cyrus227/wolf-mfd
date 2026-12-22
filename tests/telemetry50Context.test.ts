import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OFF_CUES, GameDebugTelemetry, SIMULATOR_SCENARIOS, TelemetrySnapshot,
  VOICE_CUES, defaultSettings, emptySnapshot, isServerDegraded,
} from '../src/shared/types';
import {
  TrackedContractCache, mapGrpcMessage,
} from '../src/main/telemetry/grpcClient';
import { mergeLogLocationFallback } from '../src/main/runtime';
import { AlertEngine } from '../src/main/engine/alertEngine';
import {
  SessionRecorder, sessionsToCsv, sessionsToJson,
} from '../src/main/recorder/sessionStore';
import { BlackBoxRecorder, sampleFromSnapshot } from '../src/main/blackbox';
import { formatDebugLog } from '../src/main/debugLog';
import { buildBridgeState } from '../src/main/bridge';
import { Simulator, simGameDebug, simTrackedContract } from '../src/shared/simulator';
import { SettingsView } from '../src/renderer/mfd/SettingsView';

const SECRET = 'SecretPilotHandle99';

function debugInfo(over: Partial<GameDebugTelemetry> = {}): GameDebugTelemetry {
  return {
    fps: null, frameTimeMs: null, mainThreadMs: null, renderThreadMs: null,
    gpuMs: null, vramUsedMb: null, vramBudgetMb: null, networkPingMs: null,
    networkPacketLossPercent: null, networkBpsIn: null, networkBpsOut: null,
    serverFps: null, serverMinFrameTimeMs: null, serverMaxFrameTimeMs: null,
    serverHitchCount: null, universeTimeUnixMs: null, ...over,
  };
}

function snapAt(now: number, mutate?: (s: TelemetrySnapshot) => void): TelemetrySnapshot {
  const s = emptySnapshot(now);
  s.source = 'grpc';
  s.connected = true;
  s.inShip = false;
  mutate?.(s);
  return s;
}

const keysOf = (engine: AlertEngine, s: TelemetrySnapshot, now: number) =>
  engine.evaluate(s, defaultSettings(), now).map((a) => a.key);

describe('actor.state.location mapping + runtime fallback', () => {
  it('hierarchy/jurisdiction/armistice，location 為最內層', () => {
    const snap = mapGrpcMessage({
      actor: {
        state: {
          location: {
            hierarchy: [
              { id: 'stanton', display_name: 'Stanton' },
              { id: 'crusader', display_name: '' },
              { id: '', display_name: '' },
              { id: 'daymar', display_name: 'Daymar' },
            ],
            jurisdiction: { id: 'uee', display_name: 'UEE' },
            armistice_zone: true,
          },
          crime_stat: 0,
        },
      },
    }, 1000);
    expect(snap.locationInfo).toEqual({
      hierarchy: ['Stanton', 'crusader', 'Daymar'], jurisdiction: 'UEE', armisticeZone: true,
    });
    expect(snap.location).toBe('Daymar');
    expect(snap.zoneStatus.armistice).toBe(true);
  });

  it('location 缺席 -> locationInfo null；runtime 以 Game.log 補 null，不覆寫 native', () => {
    const absent = mapGrpcMessage({ actor: { state: {} } }, 1000);
    expect(absent.locationInfo).toBeNull();
    expect(absent.location).toBeNull();
    expect(absent.zoneStatus.armistice).toBeNull();
    mergeLogLocationFallback(absent, 'Orison', { armistice: true, monitored: true });
    expect(absent.location).toBe('Orison');
    expect(absent.zoneStatus).toEqual({ armistice: true, monitored: true });

    const native = mapGrpcMessage({
      actor: {
        state: {
          location: {
            hierarchy: [{ id: 'grim', display_name: 'Grim HEX' }],
            armistice_zone: false,
          },
        },
      },
    }, 1000);
    mergeLogLocationFallback(native, 'Orison', { armistice: true, monitored: true });
    expect(native.location).toBe('Grim HEX');
    expect(native.zoneStatus.armistice).toBe(false); // native 優先，不被 log 覆寫
    expect(native.zoneStatus.monitored).toBe(true); // monitored 仍由 log 補
    expect(native.locationInfo?.jurisdiction).toBeNull();
  });
});

describe('TrackedContractCache delta lifecycle', () => {
  it('rev1+details -> rev1 無 details -> rev2 無 details -> rev2+details -> 缺席清除 -> reset', () => {
    const cache = new TrackedContractCache();
    const frame = (tc: unknown) => mapGrpcMessage(
      { actor: { state: { tracked_contract: tc } } }, 1000, 0, cache,
    ).trackedContract;

    const first = frame({
      revision: 1,
      details: {
        contract_id: 'c1', title: 'Bounty', giver_name: 'Giver',
        current_objective: { text: 'Eliminate target' },
        objectives_completed: 1, objectives_total: 3, ends_at_unix_ms: 999000,
      },
    });
    expect(first).toEqual({
      revision: 1, contractId: 'c1', title: 'Bounty', giverName: 'Giver',
      currentObjective: 'Eliminate target', objectivesCompleted: 1,
      objectivesTotal: 3, endsAtUnixMs: 999000,
    });
    expect(frame({ revision: 1 })).toEqual(first);
    expect(frame({ revision: 2 })).toEqual({ ...first, revision: 2 });
    const updated = frame({
      revision: 2,
      details: {
        contract_id: 'c1', title: 'Bounty II',
        objectives_completed: 2, objectives_total: 3,
      },
    });
    expect(updated?.title).toBe('Bounty II');
    expect(updated?.giverName).toBeNull();
    expect(updated?.currentObjective).toBeNull();
    expect(updated?.endsAtUnixMs).toBeNull();
    // tracked_contract 缺席：清快取
    expect(mapGrpcMessage({ actor: { state: {} } }, 1000, 0, cache).trackedContract).toBeNull();
    expect(frame({ revision: 3 })).toBeNull(); // 快取已清，無 details 不編造
    // reset（重連/斷線）
    frame({ revision: 1, details: { contract_id: 'c2', title: 'Cargo' } });
    cache.reset();
    expect(frame({ revision: 1 })).toBeNull();
  });
});

describe('crime_stat mapping + crimestat_gained', () => {
  it('0 保留、actor.state 缺席 null', () => {
    expect(mapGrpcMessage({ actor: { state: { crime_stat: 0 } } }, 0).crimeStat).toBe(0);
    expect(mapGrpcMessage({ actor: { state: { crime_stat: 3 } } }, 0).crimeStat).toBe(3);
    expect(mapGrpcMessage({}, 0).crimeStat).toBeNull();
    expect(mapGrpcMessage({ actor: {} }, 0).crimeStat).toBeNull();
  });

  it('嚴格上升才觸發；開機首幀與 gated 靜默同步', () => {
    const engine = new AlertEngine();
    expect(keysOf(engine, snapAt(0, (s) => { s.crimeStat = 2; }), 0))
      .not.toContain('crimestat_gained'); // 開機已 CS2 不播
    expect(keysOf(engine, snapAt(1000, (s) => { s.crimeStat = 2; }), 1000))
      .not.toContain('crimestat_gained');
    expect(keysOf(engine, snapAt(2000, (s) => { s.crimeStat = 3; }), 2000))
      .toContain('crimestat_gained');
    expect(keysOf(engine, snapAt(3000, (s) => { s.crimeStat = 1; }), 3000))
      .not.toContain('crimestat_gained'); // 下降不播
    expect(keysOf(engine, snapAt(4000, (s) => { s.crimeStat = 1; }), 4000))
      .not.toContain('crimestat_gained');

    const gated = new AlertEngine();
    keysOf(gated, snapAt(0, (s) => { s.crimeStat = 0; }), 0);
    const gatedSnap = snapAt(1000, (s) => { s.crimeStat = 2; s.gameState = 'FRONT_END'; });
    expect(keysOf(gated, gatedSnap, 1000)).toEqual([]);
    expect(keysOf(gated, snapAt(2000, (s) => { s.crimeStat = 2; }), 2000))
      .not.toContain('crimestat_gained'); // 解除 gating 不補播
    expect(keysOf(gated, snapAt(3000, (s) => { s.crimeStat = 3; }), 3000))
      .toContain('crimestat_gained');
  });
});

describe('armistice_left', () => {
  it('預設 OFF；true->false 一次，false->true 不播，開機/gated 靜默', () => {
    expect(DEFAULT_OFF_CUES.has('armistice_left')).toBe(true);
    expect(defaultSettings().cueEnabled['armistice_left']).toBe(false);
    const engine = new AlertEngine();
    const at = (now: number, armistice: boolean | null, gated = false) =>
      keysOf(engine, snapAt(now, (s) => {
        s.zoneStatus.armistice = armistice;
        if (gated) s.gameState = 'FRONT_END';
      }), now);
    expect(at(0, false)).not.toContain('armistice_left'); // 開機已在區外
    expect(at(1000, true)).not.toContain('armistice_left');
    expect(at(2000, false)).toContain('armistice_left');
    expect(at(3000, false)).not.toContain('armistice_left');
    expect(at(4000, true)).not.toContain('armistice_left');
    expect(at(5000, false, true)).toEqual([]); // gated 期間離開
    expect(at(6000, false)).not.toContain('armistice_left'); // 不補播
  });
});

describe('contract_timeout_low', () => {
  // 真實合約 endsAt 固定；以 remaining 反推 evaluate 的 now。
  const DEADLINE = 3600000;
  const contractSnap = (remainingSec: number, id = 'c1', deadline = DEADLINE) => {
    const now = deadline - remainingSec * 1000;
    return snapAt(now, (s) => {
      s.trackedContract = simTrackedContract(now, remainingSec, {
        contractId: id, endsAtUnixMs: deadline,
      });
    });
  };
  const evalAt = (engine: AlertEngine, s: TelemetrySnapshot) =>
    engine.evaluate(s, defaultSettings(), s.timestamp);
  const contractKeys = (engine: AlertEngine, s: TelemetrySnapshot) =>
    evalAt(engine, s).map((a) => a.key);

  it('5 分鐘與 2 分鐘各一次', () => {
    const engine = new AlertEngine();
    expect(contractKeys(engine, contractSnap(400))).not.toContain('contract_timeout_low');
    const five = evalAt(engine, contractSnap(300))
      .filter((a) => a.key === 'contract_timeout_low');
    expect(five).toHaveLength(1);
    expect(five[0].voiceClips).toEqual(['contract_timeout_in', 'num_5', 'minutes']);
    expect(contractKeys(engine, contractSnap(250))).not.toContain('contract_timeout_low');
    const two = evalAt(engine, contractSnap(120))
      .filter((a) => a.key === 'contract_timeout_low');
    expect(two).toHaveLength(1);
    expect(two[0].voiceClips).toEqual(['contract_timeout_in', 'num_2', 'minutes']);
    expect(contractKeys(engine, contractSnap(60))).not.toContain('contract_timeout_low');
  });

  it('短期線守衛：首次見到 <=120s 只播 2 分鐘一次；<=0 不播', () => {
    const engine = new AlertEngine();
    const first = evalAt(engine, contractSnap(100))
      .filter((a) => a.key === 'contract_timeout_low');
    expect(first).toHaveLength(1);
    expect(first[0].voiceClips).toEqual(['contract_timeout_in', 'num_2', 'minutes']);
    expect(contractKeys(engine, contractSnap(90))).not.toContain('contract_timeout_low');

    const expired = new AlertEngine();
    expect(contractKeys(expired, contractSnap(0))).not.toContain('contract_timeout_low');
    expect(contractKeys(expired, contractSnap(-30))).not.toContain('contract_timeout_low');
  });

  it('合約/期限變更重置；gated 靜默同步', () => {
    const engine = new AlertEngine();
    contractKeys(engine, contractSnap(250, 'c1'));
    // 換合約（新 contractId + endsAt）重新計 5 分鐘
    expect(contractKeys(engine, contractSnap(250, 'c2', DEADLINE + 600000)))
      .toContain('contract_timeout_low');

    const gated = new AlertEngine();
    const gatedSnap = contractSnap(250);
    gatedSnap.gameState = 'LOADING';
    expect(contractKeys(gated, gatedSnap)).toEqual([]);
    expect(contractKeys(gated, contractSnap(240))).not.toContain('contract_timeout_low');
    expect(contractKeys(gated, contractSnap(110))).toContain('contract_timeout_low');
  });
});

describe('game.debug mapping + isServerDegraded', () => {
  it('optional 子訊息缺席為 null；present 時完整映射', () => {
    expect(mapGrpcMessage({}, 0).debugInfo).toBeNull();
    const partial = mapGrpcMessage({ game: { debug: { fps: 60, universe_time_unix_ms: 123 } } }, 0);
    expect(partial.debugInfo?.fps).toBe(60);
    expect(partial.debugInfo?.gpuMs).toBeNull();
    expect(partial.debugInfo?.vramUsedMb).toBeNull();
    expect(partial.debugInfo?.networkPingMs).toBeNull();
    expect(partial.debugInfo?.serverFps).toBeNull();
    expect(partial.debugInfo?.universeTimeUnixMs).toBe(123);

    const full = mapGrpcMessage({
      game: {
        debug: {
          fps: 72, frame_time_ms: 13.9, main_thread_ms: 8, render_thread_ms: 6,
          gpu_ms: 9.5, vram: { used_mb: 6000, budget_mb: 12000 },
          network: {
            ping_ms: 40, packet_loss_percent: 1.5,
            bits_per_second_in: 1000, bits_per_second_out: 500,
          },
          server: { fps: 30, min_frame_time_ms: 28, max_frame_time_ms: 45, hitch_count: 2 },
          universe_time_unix_ms: 456, shard_id: 'shard-1', shard_name: 'pub_test_12345678_090',
        },
      },
    }, 0);
    expect(full.debugInfo).toMatchObject({
      fps: 72, gpuMs: 9.5, vramUsedMb: 6000, vramBudgetMb: 12000,
      networkPingMs: 40, networkPacketLossPercent: 1.5,
      networkBpsIn: 1000, networkBpsOut: 500, serverFps: 30,
      serverMinFrameTimeMs: 28, serverMaxFrameTimeMs: 45, serverHitchCount: 2,
      universeTimeUnixMs: 456,
    });
  });

  it('降級邊界：null false、4.9 true、5.0 false、packetLoss 5 true', () => {
    expect(isServerDegraded(null)).toBe(false);
    expect(isServerDegraded(debugInfo())).toBe(false);
    expect(isServerDegraded(debugInfo({ serverFps: 4.9 }))).toBe(true);
    expect(isServerDegraded(debugInfo({ serverFps: 5.0 }))).toBe(false);
    expect(isServerDegraded(debugInfo({ networkPacketLossPercent: 5 }))).toBe(true);
    expect(isServerDegraded(debugInfo({ networkPacketLossPercent: 4.9 }))).toBe(false);
    expect(VOICE_CUES.some((c) => (c.key as string) === 'server_degraded')).toBe(false);
  });

  it('Black Box serverDegraded 標記（樣本形狀不變）', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-bb-'));
    const recorder = new BlackBoxRecorder(dir);
    const degraded = snapAt(1000, (s) => { s.debugInfo = simGameDebug(true, 1000); });
    recorder.addSample(sampleFromSnapshot(degraded), degraded.debugInfo);
    const healthy = snapAt(2000, (s) => { s.debugInfo = simGameDebug(false, 2000); });
    recorder.addSample(sampleFromSnapshot(healthy), healthy.debugInfo);
    expect(Object.keys(sampleFromSnapshot(degraded)).sort()).toEqual([
      'altitudeM', 'gForce', 'healthPercent', 'inShip', 'radarAltitudeM',
      'speedMps', 't', 'verticalSpeedMps',
    ]);
    recorder.trigger('MANUAL', 'test', 2000);
    const record = recorder.finalizeNow(3000);
    expect(record?.serverDegraded).toBe(true);
    expect(record?.serverHealthSummary?.degraded).toBe(true);
    expect(record?.serverHealthSummary?.minServerFps).toBe(3.5);
    expect(record?.serverHealthSummary?.maxPacketLossPercent).toBe(7.5);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('session context metadata + exports', () => {
  it('lastLocation/locationsVisited 去重上限、contract、shard、minServerFps', () => {
    const recorder = new SessionRecorder();
    recorder.start(0);
    const update = (now: number, location: string) => recorder.update(snapAt(now, (s) => {
      s.location = location;
      s.trackedContract = simTrackedContract(now, 600);
      s.shardName = 'pub_ape1a_12345678_090';
      s.debugInfo = debugInfo({ serverFps: now === 0 ? 20 : 8 });
    }));
    update(0, 'Daymar');
    update(1000, 'Daymar');
    update(2000, 'Orison');
    const session = recorder.current!;
    expect(session.lastLocation).toBe('Orison');
    expect(session.locationsVisited).toEqual(['Daymar', 'Orison']);
    expect(session.lastContractTitle).toBe('Bounty (SIM)');
    expect(session.shardLabel).toBe('ASIA 090');
    expect(session.minServerFps).toBe(8);
    const csv = sessionsToCsv([session]);
    expect(csv).toContain('last_location');
    expect(csv).toContain('Daymar > Orison');
    expect(csv).toContain('Bounty (SIM)');
    expect(sessionsToJson([session])).toContain('"lastLocation": "Orison"');
  });
});

describe('P0 privacy: player_name 永不外洩', () => {
  it('mapGrpcMessage / SessionRecorder / BlackBox / formatDebugLog / buildBridgeState', () => {
    const cache = new TrackedContractCache();
    const snap = mapGrpcMessage({
      actor: {
        state: {
          player_name: SECRET,
          crime_stat: 1,
          location: {
            hierarchy: [{ id: 'daymar', display_name: 'Daymar' }],
            jurisdiction: { id: 'uee', display_name: 'UEE' },
            armistice_zone: false,
          },
          tracked_contract: {
            revision: 1,
            details: { contract_id: 'c1', title: 'Bounty', objectives_completed: 0, objectives_total: 1 },
          },
        },
      },
      game: { debug: { fps: 60, server: { fps: 30 } } },
    }, 1000, 0, cache);
    expect(JSON.stringify(snap)).not.toContain(SECRET);
    expect(snap.location).toBe('Daymar'); // 合法 context 照常保留

    const recorder = new SessionRecorder();
    recorder.start(0);
    recorder.update(snap);
    expect(sessionsToJson([recorder.current!])).not.toContain(SECRET);
    expect(sessionsToCsv([recorder.current!])).not.toContain(SECRET);
    expect(sessionsToJson([recorder.current!])).toContain('Daymar');

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-bb-'));
    const blackbox = new BlackBoxRecorder(dir);
    blackbox.addSample(sampleFromSnapshot(snap), snap.debugInfo);
    blackbox.trigger('MANUAL', 'privacy', 1000);
    const record = blackbox.finalizeNow(2000);
    expect(JSON.stringify(record)).not.toContain(SECRET);
    fs.rmSync(dir, { recursive: true, force: true });

    const log = formatDebugLog({
      version: '0.0.0', generatedAt: 'now', platform: 'test',
      windowBounds: null, contentBounds: null, website: null,
      consoleMessages: [`player_name=${SECRET}`, `telemetryPassphrase=${SECRET}`],
      bridge: null, grpc: snap, devServerUrl: null, port5173Note: '',
    });
    expect(log).not.toContain(SECRET);

    const bridge = buildBridgeState({
      snapshot: () => snap,
      currentSession: () => recorder.current,
      history: () => [],
      websiteImport: () => null,
      onImport: () => undefined,
    }, 5000);
    expect(JSON.stringify(bridge)).not.toContain(SECRET);
  });
});

describe('simulator fixtures + settings invariants', () => {
  it('5 情境名稱不變；context fixture 齊全', () => {
    expect(SIMULATOR_SCENARIOS.map((s) => s.id)).toEqual([
      'ship_cruise', 'ship_gpws', 'ship_combat', 'onfoot_normal', 'onfoot_hazard',
    ]);
    const sim = new Simulator();
    const now = Date.now();
    sim.setScenario('ship_cruise');
    const cruise = sim.tick(now);
    expect(cruise.locationInfo?.hierarchy).toContain('Daymar');
    expect(cruise.trackedContract?.endsAtUnixMs).toBeGreaterThan(now);
    expect(isServerDegraded(cruise.debugInfo)).toBe(false);
    sim.setScenario('ship_combat');
    const combat = sim.tick(Date.now() + 11000);
    expect(combat.crimeStat).toBe(1);
    expect(isServerDegraded(combat.debugInfo)).toBe(true);
  });

  it('SettingsView 6 個 .panel（TASK-010J2B）；cueDefaultsVersion 為 4（TASK-010P）；新 cue 預設正確', () => {
    const state = {
      settings: defaultSettings(),
      snapshot: emptySnapshot(0),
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
    } as never;
    const html = renderToStaticMarkup(
      React.createElement(SettingsView, { state, update: () => undefined }),
    );
    expect(html.match(/class="panel"/g)).toHaveLength(6);
    const settings = defaultSettings();
    expect(settings.cueDefaultsVersion).toBe(4);
    expect(settings.cueEnabled['armistice_left']).toBe(false);
    expect(settings.cueEnabled['contract_timeout_low']).toBe(true);
    expect(settings.cueEnabled['crimestat_gained']).toBe(true);
  });
});
