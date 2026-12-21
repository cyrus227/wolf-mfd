import type { TriggerableActionInfo } from './types/actions';

// 動作安全目錄：denylist（永久拒絕）+ UI slot 定義與解析。
// 原則：runtime discovery only — slot 只能解析到 ListTriggerableActions
// 實際回傳且非 denied 的動作，永不硬編碼啟用未發現的動作。
// 注意：被使用者明確排除的雷達 ping 動作只出現在下方 denylist 邏輯中，
// 永不作為 UI 控制、catalog slot 或 extra-discovered 動作出現。

const DENIED_EXACT = new Set([
  'v_eject',
  'v_emergency_exit',
  'v_self_destruct',
  'v_jettison_volatile_cargo',
  'v_flightready',
  'v_invoke_ping',
]);

const DENIED_PREFIXES = [
  // 危險動作（含前綴變體）
  'v_eject',
  'v_self_destruct',
  'v_jettison',
  'v_emergency_exit',
  'v_flightready',
  'v_invoke_ping',
  // 射擊 / 武器發射 / 反制發射
  'v_attack',
  'v_weapon_fire',
  'v_fire',
  'v_launch_missile',
  'v_missile',
  'v_countermeasure',
  'v_decoy',
  'v_flare',
  'v_chaff',
  // 鎖定 / 瞄準
  'v_target',
  'v_aim',
  'v_look',
  // 飛行移動 / 軸向
  'v_pitch',
  'v_yaw',
  'v_roll',
  'v_strafe',
  'v_throttle',
  'v_boost',
  'v_afterburner',
  'v_brake',
  'v_space_brake',
  'v_autoland',
  'v_move',
  'v_quantum_jump',
  'v_jump',
  'v_exit',
  'v_leave_seat',
];

/** 危險子字串（任何位置出現即拒絕，如 v_doors_eject / v_turret_fire）。 */
const DENIED_SUBSTRINGS = ['eject', 'self_destruct', 'jettison', 'invoke_ping'];

/** v_weapon_* 僅允許設定類子前綴，其餘（發射等）一律拒絕。 */
const SAFE_WEAPON_PREFIXES = [
  'v_weapon_gimbal',
  'v_weapon_pip',
  'v_weapon_staggered',
  'v_weapon_precision',
];

/** 永久 denylist：危險、使用者排除、射擊/鎖定/移動類動作一律 true。 */
export function isDeniedAction(actionName: string): boolean {
  if (typeof actionName !== 'string') return true;
  const name = actionName.trim().toLowerCase();
  if (!name) return true;
  if (DENIED_EXACT.has(name)) return true;
  if (DENIED_SUBSTRINGS.some((s) => name.includes(s))) return true;
  // *_fire 為射擊（v_weapon_staggered_fire_toggle 為設定類，明確例外）。
  if (/(^|_)fire($|_)/.test(name) && !name.startsWith('v_weapon_staggered')) return true;
  if (name.startsWith('v_weapon_')
    && !SAFE_WEAPON_PREFIXES.some((p) => name.startsWith(p))) return true;
  return DENIED_PREFIXES.some((p) => name.startsWith(p));
}

/** 過濾已發現清單：移除 denied、重複與格式異常項目（保留原順序）。 */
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

export type ControlSlotGroup =
  | 'core' | 'systems' | 'ifcs' | 'turrets' | 'weapons' | 'flightAssist';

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
  /** 解析到的已發現動作；未發現/denied 時 null（UI 停用，不編造）。 */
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
    id: 'power', labelZh: '電力', labelEn: 'POWER', group: 'systems',
    candidateActionNames: ['v_power_toggle', 'v_toggle_power', 'v_power_all_toggle'],
    matchPatterns: [/^v_power_(toggle|all)/],
  },
  {
    id: 'operatorMode', labelZh: '模式', labelEn: 'OPERATOR MODE', group: 'systems',
    candidateActionNames: ['v_operator_mode_cycle', 'v_operator_mode_toggle'],
    matchPatterns: [/^v_operator_mode/],
  },
  {
    id: 'coupled', labelZh: 'Coupled/Decoupled', labelEn: 'COUPLED', group: 'ifcs',
    candidateActionNames: [
      'v_ifcs_toggle_coupled_mode', 'v_ifcs_coupled_toggle', 'v_ifcs_toggle_coupled',
    ],
    matchPatterns: [/coupled/],
  },
  {
    id: 'gSafe', labelZh: 'G-Safe', labelEn: 'G-SAFE', group: 'ifcs',
    candidateActionNames: ['v_ifcs_toggle_g_safe', 'v_ifcs_g_safe_toggle'],
    matchPatterns: [/g_?safe/],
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
];

/** 控制分頁 slots：Weapon Settings + Flight Assist（ESP / Proximity Assist）。 */
export const CONTROLS_TAB_SLOTS: ControlSlot[] = [
  {
    id: 'pip', labelZh: 'Lag/Lead PIP', labelEn: 'PIP', group: 'weapons',
    candidateActionNames: [
      'v_weapon_pip_toggle', 'v_weapon_pip_mode_cycle', 'v_weapon_pip_mode',
    ],
    matchPatterns: [/pip/],
  },
  {
    id: 'gimbalLock', labelZh: 'Gimbal Lock', labelEn: 'GIMBAL LOCK', group: 'weapons',
    candidateActionNames: [
      'v_weapon_gimbal_lock_toggle', 'v_weapon_gimbal_toggle_lock',
    ],
    matchPatterns: [/gimbal.*lock|lock.*gimbal/],
  },
  {
    id: 'gimbalMode', labelZh: 'Gimbal Mode', labelEn: 'GIMBAL MODE', group: 'weapons',
    candidateActionNames: [
      'v_weapon_gimbal_mode_cycle', 'v_weapon_gimbal_mode', 'v_weapon_gimbal_cycle',
    ],
    matchPatterns: [/gimbal/],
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
    matchPatterns: [/proximity/],
  },
];

/**
 * 解析 slots：先依 candidateActionNames 順序精確比對，再以 matchPatterns
 * 比對；同一動作不重複分配給兩個 slot；denied 永不回傳；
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
 * 其他已發現安全動作：排除已被 Ship MFD / 控制分頁 slot 佔用的動作，
 * 且永不包含 denied 動作。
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

/** UI 按鈕啟用條件：opt-in + live gRPC + 非選單 + 已發現非 denied 動作。 */
export function isControlButtonEnabled(input: {
  actionsEnabled: boolean;
  source: 'grpc' | 'simulator' | 'none';
  menuOpen: boolean;
  action: TriggerableActionInfo | null;
}): boolean {
  return input.actionsEnabled === true
    && input.source === 'grpc'
    && input.menuOpen !== true
    && input.action !== null
    && !isDeniedAction(input.action.actionName);
}

/** 按鈕停用原因（tooltip 用；啟用時回空字串）。 */
export function controlDisabledReason(input: {
  actionsEnabled: boolean;
  source: 'grpc' | 'simulator' | 'none';
  menuOpen: boolean;
  action: TriggerableActionInfo | null;
}): string {
  if (!input.action) return '未在 ListTriggerableActions 發現此動作';
  if (input.actionsEnabled !== true) return '控制未啟用（設定頁 opt-in 預設關閉）';
  if (input.source === 'simulator') return 'Simulator 模式停用控制';
  if (input.source !== 'grpc') return 'Telemetry 未連線';
  if (input.menuOpen === true) return '遊戲選單開啟中';
  return '';
}
