import {
  ActionsState, TriggerActionRequest, TriggerActionResult,
} from '../shared/types';
import { isDangerousAction, isDeniedAction } from '../shared/actionsCatalog';
import { redactDebugText } from './debugLog';

// TriggerGameAction main-process 安全閘門（risk: high，純函式/可注入）。
// 1 press = 1 action：無佇列、無序列、無巨集、無自動觸發；
// 任一 gate 不通過即拒絕且不呼叫 RPC（呼叫端可驗證 mock call count = 0）。

export const ACTION_COOLDOWN_MS = 300;
export const MAX_HOLD_MS = 10000;
/** 危險動作按住確認門檻（confirmedHoldMs 必須 >= 此值才送 RPC）。 */
export const DANGEROUS_CONFIRMED_HOLD_MS = 2000;

export interface ActionGateDeps {
  /** in-app 控制開關（settings.actionsEnabled；預設 true，可於設定頁關閉）。 */
  getActionsEnabled: () => boolean;
  /** 目前資料來源；僅 'grpc' 可送出。 */
  getSource: () => 'grpc' | 'simulator' | 'none';
  /** 已發現動作狀態（全數開放，gate 仍驗證名稱確在清單中）。 */
  getActionsState: () => ActionsState;
  /**
   * 主選單/載入中（FRONT_END/LOADING，grpc）才阻擋；遊戲內暫停選單
   * （menuOpen）不阻擋。UI 同步停用，gate 為最後防線。
   */
  isGameMenuBlocked?: () => boolean;
  /** 實際 RPC（GrpcTelemetryClient.triggerGameAction）。 */
  triggerRpc: (actionName: string, holdMs: number) => Promise<TriggerActionResult>;
  now?: () => number;
  cooldownMs?: number;
}

const result = (
  status: TriggerActionResult['status'],
  actionName: string,
  message: string,
): TriggerActionResult => ({ ok: false, status, actionName, holdMs: 0, message });

export class ActionGate {
  private inFlight = false;
  private lastTriggerAt = Number.NEGATIVE_INFINITY;

  constructor(private deps: ActionGateDeps) {}

  async trigger(request: TriggerActionRequest): Promise<TriggerActionResult> {
    const actionName = typeof request?.actionName === 'string'
      ? request.actionName.trim() : '';
    if (!actionName) return result('BLOCKED', actionName, '動作名稱缺失，已阻擋');
    // in-app 開關被使用者關閉時一律拒絕，不呼叫 RPC
    //（遊戲內 Telemetry Actions opt-in 為遊戲端閘門）。
    if (this.deps.getActionsEnabled() !== true) {
      return result('DISABLED', actionName,
        '控制未啟用：請先在設定開啟，並在遊戲內啟用 Telemetry Actions');
    }
    const source = this.deps.getSource();
    if (source === 'simulator') {
      return result('SIMULATOR', actionName, 'Simulator 模式不送出控制動作');
    }
    if (source !== 'grpc') {
      return result('DISCONNECTED', actionName, 'Telemetry 未連線，不送出控制動作');
    }
    if (this.deps.isGameMenuBlocked?.() === true) {
      return result('BLOCKED', actionName, '主選單/載入中，已阻擋');
    }
    if (isDeniedAction(actionName)) {
      return result('BLOCKED', actionName, '動作名稱無效，已阻擋');
    }
    // 危險動作：必須有 >= 2000ms 按住確認，否則零 RPC 阻擋。
    const confirmedHoldMs = typeof request.confirmedHoldMs === 'number'
      && Number.isFinite(request.confirmedHoldMs) ? request.confirmedHoldMs : 0;
    if (isDangerousAction(actionName)
      && confirmedHoldMs < DANGEROUS_CONFIRMED_HOLD_MS) {
      return result('BLOCKED', actionName,
        '危險動作需按住確認 2 秒，已阻擋');
    }
    // runtime discovery 驗證：未發現永不送出。
    const discovered = this.deps.getActionsState().actions
      .find((a) => a.actionName === actionName);
    if (!discovered) {
      return result('BLOCKED', actionName,
        '動作未在 ListTriggerableActions 發現清單中，已阻擋');
    }
    const requestedHold = typeof request.holdMs === 'number'
      && Number.isFinite(request.holdMs) ? Math.floor(request.holdMs) : 0;
    if (requestedHold > 0 && discovered.holdable !== true) {
      return result('HOLD_NOT_ALLOWED', actionName,
        '此動作不支援 hold_ms（非 holdable），已阻擋');
    }
    const holdMs = Math.max(0, Math.min(MAX_HOLD_MS, requestedHold));
    if (this.inFlight) {
      return result('IN_FLIGHT', actionName, '上一動作尚在送出中（1 press = 1 action）');
    }
    const now = (this.deps.now ?? Date.now)();
    const cooldownMs = this.deps.cooldownMs ?? ACTION_COOLDOWN_MS;
    if (now - this.lastTriggerAt < cooldownMs) {
      return result('COOLDOWN', actionName, '觸發冷卻中，請稍候再按');
    }
    this.inFlight = true;
    this.lastTriggerAt = now;
    try {
      const rpcResult = await this.deps.triggerRpc(actionName, holdMs);
      return {
        ok: rpcResult.ok === true,
        status: rpcResult.status,
        actionName,
        holdMs,
        message: redactDebugText(String(rpcResult.message ?? '')).slice(0, 300),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return result('FAILED', actionName, redactDebugText(msg).slice(0, 300));
    } finally {
      this.inFlight = false;
    }
  }
}
