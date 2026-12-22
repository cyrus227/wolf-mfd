import React, { useEffect, useState } from 'react';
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

export const WEBSITE_GRID_LABELS: Record<string, string> = {
  income: '收入 INCOME',
  summary: '網站 WOLFSC TOOL',
  bridge: '網站橋接 BRIDGE',
};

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
  const s = state.settings;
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
  const panels: Record<string, React.ReactNode> = {
    income: (
      <section className="panel income-card">
        <h2><Coins size={14} /> 收入 INCOME</h2>
        <div className="income-grid">
          <div className="income-tile">
            <div className="label">預估收入</div>
            <div className="income-value">{income.amountAuec === null ? '--' : fmtAuec(income.amountAuec)} <small>aUEC</small></div>
            <div className="note">{income.basisZh}</div>
          </div>
          <div className="income-tile">
            <div className="label">最高實測時薪</div>
            <div className="income-value">
              {state.topContract?.perHourAuec == null ? '--' : fmtAuec(state.topContract.perHourAuec)} <small>aUEC/hr</small>
            </div>
            <div className="note">{state.topContract ? state.topContract.name : '尚無實測時薪合約'}</div>
          </div>
          <div className="income-tile">
            <div className="label">最高玩法時薪</div>
            <div className="income-value">
              {state.topPlaystyle?.perHourAuec == null ? '--' : fmtAuec(state.topPlaystyle.perHourAuec)} <small>aUEC/hr</small>
            </div>
            <div className="note">
              {state.topPlaystyle
                ? `${state.topPlaystyle.labelZh} · 完成 ${state.topPlaystyle.completions} 次`
                : '尚無玩法時薪資料'}
            </div>
          </div>
        </div>
      </section>
    ),
    summary: (
      <section className="panel website-summary">
        <h2><Globe size={14} /> 網站 WOLFSC TOOL</h2>
        <div className="website-summary-row">
          <button className="btn" onClick={() => void window.mfdApi?.websiteOpenExternal()}>
            <ExternalLink size={13} /> 開啟網站
          </button>
          <span className="status-chip">
            <span className={`status-dot ${connected ? 'ok' : 'warn'}`} aria-hidden="true" />
            橋接 <b>{bridge.enabled ? (bridge.running ? `執行中 ${bridge.apiBase}` : '啟動中/失敗') : '關閉（下方橋接面板開啟）'}</b>
          </span>
          {imp ? (
            <>
              <span className="status-chip">藍圖 <b>{imp.blueprintsObtained ?? '--'} / {imp.blueprintsTotal ?? '--'}</b></span>
              <span className="status-chip">追蹤物品 <b>{imp.trackedItems ?? '--'}</b></span>
              <span className="status-chip">合約完成 <b>{imp.contractsCompleted ?? '--'}</b></span>
              <span className="status-chip">網站回傳 <b>{new Date(imp.updatedAt).toLocaleTimeString()}</b></span>
            </>
          ) : (
            <span className="status-chip">網站摘要 <b>尚未回傳</b></span>
          )}
          {state.blueprintReminder && (
            <span className="status-chip blueprint-chip">
              藍圖提醒 <b>{state.blueprintReminder.contract} · 未取得 {state.blueprintReminder.missingCount} 張</b>
            </span>
          )}
          {state.blackboxSummary.latest && (
            <span className="status-chip">
              黑盒子 <b>{state.blackboxSummary.latest.title} · {new Date(state.blackboxSummary.latest.triggeredAt).toLocaleString()}（共 {state.blackboxSummary.count} 筆）</b>
            </span>
          )}
        </div>
        <p className="note website-note">
          <span className="mono-text">{WOLFSC_SITE_URL}</span>（系統瀏覽器開啟，不嵌入 mfd）。
          雙向共享：下方橋接面板開啟後，於 web 以 <code>WolfScBridge.configure</code> 設定 API 位址與 token 一次。
        </p>
      </section>
    ),
    bridge: (
      <section className="panel">
        <div className="bridge-panel-head">
          <h2>網站橋接 WOLFSC TOOL BRIDGE</h2>
          <span className="status-chip">
            <span className={`status-dot ${connected ? 'ok' : 'warn'}`} aria-hidden="true" />
            {connected
              ? <>已連線 <b>最近成功 {new Date(Math.max(bridge.lastRequestAt ?? 0, bridge.lastImportAt ?? 0)).toLocaleTimeString()}</b></>
              : <b>{bridge.enabled ? (bridge.running ? '等待網站連線' : '未執行') : '關閉'}</b>}
          </span>
          <button className="btn" aria-expanded={bridgePanel.expanded}
            onClick={() => setBridgePanel((prev) => toggleBridgePanel(prev))}>
            {bridgePanel.expanded ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            {bridgePanel.expanded ? '摺疊' : '展開設定'}
          </button>
        </div>
        {bridgePanel.expanded && (<>
        <p className="note">
          與 {WOLFSC_SITE_URL} 雙向共享資料。預設關閉；開啟後僅監聽
          本機 127.0.0.1，CORS 只允許該網站 origin，所有請求需 token。
          不上傳資料到外部、不暴露 .proto 路徑/檔案路徑/個人資訊。
          網站端需把專案根目錄 <code>wolfsc-bridge.js</code> 加入網站 repo 才完成雙向；
          未加入前 API 已就緒，開啟網站按鈕可正常瀏覽。
        </p>
        <div className="setting-row bridge-row">
          <label>啟用橋接 API<small>{state.bridge.message}</small></label>
          <input type="checkbox" checked={s.bridgeEnabled}
            onChange={(e) => update({ bridgeEnabled: e.target.checked })} />
        </div>
        <div className="setting-row bridge-row">
          <label>API 位址<small>端點 GET /api/state、GET /api/sessions、GET /api/blackbox、POST /api/import（皆需 token）</small></label>
          <code className="mono-text bridge-api-base">{state.bridge.apiBase}</code>
          <button className="btn" onClick={() => void copyText('api', state.bridge.apiBase)}>
            <Copy size={13} /> {bridgeCopied === 'api' ? '已複製' : '複製位址'}
          </button>
        </div>
        <div className="setting-row bridge-row">
          <label>橋接埠<small>僅綁 127.0.0.1；被占用時換埠（1024–65535）</small></label>
          <input type="number" min={1024} max={65535} value={s.bridgePort} className="num-input"
            onChange={(e) => update({ bridgePort: Number(e.target.value) })} />
        </div>
        <div className="setting-row bridge-row">
          <label>Token<small>{s.bridgeToken ? `${s.bridgeToken.slice(0, 4)}••••••••（於 web 以 WolfScBridge.configure 設定一次）` : '尚未產生，開啟橋接或按重生'}</small></label>
          <button className="btn" disabled={!s.bridgeToken}
            onClick={() => void copyText('token', s.bridgeToken)}>
            <Copy size={13} /> {bridgeCopied === 'token' ? '已複製' : '複製 token'}
          </button>
          <button className="btn" onClick={() => void window.mfdApi?.bridgeRegenToken()}>
            <RotateCcw size={13} /> 重生 token
          </button>
        </div>
        <p className="note bridge-status-note">
          連線狀態：{state.bridge.enabled
            ? state.bridge.running ? '執行中' : '未執行（見上方訊息）'
            : '關閉'}
          {' '}· 最近成功請求 {state.bridge.lastRequestAt ? new Date(state.bridge.lastRequestAt).toLocaleTimeString() : '--'}
          {' '}· 最近網站回傳 {state.bridge.lastImportAt ? new Date(state.bridge.lastImportAt).toLocaleTimeString() : '--'}
          {state.websiteImport
            ? ` · 已存網站摘要（藍圖 ${state.websiteImport.blueprintsObtained ?? '--'}/${state.websiteImport.blueprintsTotal ?? '--'}、追蹤物品 ${state.websiteImport.trackedItems ?? '--'}）`
            : ' · 尚無網站回傳摘要'}
        </p>
        </>)}
      </section>
    ),
  };
  const profiles = state.settings.layoutProfiles;
  return (
    <div className="website-page grid-page-scroll">
      <GridCanvas ariaLabel="Website layout"
        spec={getGridSpec(orientation, 'website')}
        items={resolvePageLayout(profiles, orientation, 'website')}
        editMode={editMode} labels={WEBSITE_GRID_LABELS}
        onChange={(items) => update({
          layoutProfiles: withLayoutPage(profiles, orientation, 'website', items),
        })}
        renderItem={(item) => panels[item.id]} />
    </div>
  );
}
