import React, { useEffect, useState } from 'react';
import { Crosshair, RefreshCw, SlidersHorizontal, X } from 'lucide-react';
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
import { fuzzyMatch } from '../../shared/fuzzySearch';
import { UiLanguage, t, uiLangFromState } from '../../shared/i18n';

function friendlyControlError(
  status: string,
  message: string | undefined,
  lang: UiLanguage,
): string {
  const code = `${status} ${message ?? ''}`.toUpperCase();
  if (/DISABLED|NOT_ENABLED/.test(code)) return t(lang, 'controls.errDisabled');
  if (/NOT_CONNECTED|DISCONNECTED|UNAVAILABLE.*CONN|NO_GRPC/.test(code)) {
    return t(lang, 'controls.errNotConnected');
  }
  if (/MENU|LOADING|BLOCKED/.test(code)) return t(lang, 'controls.errMenuBlocked');
  if (/HOLD|CONFIRM/.test(code)) return t(lang, 'controls.errHoldRequired');
  if (/TIMEOUT|DEADLINE/.test(code)) return t(lang, 'controls.errTimeout');
  if (/RATE|COOLDOWN|THROTTLE/.test(code)) return t(lang, 'controls.errRateLimited');
  if (/NOT_FOUND|UNAVAILABLE|UNKNOWN_ACTION/.test(code)) {
    return t(lang, 'controls.errUnavailable');
  }
  return message && message !== status ? `${status} · ${message}` : status;
}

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
  const lang = uiLangFromState(state);
  const snap = state.snapshot;
  const actionsState = state.actionsState ?? EMPTY_ACTIONS_STATE;
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const [dismissedErrorKey, setDismissedErrorKey] = useState<string | null>(null);
  const lastErr = actionsState.lastResult && !actionsState.lastResult.ok
    ? actionsState.lastResult : null;
  const errKey = lastErr
    ? `${lastErr.actionName}:${lastErr.status}:${lastErr.message ?? ''}` : null;
  useEffect(() => {
    if (!errKey || errKey === dismissedErrorKey) return undefined;
    const timer = setTimeout(() => setDismissedErrorKey(errKey), 10_000);
    return () => clearTimeout(timer);
  }, [errKey, dismissedErrorKey]);
  const hasQuery = query.trim().length > 0;
  const resolved = resolveControlSlots(CONTROLS_TAB_SLOTS, actionsState.actions);
  const slotMatches = ({ slot, action }: ResolvedControlSlot) => fuzzyMatch(query, [
    slot.labelZh, slot.labelEn, slot.id,
    action?.actionName,
    // Runtime discovery may carry a display name beyond the typed shape.
    (action as { displayName?: string } | null)?.displayName,
    action?.category,
  ]);
  const weapons = resolved
    .filter((r) => r.slot.group === 'weapons' && slotMatches(r));
  const flightAssist = resolved
    .filter((r) => r.slot.group === 'flightAssist' && slotMatches(r));
  const extra = getExtraDiscoveredActions(actionsState.actions)
    .filter((a) => !isEmoteAction(a) && a.actionName !== 'v_invoke_ping')
    .filter((a) => fuzzyMatch(query, [
      a.actionName,
      (a as { displayName?: string }).displayName,
      a.category,
    ]));
  const matchCount = weapons.length + flightAssist.length + extra.length;
  const extraByCategory = new Map<string, typeof extra>();
  for (const a of extra) {
    const key = a.category || t(lang, 'controls.uncategorized');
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
        label={lang === 'en' ? slot.labelEn : slot.labelZh}
        isActive={toggleStateForSlot(slot.id, snap, action?.actionName)}
        className={`control-btn${unsupported ? ' btn-unsupported' : ''}`}
        disabled={!enabled}
        title={unsupported
          ? t(lang, 'controls.unsupportedTitle')
          : controlDisabledReason(input, lang) || undefined}
        onTrigger={(name, confirmedHoldMs) => action
          && void trigger(name, slot.holdMs, action.holdable, confirmedHoldMs)} />
    );
  };

  const panels: Record<string, React.ReactNode> = {
    weapons: (
      <section className="panel controls-panel">
        <h2><Crosshair size={15} /> {t(lang, 'controls.panelWeapons')}</h2>
        <div className="control-grid">{weapons.map(slotButton)}</div>
      </section>
    ),
    assist: (
      <section className="panel controls-panel">
        <h2><SlidersHorizontal size={15} /> {t(lang, 'controls.panelAssist')}</h2>
        <div className="control-grid">{flightAssist.map(slotButton)}</div>
      </section>
    ),
    discovered: (
      <section className="panel controls-panel">
        <h2>{t(lang, 'controls.panelDiscovered')}</h2>
        {extra.length === 0
          ? (hasQuery ? null : <p className="controls-empty">--</p>)
          : [...extraByCategory.entries()].map(([category, actions]) => (
            <details key={category} className="controls-category"
              open={hasQuery ? true : undefined}>
              <summary>{t(lang, 'controls.categoryCount', {
                category, count: actions.length,
              })}</summary>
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
                      title={controlDisabledReason(input, lang) || undefined}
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
      <button type="button"
        className={`controls-status-pill${state.settings.actionsEnabled ? ' on' : ''}`}
        aria-pressed={state.settings.actionsEnabled === true}
        title={state.settings.actionsEnabled
          ? t(lang, 'controls.toggleTitleOn')
          : t(lang, 'controls.toggleTitleOff')}
        onClick={() => onUpdateSettings({ actionsEnabled: !state.settings.actionsEnabled })}>
        {state.settings.actionsEnabled ? 'CONTROL ON' : 'CONTROL OFF'}
      </button>
      {lastErr && errKey !== dismissedErrorKey && (
        <span className="controls-error-pill" role="alert" aria-live="assertive"
          title={lastErr.message || lastErr.status}>
          <span className="controls-error-text">
            <b>{lastErr.actionName}</b> · {friendlyControlError(lastErr.status, lastErr.message, lang)}
          </span>
          <button type="button" className="controls-error-dismiss"
            aria-label={t(lang, 'controls.dismissError')}
            onClick={() => setDismissedErrorKey(errKey)}>
            <X size={12} aria-hidden="true" />
          </button>
        </span>
      )}
      <div className="controls-toolbar">
        <span className="search-box">
          <input type="text" className="search-input" value={query}
            placeholder={t(lang, 'controls.searchPlaceholder')}
            aria-label={t(lang, 'controls.searchAria')}
            onChange={(e) => setQuery(e.target.value)} />
          {query.length > 0 && (
            <button type="button" className="search-clear"
              aria-label={t(lang, 'controls.clearSearch')}
              onClick={() => setQuery('')}>
              ×
            </button>
          )}
        </span>
        <span className="controls-discovery">
          {t(lang, 'controls.discoveredCount', {
            count: actionsState.actions.length,
          })}
          {actionsState.error
            ? t(lang, 'controls.discoveryFailed', { error: actionsState.error })
            : ''}
          {snap.source === 'simulator'
            ? t(lang, 'controls.simulatorDisabled') : ''}
        </span>
        <button type="button" className="btn" disabled={refreshing}
          onClick={() => void refresh()}>
          <RefreshCw size={14} /> {refreshing
            ? t(lang, 'controls.scanning') : t(lang, 'controls.rescan')}
        </button>
      </div>
      {hasQuery && matchCount === 0 && (
        <p className="search-empty" role="status">
          {t(lang, 'controls.noMatches')}
        </p>
      )}
      <GridCanvas ariaLabel="Controls layout" lang={lang}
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
