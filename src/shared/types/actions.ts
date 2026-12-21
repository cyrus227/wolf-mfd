// SC 5.0 TriggerGameAction / ListTriggerableActions 共用型別。
// 原則：控制預設開（遊戲內 Telemetry Actions opt-in 為遊戲端閘門）、
// runtime discovery 才可啟用、1 press = 1 action；危險動作另需
// confirmedHoldMs >= 2000 的按住確認（main ActionGate 驗證）。

/** 遊戲回傳的 TriggerGameActionStatus（proto enum 正規化後）。 */
export type TriggerGameActionStatus =
  | 'UNSPECIFIED'
  | 'OK'
  | 'UNKNOWN_ACTION'
  | 'MAP_INACTIVE'
  | 'RATE_LIMITED'
  | 'FAILED'
  | 'HOLD_NOT_ALLOWED'
  | 'FILTERED';

/** TriggerActionResult 狀態：遊戲狀態 + 本機 gate 拒絕狀態。 */
export type TriggerActionStatus =
  | TriggerGameActionStatus
  | 'DISABLED'
  | 'SIMULATOR'
  | 'DISCONNECTED'
  | 'BLOCKED'
  | 'IN_FLIGHT'
  | 'COOLDOWN';

/** ListTriggerableActions 發現的單一動作（非空名稱全數進 state）。 */
export interface TriggerableActionInfo {
  actionName: string;
  category: string;
  holdable: boolean;
}

export interface TriggerActionRequest {
  actionName: string;
  /** 按住毫秒數；省略/0 = tap。僅 holdable 動作可用，上限 10000。 */
  holdMs?: number;
  /**
   * 危險動作按住確認毫秒數（UI 實際按住時長）；isDangerousAction 動作
   * 必須 >= 2000 才送 RPC，與送往遊戲的 holdMs 分開計算。
   */
  confirmedHoldMs?: number;
}

export interface TriggerActionResult {
  ok: boolean;
  status: TriggerActionStatus;
  actionName: string;
  /** 實際送出的 holdMs（tap 或未送出為 0）。 */
  holdMs: number;
  message: string;
}

/** 已發現動作狀態（AppState.actionsState）；Simulator/斷線時為 EMPTY。 */
export interface ActionsState {
  /** ListTriggerableActions 是否已成功回應（即使清單為空）。 */
  available: boolean;
  actions: TriggerableActionInfo[];
  discoveredAt: number | null;
  error: string | null;
  lastResult: TriggerActionResult | null;
}

export const EMPTY_ACTIONS_STATE: ActionsState = {
  available: false,
  actions: [],
  discoveredAt: null,
  error: null,
  lastResult: null,
};

const NUMERIC_STATUS: Record<number, TriggerGameActionStatus> = {
  0: 'UNSPECIFIED',
  1: 'OK',
  2: 'UNKNOWN_ACTION',
  3: 'MAP_INACTIVE',
  4: 'RATE_LIMITED',
  5: 'FAILED',
  6: 'HOLD_NOT_ALLOWED',
  7: 'FILTERED',
};

const KNOWN_STATUS = new Set<string>(Object.values(NUMERIC_STATUS));

/**
 * proto enum（字串全名/短名/numeric）→ TriggerGameActionStatus。
 * 未知值一律 'FAILED'（不假裝成功）；UNSPECIFIED 保留原意。
 */
export function normalizeTriggerActionStatus(raw: unknown): TriggerGameActionStatus {
  if (typeof raw === 'number') return NUMERIC_STATUS[raw] ?? 'FAILED';
  if (typeof raw === 'string') {
    const t = raw.trim().toUpperCase().replace(/^TRIGGER_GAME_ACTION_STATUS_/, '');
    if (KNOWN_STATUS.has(t)) return t as TriggerGameActionStatus;
  }
  return 'FAILED';
}
