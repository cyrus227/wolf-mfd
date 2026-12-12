import React, { useEffect, useRef } from 'react';
import { ExternalLink, Globe, RefreshCw } from 'lucide-react';
import { AppState, WOLFSC_SITE_ORIGIN, WOLFSC_SITE_URL, fmtAuec } from '../../shared/types';

// 網站分頁：main process WebContentsView 覆蓋下方佔位區（僅允許網站 origin，
// 外連開系統瀏覽器）。上方小卡顯示橋接狀態與網站回傳摘要。
export function WebsiteView({ state }: { state: AppState }) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const bridge = state.bridge;
  const imp = state.websiteImport;

  useEffect(() => {
    const el = hostRef.current;
    if (!el || !window.mfdApi) return;
    const send = () => {
      const r = el.getBoundingClientRect();
      void window.mfdApi?.websiteSetBounds({
        x: r.x, y: r.y, width: r.width, height: r.height, visible: true,
      });
    };
    send();
    const ro = new ResizeObserver(send);
    ro.observe(el);
    window.addEventListener('resize', send);
    // 網站以 postMessage 回傳摘要時的 fallback（iframe 嵌入情境）：
    // 只接受網站 origin，其餘忽略；main 端再淨化白名單欄位。
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== WOLFSC_SITE_ORIGIN) return;
      const data = e.data as { type?: string; summary?: unknown } | null;
      if (data?.type === 'wolfsc:import') {
        void window.mfdApi?.bridgeImport(data.summary ?? data);
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', send);
      window.removeEventListener('message', onMessage);
      void window.mfdApi?.websiteSetBounds({ x: 0, y: 0, width: 0, height: 0, visible: false });
    };
  }, []);

  return (
    <div className="website-page">
      <section className="panel website-summary">
        <h2><Globe size={14} /> 網站 WOLFSC TOOL</h2>
        <div className="website-summary-row">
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
          <button className="btn" onClick={() => void window.mfdApi?.websiteReload()}>
            <RefreshCw size={13} /> 重新載入
          </button>
          <button className="btn" onClick={() => void window.mfdApi?.websiteOpenExternal()}>
            <ExternalLink size={13} /> 系統瀏覽器開啟
          </button>
        </div>
        <p className="note">
          {WOLFSC_SITE_URL} 僅在此分頁內載入，外連開系統瀏覽器。
          雙向共享需網站 repo 加入 <code>wolfsc-bridge.js</code>（專案根目錄）並在設定頁開啟橋接；
          未加入前此分頁可正常瀏覽，MFD 端 API 已就緒。
        </p>
      </section>
      <div ref={hostRef} className="website-host">
        {/* WebContentsView 載入完成前保持隱藏，此佔位提示可見（不黑屏）；
            載入完成後 view 覆蓋此區。 */}
        {!window.mfdApi ? (
          <p className="note">瀏覽器預覽模式：網站嵌入僅 Electron 內可用。</p>
        ) : state.websiteLoad.state === 'error' ? (
          <div className="website-load-status is-error">
            <p>{state.websiteLoad.message}</p>
            <button className="btn" onClick={() => void window.mfdApi?.websiteReload()}>
              <RefreshCw size={13} /> 重新載入
            </button>
          </div>
        ) : (
          <div className="website-load-status">
            <p>{state.websiteLoad.state === 'loaded' ? '網站已載入' : state.websiteLoad.message}</p>
          </div>
        )}
      </div>
    </div>
  );
}
