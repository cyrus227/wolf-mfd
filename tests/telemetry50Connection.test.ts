import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as protoLoader from '@grpc/proto-loader';
import {
  GrpcTelemetryClient, SequenceDeduper, buildAuthMetadata, mapGrpcMessage,
  reconnectDelayMs, resolveBundledProtoDir,
} from '../src/main/telemetry/grpcClient';
import { redactDebugText, setActivePassphraseForRedaction } from '../src/main/debugLog';
import { detectExternalTelemetry, upsertTelemetry50 } from '../src/main/userCfg';
import { AlertEngine } from '../src/main/engine/alertEngine';
import { WolfRuntime } from '../src/main/runtime';
import { SettingsStore } from '../src/main/settingsStore';
import { ShipDataStore } from '../src/main/shipDataStore';
import { SessionFileStore } from '../src/main/recorder/sessionStore';
import { BlackBoxRecorder } from '../src/main/blackbox';
import { ConnectionSection } from '../src/renderer/mfd/settings/ConnectionSection';
import { Simulator } from '../src/shared/simulator';
import {
  defaultSettings, emptySnapshot, isTelemetryGated, mergeSettings,
  telemetryStandbyLabel,
} from '../src/shared/types';

afterEach(() => {
  vi.useRealTimers();
  setActivePassphraseForRedaction('');
});

class FakeCall extends EventEmitter {
  cancel(): void { /* noop */ }
}

function makeClient() {
  const calls: FakeCall[] = [];
  const metadata: unknown[] = [];
  const snapshots: unknown[] = [];
  const statuses: { state: string; message: string }[] = [];
  const client = new GrpcTelemetryClient(
    (s) => snapshots.push(s),
    (s) => statuses.push(s),
    {
      createStream: (_address, md) => {
        metadata.push(md);
        const call = new FakeCall();
        calls.push(call);
        return call;
      },
    },
  );
  return { client, calls, metadata, snapshots, statuses };
}

const frame = (patch: Record<string, unknown> = {}) => ({
  header: { sequence: 42, game_time_unix_ms: 1700000000000 },
  game: { state: 'GAME_STATE_IN_GAME', menu_open: false },
  vehicle: { state: { flight: { instruments: {} } } },
  ...patch,
});

describe('5.0 官方 proto 內建', () => {
  it('bundled proto 目錄可解析且含 api/types/LICENSE/NOTICE', () => {
    const dir = resolveBundledProtoDir();
    expect(dir).not.toBeNull();
    for (const rel of [
      'sc/game/telemetry/v1/api.proto',
      'sc/game/telemetry/v1/types.proto',
      'LICENSE',
      'NOTICE.md',
    ]) {
      expect(fs.existsSync(path.join(dir!, rel))).toBe(true);
    }
    expect(fs.readFileSync(path.join(dir!, 'NOTICE.md'), 'utf8')).toContain('sc-5.0.0');
    const def = protoLoader.loadSync(
      path.join(dir!, 'sc/game/telemetry/v1/api.proto'),
      { keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true, includeDirs: [dir!] },
    );
    expect(Object.keys(def).some((k) => k.includes('GameTelemetryService'))).toBe(true);
  });
});

describe('5.0 passphrase 認證', () => {
  it('空 passphrase：auth-required、0 次 gRPC 串流呼叫', () => {
    const { client, calls } = makeClient();
    client.start('127.0.0.1', 2942, '  ');
    expect(calls).toHaveLength(0);
    expect(client.status.state).toBe('auth-required');
    expect(client.status.message).toContain('Game Telemetry');
    client.stop();
  });

  it('metadata 帶 authorization: Bearer <passphrase>', () => {
    const { client, metadata } = makeClient();
    client.start('127.0.0.1', 2942, 'my-secret-pass');
    const md = metadata[0] as ReturnType<typeof buildAuthMetadata>;
    expect(md.get('authorization')).toEqual(['Bearer my-secret-pass']);
    expect(client.status.message).not.toContain('my-secret-pass');
    client.stop();
  });

  it('UNAUTHENTICATED (16)：不排重連，提示重新複製', () => {
    vi.useFakeTimers();
    const { client, calls } = makeClient();
    client.start('127.0.0.1', 2942, 'wrong-pass');
    calls[0].emit('error', Object.assign(new Error('unauthenticated'), { code: 16 }));
    expect(client.status.state).toBe('auth-required');
    expect(client.status.message).toContain('重新產生');
    vi.advanceTimersByTime(120000);
    expect(calls).toHaveLength(1); // scheduleReconnect 未排程
    client.stop();
  });

  it('UNAUTHENTICATED 後 stale end 不覆寫狀態、不排重連', () => {
    vi.useFakeTimers();
    const { client, calls } = makeClient();
    client.start('127.0.0.1', 2942, 'wrong-pass');
    calls[0].emit('error', Object.assign(new Error('unauthenticated'), { code: 16 }));
    expect(client.status.state).toBe('auth-required');
    // 已 cleanup 的舊串流遲到 end：不得把狀態改成 error 或排重連。
    calls[0].emit('end');
    expect(client.status.state).toBe('auth-required');
    vi.advanceTimersByTime(120000);
    expect(calls).toHaveLength(1);
    expect(client.status.state).toBe('auth-required');
    client.stop();
  });

  it('RESOURCE_EXHAUSTED (8)：重連延遲 >= 1500ms', () => {
    vi.useFakeTimers();
    expect(reconnectDelayMs({ code: 8 }, 1000)).toBeGreaterThanOrEqual(1500);
    expect(reconnectDelayMs({ code: 16 }, 1000)).toBeNull();
    const { client, calls } = makeClient();
    client.start('127.0.0.1', 2942, 'my-secret-pass');
    calls[0].emit('error', Object.assign(new Error('rate limited'), { code: 8 }));
    vi.advanceTimersByTime(1499);
    expect(calls).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(calls).toHaveLength(2);
    client.stop();
  });

  it('UNAVAILABLE (14)：提示先在遊戲內啟用 Game Telemetry', () => {
    const { client, calls } = makeClient();
    client.start('127.0.0.1', 2942, 'my-secret-pass');
    calls[0].emit('error', Object.assign(new Error('unavailable'), { code: 14 }));
    expect(client.status.message).toContain('啟用 Game Telemetry');
    client.stop();
  });

  it('redactDebugText 遮蔽 Bearer 與 active passphrase', () => {
    const { client } = makeClient();
    client.start('127.0.0.1', 2942, 'my-secret-pass');
    const out = redactDebugText('authorization: Bearer abc123xyz passphrase=my-secret-pass');
    expect(out).toContain('[REDACTED]');
    expect(out).not.toContain('abc123xyz');
    expect(out).not.toContain('my-secret-pass');
    client.stop();
  });

  it('redactDebugText 完整遮蔽含空格的 passphrase（secret 先於 Bearer regex）', () => {
    setActivePassphraseForRedaction('correct horse battery');
    const out = redactDebugText('authorization: Bearer correct horse battery end');
    expect(out).toContain('[REDACTED]');
    expect(out).not.toContain('correct');
    expect(out).not.toContain('horse');
    expect(out).not.toContain('battery');
    const extra = redactDebugText('Bearer alpha beta gamma tail', ['alpha beta gamma']);
    expect(extra).not.toContain('alpha');
    expect(extra).not.toContain('beta');
    expect(extra).not.toContain('gamma');
  });
});

describe('5.0 presence-aware optional 映射', () => {
  const inst = (instruments: Record<string, unknown>) => mapGrpcMessage({
    vehicle: { state: { flight: { instruments } } },
  }, 0, 20);

  it('altitude 缺欄位 null、明確 0 保留 0、FLT_MAX null', () => {
    expect(inst({}).ship.altitudeM).toBeNull();
    expect(inst({ altitude: 0 }).ship.altitudeM).toBe(0);
    expect(inst({ altitude: 3.4e38 }).ship.altitudeM).toBeNull();
  });

  it('quantum_fuel 缺欄位 null、明確 0 保留 0', () => {
    expect(inst({}).ship.qtFuelPercent).toBeNull();
    expect(inst({ quantum_fuel: 0 }).ship.qtFuelPercent).toBe(0);
    expect(inst({ quantum_fuel: 0.5 }).ship.qtFuelPercent).toBe(50);
  });

  it('health/shields optional 缺欄位不編造', () => {
    const s = mapGrpcMessage({ vehicle: { state: {} } }, 0, 20);
    expect(s.ship.hullPercent).toBeNull();
    expect(s.ship.shields).toEqual([]);
    const zero = mapGrpcMessage(
      { vehicle: { state: { health: 0, shields: { level: 0, faces: [0] } } } }, 0, 20);
    expect(zero.ship.hullPercent).toBe(0);
    expect(zero.ship.shields).toEqual([0]);
  });

  it('真 protobuf round-trip：defaults:true 補非 optional 0/false，optional presence 不變', () => {
    const dir = resolveBundledProtoDir();
    expect(dir).not.toBeNull();
    const def = protoLoader.loadSync(
      path.join(dir!, 'sc/game/telemetry/v1/api.proto'),
      {
        keepCase: true, longs: Number, enums: String,
        defaults: true, oneofs: true, includeDirs: [dir!],
      },
    ) as Record<string, any>;
    const method = def['sc.game.telemetry.v1.GameTelemetryService'].TelemetryStream;
    const roundTrip = (msg: unknown) => method.responseDeserialize(
      method.responseSerialize(msg)) as any;

    // 非 optional scalar 為 0/false 時遊戲在 wire 上省略：以缺欄位序列化模擬，
    // decode 後 defaults:true 必須補回 0/false（defaults:false 會遺失成 undefined）。
    const omitted = roundTrip({
      vehicle: { state: { flight: { instruments: {} }, power: {} } },
    });
    const oInst = omitted.vehicle.state.flight.instruments;
    expect(oInst.speed).toBe(0);
    expect(oInst.radar_altitude).toBe(0);
    expect(omitted.vehicle.state.power.engines).toBe(false);
    // optional 缺席仍 undefined，映射為 null，不編造 0。
    expect(oInst.altitude).toBeUndefined();
    expect(oInst.quantum_fuel).toBeUndefined();
    expect(omitted.vehicle.state.health).toBeUndefined();
    const oSnap = mapGrpcMessage(omitted, 0, 20);
    expect(oSnap.ship.speedMps).toBe(0);
    expect(oSnap.ship.radarAltitudeM).toBe(0);
    expect(oSnap.ship.subsystems.find((s) => s.name === '引擎')?.on).toBe(false);
    expect(oSnap.ship.altitudeM).toBeNull();
    expect(oSnap.ship.qtFuelPercent).toBeNull();
    expect(oSnap.ship.hullPercent).toBeNull();

    // optional 明確 0 經 wire 後仍是 0，映射保留 0。
    const explicit = roundTrip({
      vehicle: {
        state: {
          flight: { instruments: { altitude: 0, quantum_fuel: 0 } },
          health: 0,
        },
      },
    });
    const eInst = explicit.vehicle.state.flight.instruments;
    expect(eInst.altitude).toBe(0);
    expect(eInst.quantum_fuel).toBe(0);
    expect(explicit.vehicle.state.health).toBe(0);
    const eSnap = mapGrpcMessage(explicit, 0, 20);
    expect(eSnap.ship.altitudeM).toBe(0);
    expect(eSnap.ship.qtFuelPercent).toBe(0);
    expect(eSnap.ship.hullPercent).toBe(0);
  });
});

describe('5.0 header sequence 去重', () => {
  it('SequenceDeduper 連續相同丟棄、reset 後接受', () => {
    const d = new SequenceDeduper();
    expect(d.accept(42)).toBe(true);
    expect(d.accept(42)).toBe(false);
    expect(d.accept(43)).toBe(true);
    d.reset();
    expect(d.accept(1)).toBe(true);
    expect(d.accept(null)).toBe(true);
  });

  it('client 丟棄重複幀；重連後 sequence 從 1 接受', () => {
    vi.useFakeTimers();
    const { client, calls, snapshots } = makeClient();
    client.start('127.0.0.1', 2942, 'my-secret-pass');
    calls[0].emit('data', frame());
    calls[0].emit('data', frame());
    expect(snapshots).toHaveLength(1);
    calls[0].emit('error', Object.assign(new Error('unavailable'), { code: 14 }));
    vi.advanceTimersByTime(1000);
    expect(calls).toHaveLength(2);
    calls[1].emit('data', frame({ header: { sequence: 1, game_time_unix_ms: 1 } }));
    expect(snapshots).toHaveLength(2);
    client.stop();
  });
});

describe('5.0 game-state / menu gating', () => {
  it('mapGrpcMessage 映射 game.state、menu_open、header、schemaVersion', () => {
    const s = mapGrpcMessage(frame({
      game: { state: 'GAME_STATE_FRONT_END', menu_open: true },
    }), 0, 20);
    expect(s.schemaVersion).toBe('sc-5.0.0');
    expect(s.gameState).toBe('FRONT_END');
    expect(s.menuOpen).toBe(true);
    expect(s.headerSequence).toBe(42);
    expect(s.gameTimeUnixMs).toBe(1700000000000);
    expect(isTelemetryGated(s)).toBe(true);
    expect(telemetryStandbyLabel(s)).toBe('主選單 — MFD 已停用');
    const loading = mapGrpcMessage(frame({
      game: { state: 2, menu_open: false },
    }), 0, 20);
    expect(telemetryStandbyLabel(loading)).toBe('載入中 — MFD 已停用');
    const menu = mapGrpcMessage(frame({
      game: { state: 'GAME_STATE_IN_GAME', menu_open: true },
    }), 0, 20);
    // 遊戲內暫停/Options 選單永不 gating（TASK-010G）。
    expect(isTelemetryGated(menu)).toBe(false);
    expect(telemetryStandbyLabel(menu)).toBeNull();
    const normal = mapGrpcMessage(frame(), 0, 20);
    expect(isTelemetryGated(normal)).toBe(false);
    expect(telemetryStandbyLabel(normal)).toBeNull();
  });

  it('AlertEngine gating 回 []，IN_GAME 正常', () => {
    const engine = new AlertEngine();
    const settings = defaultSettings();
    const gated = emptySnapshot(1000);
    gated.source = 'grpc';
    gated.gameState = 'FRONT_END';
    gated.inShip = true;
    gated.ship.shields = [1];
    gated.ship.hullPercent = 1;
    expect(engine.evaluate(gated, settings, 1000)).toEqual([]);
    expect(engine.evaluate(gated, settings, 10000)).toEqual([]);
    const menu = { ...gated, gameState: 'IN_GAME' as const, menuOpen: true };
    // menuOpen 不 gating：debounce 後護盾/船體警報照常觸發。
    engine.evaluate(menu, settings, 20000);
    const menuAlerts = engine.evaluate(menu, settings, 21000).map((a) => a.key);
    expect(menuAlerts).toContain('shields_critical');
    expect(menuAlerts).toContain('hull_critical');
  });

  it('WolfRuntime gating 跳過 blackbox.addSample 與 recorder.update', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-50-'));
    try {
      const settingsStore = new SettingsStore(path.join(dir, 'settings.json'));
      const blackbox = new BlackBoxRecorder(path.join(dir, 'blackbox'));
      blackbox.loadExisting();
      const runtime = new WolfRuntime({
        userDataDir: dir,
        settingsStore,
        shipDataStore: new ShipDataStore(path.join(dir, 'ship-data.json')),
        fileStore: new SessionFileStore(path.join(dir, 'sessions')),
        blackbox,
      });
      runtime.initHistoryAndSession(1000);
      const addSample = vi.spyOn(blackbox, 'addSample');
      const recorder = (runtime as unknown as { recorder: { update: unknown } }).recorder;
      const update = vi.spyOn(recorder as { update: (...a: unknown[]) => void }, 'update');
      const gated = emptySnapshot(2000);
      gated.source = 'grpc';
      gated.connected = true;
      gated.gameState = 'LOADING';
      gated.ship.radarAltitudeM = 100;
      gated.ship.verticalSpeedMps = -10;
      runtime.onGrpcSnapshot(gated);
      const gatedSnap = runtime.tick(2000);
      expect(addSample).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
      // gated 時 touchdown 倒數必須抑制（原本 100/10=10 秒）。
      expect(gatedSnap.estimates.touchdownSec).toBeNull();
      const normal = emptySnapshot(3000);
      normal.source = 'grpc';
      normal.connected = true;
      normal.gameState = 'IN_GAME';
      normal.ship.radarAltitudeM = 100;
      normal.ship.verticalSpeedMps = -10;
      runtime.onGrpcSnapshot(normal);
      const normalSnap = runtime.tick(3000);
      expect(addSample).toHaveBeenCalled();
      expect(update).toHaveBeenCalled();
      expect(normalSnap.estimates.touchdownSec).toBe(10);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('Simulator 預設 IN_GAME / menuOpen false，不受 gating', () => {
    const snap = new Simulator().tick(1000);
    expect(snap.gameState).toBe('IN_GAME');
    expect(snap.menuOpen).toBe(false);
    expect(isTelemetryGated(snap)).toBe(false);
  });
});

describe('5.0 設定與 USER.cfg', () => {
  it('舊 settings JSON 含 protoPath 可載入且忽略', () => {
    const merged = mergeSettings({
      protoPath: 'C:\\old\\telemetry.proto',
      telemetryPassphrase: 'my-secret-pass',
    } as never);
    expect(merged.telemetryPassphrase).toBe('my-secret-pass');
    expect('protoPath' in merged).toBe(false);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-50-settings-'));
    try {
      const file = path.join(dir, 'settings.json');
      fs.writeFileSync(file, JSON.stringify({ protoPath: 'x.proto', grpcPort: 2942 }));
      const store = new SettingsStore(file);
      expect(store.settings.grpcPort).toBe(2942);
      expect('protoPath' in store.settings).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('detectExternalTelemetry 與 upsertTelemetry50', () => {
    expect(detectExternalTelemetry('server.game.telemetry.external = 1\n')).toBe(true);
    expect(detectExternalTelemetry('server.game.telemetry.external = 0\n')).toBe(false);
    expect(detectExternalTelemetry('other = 1\n')).toBe(false);
    const r = upsertTelemetry50('server.game.telemetry.enabled = 0\n');
    expect(r.content).toContain('server.game.telemetry.enabled = 1');
    expect(r.content).toContain('server.game.telemetry.debug.displayinfo = 1');
    expect(r.content).toContain('grpc.client.server.port = 2942');
    expect(r.content.match(/telemetry\.enabled/g)).toHaveLength(1);
  });

  it('ConnectionSection 顯示 passphrase 欄位、無 protoPath', () => {
    const html = renderToStaticMarkup(React.createElement(ConnectionSection, {
      settings: defaultSettings(),
      connection: {
        grpcState: 'auth-required', grpcMessage: '', gameLogState: 'not-found',
        gameLogPath: '', gameLogMessage: '', customAudioDir: '', userDataDir: '',
      },
      localization: { state: 'not-found', lang: null, mappedContracts: 0, message: '' },
      snapshot: emptySnapshot(0),
      update: () => undefined,
      connectionPanel: { open: true, onToggle: () => undefined },
    }));
    expect(html).toContain('passphrase');
    expect(html).toContain('type="password"');
    expect(html).not.toContain('protoPath');
    expect(html).toContain('server.game.telemetry.enabled = 1');
    expect(html).toContain('Local Only');
  });
});
