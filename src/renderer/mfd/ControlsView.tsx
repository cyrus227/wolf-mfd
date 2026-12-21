import React, { useState } from 'react';
import { Crosshair, RefreshCw, SlidersHorizontal } from 'lucide-react';
import {
  AppState, EMPTY_ACTIONS_STATE,
} from '../../shared/types';
import {
  CONTROLS_TAB_SLOTS, ResolvedControlSlot, controlDisabledReason,
  getExtraDiscoveredActions, isControlButtonEnabled,
  isEmoteAction, isGameMenuBlocked, resolveControlSlots,
} from '../../shared/actionsCatalog';
import { ActionButton, toggleStateForAction, toggleStateForSlot } from './ActionButton';

// 控制分頁（TASK-010F）：Weapon Settings + Flight Assist + 其他已發現動作。
// Emotes 在 Suit HUD；Radar Ping 不設按鈕。危險動作長按 2 秒確認。

export function ControlsView({ state }: { state: AppState }) {
  const snap = state.snapshot;
  const actionsState = state.actionsState ?? EMPTY_ACTIONS_STATE;
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const resolved = resolveControlSlots(CONTROLS_TAB_SLOTS, actionsState.actions);
  const weapons = resolved.filter((r) => r.slot.group === 'weapons');
  const flightAssist = resolved.filter((r) => r.slot.group === 'flightAssist');
  const extra = getExtraDiscoveredActions(actionsState.actions)
    .filter((a) => !isEmoteAction(a) && a.actionName !== 'v_invoke_ping');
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

  const trigger = async (
    actionName: string, holdMs?: number, holdable?: boolean,
    confirmedHoldMs?: number,
  ) => {
    if (busy) return;
    setBusy(true);
    try {
      await window.mfdApi?.triggerAction({
        actionName,
        ...(holdMs && holdable ? { holdMs } : {}),
        ...(confirmedHoldMs !== undefined ? { confirmedHoldMs } : {}),
      });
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
      <ActionButton key={slot.id}
        actionName={action?.actionName ?? slot.id}
        label={slot.labelZh}
        isActive={toggleStateForSlot(slot.id, snap)}
        className="control-btn"
        disabled={!enabled}
        title={controlDisabledReason(input) || undefined}
        onTrigger={(name, confirmedHoldMs) => action
          && void trigger(name, slot.holdMs, action.holdable, confirmedHoldMs)} />
    );
  };

  return (
    <div className="controls-page">
      <span className={`controls-status-pill${state.settings.actionsEnabled ? ' on' : ''}`}
        role="status">
        {state.settings.actionsEnabled ? 'CONTROL ON' : 'CONTROL OFF'}
      </span>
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
      <section className="panel controls-panel">
        <h2><Crosshair size={15} /> WEAPON SETTINGS</h2>
        <div className="control-grid">{weapons.map(slotButton)}</div>
      </section>

      <section className="panel controls-panel">
        <h2><SlidersHorizontal size={15} /> FLIGHT ASSIST</h2>
        <div className="control-grid">{flightAssist.map(slotButton)}</div>
      </section>

      <section className="panel controls-panel">
        <h2>OTHER DISCOVERED</h2>
        {extra.length === 0
          ? <p className="controls-empty">--</p>
          : [...extraByCategory.entries()].map(([category, actions]) => (
            <details key={category} className="controls-category">
              <summary>{category}（{actions.length}）</summary>
              <div className="control-grid">
                {actions.map((a) => {
                  const input = enableInput(a);
                  const enabled = isControlButtonEnabled(input) && !busy;
                  return (
                    <ActionButton key={a.actionName} actionName={a.actionName}
                      isActive={toggleStateForAction(a.actionName, snap)}
                      className="control-btn"
                      disabled={!enabled}
                      title={controlDisabledReason(input) || undefined}
                      onTrigger={(name, confirmedHoldMs) => void trigger(
                        name, undefined, a.holdable, confirmedHoldMs,
                      )} />
                  );
                })}
              </div>
            </details>
          ))}
      </section>
    </div>
  );
}
