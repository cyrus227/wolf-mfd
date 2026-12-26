import type { TriggerableActionInfo } from './types/actions';
import { UiLanguage, t } from './i18n';

// 動作目錄：危險分類 + UI slot 定義與解析（TASK-010E）。
// 原則：runtime discovery only — slot 只能解析到 ListTriggerableActions
// 實際回傳的動作，永不硬編碼啟用未發現的動作。已發現動作全數開放
// （含射擊/鎖定/雷達 ping）；危險動作不剝除，改由 ActionGate 要求
// confirmedHoldMs >= 2000 的按住確認才送 RPC。

const DANGEROUS_PREFIXES = [
  'v_eject',
  'v_self_destruct',
  'v_jettison',
  'v_emergency_exit',
];

/** 危險子字串（任何位置出現即屬危險，如 v_doors_eject）。 */
const DANGEROUS_SUBSTRINGS = ['eject', 'self_destruct', 'jettison'];

/**
 * 危險動作分類：彈射/自毀/拋貨/緊急離開（v_flightready 非危險，單擊即可）。
 * 命中者仍可出現在已發現清單，但 ActionGate 要求按住確認 >= 2000ms。
 */
export function isDangerousAction(actionName: string): boolean {
  if (typeof actionName !== 'string') return false;
  const name = actionName.trim().toLowerCase();
  if (!name) return false;
  if (DANGEROUS_SUBSTRINGS.some((s) => name.includes(s))) return true;
  return DANGEROUS_PREFIXES.some((p) => name.startsWith(p));
}

/**
 * 相容保留：僅空/非字串的無效名稱回 true，其餘已發現動作一律不拒絕。
 * 危險動作改以 isDangerousAction + 按住確認把關，不再永久 denylist。
 */
export function isDeniedAction(actionName: string): boolean {
  return typeof actionName !== 'string' || actionName.trim() === '';
}

/** 過濾已發現清單：僅移除重複與格式異常項目（保留原順序，危險動作保留）。 */
export function filterSafeActions(
  actions: TriggerableActionInfo[],
): TriggerableActionInfo[] {
  const seen = new Set<string>();
  const out: TriggerableActionInfo[] = [];
  for (const a of actions ?? []) {
    if (!a || typeof a.actionName !== 'string') continue;
    const actionName = a.actionName.trim();
    if (!actionName || seen.has(actionName) || isDeniedAction(actionName)) continue;
    seen.add(actionName);
    out.push({
      actionName,
      category: typeof a.category === 'string' ? a.category : '',
      holdable: a.holdable === true,
    });
  }
  return out;
}

/**
 * 主選單/載入中才阻擋控制；遊戲內暫停/選項選單（menuOpen）不阻擋
 * （Star Citizen 為連線遊戲，暫停選單不停止世界）。
 */
export function isGameMenuBlocked(input: {
  gameState?: string | null;
  source?: string | null;
}): boolean {
  return input.source === 'grpc'
    && (input.gameState === 'FRONT_END' || input.gameState === 'LOADING');
}

const EMOTE_NAME_RE = /(^|_)(emote|emoji|wave|salute|bow|dance|laugh|cheer|clap)(_|$)/;

/**
 * Emote/emoji 動作判定（M2 Suit HUD 用）：名稱含 emote/emoji 或常見
 * emote 動詞片段，或 category 為 emote/social/emoji 類。
 */
export function isEmoteAction(
  action: string | Pick<TriggerableActionInfo, 'actionName' | 'category'>,
  category?: string,
): boolean {
  const actionName = typeof action === 'string' ? action : action?.actionName;
  const cat = (category ?? (typeof action === 'string' ? '' : action?.category) ?? '')
    .trim().toLowerCase();
  if (cat.includes('emote') || cat.includes('emoji') || cat.includes('social')) {
    return true;
  }
  if (typeof actionName !== 'string') return false;
  return EMOTE_NAME_RE.test(actionName.trim().toLowerCase());
}

const LABEL_ACRONYMS = new Set([
  'esp', 'ifcs', 'vtol', 'atc', 'pip', 'hud', 'qt', 'scm', 'eva', 'fps', 'g',
]);
const LABEL_FILLER = new Set(['toggle', 'cycle']);

/**
 * 內部 actionName -> 人讀標籤（M2 UI 用）：去 v_ 前綴與 toggle/cycle
 * 填充詞，縮寫全大寫，其餘 Title Case。例：v_ifcs_toggle_esp -> ESP、
 * v_lights_toggle -> Lights、v_weapon_gimbal_mode -> Weapon Gimbal Mode。
 */
export function formatActionLabel(actionName: string): string {
  if (typeof actionName !== 'string') return '';
  let tokens = actionName.trim().toLowerCase().split(/[\s_-]+/).filter(Boolean);
  if (tokens[0] === 'v') tokens = tokens.slice(1);
  if (tokens.length > 1 && tokens[0] === 'player') tokens = tokens.slice(1);
  const meaningful = tokens.filter((tok) => !LABEL_FILLER.has(tok));
  if (meaningful.length) tokens = meaningful;
  // ifcs 前綴在有其他實詞時省略（ESP/Proximity Assist 等已夠明確）。
  if (tokens.length > 1 && tokens[0] === 'ifcs') tokens = tokens.slice(1);
  if (!tokens.length) return '';
  return tokens.map((tok) => {
    if (LABEL_ACRONYMS.has(tok)) return tok.toUpperCase();
    if (/^\d+$/.test(tok)) return tok;
    return tok.charAt(0).toUpperCase() + tok.slice(1);
  }).join(' ');
}

/** Emote 標籤：去 Emote 前綴（emote_salute -> Salute、v_emote_wave -> Wave）。 */
export function formatEmoteLabel(actionName: string): string {
  const label = formatActionLabel(actionName);
  return label.replace(/^emote\s+/i, '').trim() || label;
}

export type ControlSlotGroup =
  | 'core' | 'systems' | 'ifcs' | 'turrets' | 'weapons' | 'flightAssist'
  | 'subsystems';

export interface ControlSlot {
  id: string;
  labelZh: string;
  labelEn: string;
  group: ControlSlotGroup;
  /** 依序嘗試的候選 actionName（精確比對已發現清單）。 */
  candidateActionNames: string[];
  /** 候選皆未發現時的安全 pattern fallback（仍只比對已發現清單）。 */
  matchPatterns?: RegExp[];
  /** 按住毫秒數（僅解析到的動作 holdable 時才送出，否則 tap）。 */
  holdMs?: number;
}

export interface ResolvedControlSlot {
  slot: ControlSlot;
  /** 解析到的已發現動作；未發現時 null（UI 停用，不編造）。 */
  action: TriggerableActionInfo | null;
}

/** Ship MFD slots：Core 4 + Ship Systems + IFCS/Vision/Comms + Remote Turrets。 */
export const SHIP_MFD_CONTROL_SLOTS: ControlSlot[] = [
  {
    id: 'gear', labelZh: '起落架', labelEn: 'GEAR', group: 'core',
    candidateActionNames: ['v_toggle_landing_system'],
    matchPatterns: [/landing_system/],
  },
  {
    id: 'vtol', labelZh: 'VTOL', labelEn: 'VTOL', group: 'core',
    candidateActionNames: ['v_vtol_toggle', 'v_toggle_vtol'],
    matchPatterns: [/^v_vtol/],
  },
  {
    id: 'masterMode', labelZh: 'MASTER MODE', labelEn: 'MASTER MODE', group: 'core',
    candidateActionNames: ['v_master_mode_cycle_long', 'v_master_mode_cycle'],
    matchPatterns: [/^v_master_mode/],
    holdMs: 400,
  },
  {
    id: 'qt', labelZh: '量子 QT', labelEn: 'QT', group: 'core',
    candidateActionNames: ['v_toggle_qdrive_engagement', 'v_toggle_qdrive'],
    matchPatterns: [/qdrive/],
    holdMs: 500,
  },
  {
    id: 'lights', labelZh: '燈光', labelEn: 'LIGHTS', group: 'systems',
    candidateActionNames: ['v_lights_toggle', 'v_toggle_lights', 'v_lights'],
    matchPatterns: [/^v_lights/],
  },
  {
    id: 'doors', labelZh: '艙門/門鎖', labelEn: 'DOORS/LOCKS', group: 'systems',
    candidateActionNames: [
      'v_doors_toggle_all', 'v_doors_toggle', 'v_toggle_all_doors',
      'v_doors_open_close_all', 'v_doors_lock_toggle_all', 'v_doors_lock_toggle',
    ],
    matchPatterns: [/^v_doors/],
  },
  {
    id: 'transform', labelZh: '變形 / 構型', labelEn: 'TRANSFORM', group: 'systems',
    candidateActionNames: [
      'v_toggle_configuration', 'v_transform_toggle',
      'v_flight_configuration_toggle',
    ],
    matchPatterns: [/transform|configuration|wing_fold|hull_config/i],
  },
  {
    id: 'power', labelZh: '電力', labelEn: 'POWER', group: 'systems',
    candidateActionNames: ['v_power_toggle', 'v_toggle_power', 'v_power_all_toggle'],
    // 錨定結尾：不可搶 v_power_toggle_weapons/thrusters/shields 子系統動作。
    matchPatterns: [/^v_power_(toggle|all)$/],
  },
  {
    id: 'operatorMode', labelZh: '模式', labelEn: 'OPERATOR MODE', group: 'systems',
    candidateActionNames: ['v_operator_mode_cycle', 'v_operator_mode_toggle'],
    matchPatterns: [/^v_operator_mode/],
  },
  {
    id: 'coupled', labelZh: 'Coupled', labelEn: 'COUPLED', group: 'ifcs',
    candidateActionNames: [
      'v_ifcs_toggle_vector_decoupling',
      'v_ifcs_toggle_coupled_mode', 'v_ifcs_coupled_toggle', 'v_ifcs_toggle_coupled',
    ],
    matchPatterns: [/decoupl|coupled/],
  },
  {
    id: 'gSafe', labelZh: 'G-Safe', labelEn: 'G-SAFE', group: 'ifcs',
    candidateActionNames: [
      'v_ifcs_toggle_gforce_safety', 'v_ifcs_toggle_g_safe', 'v_ifcs_g_safe_toggle',
    ],
    matchPatterns: [/g_?force_?safe|g_?safe/],
  },
  {
    id: 'speedLimiter', labelZh: 'Speed Limiter', labelEn: 'LIMITER', group: 'ifcs',
    candidateActionNames: [
      'v_ifcs_toggle_speed_limiter', 'v_ifcs_speed_limiter_toggle',
    ],
    matchPatterns: [/speed_limiter|limiter/],
  },
  {
    id: 'nightVision', labelZh: '夜視', labelEn: 'NIGHT VISION', group: 'ifcs',
    candidateActionNames: [
      'v_light_amplification_toggle', 'v_night_vision_toggle',
      'v_toggle_light_amplification', 'v_toggle_night_vision',
    ],
    matchPatterns: [/light_amplification|night_vision/],
  },
  {
    id: 'atc', labelZh: '呼叫塔台', labelEn: 'ATC', group: 'ifcs',
    candidateActionNames: [
      'v_atc_request_landing', 'v_atc_request', 'v_atc_call', 'v_atc_toggle',
    ],
    matchPatterns: [/^v_atc/],
  },
  {
    id: 'turret1', labelZh: 'T1', labelEn: 'TURRET 1', group: 'turrets',
    candidateActionNames: [
      'v_turret_remote_1', 'v_remote_turret_1', 'v_turret_1', 'v_turret_toggle_1',
    ],
    matchPatterns: [/turret[^0-9]*(remote|toggle|select|enter|control)[^0-9]*1($|_)/, /remote_turret[^0-9]*1($|_)/],
  },
  {
    id: 'turret2', labelZh: 'T2', labelEn: 'TURRET 2', group: 'turrets',
    candidateActionNames: [
      'v_turret_remote_2', 'v_remote_turret_2', 'v_turret_2', 'v_turret_toggle_2',
    ],
    matchPatterns: [/turret[^0-9]*(remote|toggle|select|enter|control)[^0-9]*2($|_)/, /remote_turret[^0-9]*2($|_)/],
  },
  {
    id: 'turret3', labelZh: 'T3', labelEn: 'TURRET 3', group: 'turrets',
    candidateActionNames: [
      'v_turret_remote_3', 'v_remote_turret_3', 'v_turret_3', 'v_turret_toggle_3',
    ],
    matchPatterns: [/turret[^0-9]*(remote|toggle|select|enter|control)[^0-9]*3($|_)/, /remote_turret[^0-9]*3($|_)/],
  },
  // 子系統開關（TASK-010G dedup）：telemetry subsystems 有對應已發現
  // toggle/power 動作時，該列改渲染為按鈕；未發現維持資訊列。
  // pattern 保守要求 toggle/power 語意緊鄰子系統名，避免誤配開火類動作。
  {
    id: 'subEngines', labelZh: '引擎', labelEn: 'ENGINES', group: 'subsystems',
    candidateActionNames: [
      'v_power_toggle_thrusters', 'v_power_toggle_engines',
      'v_engines_toggle', 'v_engine_toggle', 'v_toggle_engines',
      'v_thrusters_toggle', 'v_toggle_thrusters',
    ],
    matchPatterns: [
      /^(v_)?power_toggle_(thrusters?|engines?)(_|$)/,
      /^(v_)?(engines?|thrusters?)_(toggle|power)(_|$)/,
      /^(v_)?toggle_(engines?|thrusters?)(_|$)/,
    ],
  },
  {
    id: 'subWeapons', labelZh: '武器', labelEn: 'WEAPONS', group: 'subsystems',
    candidateActionNames: [
      'v_power_toggle_weapons', 'v_power_toggle_weapon',
      'v_weapons_toggle', 'v_weapon_toggle', 'v_toggle_weapons',
      'v_weapons_power_toggle',
    ],
    matchPatterns: [
      /^(v_)?power_toggle_weapons?(_|$)/,
      /^(v_)?weapons?_(toggle|power)(_|$)/,
      /^(v_)?toggle_weapons?(_|$)/,
    ],
  },
  {
    id: 'subCoolers', labelZh: '冷卻', labelEn: 'COOLERS', group: 'subsystems',
    candidateActionNames: [
      'v_coolers_toggle', 'v_cooler_toggle', 'v_toggle_coolers',
      'v_cooling_toggle',
    ],
    matchPatterns: [
      /^(v_)?(coolers?|cooling)_(toggle|power)(_|$)/,
      /^(v_)?toggle_(coolers?|cooling)(_|$)/,
    ],
  },
  {
    id: 'subShieldEmitters', labelZh: '護盾發射器', labelEn: 'SHIELD EMITTERS',
    group: 'subsystems',
    candidateActionNames: [
      'v_shield_emitters_toggle', 'v_shield_emitter_toggle',
      'v_toggle_shield_emitters',
    ],
    matchPatterns: [
      /^(v_)?shield_emitters?_(toggle|power)(_|$)/,
      /^(v_)?toggle_shield_emitters?(_|$)/,
    ],
  },
  {
    id: 'subShieldGenerators', labelZh: '護盾產生器', labelEn: 'SHIELD GENERATORS',
    group: 'subsystems',
    candidateActionNames: [
      'v_power_toggle_shields', 'v_power_toggle_shield',
      'v_shield_generators_toggle', 'v_shield_generator_toggle',
      'v_shields_toggle', 'v_shield_toggle', 'v_toggle_shields',
    ],
    matchPatterns: [
      /^(v_)?power_toggle_shields?(_|$)/,
      /^(v_)?shield_generators?_(toggle|power)(_|$)/,
      /^(v_)?shields?_(toggle|power)(_|$)/,
      /^(v_)?toggle_shields?(_|$)/,
    ],
  },
  {
    id: 'subLifeSupport', labelZh: '維生', labelEn: 'LIFE SUPPORT', group: 'subsystems',
    candidateActionNames: [
      'v_life_support_toggle', 'v_toggle_life_support',
    ],
    matchPatterns: [
      /^(v_)?life_support_(toggle|power)(_|$)/,
      /^(v_)?toggle_life_support(_|$)/,
    ],
  },
  {
    id: 'subSensors', labelZh: '感測器', labelEn: 'SENSORS', group: 'subsystems',
    candidateActionNames: [
      'v_sensors_toggle', 'v_sensor_toggle', 'v_toggle_sensors',
    ],
    matchPatterns: [
      /^(v_)?sensors?_(toggle|power)(_|$)/,
      /^(v_)?toggle_sensors?(_|$)/,
    ],
  },
  {
    id: 'subGravity', labelZh: '重力產生器', labelEn: 'GRAVITY', group: 'subsystems',
    candidateActionNames: [
      'v_gravity_generators_toggle', 'v_gravity_generator_toggle',
      'v_gravity_toggle', 'v_toggle_gravity',
    ],
    matchPatterns: [
      /^(v_)?gravity(_generators?)?_(toggle|power)(_|$)/,
      /^(v_)?toggle_gravity(_|$)/,
    ],
  },
];

/**
 * Telemetry subsystem 顯示名 -> control slot id（TASK-010G dedup）。
 * 電力核心/燈光對應既有 systems slot，渲染為子系統按鈕後 strip 不重複顯示。
 */
export const SUBSYSTEM_SLOT_IDS: Readonly<Record<string, string>> = {
  '電力核心': 'power',
  '電力': 'power',
  '護盾': 'subShieldGenerators',
  '引擎': 'subEngines',
  '武器': 'subWeapons',
  '冷卻': 'subCoolers',
  '維生': 'subLifeSupport',
  '感測器': 'subSensors',
  '護盾產生器': 'subShieldGenerators',
  '護盾發射器': 'subShieldEmitters',
  '重力產生器': 'subGravity',
  Power: 'power',
  Engines: 'subEngines',
  Thrusters: 'subEngines',
  Weapons: 'subWeapons',
  Coolers: 'subCoolers',
  'Life Support': 'subLifeSupport',
  Sensors: 'subSensors',
  Shields: 'subShieldGenerators',
  'Shield Generators': 'subShieldGenerators',
  'Shield Emitters': 'subShieldEmitters',
  Gravity: 'subGravity',
  Lights: 'lights',
};

/** 控制分頁 slots：Weapon Settings + Flight Assist（ESP / Proximity Assist）。 */
export const CONTROLS_TAB_SLOTS: ControlSlot[] = [
  {
    id: 'pip', labelZh: 'Lag/Lead PIP', labelEn: 'PIP', group: 'weapons',
    candidateActionNames: [
      'v_weapon_use_lag_pips_toggle', 'v_weapon_toggle_lag_pips',
      'v_weapon_pip_toggle', 'v_weapon_pip_mode_cycle', 'v_weapon_pip_mode',
    ],
    // Tightened (TASK-010N): never grab single_pip / fading_pip.
    matchPatterns: [/lag_?pip/i, /pip_?(mode|toggle)/i],
  },
  {
    id: 'gimbalLock', labelZh: 'Gimbal Lock', labelEn: 'GIMBAL LOCK', group: 'weapons',
    candidateActionNames: [
      'v_weapon_gimbal_lock_toggle', 'v_weapon_gimbal_toggle_lock',
      'v_weapon_toggle_gimbals_locked',
    ],
    matchPatterns: [/gimbal.*lock|lock.*gimbal/],
  },
  {
    id: 'gimbalMode', labelZh: 'Gimbal Mode', labelEn: 'GIMBAL MODE', group: 'weapons',
    candidateActionNames: [
      'v_weapon_gimbal_mode_cycle', 'v_weapon_gimbal_mode', 'v_weapon_gimbal_cycle',
    ],
    // 僅 weapon gimbal：salvage gimbal 不得誤配（gimbalLock slot 先行佔用 lock 動作）。
    matchPatterns: [/weapon[^_]*_gimbal/, /gimbal[^_]*_weapon/],
  },
  {
    id: 'staggered', labelZh: 'Staggered Fire', labelEn: 'STAGGERED', group: 'weapons',
    candidateActionNames: [
      'v_weapon_staggered_fire_toggle', 'v_weapon_staggered_toggle',
    ],
    matchPatterns: [/staggered/],
  },
  {
    id: 'precision', labelZh: 'Precision Lines', labelEn: 'PRECISION', group: 'weapons',
    candidateActionNames: [
      'v_weapon_precision_lines_toggle', 'v_weapon_precision_toggle',
    ],
    matchPatterns: [/precision/],
  },
  {
    id: 'esp', labelZh: 'ESP', labelEn: 'ESP', group: 'flightAssist',
    candidateActionNames: ['v_ifcs_toggle_esp', 'v_ifcs_esp_toggle'],
    matchPatterns: [/(^|_)esp($|_)/],
  },
  {
    id: 'proximityAssist', labelZh: 'Proximity Assist', labelEn: 'PROX ASSIST',
    group: 'flightAssist',
    candidateActionNames: [
      'v_ifcs_toggle_proximity_assist', 'v_ifcs_proximity_assist_toggle',
    ],
    // Tightened (TASK-010N): never grab proximity_assist_landing.
    matchPatterns: [
      /(?:^|_)proximity_assist(?!_landing)(?:$|_)/i,
      /proximity(?!.*landing)/i,
    ],
  },
];

/**
 * 解析 slots：先依 candidateActionNames 順序精確比對，再以 matchPatterns
 * 比對；同一動作不重複分配給兩個 slot；
 * 未在已發現清單中的動作永不編造。
 */
export function resolveControlSlots(
  slots: ControlSlot[],
  discoveredActions: TriggerableActionInfo[],
): ResolvedControlSlot[] {
  const safe = filterSafeActions(discoveredActions);
  const byName = new Map(safe.map((a) => [a.actionName, a]));
  const used = new Set<string>();
  return slots.map((slot) => {
    let action: TriggerableActionInfo | null = null;
    for (const name of slot.candidateActionNames) {
      const hit = byName.get(name);
      if (hit && !used.has(hit.actionName)) { action = hit; break; }
    }
    if (!action && slot.matchPatterns?.length) {
      action = safe.find((a) => !used.has(a.actionName)
        && slot.matchPatterns!.some((re) => re.test(a.actionName))) ?? null;
    }
    if (action) used.add(action.actionName);
    return { slot, action };
  });
}

/**
 * 其他已發現動作：排除已被 Ship MFD / 控制分頁 slot 佔用的動作
 * （含危險動作，UI 點擊時由 ActionGate 按住確認把關）。
 */
export function getExtraDiscoveredActions(
  discoveredActions: TriggerableActionInfo[],
): TriggerableActionInfo[] {
  const safe = filterSafeActions(discoveredActions);
  const slotted = new Set<string>();
  for (const resolved of [
    ...resolveControlSlots(SHIP_MFD_CONTROL_SLOTS, safe),
    ...resolveControlSlots(CONTROLS_TAB_SLOTS, safe),
  ]) {
    if (resolved.action) slotted.add(resolved.action.actionName);
  }
  return safe.filter((a) => !slotted.has(a.actionName));
}

/** UI 按鈕啟用條件：控制開啟 + live gRPC + 非主選單/載入中 + 已發現動作。 */
export function isControlButtonEnabled(input: {
  actionsEnabled: boolean;
  source: 'grpc' | 'simulator' | 'none';
  gameMenuBlocked: boolean;
  action: TriggerableActionInfo | null;
}): boolean {
  return input.actionsEnabled === true
    && input.source === 'grpc'
    && input.gameMenuBlocked !== true
    && input.action !== null
    && !isDeniedAction(input.action.actionName);
}

/** 按鈕停用原因（tooltip 用；啟用時回空字串）。 */
export function controlDisabledReason(input: {
  actionsEnabled: boolean;
  source: 'grpc' | 'simulator' | 'none';
  gameMenuBlocked: boolean;
  action: TriggerableActionInfo | null;
}, lang?: UiLanguage): string {
  if (!input.action) return t(lang, 'actions.disabledNotDiscovered');
  if (input.actionsEnabled !== true) return t(lang, 'actions.disabledControlsOff');
  if (input.source === 'simulator') return t(lang, 'actions.disabledSimulator');
  if (input.source !== 'grpc') return t(lang, 'actions.disabledTelemetryOffline');
  if (input.gameMenuBlocked === true) return t(lang, 'actions.disabledMenuBlocked');
  return '';
}
