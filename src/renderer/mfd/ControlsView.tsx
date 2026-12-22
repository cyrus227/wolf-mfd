import React, { useState } from 'react';
import { Crosshair, RefreshCw, SlidersHorizontal } from 'lucide-react';
import {
  AppSettings, AppState, EMPTY_ACTIONS_STATE,
} from '../../shared/types';
import {
  OrientationKey, getGridSpec, resolvePageLayout, withLayoutPage,
} from '../../shared/gridLayout';
import { GridCanvas } from './GridCanvas';
import {
  CONTROLS_TAB_SLOTS, ResolvedControlSlot, controlDisabledReason,
  getExtraDiscoveredActions, isControlButtonEnabled,
  isEmoteAction, isGameMenuBlocked, resolveControlSlots,
} from '../../shared/actionsCatalog';
import { ActionButton, toggleStateForAction, toggleStateForSlot } from './ActionButton';

// 控制分頁（TASK-010F）：Weapon Settings + Flight Assist + 其他已發現動作。
// Emotes 在 Suit HUD；Radar Ping 不設按鈕。危險動作長按 2 秒確認。

export const CONTROLS_GRID_LABELS: Record<string, string> = {
  weapons: 'WEAPON SETTINGS',
  assist: 'FLIGHT ASSIST',
  discovered: 'OTHER DISCOVERED',
};

export function ControlsView({
  state, editMode = false, orientation = 'portrait',
  onUpdateSettings = () => undefined,
}: {
  state: AppState;
  editMode?: boolean;
  orientation?: OrientationKey;
  onUpdateSettings?: (partial: Partial<AppSettings>) => void;
}) {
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

  // TASK-010N: live gRPC in-ship + discovery loaded + no matching
  // action -> grey hatch unsupported + disabled.
  const liveShip = snap.source === 'grpc' && snap.connected
    && snap.inShip === true;
  const slotButton = ({ slot, action }: ResolvedControlSlot) => {
    const input = enableInput(action);
    const unsupported = liveShip && actionsState.available && !action;
    const enabled = isControlButtonEnabled(input) && !busy && !unsupported;
    return (
      <ActionButton key={slot.id}
        actionName={action?.actionName ?? slot.id}
        label={slot.labelZh}
        isActive={toggleStateForSlot(slot.id, snap, action?.actionName)}
        className={`control-btn${unsupported ? ' btn-unsupported' : ''}`}
        disabled={!enabled}
        title={unsupported
          ? '此船不支援 / 無可用動作'
          : controlDisabledReason(input) || undefined}
        onTrigger={(name, confirmedHoldMs) => action
          && void trigger(name, slot.holdMs, action.holdable, confirmedHoldMs)} />
    );
  };

  const panels: Record<string, React.ReactNode> = {
    weapons: (
      <section className="panel controls-panel">
        <h2><Crosshair size={15} /> WEAPON SETTINGS</h2>
        <div className="control-grid">{weapons.map(slotButton)}</div>
      </section>
    ),
    assist: (
      <section className="panel controls-panel">
        <h2><SlidersHorizontal size={15} /> FLIGHT ASSIST</h2>
        <div className="control-grid">{flightAssist.map(slotButton)}</div>
      </section>
    ),
    discovered: (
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
                  // Orange middle LED for gear/vtol/transform in transit.
                  const transitioning =
                    (/landing_system|gear/i.test(a.actionName)
                      && (snap.ship.gearState === 'deploying'
                        || snap.ship.gearState === 'retracting'))
                    || (/vtol/i.test(a.actionName)
                      && (snap.ship.vtolState === 'deploying'
                        || snap.ship.vtolState === 'retracting'))
                    || (/transform|configuration|wing_fold/i.test(a.actionName)
                      && (snap.ship.transformation === 'deploying'
                        || snap.ship.transformation === 'retracting'));
                  return (
                    <ActionButton key={a.actionName} actionName={a.actionName}
                      isActive={toggleStateForAction(a.actionName, snap)}
                      transitioning={transitioning}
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
    ),
  };
  const profiles = state.settings.layoutProfiles;
  return (
    <div className="controls-page grid-page-scroll">
      <span className={`controls-status-pill${state.settings.actionsEnabled ? ' on' : ''}`}
        role="status">
        {state.settings.actionsEnabled ? 'CONTROL ON' : 'CONTROL OFF'}
      </span>
      {actionsState.lastResult && !actionsState.lastResult.ok && (
        <span className="controls-error-pill" role="alert"
          title={actionsState.lastResult.message}>
          {actionsState.lastResult.actionName}
          {' · '}{actionsState.lastResult.status}
          {actionsState.lastResult.message
            && actionsState.lastResult.message !== actionsState.lastResult.status
            ? ` · ${actionsState.lastResult.message}` : ''}
        </span>
      )}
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
      <GridCanvas ariaLabel="Controls layout"
        spec={getGridSpec(orientation, 'controls')}
        items={resolvePageLayout(profiles, orientation, 'controls')}
        editMode={editMode} labels={CONTROLS_GRID_LABELS}
        onChange={(items) => onUpdateSettings({
          layoutProfiles: withLayoutPage(profiles, orientation, 'controls', items),
        })}
        renderItem={(item) => panels[item.id]} />
    </div>
  );
}
