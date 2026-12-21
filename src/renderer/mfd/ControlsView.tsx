import React, { useEffect, useState } from 'react';
import { Crosshair, RefreshCw, SlidersHorizontal } from 'lucide-react';
import {
  AppState, EMPTY_ACTIONS_STATE, TriggerActionResult,
} from '../../shared/types';
import {
  CONTROLS_TAB_SLOTS, ResolvedControlSlot, controlDisabledReason,
  getExtraDiscoveredActions, isControlButtonEnabled, isGameMenuBlocked,
  resolveControlSlots,
} from '../../shared/actionsCatalog';

// 控制分頁（TASK-010E）：Weapon Settings + Flight Assist + 其他已發現動作。
// 僅 runtime discovery 的動作可啟用；控制預設開、Simulator/主選單/載入中
// 全停用，遊戲內暫停選單不阻擋。危險動作點擊由 ActionGate 按住確認把關。

export function formatActionFeedback(result: TriggerActionResult | null): string {
  if (!result) return '尚無動作結果';
  return `${result.actionName} · ${result.status}${result.message && result.message !== result.status ? ` · ${result.message}` : ''}`;
}

export function ControlsView({ state }: { state: AppState }) {
  const snap = state.snapshot;
  const actionsState = state.actionsState ?? EMPTY_ACTIONS_STATE;
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [localResult, setLocalResult] = useState<TriggerActionResult | null>(null);
  // 斷線（discovery 不可用）即清本機 feedback，不殘留舊結果。
  useEffect(() => {
    if (!actionsState.available) setLocalResult(null);
  }, [actionsState.available]);
  const result = localResult ?? actionsState.lastResult;
  const resolved = resolveControlSlots(CONTROLS_TAB_SLOTS, actionsState.actions);
  const weapons = resolved.filter((r) => r.slot.group === 'weapons');
  const flightAssist = resolved.filter((r) => r.slot.group === 'flightAssist');
  const extra = getExtraDiscoveredActions(actionsState.actions);
  const extraByCategory = new Map<string, typeof extra>();
  for (const a of extra) {
    const key = a.category || '未分類';
    extraByCategory.set(key, [...(extraByCategory.get(key) ?? []), a]);
  }
  const enableInput = (action: ResolvedControlSlot['action']) => ({
    actionsEnabled: state.settings.actionsEnabled === true,
    source: snap.source,
    gameMenuBlocked: isGameMenuBlocked({ gameState: snap.gameState, source: snap.source }),
    action,
  });

  const trigger = async (actionName: string, holdMs?: number, holdable?: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await window.mfdApi?.triggerAction({
        actionName,
        ...(holdMs && holdable ? { holdMs } : {}),
      });
      if (r) setLocalResult(r);
    } finally {
      setBusy(false);
    }
  };
  const refresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try { await window.mfdApi?.refreshActions(); }
    finally { setRefreshing(false); }
  };

  const slotButton = ({ slot, action }: ResolvedControlSlot) => {
    const input = enableInput(action);
    const enabled = isControlButtonEnabled(input) && !busy;
    return (
      <button key={slot.id} type="button" className="control-btn"
        disabled={!enabled}
        title={action
          ? `${action.actionName}${action.holdable ? '（holdable）' : ''}${controlDisabledReason(input) ? ` · ${controlDisabledReason(input)}` : ''}`
          : controlDisabledReason(input)}
        onClick={() => action && void trigger(action.actionName, slot.holdMs, action.holdable)}>
        <span className="control-btn-label">{slot.labelZh}</span>
        <span className="control-btn-action">{action ? action.actionName : '未發現'}</span>
      </button>
    );
  };

  return (
    <div className="controls-page">
      <div className={`controls-banner${state.settings.actionsEnabled ? ' on' : ''}`} role="status">
        {state.settings.actionsEnabled
          ? '控制已啟用：仍須遊戲內啟用 Telemetry Actions；僅已發現動作可按，危險動作需按住確認 2 秒，1 press = 1 action。'
          : '控制未啟用（設定頁已關閉）：請至設定頁「連線與日誌」開啟，並在遊戲內啟用 Telemetry Actions。'}
      </div>
      <div className="controls-toolbar">
        <span className="controls-discovery">
          已發現 {actionsState.actions.length} 個動作
          {actionsState.error ? ` · 發現失敗：${actionsState.error}` : ''}
          {snap.source === 'simulator' ? ' · Simulator 模式停用' : ''}
        </span>
        <button type="button" className="btn" disabled={refreshing}
          onClick={() => void refresh()}>
          <RefreshCw size={14} /> {refreshing ? '掃描中…' : '重新掃描'}
        </button>
      </div>
      <div className={`controls-feedback${result ? (result.ok ? ' ok' : ' warn') : ''}`}
        role="status" aria-live="polite">
        {formatActionFeedback(result)}
      </div>

      <section className="panel controls-panel">
        <h2><Crosshair size={15} /> 武器設定 WEAPON SETTINGS</h2>
        <div className="control-grid">{weapons.map(slotButton)}</div>
      </section>

      <section className="panel controls-panel">
        <h2><SlidersHorizontal size={15} /> 飛行輔助 FLIGHT ASSIST</h2>
        <div className="control-grid">{flightAssist.map(slotButton)}</div>
      </section>

      <section className="panel controls-panel">
        <h2>其他已發現動作 OTHER DISCOVERED</h2>
        {extra.length === 0
          ? <p className="note">無其他已發現動作（連線後自動發現，或按重新掃描）。</p>
          : [...extraByCategory.entries()].map(([category, actions]) => (
            <details key={category} className="controls-category">
              <summary>{category}（{actions.length}）</summary>
              <div className="control-grid">
                {actions.map((a) => {
                  const input = enableInput(a);
                  const enabled = isControlButtonEnabled(input) && !busy;
                  return (
                    <button key={a.actionName} type="button" className="control-btn"
                      disabled={!enabled}
                      title={`${a.actionName}${a.holdable ? '（holdable）' : ''}${controlDisabledReason(input) ? ` · ${controlDisabledReason(input)}` : ''}`}
                      onClick={() => void trigger(a.actionName)}>
                      <span className="control-btn-label">{a.actionName}</span>
                      <span className="control-btn-action">{a.category || '未分類'}</span>
                    </button>
                  );
                })}
              </div>
            </details>
          ))}
      </section>
    </div>
  );
}
