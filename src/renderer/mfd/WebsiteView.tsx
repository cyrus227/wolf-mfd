import React from 'react';
import { ExternalLink, Globe } from 'lucide-react';
import { AppState, WOLFSC_SITE_URL, fmtAuec } from '../../shared/types';

// 網站分頁：不嵌入 web，只放連結按鈕（系統瀏覽器開啟）＋橋接狀態/摘要小卡。
// 明細在 web，mfd 只顯示摘要（最高時薪/藍圖提醒），避免重複顯示。
export function WebsiteView({ state }: { state: AppState }) {
  const bridge = state.bridge;
  const imp = state.websiteImport;
  return (
    <div className="website-page">
      <section className="panel website-summary">
        <h2><Globe size={14} /> 網站 WOLFSC TOOL</h2>
        <div className="website-summary-row">
          <button className="btn" onClick={() => void window.mfdApi?.websiteOpenExternal()}>
            <ExternalLink size={13} /> 開啟網站
          </button>
          <span className="status-chip">
            橋接 <b>{bridge.enabled ? (bridge.running ? `執行中 ${bridge.apiBase}` : '啟動中/失敗') : '關閉（設定頁開啟）'}</b>
          </span>
          {imp ? (
            <>
              <span className="status-chip">藍圖 <b>{imp.blueprintsObtained ?? '--'} / {imp.blueprintsTotal ?? '--'}</b></span>
              <span className="status-chip">追蹤物品 <b>{imp.trackedItems ?? '--'}</b></span>
              <span className="status-chip">合約完成 <b>{imp.contractsCompleted ?? '--'}</b></span>
              <span className="status-chip">預估收入 <b>{fmtAuec(imp.estimatedIncomeAuec)} aUEC</b></span>
              <span className="status-chip">網站回傳 <b>{new Date(imp.updatedAt).toLocaleTimeString()}</b></span>
            </>
          ) : (
            <span className="status-chip">網站摘要 <b>尚未回傳</b></span>
          )}
          {state.blueprintReminder && (
            <span className="status-chip">
              藍圖提醒 <b>{state.blueprintReminder.contract} · 未取得 {state.blueprintReminder.missingCount} 張</b>
            </span>
          )}
          {state.topContract && (
            <span className="status-chip">
              最高實測時薪 <b>{state.topContract.name} · {fmtAuec(state.topContract.perHourAuec)} aUEC/hr</b>
            </span>
          )}
        </div>
        <p className="note">
          {WOLFSC_SITE_URL}（系統瀏覽器開啟，不嵌入 mfd）。
          雙向共享：設定頁開啟橋接後，於 web 以 <code>WolfScBridge.configure</code> 設定 API 位址與 token 一次。
        </p>
      </section>
    </div>
  );
}
