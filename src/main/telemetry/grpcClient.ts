import * as fs from 'node:fs';
import * as path from 'node:path';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';
import {
  ActionsState, AnnunciatorState, Annunciators, CountermeasuresState,
  EMPTY_ACTIONS_STATE, GameDebugTelemetry, GameState,
  GearDeploymentState, IfcsState, LocationTelemetry, OperatorMode, QuantumTravelInfo,
  QuantumTravelState, TelemetrySnapshot, TrackedContractTelemetry,
  TriggerActionResult, TriggerableActionInfo, WeaponsState, emptySnapshot,
  normalizeTriggerActionStatus,
} from '../../shared/types';
import { filterSafeActions, isDeniedAction } from '../../shared/actionsCatalog';
import {
  recordDiag, redactDebugText, sanitizeDiagValue,
  setActivePassphraseForRedaction,
} from '../debugLog';

// gRPC Telemetry client（唯讀，Star Citizen 5.0 LIVE 官方 SDK sc-5.0.0）：
// - 內建官方未修改 .proto（resources/proto/cig-sc-5.0.0/，見 NOTICE.md）；
//   不打包 sc_make_proto 或從 StarCitizen.exe 擷取的 .proto。
// - 每個 call 帶 authorization: Bearer <passphrase>；passphrase 只存本機設定，
//   永不寫 log / 匯出 / 經橋接傳出（debugLog 一律遮蔽）。
// - 缺 passphrase / 認證失敗 / 連不上 → 明確狀態並降級 Simulator，不假裝連線；
//   UNAUTHENTICATED 不重連（避免錯誤 passphrase 重試風暴）。
// - 控制（TASK-010E）：ListTriggerableActions 於連線後自動發現一次（唯讀），
//   TriggerGameAction 僅經 main ActionGate（已發現清單 + 危險動作按住
//   確認）呼叫；本 client 僅對空/無效名稱直接拒絕、不送 RPC。
// - proto3 optional presence：缺欄位 = null，明確 0 保留 0。載入用 defaults: true
//   補回非 optional scalar 在 wire 上省略的 0/false（speed、power.* 等），
//   optional 欄位缺席仍為 undefined，不受 defaults 影響。

export type GrpcState = 'auth-required' | 'connecting' | 'connected' | 'error' | 'disabled';

export const TELEMETRY_SCHEMA_VERSION = 'sc-5.0.0' as const;
export const PASSPHRASE_HINT_ZH =
  '請在 Star Citizen Options > Comms, FOIP, VR & Head Tracking > Game Telemetry 複製 passphrase，貼到設定頁。';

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

/**
 * Availability 包裝：{available:false,...} = 無資料（undefined）；
 * {available:true, value/current/state} 取內層值。無 available 欄位原樣回傳。
 */
function unwrapAvailability(v: unknown): unknown {
  if (!isObj(v)) return v;
  // SC 5.0 Availability { enabled, active }: enabled=false means the
  // feature is unsupported on this ship -> unknown (null downstream).
  if (v.enabled === false) return undefined;
  const avail = v.available ?? v.is_available ?? v.isAvailable ?? v.has_value ?? v.hasValue;
  if (typeof avail === 'boolean') {
    if (!avail) return undefined;
    return v.value ?? v.current ?? v.state ?? v.data ?? v;
  }
  return v;
}

/** 數值 | 數字字串 | {current} → number；FLT_MAX 哨兵（>1e30）視為 null。 */
function asNum(v: unknown): number | null {
  v = unwrapAvailability(v);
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
  v = unwrapAvailability(v);
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'string') {
    const t = v.trim().toUpperCase();
    if (['TRUE', 'ON', 'DEPLOYED', 'DEPLOYING', 'ACTIVE', 'ENGAGED', 'ENABLED', 'OPEN', 'LOCKED'].includes(t)) return true;
    if (['FALSE', 'OFF', 'RETRACTED', 'RETRACTING', 'INACTIVE', 'DISENGAGED', 'DISABLED', 'CLOSED', 'UNLOCKED'].includes(t)) return false;
  }
  if (isObj(v)) return asBool(v.on ?? v.enabled ?? v.active ?? v.state ?? v.value);
  return null;
}

function asStr(v: unknown): string | null {
  v = unwrapAvailability(v);
  if (typeof v === 'string' && v.trim() !== '') return v;
  if (isObj(v)) return asStr(v.mode ?? v.name ?? v.state ?? v.value);
  return null;
}

/** 小寫 snake_case 正規化（enum 字串用）；缺值 null。 */
function asEnumStr(v: unknown): string | null {
  const raw = asStr(v);
  return raw === null ? null : raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

/** VehicleComponentDeploymentState（gear/vtol）→ boolean；0/UNSPECIFIED 回 null。 */
function deploymentBool(v: unknown): boolean | null {
  v = unwrapAvailability(v);
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') {
    if (v === 2 || v === 3) return true;
    if (v === 1 || v === 4) return false;
    return null;
  }
  const st = asMappedEnum(v, 'vehicle_component_deployment_state_', {
    1: 'retracted', 2: 'deploying', 3: 'deployed', 4: 'retracting',
  });
  if (st === 'deployed' || st === 'deploying') return true;
  if (st === 'retracted' || st === 'retracting') return false;
  if (st === null) return null;
  return asBool(v);
}

/** VehicleComponentDeploymentState（gear）→ 四狀態；0/UNSPECIFIED/未知回 null。 */
function deploymentState(v: unknown): GearDeploymentState | null {
  const st = asMappedEnum(v, 'vehicle_component_deployment_state_', {
    1: 'retracted', 2: 'deploying', 3: 'deployed', 4: 'retracting',
  });
  return st === 'retracted' || st === 'deploying' || st === 'deployed' || st === 'retracting'
    ? st : null;
}

/**
 * proto3 enum（字串或 numeric）→ 小寫值：字串去除指定 prefix，
 * numeric 以對照表映射（0 = UNSPECIFIED → null）；未知字串原樣保留。
 */
function asMappedEnum(
  v: unknown, prefix: string, numeric: Record<number, string>,
): string | null {
  v = unwrapAvailability(v);
  if (typeof v === 'number') return numeric[v] ?? null;
  const raw = asEnumStr(v);
  if (raw === null) return null;
  const stripped = raw.startsWith(prefix) ? raw.slice(prefix.length) : raw;
  return stripped === 'unspecified' || stripped === '' ? null : stripped;
}

/** 計數欄位：數值 | {count/remaining/available_count/current/value} → number。 */
function asCount(v: unknown): number | null {
  v = unwrapAvailability(v);
  if (isObj(v)) return asNum(v.count ?? v.remaining ?? v.available_count ?? v.current ?? v.value);
  return asNum(v);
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

// ---- 4.10.3 新增欄位解析（annunciators / IFCS / 反制 / 武器）----
// proto3 string enum（enums:String）、numeric enum、Availability 包裝、
// legacy 物件形狀（{major_on, minor_on} 等）皆支援；對不到維持 null。

const ANNUNCIATOR_ORDER: AnnunciatorState[] = [
  'nominal', 'off', 'minor_flashing', 'minor_on', 'major_flashing', 'major_on',
];

export function asAnnunciator(v: unknown): AnnunciatorState | null {
  v = unwrapAvailability(v);
  if (typeof v === 'number') {
    // proto3 numeric enum：0 = UNSPECIFIED（null），1..6 依序對應六狀態。
    return Number.isInteger(v) && v >= 1 ? ANNUNCIATOR_ORDER[v - 1] ?? null : null;
  }
  if (typeof v === 'boolean') return v ? 'major_on' : 'off';
  if (typeof v === 'string') {
    const t = v.trim().toLowerCase().replace(/[\s-]+/g, '_')
      .replace(/^(annunciator_state_|annunciator_|state_|ann_)/, '');
    if ((ANNUNCIATOR_ORDER as string[]).includes(t)) return t as AnnunciatorState;
    if (t === 'minor') return 'minor_on';
    if (t === 'major') return 'major_on';
    if (t === 'flashing_minor') return 'minor_flashing';
    if (t === 'flashing_major') return 'major_flashing';
    return null;
  }
  if (isObj(v)) {
    const inner = asAnnunciator(v.state ?? v.status ?? v.value ?? v.mode);
    if (inner !== null) return inner;
    // legacy 布林欄位形狀：嚴重度優先序 major_flashing > major_on > minor_* > off > nominal
    if (asBool(v.major_flashing) === true) return 'major_flashing';
    if (asBool(v.major_on) === true) return 'major_on';
    if (asBool(v.minor_flashing) === true) return 'minor_flashing';
    if (asBool(v.minor_on) === true) return 'minor_on';
    if (asBool(v.off) === true) return 'off';
    if (asBool(v.nominal) === true) return 'nominal';
    if (v.major_on !== undefined || v.minor_on !== undefined
      || v.major_flashing !== undefined || v.minor_flashing !== undefined) return 'nominal';
  }
  return null;
}

const ANNUNCIATOR_ALIASES: [keyof Annunciators, string[]][] = [
  ['pwr', ['pwr', 'power']],
  ['wpn', ['wpn', 'weapons', 'weapon']],
  ['thr', ['thr', 'thrusters', 'thrust']],
  ['shld', ['shld', 'shields', 'shield']],
  ['cool', ['cool', 'cooling', 'coolers']],
  ['qdrv', ['qdrv', 'quantum_drive', 'qdrive', 'quantum']],
  ['radr', ['radr', 'radar']],
  ['prox', ['prox', 'proximity']],
  ['hit', ['hit']],
  ['misl', ['misl', 'missile', 'missiles']],
];

export function annunciatorsFrom(ann: unknown): Annunciators {
  const out = emptySnapshot().ship.annunciators;
  if (!isObj(ann)) return out;
  for (const [key, aliases] of ANNUNCIATOR_ALIASES) {
    for (const alias of aliases) {
      if (alias in ann) { out[key] = asAnnunciator(ann[alias]); break; }
    }
  }
  return out;
}

function missileFromAnnunciators(ann: unknown): boolean | null {
  const misl = annunciatorsFrom(ann).misl;
  if (misl === null) return null;
  return misl.startsWith('minor_') || misl.startsWith('major_');
}

function ifcsFrom(candidates: unknown[], vehicle: unknown): IfcsState {
  const obj = candidates.find((c) => isObj(c)) as AnyObj | undefined;
  // {enabled, active} 物件優先 active（實際生效狀態），fallback enabled。
  const ifcsBool = (v: unknown): boolean | null => {
    const inner = unwrapAvailability(v);
    if (isObj(inner) && typeof inner.active === 'boolean') return inner.active;
    return asBool(v);
  };
  const field = (aliases: string[]): boolean | null => {
    if (obj) {
      for (const a of aliases) if (a in obj) return ifcsBool(obj[a]);
      return null;
    }
    return pickBool(vehicle, aliases);
  };
  const out: IfcsState = {
    coupled: field(['ifcs_coupled', 'coupled', 'coupled_mode', 'is_coupled']),
    esp: field(['ifcs_esp', 'esp', 'esp_enabled']),
    gSafe: field(['ifcs_g_safe', 'g_safe', 'gsafe', 'gSafe', 'g_safe_enabled']),
    cruise: field(['ifcs_cruise_mode', 'cruise', 'cruise_control', 'cruise_enabled']),
    speedLimiter: field(['ifcs_speed_limiter', 'speed_limiter', 'speedLimiter', 'limiter', 'speed_limiter_enabled']),
    proximityAssist: field(['ifcs_proximity_assist', 'proximity_assist', 'proximityAssist', 'prox_assist']),
    lightAmplification: field(['flight_light_amplification', 'light_amplification', 'lightAmplification', 'light_amp']),
  };
  // TASK-010M2A flight.settings: Availability ({available, active})
  // fields resolve via ifcsBool active-first; plain bools via asBool.
  // Optional fields are only set when present (absent = unknown, same
  // as emptySnapshot's null default; consumers null-coalesce).
  const extra: [keyof IfcsState, string][] = [
    ['gravityCompensation', 'ifcs_gravity_compensation'],
    ['proximityAssistLanding', 'ifcs_proximity_assist_landing'],
    ['stability', 'ifcs_stability'],
    ['core', 'ifcs_core'],
    ['windCompensation', 'ifcs_wind_compensation'],
    ['commandBehaviour', 'ifcs_command_behaviour'],
    ['spacebrakeEnablesBoost', 'ifcs_spacebreak_enables_boost'],
    ['gSafeDisabledByBoost', 'ifcs_g_safe_disabled_by_boost'],
    ['advancedHudScm', 'advanced_hud_enabled_scm'],
    ['advancedHudNav', 'advanced_hud_enabled_nav'],
    ['advancedHudLabels', 'advanced_hud_labels'],
    ['coursePrediction', 'course_prediction'],
  ];
  for (const [key, alias] of extra) {
    const v = field([alias]);
    if (v !== null) out[key] = v;
  }
  return out;
}

function countermeasuresFrom(cm: unknown, vehicle: unknown): CountermeasuresState {
  if (Array.isArray(cm)) {
    // repeated [{type: COUNTERMEASURE_TYPE_DECOY|1, amount}, {type: ..._NOISE|2, amount}]
    let decoy: number | null = null;
    let noise: number | null = null;
    for (const item of cm) {
      if (!isObj(item)) continue;
      const type = unwrapAvailability(item.type);
      const amount = asCount(item.amount ?? item.count ?? item.current ?? item.value);
      if (type === 1 || (typeof type === 'string' && /decoy/i.test(type))) decoy = amount;
      else if (type === 2 || (typeof type === 'string' && /noise/i.test(type))) noise = amount;
    }
    return { decoy, noise };
  }
  if (isObj(cm)) {
    return {
      decoy: asCount(cm.decoy ?? cm.decoys ?? cm.decoy_count),
      noise: asCount(cm.noise ?? cm.noises ?? cm.noise_count),
    };
  }
  return {
    decoy: pickNumber(vehicle, ['decoy_count', 'decoys', 'decoy']),
    noise: pickNumber(vehicle, ['noise_count', 'noises', 'noise']),
  };
}

function weaponsFrom(w: unknown, vehicle: unknown): WeaponsState {
  // TASK-010M2A weapons.settings.* booleans (null when absent).
  const settingsOf = (src: unknown) => {
    const st = isObj(src) && isObj(src.settings) ? src.settings : null;
    const get = (key: string): boolean | null => (st ? asBool(st[key]) : null);
    const all = {
      staggeredFire: get('staggered_fire'),
      precisionLines: get('precision_lines'),
      useLagPips: get('use_lag_pips'),
      useSinglePips: get('use_single_pips'),
      useFadingPips: get('use_fading_pips'),
      fallbackConvergenceDistance: get('fallback_convergence_distance'),
      magnifiedUi: get('magnified_ui'),
    };
    // Only present settings are set (absent = unknown; see ifcsFrom).
    return Object.fromEntries(
      Object.entries(all).filter(([, v]) => v !== null),
    ) as typeof all;
  };
  if (Array.isArray(w)) {
    const readyKnown = w.some((i) => isObj(i) && ('ready_to_fire' in i || 'ready' in i || 'is_ready' in i));
    const first = w.find((i) => isObj(i)) as AnyObj | undefined;
    return {
      presetName: first ? asStr(first.preset_name ?? first.presetName ?? first.preset) : null,
      gimbalsLocked: pickBool(vehicle, ['gimbals_locked', 'gimbal_locked', 'gimbalsLocked']),
      count: w.length,
      readyCount: readyKnown
        ? w.filter((i) => isObj(i) && asBool(i.ready_to_fire ?? i.ready ?? i.is_ready) === true).length
        : null,
      ...settingsOf(vehicle),
    };
  }
  if (isObj(w)) {
    if (Array.isArray(w.weapons)) {
      const settings = isObj(w.settings) ? w.settings : null;
      return {
        presetName: asStr(w.preset_name ?? w.presetName ?? w.preset),
        gimbalsLocked: asBool(settings?.gimbals_locked ?? w.gimbals_locked
          ?? w.gimbal_locked ?? w.gimbalsLocked),
        count: w.weapons.length,
        readyCount: w.weapons.filter(
          (i) => isObj(i) && asBool(i.ready_to_fire ?? i.ready ?? i.is_ready) === true,
        ).length,
        ...settingsOf(w),
      };
    }
    return {
      presetName: asStr(w.preset_name ?? w.presetName ?? w.preset ?? w.name),
      gimbalsLocked: asBool(w.gimbals_locked ?? w.gimbal_locked ?? w.gimbalsLocked ?? w.locked),
      count: asCount(w.count ?? w.total ?? w.weapon_count),
      readyCount: asCount(w.ready_count ?? w.readyCount ?? w.ready),
      ...settingsOf(w),
    };
  }
  return {
    presetName: pickString(vehicle, ['weapon_preset', 'preset_name', 'presetName']),
    gimbalsLocked: pickBool(vehicle, ['gimbals_locked', 'gimbal_locked', 'gimbalsLocked']),
    count: pickNumber(vehicle, ['weapon_count', 'weapons_count']),
    readyCount: pickNumber(vehicle, ['weapons_ready_count', 'ready_weapon_count']),
    ...settingsOf(vehicle),
  };
}

/** actor.state.operator_mode（5.0 ActorOperatorMode；10 reserved）→ OperatorMode；缺席/未知 null。 */
export function operatorModeFrom(v: unknown): OperatorMode | null {
  const st = asMappedEnum(v, 'actor_operator_mode_', {
    1: 'inactive', 2: 'flight', 3: 'combat', 4: 'turret', 5: 'missile',
    6: 'scanning', 7: 'mining', 8: 'quantum_navigation', 9: 'refuel', 11: 'salvage',
  });
  const known: OperatorMode[] = [
    'inactive', 'flight', 'combat', 'turret', 'missile', 'scanning',
    'mining', 'quantum_navigation', 'refuel', 'salvage',
  ];
  return st !== null && (known as string[]).includes(st) ? st as OperatorMode : null;
}

/**
 * vehicle.state.quantum_travel（5.0 optional message）→ QuantumTravelInfo；
 * 缺席/非物件回 null。state 未知/UNSPECIFIED 以 'off' 表示（不編造航行狀態）；
 * optional destination/eta/remaining 缺席為 null，明確 0 保留 0。
 */
export function quantumTravelFrom(v: unknown): QuantumTravelInfo | null {
  if (!isObj(v)) return null;
  const st = asMappedEnum(v.state, 'quantum_travel_state_', {
    1: 'off', 2: 'idle', 3: 'aligning', 4: 'traveling', 5: 'cooldown',
  });
  const known: QuantumTravelState[] = ['off', 'idle', 'aligning', 'traveling', 'cooldown'];
  const dest = isObj(v.destination) ? asStr(v.destination.display_name ?? v.destination.displayName) : null;
  return {
    state: st !== null && (known as string[]).includes(st) ? st as QuantumTravelState : 'off',
    spoolPercent: ratioPct(v.spool_ratio ?? v.spoolRatio) ?? 0,
    calibrationPercent: ratioPct(v.calibration_ratio ?? v.calibrationRatio) ?? 0,
    destinationName: dest,
    etaSeconds: asNum(v.eta_seconds ?? v.etaSeconds),
    remainingDistanceM: asNum(v.remaining_distance_m ?? v.remainingDistanceM),
  };
}

/** game.state enum（字串或 numeric）→ GameState；未知/缺欄位 UNSPECIFIED。 */
export function gameStateFrom(v: unknown): GameState {
  const st = asMappedEnum(v, 'game_state_', { 1: 'front_end', 2: 'loading', 3: 'in_game' });
  if (st === 'front_end') return 'FRONT_END';
  if (st === 'loading') return 'LOADING';
  if (st === 'in_game') return 'IN_GAME';
  return 'UNSPECIFIED';
}

/**
 * header.sequence 去重：連續相同 sequence 視為同一幀重送，丟棄。
 * sequence 缺失（null）不去重；reset() 於重連時呼叫。
 */
export class SequenceDeduper {
  private last: number | null = null;
  /** 回傳 true = 新幀接受；false = 重複幀丟棄。 */
  accept(sequence: number | null): boolean {
    if (sequence === null) return true;
    if (sequence === this.last) return false;
    this.last = sequence;
    return true;
  }
  reset(): void { this.last = null; }
}

/** LocationName {id, display_name} -> display_name || id；空字串視為缺席。 */
function locationNameFrom(v: unknown): string | null {
  if (!isObj(v)) return asStr(v);
  return asStr(v.display_name ?? v.displayName) ?? asStr(v.id);
}

/** actor.state.location（5.0 optional message）；缺席/非物件回 null。 */
export function locationFrom(v: unknown): LocationTelemetry | null {
  if (!isObj(v)) return null;
  const hierarchy = Array.isArray(v.hierarchy)
    ? v.hierarchy.map(locationNameFrom).filter((n): n is string => n !== null && n.trim() !== '')
    : [];
  return {
    hierarchy,
    jurisdiction: locationNameFrom(v.jurisdiction),
    armisticeZone: Boolean(v.armistice_zone ?? v.armisticeZone),
  };
}

/**
 * tracked_contract delta 快取：details 每 revision 只送一次，之後省略。
 * - 有 details：更新快取並輸出。
 * - 無 details 且有快取：沿用上次 details，revision 更新為本幀值
 *   （新 revision 的 details 尚未到達時亦然）。
 * - 無 details 且快取空：null（不編造合約）。
 * - tracked_contract 缺席：清快取並回 null。重連/斷線呼叫 reset()。
 */
export class TrackedContractCache {
  private cached: TrackedContractTelemetry | null = null;
  reset(): void { this.cached = null; }
  update(raw: unknown): TrackedContractTelemetry | null {
    if (!isObj(raw)) { this.cached = null; return null; }
    const revision = asNum(raw.revision) ?? 0;
    const details = raw.details;
    if (isObj(details)) {
      const objective = details.current_objective ?? details.currentObjective;
      this.cached = {
        revision,
        contractId: asStr(details.contract_id ?? details.contractId) ?? '',
        title: asStr(details.title) ?? '',
        giverName: asStr(details.giver_name ?? details.giverName),
        currentObjective: isObj(objective) ? asStr(objective.text) : asStr(objective),
        objectivesCompleted: asNum(details.objectives_completed ?? details.objectivesCompleted) ?? 0,
        objectivesTotal: asNum(details.objectives_total ?? details.objectivesTotal) ?? 0,
        endsAtUnixMs: asNum(details.ends_at_unix_ms ?? details.endsAtUnixMs),
      };
      return { ...this.cached };
    }
    if (!this.cached) return null;
    this.cached = { ...this.cached, revision };
    return { ...this.cached };
  }
}

/** game.debug（5.0 GameDebugInfo optional message）；缺席回 null，子訊息缺席欄位 null。 */
export function gameDebugFrom(v: unknown): GameDebugTelemetry | null {
  if (!isObj(v)) return null;
  const vram = isObj(v.vram) ? v.vram : null;
  const network = isObj(v.network) ? v.network : null;
  const server = isObj(v.server) ? v.server : null;
  return {
    fps: asNum(v.fps),
    frameTimeMs: asNum(v.frame_time_ms ?? v.frameTimeMs),
    mainThreadMs: asNum(v.main_thread_ms ?? v.mainThreadMs),
    renderThreadMs: asNum(v.render_thread_ms ?? v.renderThreadMs),
    gpuMs: asNum(v.gpu_ms ?? v.gpuMs),
    vramUsedMb: vram ? asNum(vram.used_mb ?? vram.usedMb) : null,
    vramBudgetMb: vram ? asNum(vram.budget_mb ?? vram.budgetMb) : null,
    networkPingMs: network ? asNum(network.ping_ms ?? network.pingMs) : null,
    networkPacketLossPercent: network
      ? asNum(network.packet_loss_percent ?? network.packetLossPercent) : null,
    networkBpsIn: network ? asNum(network.bits_per_second_in ?? network.bitsPerSecondIn) : null,
    networkBpsOut: network ? asNum(network.bits_per_second_out ?? network.bitsPerSecondOut) : null,
    serverFps: server ? asNum(server.fps) : null,
    serverMinFrameTimeMs: server ? asNum(server.min_frame_time_ms ?? server.minFrameTimeMs) : null,
    serverMaxFrameTimeMs: server ? asNum(server.max_frame_time_ms ?? server.maxFrameTimeMs) : null,
    serverHitchCount: server ? asNum(server.hitch_count ?? server.hitchCount) : null,
    universeTimeUnixMs: asNum(v.universe_time_unix_ms ?? v.universeTimeUnixMs),
  };
}

/**
 * 欄位映射：優先文件真實路徑（actor.* / vehicle.state.*），
 * 對不到再以舊候選鍵名在對應子樹搜尋；仍對不到維持 null，不編造資料。
 */
export function mapGrpcMessage(
  msg: unknown, now = Date.now(), hz = 0, contractCache?: TrackedContractCache,
): TelemetrySnapshot {
  const snap = emptySnapshot(now);
  snap.source = 'grpc';
  snap.connected = true;
  snap.hz = hz;
  snap.schemaVersion = TELEMETRY_SCHEMA_VERSION;
  snap.headerSequence = asNum(getPath(msg, 'header.sequence'));
  snap.gameTimeUnixMs = asNum(getPath(msg, 'header.game_time_unix_ms'));
  snap.gameState = gameStateFrom(getPath(msg, 'game.state'));
  snap.menuOpen = asBool(getPath(msg, 'game.menu_open')) === true;

  const actor = getPath(msg, 'actor');
  const vehicle = getPath(msg, 'vehicle');
  const vState = getPath(msg, 'vehicle.state');
  const flight = getPath(msg, 'vehicle.state.flight');
  const inst = getPath(msg, 'vehicle.state.flight.instruments');
  const fState = getPath(msg, 'vehicle.state.flight.state');
  const vitals = getPath(msg, 'actor.vitals');
  const env = getPath(msg, 'actor.environment');

  snap.shardId = asStr(getPath(msg, 'game.debug.shard_id'))
    ?? pickString(msg, ['shard_id', 'shardId', 'shardid']);
  snap.shardName = asStr(getPath(msg, 'game.debug.shard_name'))
    ?? pickString(msg, ['shard_name', 'shardName', 'shardname']);
  snap.shardSource = snap.shardId || snap.shardName ? 'telemetry' : null;
  snap.debugInfo = gameDebugFrom(getPath(msg, 'game.debug'));
  // 5.0 context：location / tracked_contract / crime_stat。
  // P0：actor.state.player_name 明確忽略，永不讀取、儲存或輸出。
  const actorState = getPath(msg, 'actor.state');
  if (isObj(actorState)) {
    snap.locationInfo = locationFrom(actorState.location);
    if (snap.locationInfo) {
      snap.location = snap.locationInfo.hierarchy.length
        ? snap.locationInfo.hierarchy[snap.locationInfo.hierarchy.length - 1] : null;
      snap.zoneStatus = { armistice: snap.locationInfo.armisticeZone, monitored: null };
    }
    snap.crimeStat = asNum(actorState.crime_stat ?? actorState.crimeStat) ?? 0;
  }
  snap.trackedContract = (contractCache ?? new TrackedContractCache())
    .update(isObj(actorState) ? actorState.tracked_contract : undefined);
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
  // 5.0 shields.level 與 faces 分開映射；faces 缺席維持 []（UI 以 level 顯示整體），
  // 不再把 level 合成為單面，避免與 1-face bubble 混淆。
  const shieldLevelPercent = isObj(shieldsObj) ? ratioPct(shieldsObj.level) : ratioPct(shieldsObj);
  let shields = shieldFaces(isObj(shieldsObj) ? shieldsObj.faces : undefined);
  if (!shields.length && !isObj(shieldsObj)) {
    shields = pickNumberArray(vehicle ?? msg, ['shield_faces', 'shieldFaces', 'shield_percents']);
  }
  const quantumTravel = quantumTravelFrom(getPath(vState, 'quantum_travel'));
  const masterModeSpooled = asBool(getPath(vState, 'master_mode.spooled'));

  const boost = getPath(inst, 'boost');
  snap.ship = {
    headingDeg: asNum(getPath(inst, 'heading')) ?? pickNumber(vehicle ?? msg, ['heading', 'heading_deg', 'headingDeg', 'compass_heading']),
    radarAltitudeM: asNum(getPath(inst, 'radar_altitude')) ?? pickNumber(vehicle ?? msg, ['radar_altitude', 'radarAltitude', 'radar_altitude_m', 'agl', 'altitude_agl']),
    altitudeM: isObj(inst) ? asNum(inst.altitude) : pickNumber(vehicle ?? msg, ['altitude', 'altitude_m', 'altitudeM', 'asl']),
    verticalSpeedMps: asNum(getPath(inst, 'vertical_speed_indicator')) ?? pickNumber(vehicle ?? msg, ['vertical_speed', 'verticalSpeed', 'vertical_velocity', 'vspeed', 'climb_rate']),
    speedMps: asNum(getPath(inst, 'speed')) ?? pickNumber(vehicle ?? msg, ['speed', 'speed_mps', 'speedMps', 'velocity_magnitude', 'ground_speed']),
    gForce: asNum(getPath(inst, 'g_meter')) ?? pickNumber(vehicle ?? msg, ['g_force', 'gForce', 'gforce', 'g_load']),
    shields,
    shieldLevelPercent,
    hullPercent: isObj(vState) ? ratioPct(vState.health) : pct(pickNumber(vehicle ?? msg, ['hull_percent', 'hullPercent', 'hull_health', 'ship_health'])),
    h2FuelPercent: ratioPct(getPath(inst, 'hydrogen_fuel')) ?? pct(pickNumber(vehicle ?? msg, ['h2_fuel_percent', 'h2FuelPercent', 'hydrogen_fuel', 'fuel_percent', 'fuelPercent'])),
    // 5.0 quantum_fuel 為 optional：缺欄位 null，明確 0 = 空油箱保留 0%。
    qtFuelPercent: isObj(inst) ? ratioPct(inst.quantum_fuel)
      : pct(pickNumber(vehicle ?? msg, ['qt_fuel_percent', 'qtFuelPercent', 'quantum_fuel', 'quantum_fuel_percent'])),
    boostPercent: ratioPct(isObj(boost) ? (boost.reserves ?? boost.level ?? boost.percent) : boost)
      ?? pct(pickNumber(vehicle ?? msg, ['boost_percent', 'boostPercent', 'boost_fuel'])),
    gearDown: deploymentBool(getPath(fState, 'gear')) ?? asBool(getPath(fState, 'is_landed'))
      ?? pickBool(vehicle ?? msg, ['gear_down', 'gearDown', 'landing_gear', 'landingGearDeployed']),
    gearState: deploymentState(getPath(fState, 'gear')),
    vtol: deploymentBool(getPath(fState, 'vtol')) ?? pickBool(vehicle ?? msg, ['vtol', 'vtol_engaged', 'vtolEngaged']),
    vtolState: deploymentState(getPath(fState, 'vtol')),
    masterMode: (() => {
      const rawMasterMode = getPath(vState, 'master_mode');
      // master_mode 為物件時只認 mode 欄位：UNSPECIFIED 經 asMappedEnum 回 null，
      // 不可再 fallback asStr(rawMasterMode) 把原始 enum 字串漏出。
      const m = asMappedEnum(getPath(vState, 'master_mode.mode'), 'vehicle_master_mode_',
        { 1: 'navigation', 2: 'scm', 3: 'stealth' })
        ?? (isObj(rawMasterMode) ? null : asStr(rawMasterMode))
        ?? pickString(vehicle ?? msg, ['master_mode', 'masterMode', 'flight_mode', 'mode']);
      return m === null || /unspecified/i.test(m) ? null : m.toUpperCase();
    })(),
    masterModeSpooled,
    quantumTravel,
    // quantumReady：有 quantum_travel 時 idle 且 spool>=99；缺席 fallback master_mode.spooled。
    quantumReady: quantumTravel !== null
      ? quantumTravel.state === 'idle' && quantumTravel.spoolPercent >= 99
      : masterModeSpooled
        ?? pickBool(vehicle ?? msg, ['quantum_ready', 'quantumReady', 'qt_ready', 'spool_complete', 'spooled']),
    // quantumActive：僅 traveling（aligning 不算）；無 quantum_travel 時舊候選鍵 fallback。
    quantumActive: quantumTravel !== null
      ? quantumTravel.state === 'traveling'
      : pickBool(vehicle ?? msg, ['quantum_active', 'quantumActive', 'in_quantum']),
    missileLock: missileFromAnnunciators(getPath(vState, 'annunciators'))
      ?? pickBool(vehicle ?? msg, ['missile_lock', 'missileLock', 'missile_warning', 'locked_by_missile']),
    subsystems: subsystemsFrom(getPath(vState, 'power')),
    annunciators: annunciatorsFrom(getPath(vState, 'annunciators')),
    manufacturer: asStr(getPath(vState, 'manufacturer'))
      ?? pickString(vehicle ?? msg, ['manufacturer', 'manufacturer_name', 'make']),
    vehicleType: asMappedEnum(getPath(vState, 'type'), 'vehicle_type_',
      { 1: 'spaceship', 2: 'ground', 3: 'gravlev', 4: 'boat' })
      ?? asMappedEnum(getPath(vState, 'vehicle_type'), 'vehicle_type_',
        { 1: 'spaceship', 2: 'ground', 3: 'gravlev', 4: 'boat' })
      ?? asMappedEnum(pickString(vehicle ?? msg, ['vehicle_type', 'vehicleType', 'ship_type', 'vehicle_class']),
        'vehicle_type_', { 1: 'spaceship', 2: 'ground', 3: 'gravlev', 4: 'boat' }),
    isLanded: asBool(getPath(fState, 'is_landed')) ?? asBool(getPath(vState, 'is_landed'))
      ?? pickBool(vehicle ?? msg, ['is_landed', 'isLanded', 'landed']),
    lightsEnabled: asBool(getPath(vState, 'lights_enabled')) ?? asBool(getPath(fState, 'lights'))
      ?? asBool(getPath(vState, 'lights'))
      ?? pickBool(vehicle ?? msg, ['lights_enabled', 'lightsEnabled', 'lights_on', 'exterior_lights']),
    doorsOpen: (() => {
      const doors = getPath(vState, 'doors') ?? getPath(fState, 'doors');
      if (isObj(doors)) {
        const openState = doors.open_state ?? doors.openState;
        if (openState !== undefined) {
          // DOOR_OPEN_STATE_OPENED/OPENED/1 = true；CLOSED/2 = false；0/UNSPECIFIED = null
          const st = asMappedEnum(openState, 'door_open_state_', { 1: 'opened', 2: 'closed' });
          if (st === 'opened' || st === 'open' || st === 'opening') return true;
          if (st === 'closed' || st === 'closing') return false;
          if (st === null) return null;
        }
        const open = asBool(doors.open ?? doors.is_open);
        if (open !== null) return open;
        const st = asEnumStr(doors.state ?? doors.status);
        if (st === 'open' || st === 'opening') return true;
        if (st === 'closed' || st === 'closing' || st === 'locked') return false;
      }
      return pickBool(vehicle ?? msg, ['doors_open', 'doorsOpen', 'door_open', 'is_door_open']);
    })(),
    doorsLocked: (() => {
      const doors = getPath(vState, 'doors') ?? getPath(fState, 'doors');
      if (isObj(doors)) {
        const lockState = doors.lock_state ?? doors.lockState;
        if (lockState !== undefined) {
          // DOOR_LOCK_STATE_LOCKED/LOCKED/2 = true；UNLOCKED/1 = false；0/UNSPECIFIED = null
          const st = asMappedEnum(lockState, 'door_lock_state_', { 1: 'unlocked', 2: 'locked' });
          if (st === 'locked') return true;
          if (st === 'unlocked') return false;
          if (st === null) return null;
        }
        const locked = asBool(doors.locked ?? doors.is_locked);
        if (locked !== null) return locked;
        const st = asEnumStr(doors.state ?? doors.status);
        if (st === 'locked') return true;
        if (st === 'unlocked' || st === 'open') return false;
      }
      return pickBool(vehicle ?? msg, ['doors_locked', 'doorsLocked', 'door_locked', 'is_door_locked']);
    })(),
    transformation: asMappedEnum(getPath(vState, 'transformation'),
      'vehicle_component_deployment_state_',
      { 1: 'retracted', 2: 'deploying', 3: 'deployed', 4: 'retracting' })
      ?? asMappedEnum(getPath(fState, 'transformation'),
        'vehicle_component_deployment_state_',
        { 1: 'retracted', 2: 'deploying', 3: 'deployed', 4: 'retracting' })
      ?? asMappedEnum(pickString(vehicle ?? msg, ['transformation_state', 'transformationState']),
        'vehicle_component_deployment_state_',
        { 1: 'retracted', 2: 'deploying', 3: 'deployed', 4: 'retracting' }),
    atmosphericDensity: asNum(getPath(inst, 'atmospheric_density'))
      ?? asNum(getPath(vState, 'atmospheric_density'))
      ?? asNum(getPath(env, 'atmospheric_density'))
      ?? pickNumber(vehicle ?? msg, ['atmospheric_density', 'atmosphericDensity', 'air_density']),
    ifcs: ifcsFrom([
      getPath(flight, 'settings'), getPath(vState, 'ifcs'), getPath(fState, 'ifcs'),
      getPath(flight, 'ifcs'), getPath(vState, 'flight.ifcs'),
    ], vehicle ?? msg),
    countermeasures: countermeasuresFrom(
      getPath(vState, 'countermeasures')
        ?? getPath(vState, 'weapons.countermeasures')
        ?? getPath(msg, 'weapons.countermeasures')
        ?? getPath(msg, 'countermeasures'),
      vehicle ?? msg,
    ),
    weapons: weaponsFrom(
      getPath(vState, 'weapons') ?? getPath(msg, 'weapons') ?? getPath(vState, 'weapon'),
      vehicle ?? msg,
    ),
  };
  // TASK-010M2A turret night vision: msg.turret.light_amplification
  // merges into LAMP state when a turret frame is present (on if either
  // source is on; known-off only when a source reports off).
  if (isObj(getPath(msg, 'turret'))) {
    const turretLight = asBool(getPath(msg, 'turret.light_amplification'));
    if (turretLight !== null) {
      const shipLight = snap.ship.ifcs.lightAmplification;
      snap.ship.ifcs.lightAmplification = shipLight === true || turretLight === true
        ? true
        : (shipLight ?? turretLight);
    }
  }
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
    locomotion: asMappedEnum(getPath(actor, 'state.locomotion'),
      'actor_locomotion_state_', { 1: 'on_foot', 2: 'eva', 3: 'seated' })
      ?? asMappedEnum(pickString(actor ?? msg, ['locomotion', 'locomotion_state', 'movement_state']),
        'actor_locomotion_state_', { 1: 'on_foot', 2: 'eva', 3: 'seated' }),
    crewRole: asMappedEnum(getPath(actor, 'state.crew_role'),
      'actor_crew_role_', { 1: 'pilot', 2: 'gunner', 3: 'crew' })
      ?? asMappedEnum(pickString(actor ?? msg, ['crew_role', 'crewRole', 'seat_role']),
        'actor_crew_role_', { 1: 'pilot', 2: 'gunner', 3: 'crew' }),
    intoxicationLevel: ratioPct(getPath(vitals, 'intoxication_level') ?? getPath(vitals, 'intoxication'))
      ?? pct(pickNumber(actor ?? msg, ['intoxication_level', 'intoxicationLevel', 'intoxication'])),
    operatorMode: operatorModeFrom(getPath(actor, 'state.operator_mode')),
  };
  // events.events discrete game events (proto GameEventType):
  // ACTOR_DEAD = 2 / ACTOR_DOWNED = 6 -> death voice (TASK-010S4B:
  // SC 5.0 LIVE emits DOWNED for suicide/incapacitation, not DEAD);
  // ACTOR_LEAVE_SEAT = 4 -> engines reminder trigger (TASK-010S2).
  const eventList = getPath(msg, 'events.events');
  const hasEvent = (code: number, name: string) =>
    Array.isArray(eventList) && eventList.some((ev) => {
      if (!isObj(ev)) return false;
      const type = unwrapAvailability(ev.type);
      return type === code || String(type).toUpperCase().includes(name);
    });
  snap.actorDead = hasEvent(2, 'ACTOR_DEAD') || hasEvent(6, 'ACTOR_DOWNED');
  snap.actorLeftSeat = hasEvent(4, 'ACTOR_LEAVE_SEAT');
  // TASK-010S4 diagnostics: capture the raw (sanitized, non-PII)
  // events.events payload whenever it is non-empty, so one PTU test
  // proves the exact GameEventType values SC 5.0 emits for death /
  // leave-seat instead of guessing from the mapped booleans.
  if (Array.isArray(eventList) && eventList.length > 0) {
    recordDiag('grpc-events',
      `events=${JSON.stringify(sanitizeDiagValue(eventList))}`
      + ` actorDead=${snap.actorDead} actorLeftSeat=${snap.actorLeftSeat}`
      + ` inShip=${snap.inShip} gameState=${snap.gameState}`);
  }
  snap.environment = {
    gravityG: asNum(getPath(vitals, 'gravity')) ?? pickNumber(actor ?? msg, ['gravity', 'gravity_g', 'gravityG']),
    pressureKpa: asNum(getPath(vitals, 'pressure')) ?? pickNumber(actor ?? msg, ['pressure', 'pressure_kpa', 'atmospheric_pressure']),
    ambientTempC: asNum(getPath(env, 'external_temperature')) ?? pickNumber(actor ?? msg, ['ambient_temp', 'ambientTemp', 'temperature', 'env_temperature']),
    radiation: asNum(getPath(env, 'ambient_radiation_rate')) ?? pickNumber(actor ?? msg, ['radiation', 'radiation_level', 'radiationLevel']),
    radiationLabel: pickString(actor ?? msg, ['radiation_label', 'radiationLabel']),
    breathableAtmosphere: asBool(getPath(env, 'breathable_atmosphere'))
      ?? pickBool(actor ?? msg, ['breathable_atmosphere', 'breathableAtmosphere', 'breathable']),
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

/** 內建官方 proto 目錄（resources/proto/cig-sc-5.0.0）解析：dev 與 dist/main 皆可。 */
export function resolveBundledProtoDir(startDir: string = __dirname): string | null {
  const rel = path.join('resources', 'proto', 'cig-sc-5.0.0');
  const candidates: string[] = [];
  let dir = startDir;
  for (let i = 0; i < 8; i++) {
    candidates.push(path.join(dir, rel));
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, rel));
    candidates.push(path.join(resourcesPath, 'app.asar', rel));
  }
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'sc', 'game', 'telemetry', 'v1', 'api.proto'))) return c;
  }
  return null;
}

/** 每個 gRPC call 的認證 metadata（Bearer 前綴大小寫敏感）。 */
export function buildAuthMetadata(passphrase: string): grpc.Metadata {
  const metadata = new grpc.Metadata();
  metadata.add('authorization', `Bearer ${passphrase}`);
  return metadata;
}

/** gRPC status code（16=UNAUTHENTICATED, 8=RESOURCE_EXHAUSTED, 14=UNAVAILABLE）。 */
export function grpcErrorCode(err: unknown): number | null {
  if (isObj(err) && typeof err.code === 'number') return err.code;
  return null;
}

/**
 * 重連延遲決策：UNAUTHENTICATED 回 null（不重連，避免錯誤 passphrase 風暴）；
 * RESOURCE_EXHAUSTED 至少 1500ms；其餘用目前 backoff。
 */
export function reconnectDelayMs(err: unknown, backoffMs: number): number | null {
  const code = grpcErrorCode(err);
  if (code === 16) return null;
  if (code === 8) return Math.max(backoffMs, 1500);
  return backoffMs;
}

export interface GrpcClientDeps {
  /** 測試注入：取代 proto 載入 + service 建立，回傳串流 call（EventEmitter 形狀）。 */
  createStream?: (address: string, metadata: grpc.Metadata) => any;
  /** 測試注入：覆寫內建 proto 目錄解析。 */
  protoDir?: string | null;
  /** 測試注入：mock ListTriggerableActions unary（回傳 raw proto 形狀）。 */
  listTriggerableActions?: (metadata: grpc.Metadata) => Promise<unknown>;
  /** 測試注入：mock TriggerGameAction unary（回傳 raw proto 形狀）。 */
  triggerGameAction?: (
    request: { action_name: string; hold_ms?: number },
    metadata: grpc.Metadata,
  ) => Promise<unknown>;
  /** 已發現安全動作狀態推送（連線發現/手動刷新/斷線清空）。 */
  onActionsUpdate?: (state: ActionsState) => void;
}

export class GrpcTelemetryClient {
  private client: any = null;
  private call: any = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private backoffMs = 1000;
  private stopped = true;
  private msgTimes: number[] = [];
  private fuelGuard = new FuelZeroGuard();
  private deduper = new SequenceDeduper();
  private contractCache = new TrackedContractCache();
  private passphrase = '';
  private actionsState: ActionsState = EMPTY_ACTIONS_STATE;
  private discoveryStarted = false;
  private discoveryInFlight = false;
  // TASK-010N: re-discover actions after entering a seat / ship change
  // (ship-only actions only appear in ListTriggerableActions then).
  private prevInShipForDiscovery: boolean | null = null;
  private prevShipNameForDiscovery: string | null = null;
  private discoveryDebounceTimer: NodeJS.Timeout | null = null;
  private discoveryGeneration = 0;
  status: GrpcStatus = { state: 'disabled', message: '尚未啟動' };
  lastSnapshotAt = 0;

  constructor(
    private onSnapshot: (s: TelemetrySnapshot) => void,
    private onStatus: (s: GrpcStatus) => void,
    private deps: GrpcClientDeps = {},
  ) {}

  private setStatus(state: GrpcState, message: string): void {
    this.status = { state, message: redactDebugText(message) };
    this.onStatus(this.status);
  }

  start(host: string, port: number, passphrase: string): void {
    this.stop();
    this.stopped = false;
    this.backoffMs = 1000;
    this.deduper.reset();
    this.contractCache.reset();
    this.passphrase = typeof passphrase === 'string' ? passphrase.trim() : '';
    setActivePassphraseForRedaction(this.passphrase);
    if (!this.passphrase) {
      this.setStatus('auth-required',
        `尚未設定 Game Telemetry passphrase，未嘗試連線（降級 Simulator）。${PASSPHRASE_HINT_ZH}`);
      return;
    }
    this.connect(host, port);
  }

  private connect(host: string, port: number): void {
    if (this.stopped) return;
    this.deduper.reset(); // 重連後新串流 sequence 從頭接受
    this.contractCache.reset(); // 重連後合約 details 重新接收，不沿用舊快取
    this.setStatus('connecting', `連線 ${host}:${port}（官方 SDK sc-5.0.0 proto）…`);
    try {
      if (this.deps.createStream) {
        this.call = this.deps.createStream(`${host}:${port}`, buildAuthMetadata(this.passphrase));
      } else {
        const protoDir = this.deps.protoDir !== undefined
          ? this.deps.protoDir : resolveBundledProtoDir();
        if (!protoDir) {
          this.setStatus('error', '找不到內建官方 .proto（resources/proto/cig-sc-5.0.0），已降級 Simulator。');
          return;
        }
        const def = protoLoader.loadSync(
          path.join(protoDir, 'sc', 'game', 'telemetry', 'v1', 'api.proto'),
          {
            keepCase: true, longs: Number, enums: String,
            // defaults: true 補回非 optional scalar 省略於 wire 的 0/false；
            // proto3 optional 缺席仍 undefined、明確 0 仍 0（presence 不受影響）。
            defaults: true, oneofs: true, includeDirs: [protoDir],
          },
        );
        const pkg = grpc.loadPackageDefinition(def);
        const found = findServiceCtor(pkg);
        if (!found) {
          this.setStatus('error', '內建 .proto 中找不到 Telemetry 串流 service（已降級 Simulator）。');
          return;
        }
        this.client = new found.ctor(`${host}:${port}`, grpc.credentials.createInsecure());
        const fn = this.client[found.method];
        if (typeof fn !== 'function') throw new Error(`method ${found.method} 不存在`);
        this.call = fn.call(this.client, {}, buildAuthMetadata(this.passphrase));
      }
    } catch (err) {
      this.scheduleReconnect(host, port, err);
      return;
    }
    // 捕捉本次 call：舊串流（已 cleanup/cancel）在新連線後遲到的事件一律忽略，
    // 避免 UNAUTHENTICATED 後的 stale 'end' 又排重連或覆寫狀態。
    const call = this.call;
    call.on('data', (msg: unknown) => {
      if (this.call !== call) return;
      const sequence = asNum(getPath(msg, 'header.sequence'));
      if (!this.deduper.accept(sequence)) return; // 重複幀丟棄
      const now = Date.now();
      this.lastSnapshotAt = now;
      this.msgTimes.push(now);
      this.msgTimes = this.msgTimes.filter((t) => now - t < 2000);
      const hz = this.msgTimes.length / 2;
      if (this.status.state !== 'connected') {
        this.backoffMs = 1000;
        this.setStatus('connected', `已連線 ${host}:${port}（Star Citizen 5.0 Telemetry）`);
      }
      if (!this.discoveryStarted) {
        // 連線成立（首幀）後自動發現一次（non-blocking）；重連時 connect() 重置旗標。
        this.discoveryStarted = true;
        void this.refreshActions();
      }
      const snap = this.fuelGuard.apply(
        mapGrpcMessage(msg, now, hz, this.contractCache),
      );
      const enteredSeat = snap.inShip === true
        && this.prevInShipForDiscovery !== true;
      const shipChanged = snap.shipName !== null
        && snap.shipName !== this.prevShipNameForDiscovery;
      this.prevInShipForDiscovery = snap.inShip;
      if (snap.shipName !== null) {
        this.prevShipNameForDiscovery = snap.shipName;
      }
      if (enteredSeat || shipChanged) this.scheduleDiscoveryRefresh();
      this.onSnapshot(snap);
    });
    call.on('error', (err: Error) => {
      if (this.call !== call) return;
      this.scheduleReconnect(host, port, err);
    });
    call.on('end', () => {
      if (this.call !== call) return;
      this.scheduleReconnect(host, port, new Error('串流結束'));
    });
  }

  private scheduleReconnect(host: string, port: number, err: unknown): void {
    this.contractCache.reset(); // 斷線即清合約快取
    this.resetActions(); // 斷線即清已發現動作，UI 按鈕全停用
    if (this.stopped) return;
    const code = grpcErrorCode(err);
    const delay = reconnectDelayMs(err, this.backoffMs);
    this.cleanupCall();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (delay === null) {
      // UNAUTHENTICATED：passphrase 錯誤或已重新產生；不排重連，避免重試風暴。
      this.setStatus('auth-required',
        `passphrase 認證失敗（可能錯誤或已在遊戲內重新產生），已停止重連。${PASSPHRASE_HINT_ZH}貼上後按重新連線。`);
      return;
    }
    if (code === 8) {
      this.setStatus('error',
        `遊戲 Telemetry 暫時限流（RESOURCE_EXHAUSTED），${Math.round(delay / 100) / 10} 秒後重連。請勿連續以錯誤 passphrase 嘗試。`);
    } else if (code === 14) {
      this.setStatus('error',
        `無法連線（UNAVAILABLE）：請先在遊戲內啟用 Game Telemetry（Options > Comms, FOIP, VR & Head Tracking > Game Telemetry），並確認遊戲已啟動。${Math.round(delay / 1000)} 秒後重連（期間降級 Simulator）。`);
    } else {
      const msg = err instanceof Error ? err.message : String(err);
      this.setStatus('error', `gRPC 連線失敗：${redactDebugText(msg)}。${Math.round(delay / 1000)} 秒後重連（期間降級 Simulator）。`);
    }
    this.reconnectTimer = setTimeout(() => this.connect(host, port), delay);
    this.backoffMs = Math.min(Math.max(this.backoffMs * 2, delay), 30000); // 指數退避，上限 30 秒
  }

  private cleanupCall(): void {
    const oldCall = this.call;
    const oldClient = this.client;
    this.call = null;
    this.client = null;
    try {
      oldCall?.removeAllListeners?.();
      // @grpc/grpc-js 在 cancel() 後會於下一個 tick emit 'error' (1 CANCELLED)；
      // 若無 error listener，Node 會拋出 Uncaught Exception 崩潰主程序。
      oldCall?.on?.('error', () => { /* ignore cancelled stream error */ });
    } catch { /* ignore */ }
    try { oldCall?.cancel?.(); } catch { /* ignore */ }
    try { oldClient?.close?.(); } catch { /* ignore */ }
  }

  // ---- TriggerGameAction / ListTriggerableActions（TASK-010D）----

  private pushActions(state: ActionsState): void {
    this.actionsState = state;
    this.deps.onActionsUpdate?.(state);
  }

  private scheduleDiscoveryRefresh(): void {
    if (this.discoveryDebounceTimer) {
      clearTimeout(this.discoveryDebounceTimer);
    }
    this.discoveryDebounceTimer = setTimeout(() => {
      this.discoveryDebounceTimer = null;
      if (!this.stopped) void this.refreshActions();
    }, 1500);
    this.discoveryDebounceTimer.unref?.();
  }

  private resetActions(): void {
    if (this.discoveryDebounceTimer) {
      clearTimeout(this.discoveryDebounceTimer);
      this.discoveryDebounceTimer = null;
    }
    this.prevInShipForDiscovery = null;
    this.prevShipNameForDiscovery = null;
    this.discoveryStarted = false;
    this.discoveryInFlight = false; // 舊 discovery 已失效，不得擋重連後的新發現
    this.discoveryGeneration += 1; // 使進行中的 discovery 結果失效
    if (this.actionsState !== EMPTY_ACTIONS_STATE) {
      this.pushActions(EMPTY_ACTIONS_STATE);
    }
  }

  /** 目前已發現安全動作狀態（唯讀快照）。 */
  get currentActionsState(): ActionsState { return this.actionsState; }

  private callUnary(method: string, request: unknown): Promise<unknown> {
    const metadata = buildAuthMetadata(this.passphrase);
    if (method === 'ListTriggerableActions' && this.deps.listTriggerableActions) {
      return this.deps.listTriggerableActions(metadata);
    }
    if (method === 'TriggerGameAction' && this.deps.triggerGameAction) {
      return this.deps.triggerGameAction(
        request as { action_name: string; hold_ms?: number }, metadata);
    }
    if (!this.client) {
      return Promise.reject(new Error('gRPC client 未連線'));
    }
    const fn = this.client[method]
      ?? this.client[method.charAt(0).toLowerCase() + method.slice(1)];
    if (typeof fn !== 'function') {
      return Promise.reject(new Error(`${method} 不存在於 Telemetry service`));
    }
    return new Promise((resolve, reject) => {
      fn.call(this.client, request, metadata,
        { deadline: Date.now() + 5000 },
        (err: Error | null, res: unknown) => (err ? reject(err) : resolve(res)));
    });
  }

  /**
   * ListTriggerableActions（5s deadline + Bearer metadata）：回傳全部
   * 已發現動作清單（僅去重/去空名）；錯誤訊息一律遮蔽 passphrase。
   */
  async listTriggerableActions(): Promise<{
    ok: boolean; actions: TriggerableActionInfo[]; error?: string;
  }> {
    if (!this.passphrase) {
      return { ok: false, actions: [], error: 'passphrase 未設定，未發現動作' };
    }
    try {
      const raw = await this.callUnary('ListTriggerableActions', {});
      const list = isObj(raw) && Array.isArray(raw.actions) ? raw.actions : [];
      const mapped: TriggerableActionInfo[] = list
        .filter(isObj)
        .map((a) => ({
          actionName: asStr(a.action_name ?? a.actionName) ?? '',
          category: asStr(a.category) ?? '',
          holdable: a.holdable === true,
        }));
      return { ok: true, actions: filterSafeActions(mapped).slice(0, 512) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, actions: [], error: redactDebugText(msg).slice(0, 300) };
    }
  }

  /** 發現/刷新已發現動作並推送 ActionsState（連線自動 + 手動重新掃描共用）。 */
  async refreshActions(): Promise<ActionsState> {
    if (this.stopped || !this.passphrase) {
      this.resetActions();
      return EMPTY_ACTIONS_STATE;
    }
    if (this.discoveryInFlight) return this.actionsState;
    this.discoveryInFlight = true;
    const generation = this.discoveryGeneration;
    try {
      const r = await this.listTriggerableActions();
      // 期間已斷線/停止：丟棄結果，不復活已清空的動作清單。
      if (generation !== this.discoveryGeneration || this.stopped) {
        return EMPTY_ACTIONS_STATE;
      }
      const state: ActionsState = r.ok
        ? {
          available: true, actions: r.actions, discoveredAt: Date.now(),
          error: null, lastResult: this.actionsState.lastResult,
        }
        : {
          available: false, actions: [], discoveredAt: null,
          error: r.error ?? '動作發現失敗', lastResult: this.actionsState.lastResult,
        };
      this.pushActions(state);
      return state;
    } finally {
      // 僅本世代可清旗標：斷線後遲到的舊 discovery 不得清掉新世代的 in-flight。
      if (generation === this.discoveryGeneration) {
        this.discoveryInFlight = false;
      }
    }
  }

  /**
   * TriggerGameAction（5s deadline + Bearer metadata）。
   * 防禦縱深：僅空/無效名稱在此直接拒絕、不送 RPC（危險動作按住確認由 ActionGate 把關）。
   * holdMs clamp 0..10000，0/省略為 tap。錯誤/回覆訊息一律遮蔽。
   */
  async triggerGameAction(
    actionName: string, holdMs = 0,
  ): Promise<TriggerActionResult> {
    const clamped = Math.max(0, Math.min(10000,
      Number.isFinite(holdMs) ? Math.floor(holdMs) : 0));
    if (isDeniedAction(actionName)) {
      return {
        ok: false, status: 'BLOCKED', actionName, holdMs: 0,
        message: '動作名稱無效，已阻擋',
      };
    }
    const request: { action_name: string; hold_ms?: number } = {
      action_name: actionName,
      ...(clamped > 0 ? { hold_ms: clamped } : {}),
    };
    try {
      const raw = await this.callUnary('TriggerGameAction', request);
      const status = normalizeTriggerActionStatus(isObj(raw) ? raw.status : undefined);
      const message = isObj(raw) ? asStr(raw.message) : null;
      return {
        ok: status === 'OK', status, actionName, holdMs: clamped,
        message: redactDebugText(message ?? status).slice(0, 300),
      };
    } catch (err) {
      const code = grpcErrorCode(err);
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        status: code === 8 ? 'RATE_LIMITED' : 'FAILED',
        actionName, holdMs: clamped,
        message: redactDebugText(msg).slice(0, 300),
      };
    }
  }

  stop(): void {
    this.contractCache.reset();
    this.resetActions();
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.cleanupCall();
  }
}
