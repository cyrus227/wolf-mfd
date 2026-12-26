import React, { useEffect, useId, useState } from 'react';
import { ChevronDown, ChevronUp, Coins, Copy, ExternalLink, Globe, RotateCcw } from 'lucide-react';
import { AppSettings, AppState, WOLFSC_SITE_URL, fmtAuec } from '../../shared/types';
import {
  BridgePanelState, estimateIncome, initBridgePanel, isBridgeConnected,
  syncBridgePanel, toggleBridgePanel,
} from '../../shared/websitePanel';
import {
  OrientationKey, getGridSpec, resolvePageLayout, withLayoutPage,
} from '../../shared/gridLayout';
import { GridCanvas } from './GridCanvas';
import {
  UiLanguage, t, uiLangFromState,
} from '../../shared/i18n';

export const WEBSITE_GRID_LABELS: Record<string, string> = {
  income: '收入 INCOME',
  summary: '網站 WOLFSC TOOL',
  bridge: '網站橋接 BRIDGE',
};

/** Localized grid labels; zh-TW returns the legacy constant as-is. */
export function websiteGridLabels(lang: UiLanguage): Record<string, string> {
  if (lang === 'zh-TW') return WEBSITE_GRID_LABELS;
  return {
    income: t(lang, 'website.gridIncome'),
    summary: t(lang, 'website.gridSummary'),
    bridge: t(lang, 'website.gridBridge'),
  };
}

// 網站分頁：收入卡（預估收入/最高實測時薪/最高玩法時薪）置頂，其次網站連結＋摘要小卡，
// 最後橋接面板（連線成功自動摺疊）。不嵌入 web；明細在 web，mfd 只顯示摘要，避免重複。
export function WebsiteView({
  state, update, editMode = false, orientation = 'portrait',
}: {
  state: AppState;
  update: (partial: Partial<AppSettings>) => void;
  editMode?: boolean;
  orientation?: OrientationKey;
}) {
  const lang = uiLangFromState(state);
  const dateLocale = lang === 'en' ? 'en-US' : 'zh-TW';
  const s = state.settings;
  const idPrefix = useId();
  const bridge = state.bridge;
  const [bridgeCopied, setBridgeCopied] = useState('');
  const copyText = async (label: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setBridgeCopied(label); }
    catch { setBridgeCopied(''); }
  };
  const imp = state.websiteImport;
  const connected = isBridgeConnected(bridge);
  const [bridgePanel, setBridgePanel] = useState<BridgePanelState>(() => initBridgePanel(connected));
  // 只在連線狀態變化時自動摺疊/展開；手動展開後 web 輪詢不會立即收起。
  useEffect(() => { setBridgePanel((prev) => syncBridgePanel(prev, connected)); }, [connected]);
  const income = estimateIncome({
    lastFullHourPerHour: state.currentSession?.auecPerHour ?? null,
    lastFullHourIndex: state.currentSession?.hourlyEarnings.length ?? null,
    websiteEstimatedIncomeAuec: imp?.estimatedIncomeAuec ?? null,
    topPlaystylePerHourAuec: state.topPlaystyle?.perHourAuec ?? null,
    topPlaystyleLabelZh: state.topPlaystyle?.labelZh ?? null,
    topContractPerHourAuec: state.topContract?.perHourAuec ?? null,
    topContractName: state.topContract?.name ?? null,
  });
  // estimateIncome basisZh is shared zh-TW copy; rebuild the same
  // basis in English from its source tag for the en UI.
  const incomeBasis = lang !== 'en' ? income.basisZh
    : income.source === 'last-full-hour'
      ? t(lang, 'website.incomeBasisLastHour', {
        value: fmtAuec(state.currentSession?.auecPerHour ?? null),
        index: (state.currentSession?.hourlyEarnings.length ?? 0) > 0
          ? t(lang, 'website.incomeBasisHourIndex', {
            index: state.currentSession?.hourlyEarnings.length ?? 0,
          }) : '',
      })
      : income.source === 'website'
        ? t(lang, 'website.incomeBasisWebsite')
        : income.source === 'top-playstyle'
          ? t(lang, 'website.incomeBasisPlaystyle', {
            label: state.topPlaystyle?.labelZh
              ? ` "${state.topPlaystyle.labelZh}"` : '',
            value: fmtAuec(state.topPlaystyle?.perHourAuec ?? null),
          })
          : income.source === 'top-contract'
            ? t(lang, 'website.incomeBasisContract', {
              name: state.topContract?.name
                ? ` "${state.topContract.name}"` : '',
              value: fmtAuec(state.topContract?.perHourAuec ?? null),
            })
            : t(lang, 'website.incomeBasisNone');
  const panels: Record<string, React.ReactNode> = {
    income: (
      <section className="panel income-card">
        <h2><Coins size={14} /> {t(lang, 'website.incomeTitle')}</h2>
        <div className="income-grid">
          <div className="income-tile">
            <div className="label">{t(lang, 'website.estimatedIncome')}</div>
            <div className="income-value">{income.amountAuec === null ? '--' : fmtAuec(income.amountAuec)} <small>aUEC</small></div>
            <div className="note">{incomeBasis}</div>
          </div>
          <div className="income-tile">
            <div className="label">{t(lang, 'website.topContractPerHour')}</div>
            <div className="income-value">
              {state.topContract?.perHourAuec == null ? '--' : fmtAuec(state.topContract.perHourAuec)} <small>aUEC/hr</small>
            </div>
            <div className="note">{state.topContract
                ? state.topContract.name
                : t(lang, 'website.noContractPerHour')}</div>
          </div>
          <div className="income-tile">
            <div className="label">{t(lang, 'website.topPlaystylePerHour')}</div>
            <div className="income-value">
              {state.topPlaystyle?.perHourAuec == null ? '--' : fmtAuec(state.topPlaystyle.perHourAuec)} <small>aUEC/hr</small>
            </div>
            <div className="note">
              {state.topPlaystyle
                ? t(lang, 'website.playstyleCompletions', {
                  label: state.topPlaystyle.labelZh,
                  count: state.topPlaystyle.completions,
                })
                : t(lang, 'website.noPlaystyleData')}
            </div>
          </div>
        </div>
      </section>
    ),
    summary: (
      <section className="panel website-summary">
        <h2><Globe size={14} /> {t(lang, 'website.summaryTitle')}</h2>
        <div className="website-summary-row">
          <button type="button" className="btn" onClick={() => void window.mfdApi?.websiteOpenExternal()}>
            <ExternalLink size={13} /> {t(lang, 'website.openWebsite')}
          </button>
          <span className="status-chip">
            <span className={`status-dot ${connected ? 'ok' : 'warn'}`} aria-hidden="true" />
            {t(lang, 'website.bridgeLabel')} <b>{bridge.enabled
              ? (bridge.running
                ? t(lang, 'website.bridgeRunning', { apiBase: bridge.apiBase })
                : t(lang, 'website.bridgeStartingFailed'))
              : t(lang, 'website.bridgeOffHint')}</b>
          </span>
          {imp ? (
            <>
              <span className="status-chip">
                {t(lang, 'website.blueprints')} <b>{imp.blueprintsObtained ?? '--'} / {imp.blueprintsTotal ?? '--'}</b>
              </span>
              <span className="status-chip">
                {t(lang, 'website.trackedItems')} <b>{imp.trackedItems ?? '--'}</b>
              </span>
              <span className="status-chip">
                {t(lang, 'website.contractsCompleted')} <b>{imp.contractsCompleted ?? '--'}</b>
              </span>
              <span className="status-chip">
                {t(lang, 'website.websiteReturned')} <b>{new Date(imp.updatedAt).toLocaleTimeString(dateLocale)}</b>
              </span>
            </>
          ) : (
            <span className="status-chip">
              {t(lang, 'website.websiteSummary')} <b>{t(lang, 'website.notReturned')}</b>
            </span>
          )}
          {state.blueprintReminder && (
            <span className="status-chip blueprint-chip">
              {t(lang, 'website.blueprintReminder')} <b>{t(lang, 'website.blueprintMissing', {
                contract: state.blueprintReminder.contract,
                count: state.blueprintReminder.missingCount,
              })}</b>
            </span>
          )}
          {state.blackboxSummary.latest && (
            <span className="status-chip">
              {t(lang, 'website.blackboxLabel')} <b>{t(lang, 'website.blackboxLatest', {
                title: state.blackboxSummary.latest.title,
                time: new Date(state.blackboxSummary.latest.triggeredAt)
                  .toLocaleString(dateLocale),
                count: state.blackboxSummary.count,
              })}</b>
            </span>
          )}
        </div>
        <p className="note website-note">
          <span className="mono-text">{WOLFSC_SITE_URL}</span>
          {t(lang, 'website.summaryNoteBefore')}
          <code>WolfScBridge.configure</code>
          {t(lang, 'website.summaryNoteAfter')}
        </p>
      </section>
    ),
    bridge: (
      <section className="panel">
        <div className="bridge-panel-head">
          <h2>{t(lang, 'website.bridgeTitle')}</h2>
          <span className="status-chip">
            <span className={`status-dot ${connected ? 'ok' : 'warn'}`} aria-hidden="true" />
            {connected
              ? <>{t(lang, 'website.connected')} <b>{t(lang, 'website.lastSuccess', {
                time: new Date(Math.max(
                  bridge.lastRequestAt ?? 0, bridge.lastImportAt ?? 0,
                )).toLocaleTimeString(dateLocale),
              })}</b></>
              : <b>{bridge.enabled
                ? (bridge.running
                  ? t(lang, 'website.waitingWebsite')
                  : t(lang, 'website.notRunning'))
                : t(lang, 'website.off')}</b>}
          </span>
          <button type="button" className="btn" aria-expanded={bridgePanel.expanded}
            onClick={() => setBridgePanel((prev) => toggleBridgePanel(prev))}>
            {bridgePanel.expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            {bridgePanel.expanded
              ? t(lang, 'website.collapse')
              : t(lang, 'website.expandSettings')}
          </button>
        </div>
        {bridgePanel.expanded && (<>
        <p className="note">
          {t(lang, 'website.bridgeDescBefore', { url: WOLFSC_SITE_URL })}
          <code>wolfsc-bridge.js</code>
          {t(lang, 'website.bridgeDescAfter')}
        </p>
        <div className="setting-row bridge-row">
          <label htmlFor={`${idPrefix}-bridge-enable`}>{t(lang, 'website.enableBridge')}<small>{state.bridge.message}</small></label>
          <input id={`${idPrefix}-bridge-enable`} type="checkbox" checked={s.bridgeEnabled}
            onChange={(e) => update({ bridgeEnabled: e.target.checked })} />
        </div>
        <div className="setting-row bridge-row">
          <label>{t(lang, 'website.apiAddress')}<small>{t(lang, 'website.apiEndpoints')}</small></label>
          <code className="mono-text bridge-api-base">{state.bridge.apiBase}</code>
          <button type="button" className="btn" onClick={() => void copyText('api', state.bridge.apiBase)}>
            <Copy size={13} aria-hidden="true" /> {bridgeCopied === 'api'
              ? t(lang, 'website.copied') : t(lang, 'website.copyAddress')}
          </button>
        </div>
        <div className="setting-row bridge-row">
          <label htmlFor={`${idPrefix}-bridge-port`}>{t(lang, 'website.bridgePort')}<small>{t(lang, 'website.bridgePortHint')}</small></label>
          <input id={`${idPrefix}-bridge-port`} type="number" min={1024} max={65535} value={s.bridgePort} className="num-input"
            onChange={(e) => update({ bridgePort: Number(e.target.value) })} />
        </div>
        <div className="setting-row bridge-row">
          <label>Token<small>{s.bridgeToken
              ? t(lang, 'website.tokenSetHint', {
                prefix: s.bridgeToken.slice(0, 4),
              })
              : t(lang, 'website.tokenNotGenerated')}</small></label>
          <button type="button" className="btn" disabled={!s.bridgeToken}
            onClick={() => void copyText('token', s.bridgeToken)}>
            <Copy size={13} /> {bridgeCopied === 'token'
              ? t(lang, 'website.copied') : t(lang, 'website.copyToken')}
          </button>
          <button type="button" className="btn" onClick={() => void window.mfdApi?.bridgeRegenToken()}>
            <RotateCcw size={13} /> {t(lang, 'website.regenToken')}
          </button>
        </div>
        <p className="note bridge-status-note">
          {t(lang, 'website.connectionStatus', {
            status: state.bridge.enabled
              ? (state.bridge.running
                ? t(lang, 'website.statusRunning')
                : t(lang, 'website.statusNotRunningHint'))
              : t(lang, 'website.statusOff'),
          })}
          {t(lang, 'website.lastSuccessRequest', {
            time: state.bridge.lastRequestAt
              ? new Date(state.bridge.lastRequestAt)
                .toLocaleTimeString(dateLocale) : '--',
          })}
          {t(lang, 'website.lastWebsiteReturn', {
            time: state.bridge.lastImportAt
              ? new Date(state.bridge.lastImportAt)
                .toLocaleTimeString(dateLocale) : '--',
          })}
          {state.websiteImport
            ? t(lang, 'website.savedSummary', {
              obtained: state.websiteImport.blueprintsObtained ?? '--',
              total: state.websiteImport.blueprintsTotal ?? '--',
              tracked: state.websiteImport.trackedItems ?? '--',
            })
            : t(lang, 'website.noSavedSummary')}
        </p>
        </>)}
      </section>
    ),
  };
  const profiles = state.settings.layoutProfiles;
  return (
    <div className="website-page grid-page-scroll">
      <GridCanvas ariaLabel="Website layout" lang={lang}
        spec={getGridSpec(orientation, 'website')}
        items={resolvePageLayout(profiles, orientation, 'website')}
        editMode={editMode} labels={websiteGridLabels(lang)}
        onChange={(items) => update({
          layoutProfiles: withLayoutPage(profiles, orientation, 'website', items),
        })}
        renderItem={(item) => panels[item.id]} />
    </div>
  );
}
