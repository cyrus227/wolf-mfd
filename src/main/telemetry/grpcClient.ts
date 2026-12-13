import * as fs from 'node:fs';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import { TelemetrySnapshot, emptySnapshot } from '../../shared/types';

// gRPC Telemetry client（唯讀）：
// - 不內建、不打包從 StarCitizen.exe 擷取的 CIG .proto；使用者自備外部 .proto 路徑熱載入。
// - 缺 proto / service 不符 / 連不上 → 明確錯誤狀態並降級 Simulator，不假裝連線。
// - 不呼叫任何 TriggerAction / TriggerGameAction 雙向控制（座艙一按一鍵走鍵盤綁定送鍵，見 keySender.ts）。
// - 欄位映射防禦性 optional chaining + 多種命名變體搜尋；對不到的欄位維持 null（UI 顯示 --）。

export type GrpcState = 'no-proto' | 'connecting' | 'connected' | 'error' | 'disabled';

export interface GrpcStatus {
  state: GrpcState;
  message: string;
}

type AnyObj = Record<string, unknown>;

function isObj(v: unknown): v is AnyObj {
  return typeof v === 'object' && v !== null;
}

/** 在巢狀物件中依候選鍵名（snake_case / camelCase）搜尋第一個數值。 */
export function pickNumber(root: unknown, keys: string[], depth = 0): number | null {
  if (!isObj(root) || depth > 4) return null;
  for (const k of keys) {
    const v = root[k];
    if (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e30) return v; // FLT_MAX 哨兵跳過
    if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) && Math.abs(Number(v)) <= 1e30) return Number(v);
  }
  for (const v of Object.values(root)) {
    if (isObj(v) && !Array.isArray(v)) {
      const found = pickNumber(v, keys, depth + 1);
      if (found !== null) return found;
    }
  }
  return null;
}

export function pickBool(root: unknown, keys: string[], depth = 0): boolean | null {
  if (!isObj(root) || depth > 4) return null;
  for (const k of keys) {
    if (typeof root[k] === 'boolean') return root[k] as boolean;
  }
  for (const v of Object.values(root)) {
    if (isObj(v) && !Array.isArray(v)) {
      const found = pickBool(v, keys, depth + 1);
      if (found !== null) return found;
    }
  }
  return null;
}

export function pickString(root: unknown, keys: string[], depth = 0): string | null {
  if (!isObj(root) || depth > 4) return null;
  for (const k of keys) {
    if (typeof root[k] === 'string' && (root[k] as string).length > 0) return root[k] as string;
  }
  for (const v of Object.values(root)) {
    if (isObj(v) && !Array.isArray(v)) {
      const found = pickString(v, keys, depth + 1);
      if (found !== null) return found;
    }
  }
  return null;
}

function pickNumberArray(root: unknown, keys: string[], depth = 0): number[] {
  if (!isObj(root) || depth > 4) return [];
  for (const k of keys) {
    const v = root[k];
    if (Array.isArray(v)) {
      const nums = v
        .map((item) => (typeof item === 'number' ? item : pickNumber(item, ['percent', 'value', 'health', 'shield_percent'])))
        .filter((n): n is number => n !== null);
      if (nums.length) return nums.map((n) => (n <= 1 ? n * 100 : n));
    }
  }
  for (const v of Object.values(root)) {
    if (isObj(v) && !Array.isArray(v)) {
      const found = pickNumberArray(v, keys, depth + 1);
      if (found.length) return found;
    }
  }
  return [];
}

const pct = (v: number | null): number | null => (v === null ? null : v <= 1 ? v * 100 : v);

// ---- 實機形狀映射（2026-12-13 實機連線 19Hz 後，依 7hills-link docs/TELEMETRY.md
// 公開文件真實路徑重寫；舊扁平候選鍵名保留為子樹內 fallback）----

function getPath(root: unknown, path: string): unknown {
  let cur: unknown = root;
  for (const k of path.split('.')) {
    if (!isObj(cur)) return undefined;
    cur = cur[k];
  }
  return cur;
}

/** 數值 | 數字字串 | {current} → number；FLT_MAX 哨兵（>1e30）視為 null。 */
function asNum(v: unknown): number | null {
  if (isObj(v)) return asNum(v.current);
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) && Math.abs(n) <= 1e30 ? n : null;
}

/** {current,max} → 百分比；max<=0（含 defaults 填的 0/0）→ null，不假裝 0%。 */
function ratioPct(v: unknown): number | null {
  if (isObj(v)) {
    const cur = asNum(v.current); const max = asNum(v.max);
    if (cur !== null && max !== null && max > 0) return Math.round((cur / max) * 100 * 10000) / 10000;
    return null;
  }
  return pct(asNum(v));
}

function asBool(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') {
    const t = v.trim().toUpperCase();
    if (['TRUE', 'ON', 'DEPLOYED', 'DEPLOYING', 'ACTIVE', 'ENGAGED'].includes(t)) return true;
    if (['FALSE', 'OFF', 'RETRACTED', 'RETRACTING', 'INACTIVE', 'DISENGAGED'].includes(t)) return false;
  }
  if (isObj(v)) return asBool(v.on ?? v.enabled ?? v.active ?? v.state);
  return null;
}

function asStr(v: unknown): string | null {
  if (typeof v === 'string' && v.trim() !== '') return v;
  if (isObj(v)) return asStr(v.mode ?? v.name ?? v.state);
  return null;
}

/** 護盾 faces：元素可為數值、{current,max}、{percent/value/level}。 */
function shieldFaces(v: unknown): number[] {
  if (!Array.isArray(v)) return [];
  return v.map((f) => ratioPct(f) ?? pct(pickNumber(f, ['percent', 'value', 'level', 'health'])))
    .filter((n): n is number => n !== null);
}

const SUBSYSTEM_LABELS: [string, string][] = [
  ['powerplants', '電力核心'], ['engines', '引擎'], ['weapons', '武器'],
  ['coolers', '冷卻'], ['life_support', '維生'], ['sensors', '感測器'],
  ['shield_generators', '護盾產生器'], ['shield_emitters', '護盾發射器'],
  ['gravity_generators', '重力產生器'],
];

function subsystemsFrom(power: unknown): { name: string; on: boolean | null }[] {
  if (!isObj(power)) return [];
  const out: { name: string; on: boolean | null }[] = [];
  for (const [key, label] of SUBSYSTEM_LABELS) {
    if (!(key in power)) continue;
    const v = power[key];
    // 值可能是 bool、{on/enabled}，或子系統陣列（任一開啟即 ON）
    const on = Array.isArray(v)
      ? (v.length ? v.some((i) => asBool(i) === true) : null)
      : asBool(v);
    out.push({ name: label, on });
  }
  return out;
}

function missileFromAnnunciators(ann: unknown): boolean | null {
  if (!isObj(ann)) return null;
  for (const [k, v] of Object.entries(ann)) {
    if (!/misl|missile/i.test(k)) continue;
    if (isObj(v)) {
      const major = asBool(v.major_on); const minor = asBool(v.minor_on);
      if (major !== null || minor !== null) return major === true || minor === true;
    }
    const b = asBool(v);
    if (b !== null) return b;
  }
  return null;
}

/**
 * 欄位映射：優先文件真實路徑（actor.* / vehicle.state.*），
 * 對不到再以舊候選鍵名在對應子樹搜尋；仍對不到維持 null，不編造資料。
 */
export function mapGrpcMessage(msg: unknown, now = Date.now(), hz = 0): TelemetrySnapshot {
  const snap = emptySnapshot(now);
  snap.source = 'grpc';
  snap.connected = true;
  snap.hz = hz;

  const actor = getPath(msg, 'actor');
  const vehicle = getPath(msg, 'vehicle');
  const vState = getPath(msg, 'vehicle.state');
  const flight = getPath(msg, 'vehicle.state.flight');
  const inst = getPath(msg, 'vehicle.state.flight.instruments');
  const fState = getPath(msg, 'vehicle.state.flight.state');
  const vitals = getPath(msg, 'actor.vitals');
  const env = getPath(msg, 'actor.environment');

  snap.shardId = pickString(msg, ['shard_id', 'shardId', 'shardid']);
  snap.shardName = pickString(msg, ['shard_name', 'shardName', 'shardname']);
  snap.shardSource = snap.shardId || snap.shardName ? 'telemetry' : null;
  snap.shipName = asStr(getPath(vState, 'class_name')) ?? asStr(getPath(vState, 'name'))
    ?? pickString(vehicle ?? msg, ['ship_name', 'shipName', 'vehicle_name', 'vehicleName', 'current_ship']);
  const seatName = asStr(getPath(actor, 'state.seat_name'));
  const vehicleMeaningful = !!(snap.shipName || isObj(flight) && Object.keys(flight).length > 0);
  if (seatName || vehicleMeaningful) snap.inShip = true;
  else if (isObj(actor) && Object.keys(actor).length > 0) snap.inShip = false;
  else snap.inShip = pickBool(msg, ['in_ship', 'inShip', 'is_in_ship', 'in_vehicle', 'inVehicle', 'seated']);

  snap.walletAuec = asNum(getPath(actor, 'state.uec_balance'))
    ?? pickNumber(msg, ['auec', 'wallet_auec', 'walletAuec', 'uec_balance', 'balance', 'credits', 'money']);

  const shieldsObj = getPath(vState, 'shields');
  let shields = shieldFaces(isObj(shieldsObj) ? shieldsObj.faces : undefined);
  if (!shields.length) {
    const level = ratioPct(isObj(shieldsObj) ? shieldsObj.level : shieldsObj);
    if (level !== null) shields = [level];
  }
  if (!shields.length) shields = pickNumberArray(vehicle ?? msg, ['shield_faces', 'shieldFaces', 'shield_percents']);

  const boost = getPath(inst, 'boost');
  snap.ship = {
    headingDeg: asNum(getPath(inst, 'heading')) ?? pickNumber(vehicle ?? msg, ['heading', 'heading_deg', 'headingDeg', 'compass_heading']),
    radarAltitudeM: asNum(getPath(inst, 'radar_altitude')) ?? pickNumber(vehicle ?? msg, ['radar_altitude', 'radarAltitude', 'radar_altitude_m', 'agl', 'altitude_agl']),
    altitudeM: asNum(getPath(inst, 'altitude')) ?? pickNumber(vehicle ?? msg, ['altitude', 'altitude_m', 'altitudeM', 'asl']),
    verticalSpeedMps: asNum(getPath(inst, 'vertical_speed_indicator')) ?? pickNumber(vehicle ?? msg, ['vertical_speed', 'verticalSpeed', 'vertical_velocity', 'vspeed', 'climb_rate']),
    speedMps: asNum(getPath(inst, 'speed')) ?? pickNumber(vehicle ?? msg, ['speed', 'speed_mps', 'speedMps', 'velocity_magnitude', 'ground_speed']),
    gForce: asNum(getPath(inst, 'g_meter')) ?? pickNumber(vehicle ?? msg, ['g_force', 'gForce', 'gforce', 'g_load']),
    shields,
    hullPercent: ratioPct(getPath(vState, 'health')) ?? pct(pickNumber(vehicle ?? msg, ['hull_percent', 'hullPercent', 'hull_health', 'ship_health'])),
    h2FuelPercent: ratioPct(getPath(inst, 'hydrogen_fuel')) ?? pct(pickNumber(vehicle ?? msg, ['h2_fuel_percent', 'h2FuelPercent', 'hydrogen_fuel', 'fuel_percent', 'fuelPercent'])),
    // 4.10.3 quantum_fuel 恆回傳 0（公開實測記載），視為未知 null，非真的 0%。
    qtFuelPercent: (() => { const q = ratioPct(getPath(inst, 'quantum_fuel')) ?? pct(pickNumber(vehicle ?? msg, ['qt_fuel_percent', 'qtFuelPercent', 'quantum_fuel', 'quantum_fuel_percent'])); return q === 0 ? null : q; })(),
    boostPercent: ratioPct(isObj(boost) ? (boost.reserves ?? boost.level ?? boost.percent) : boost)
      ?? pct(pickNumber(vehicle ?? msg, ['boost_percent', 'boostPercent', 'boost_fuel'])),
    gearDown: asBool(getPath(fState, 'gear')) ?? asBool(getPath(fState, 'is_landed'))
      ?? pickBool(vehicle ?? msg, ['gear_down', 'gearDown', 'landing_gear', 'landingGearDeployed']),
    vtol: asBool(getPath(fState, 'vtol')) ?? pickBool(vehicle ?? msg, ['vtol', 'vtol_engaged', 'vtolEngaged']),
    masterMode: asStr(getPath(vState, 'master_mode.mode')) ?? asStr(getPath(vState, 'master_mode'))
      ?? pickString(vehicle ?? msg, ['master_mode', 'masterMode', 'flight_mode', 'mode']),
    quantumReady: asBool(getPath(vState, 'master_mode.spooled'))
      ?? pickBool(vehicle ?? msg, ['quantum_ready', 'quantumReady', 'qt_ready', 'spool_complete', 'spooled']),
    quantumActive: pickBool(vehicle ?? msg, ['quantum_active', 'quantumActive', 'in_quantum', 'quantum_travel']),
    missileLock: missileFromAnnunciators(getPath(vState, 'annunciators'))
      ?? pickBool(vehicle ?? msg, ['missile_lock', 'missileLock', 'missile_warning', 'locked_by_missile']),
    subsystems: subsystemsFrom(getPath(vState, 'power')),
  };
  // 引擎/電力關閉時燃料回傳 0（實機）：視為未知，不觸發 fuel 語音、不顯示 0%。
  const powerOff = snap.ship.subsystems.some((x) => (x.name === '引擎' || x.name === '電力核心') && x.on === false);
  if (powerOff && snap.ship.h2FuelPercent === 0) snap.ship.h2FuelPercent = null;
  if (powerOff && snap.ship.boostPercent === 0) snap.ship.boostPercent = null;
  snap.character = {
    healthPercent: ratioPct(getPath(vitals, 'health')) ?? pct(pickNumber(actor ?? msg, ['health_percent', 'healthPercent', 'player_health'])),
    heartRateBpm: asNum(getPath(vitals, 'heart_rate')) ?? pickNumber(actor ?? msg, ['heart_rate', 'heartRate', 'heart_rate_bpm', 'bpm']),
    // body_temperature {current,max}：顯示 current；單位假設 °C，未實機驗證（見 AGENTS.md）。
    bodyTempC: asNum(getPath(vitals, 'body_temperature')) ?? pickNumber(actor ?? msg, ['body_temp', 'bodyTemp', 'body_temperature']),
    oxygenPercent: ratioPct(getPath(vitals, 'oxygen')) ?? pct(pickNumber(actor ?? msg, ['oxygen_percent', 'oxygenPercent', 'o2_percent'])),
    hydrationPercent: ratioPct(getPath(vitals, 'thirst')) ?? pct(pickNumber(actor ?? msg, ['hydration_percent', 'hydrationPercent', 'hydration', 'water_percent'])),
    nutritionPercent: ratioPct(getPath(vitals, 'hunger')) ?? pct(pickNumber(actor ?? msg, ['nutrition_percent', 'nutritionPercent', 'nutrition', 'food_percent'])),
  };
  snap.environment = {
    gravityG: asNum(getPath(vitals, 'gravity')) ?? pickNumber(actor ?? msg, ['gravity', 'gravity_g', 'gravityG']),
    pressureKpa: asNum(getPath(vitals, 'pressure')) ?? pickNumber(actor ?? msg, ['pressure', 'pressure_kpa', 'atmospheric_pressure']),
    ambientTempC: asNum(getPath(env, 'external_temperature')) ?? pickNumber(actor ?? msg, ['ambient_temp', 'ambientTemp', 'temperature', 'env_temperature']),
    radiation: asNum(getPath(env, 'ambient_radiation_rate')) ?? pickNumber(actor ?? msg, ['radiation', 'radiation_level', 'radiationLevel']),
    radiationLabel: pickString(actor ?? msg, ['radiation_label', 'radiationLabel']),
  };
  return snap;
}

/** 在載入的 proto package 中尋找具備串流方法的 service constructor（能力偵測）。 */
function findServiceCtor(pkg: unknown, depth = 0): { ctor: any; method: string; path: string } | null {
  if (!isObj(pkg) || depth > 5) return null;
  const streamMethods = ['TelemetryStream', 'telemetryStream', 'StreamTelemetry', 'Subscribe', 'subscribe', 'Stream', 'GetTelemetryStream'];
  for (const [name, value] of Object.entries(pkg)) {
    if (typeof value === 'function' && isObj((value as any).service)) {
      const svc = (value as any).service as AnyObj;
      for (const m of streamMethods) {
        if (m in svc) return { ctor: value, method: m, path: name };
      }
      // 有 service 但無已知串流方法：記下第一個 server-streaming 方法
      for (const [m, def] of Object.entries(svc)) {
        if (isObj(def) && def.responseStream === true && def.requestStream !== true) {
          return { ctor: value, method: m, path: name };
        }
      }
    }
    if (isObj(value)) {
      const found = findServiceCtor(value, depth + 1);
      if (found) return { ...found, path: `${name}.${found.path}` };
    }
  }
  return null;
}

/**
 * 瞬間歸零防護（有狀態）：前一幀 >5% 突然變 0 視為未知並鎖定，
 * 直到出現非 0 值才解除。避免引擎關閉瞬間 fuel 0% 語音誤報。
 */
export class FuelZeroGuard {
  private prevH2: number | null = null;
  private prevBoost: number | null = null;
  private h2Latched = false;
  private boostLatched = false;
  apply(snap: TelemetrySnapshot): TelemetrySnapshot {
    const h2 = snap.ship.h2FuelPercent;
    if (h2 === 0 && (this.h2Latched || (this.prevH2 !== null && this.prevH2 > 5))) {
      snap.ship.h2FuelPercent = null; this.h2Latched = true;
    } else if (h2 !== null && h2 > 0) { this.h2Latched = false; this.prevH2 = h2; }
    const boost = snap.ship.boostPercent;
    if (boost === 0 && (this.boostLatched || (this.prevBoost !== null && this.prevBoost > 5))) {
      snap.ship.boostPercent = null; this.boostLatched = true;
    } else if (boost !== null && boost > 0) { this.boostLatched = false; this.prevBoost = boost; }
    return snap;
  }
}

export class GrpcTelemetryClient {
  private client: any = null;
  private call: any = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private backoffMs = 1000;
  private stopped = true;
  private msgTimes: number[] = [];
  private fuelGuard = new FuelZeroGuard();
  status: GrpcStatus = { state: 'disabled', message: '尚未啟動' };
  lastSnapshotAt = 0;

  constructor(
    private onSnapshot: (s: TelemetrySnapshot) => void,
    private onStatus: (s: GrpcStatus) => void,
  ) {}

  private setStatus(state: GrpcState, message: string): void {
    this.status = { state, message };
    this.onStatus(this.status);
  }

  start(host: string, port: number, protoPath: string): void {
    this.stop();
    this.stopped = false;
    this.backoffMs = 1000;
    if (!protoPath) {
      this.setStatus('no-proto', '未設定外部 .proto 路徑：已降級為 Simulator 模式（不假裝連線）。請在設定頁指定你自備的 .proto。');
      return;
    }
    if (!fs.existsSync(protoPath)) {
      this.setStatus('error', `找不到 .proto 檔案：${protoPath}（已降級 Simulator）`);
      return;
    }
    this.connect(host, port, protoPath);
  }

  private connect(host: string, port: number, protoPath: string): void {
    if (this.stopped) return;
    this.setStatus('connecting', `連線 ${host}:${port}（載入外部 .proto）…`);
    let found: { ctor: any; method: string; path: string } | null = null;
    try {
      const def = protoLoader.loadSync(protoPath, {
        keepCase: true, longs: Number, enums: String, defaults: true, oneofs: true,
      });
      const pkg = grpc.loadPackageDefinition(def);
      found = findServiceCtor(pkg);
    } catch (err) {
      this.setStatus('error', `.proto 載入失敗：${err instanceof Error ? err.message : String(err)}（已降級 Simulator）`);
      return;
    }
    if (!found) {
      this.setStatus('error', '.proto 中找不到可用的 Telemetry 串流 service（能力偵測失敗，已降級 Simulator）。');
      return;
    }
    try {
      this.client = new found.ctor(`${host}:${port}`, grpc.credentials.createInsecure());
      const fn = this.client[found.method];
      if (typeof fn !== 'function') throw new Error(`method ${found.method} 不存在`);
      this.call = fn.call(this.client, {});
    } catch (err) {
      this.scheduleReconnect(host, port, protoPath, err);
      return;
    }
    this.call.on('data', (msg: unknown) => {
      const now = Date.now();
      this.lastSnapshotAt = now;
      this.msgTimes.push(now);
      this.msgTimes = this.msgTimes.filter((t) => now - t < 2000);
      const hz = this.msgTimes.length / 2;
      if (this.status.state !== 'connected') {
        this.backoffMs = 1000;
        this.setStatus('connected', `已連線 ${host}:${port}（${found!.path}.${found!.method}）`);
      }
      this.onSnapshot(this.fuelGuard.apply(mapGrpcMessage(msg, now, hz)));
    });
    this.call.on('error', (err: Error) => this.scheduleReconnect(host, port, protoPath, err));
    this.call.on('end', () => this.scheduleReconnect(host, port, protoPath, new Error('串流結束')));
  }

  private scheduleReconnect(host: string, port: number, protoPath: string, err: unknown): void {
    if (this.stopped) return;
    const msg = err instanceof Error ? err.message : String(err);
    this.setStatus('error', `gRPC 連線失敗：${msg}。${Math.round(this.backoffMs / 1000)} 秒後重連（期間降級 Simulator）。`);
    this.cleanupCall();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(host, port, protoPath), this.backoffMs);
    this.backoffMs = Math.min(this.backoffMs * 2, 30000); // 指數退避，上限 30 秒
  }

  private cleanupCall(): void {
    try { this.call?.cancel?.(); } catch { /* ignore */ }
    try { this.client?.close?.(); } catch { /* ignore */ }
    this.call = null;
    this.client = null;
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.cleanupCall();
  }
}
