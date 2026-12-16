import React, { useState } from 'react';
import { Copy, Download, FolderOpen, RefreshCw, RotateCcw } from 'lucide-react';
import { AppState } from '../../../shared/types';
import { CollapsiblePanel, PanelControl } from './CollapsiblePanel';

export function UpdaterDebugSection({ updater, updaterPanel, debugPanel }: {
  updater: AppState['updater'];
  updaterPanel: PanelControl;
  debugPanel: PanelControl;
}) {
  const [debugMsg, setDebugMsg] = useState('');
  const [updateBusy, setUpdateBusy] = useState(false);
  const [confirmDeps, setConfirmDeps] = useState(false);
  const runUpdate = async (fn: (() => Promise<unknown>) | undefined) => {
    if (!fn) return;
    setUpdateBusy(true);
    try { await fn(); } finally { setUpdateBusy(false); }
  };
  const exportDebug = async () => {
    const r = await window.mfdApi?.exportDebugLog();
    setDebugMsg(r ? `已匯出：${r.file}` : '匯出失敗（非 Electron 環境）');
  };
  return (
    <>
      <CollapsiblePanel title="更新 UPDATER" {...updaterPanel}>
        <p className="note">
          公開 release repo 原始碼更新：啟動自動檢查，點更新後下載、SHA-256 校验、
          備份上一版、覆寫並重啟；保留 node_modules、設定與紀錄。
          相依變更時需先勾選確認，才會執行 npm install（含 install scripts）。
        </p>
        <div className="setting-row">
          <label>版本<small className="mono-text">
            目前 v{updater.currentVersion}
            {updater.latestVersion ? ` · 最新 v${updater.latestVersion}` : ''}
            {updater.backupVersion ? ` · 可回復 v${updater.backupVersion}` : ''}
          </small></label>
          <span className="updater-message">{updater.message}</span>
        </div>
        {updater.notes && <p className="note updater-notes">{updater.notes}</p>}
        {updater.dependenciesChanged && updater.state !== 'up-to-date' && (
          <div className="setting-row">
            <label>相依變更確認<small>勾選後按更新將執行 npm install（含 install scripts）；未勾選不會下載或覆寫</small></label>
            <input type="checkbox" checked={confirmDeps}
              onChange={(e) => setConfirmDeps(e.target.checked)} />
          </div>
        )}
        <div className="action-row action-row-flush">
          <button className="btn" disabled={updateBusy}
            onClick={() => void runUpdate(() => window.mfdApi!.updateCheck())}>
            <RefreshCw size={13} /> 檢查更新
          </button>
          <button className="btn primary" disabled={updateBusy
            || (updater.state !== 'available' && updater.state !== 'needs-dependency-confirm')}
            onClick={() => void runUpdate(() => window.mfdApi!.updateInstall(confirmDeps))}>
            <Download size={13} /> 更新並重啟
          </button>
          <button className="btn" disabled={updateBusy || !updater.backupVersion}
            onClick={() => void runUpdate(() => window.mfdApi!.updateRollback())}>
            <RotateCcw size={13} /> 回復上一版
          </button>
        </div>
      </CollapsiblePanel>

      <CollapsiblePanel title="除錯 DEBUG LOG" {...debugPanel}>
        <p className="note">匯出版本、視窗/bounds、網站載入狀態與 console、橋接與 gRPC 狀態；token 與個人路徑自動遮蔽。</p>
        <div className="action-row action-row-flush">
          <button className="btn primary" onClick={() => void exportDebug()}>匯出除錯 log</button>
          <button className="btn" onClick={() => void window.mfdApi?.openExportsDir()}>
            <FolderOpen size={13} /> 開啟資料夾
          </button>
          <button className="btn" onClick={() => void window.mfdApi?.copyDebugSummary().then(() => setDebugMsg('摘要已複製'))}>
            <Copy size={13} /> 複製摘要
          </button>
        </div>
        {debugMsg && <p className="note debug-msg">{debugMsg}</p>}
      </CollapsiblePanel>
    </>
  );
}
