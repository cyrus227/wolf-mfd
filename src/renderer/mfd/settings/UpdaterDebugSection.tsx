import React, { useState } from 'react';
import { Copy, Download, FolderOpen, RefreshCw, RotateCcw } from 'lucide-react';
import { AppState } from '../../../shared/types';
import { CollapsiblePanel, PanelControl } from './CollapsiblePanel';
import { HelpTip } from './HelpTip';

const fmtDebug = (v: number | null | undefined, digits = 1, unit = ''): string => (
  v === null || v === undefined || !Number.isFinite(v) ? '--' : `${v.toFixed(digits)}${unit}`
);

// TASK-010H3: updater UI lives in the title-bar version badge popup
// (App.tsx .updater-popup), no longer a Settings panel. Full safety
// preserved: dependenciesChanged confirmation checkbox guards
// updateInstall(confirmDeps).
export function UpdaterPopupContent({ updater, autoUpdateWhenIdle = true,
  onToggleAutoUpdateWhenIdle }: {
  updater: AppState['updater'];
  /** TASK-011：遊戲未執行時自動更新（預設開；舊呼叫端不傳亦可）。 */
  autoUpdateWhenIdle?: boolean;
  onToggleAutoUpdateWhenIdle?: (enabled: boolean) => void;
}) {
  const [updateBusy, setUpdateBusy] = useState(false);
  const [confirmDeps, setConfirmDeps] = useState(false);
  const runUpdate = async (fn: (() => Promise<unknown>) | undefined) => {
    if (!fn) return;
    setUpdateBusy(true);
    try { await fn(); } finally { setUpdateBusy(false); }
  };
  return (
    <div className="updater-popup-content">
        <div className="setting-row">
          <label>版本 <HelpTip text="主 repo GitHub Releases 更新：啟動自動檢查，點更新後下載、SHA-256 校驗並重啟。原始碼版備份上一版後覆寫（保留 node_modules、設定與紀錄；相依變更需先勾選確認才執行 npm install）；打包版 portable .exe 直接下載新版 .exe 校驗後原地替換並重啟。" /><small className="mono-text">
            目前 v{updater.currentVersion}
            {updater.latestVersion ? ` · 最新 v${updater.latestVersion}` : ''}
            {updater.backupVersion ? ` · 可回復 v${updater.backupVersion}` : ''}
          </small></label>
          <span className="updater-message">{updater.message}</span>
        </div>
        {updater.notes && <p className="note updater-notes">{updater.notes}</p>}
        <div className="setting-row">
          <label>遊戲未執行時自動更新 <HelpTip text="開啟時，檢查到新版且 Star Citizen 未執行時自動下載、套用並重啟（原始碼版相依有變更時只提示、不自動套用；打包版 portable .exe 內含全部相依，不受此限）。遊戲執行中只提示。無法自動更新時可至 GitHub Releases 手動下載新版 portable .exe。" /></label>
          <input type="checkbox" checked={autoUpdateWhenIdle}
            onChange={(e) => onToggleAutoUpdateWhenIdle?.(e.target.checked)} />
        </div>
        {updater.dependenciesChanged && updater.state !== 'up-to-date' && (
          <div className="setting-row">
            <label>相依變更確認 <HelpTip text="勾選後按更新將執行 npm install（含 install scripts）；未勾選不會下載或覆寫" /></label>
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
    </div>
  );
}

// Alias matching the Locked Decisions naming.
export const UpdaterPanelContent = UpdaterPopupContent;

export function UpdaterDebugSection({ snapshot, debugPanel, children }: {
  snapshot: AppState['snapshot'];
  debugPanel: PanelControl;
  /** Simulator subsection (TASK-010J2B merged panel), rendered last. */
  children?: React.ReactNode;
}) {
  const debug = snapshot.debugInfo;
  const [debugMsg, setDebugMsg] = useState('');
  const exportDebug = async () => {
    const r = await window.mfdApi?.exportDebugLog();
    setDebugMsg(r ? `已匯出：${r.file}` : '匯出失敗（非 Electron 環境）');
  };
  return (
      <CollapsiblePanel title="除錯與模擬器 DEBUG / SIMULATOR" {...debugPanel}>
        <div className="setting-row">
          <label>匯出除錯資訊 <HelpTip text="匯出版本、視窗/bounds、網站載入狀態與 console、橋接與 gRPC 狀態；token 與個人路徑自動遮蔽。" /></label>
        </div>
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
        <details className="debug-telemetry">
          <summary>game.debug 即時診斷（5.0）</summary>
          <div className="debug-telemetry-grid">
            {([
              ['Client FPS', fmtDebug(debug?.fps)],
              ['Frame', fmtDebug(debug?.frameTimeMs, 1, ' ms')],
              ['Main thread', fmtDebug(debug?.mainThreadMs, 1, ' ms')],
              ['Render thread', fmtDebug(debug?.renderThreadMs, 1, ' ms')],
              ['GPU', fmtDebug(debug?.gpuMs, 1, ' ms')],
              ['VRAM', debug && (debug.vramUsedMb !== null || debug.vramBudgetMb !== null)
                ? `${fmtDebug(debug.vramUsedMb, 0)} / ${fmtDebug(debug.vramBudgetMb, 0)} MB` : '--'],
              ['Ping', fmtDebug(debug?.networkPingMs, 0, ' ms')],
              ['Packet loss', fmtDebug(debug?.networkPacketLossPercent, 1, ' %')],
              ['Network in', fmtDebug(debug?.networkBpsIn, 0, ' bps')],
              ['Network out', fmtDebug(debug?.networkBpsOut, 0, ' bps')],
              ['Server FPS', fmtDebug(debug?.serverFps)],
              ['Server frame min/max', debug
                && (debug.serverMinFrameTimeMs !== null || debug.serverMaxFrameTimeMs !== null)
                ? `${fmtDebug(debug.serverMinFrameTimeMs)} / ${fmtDebug(debug.serverMaxFrameTimeMs)} ms` : '--'],
              ['Server hitch', fmtDebug(debug?.serverHitchCount, 0)],
              ['Shard ID', snapshot.shardId ?? '--'],
              ['Shard name', snapshot.shardName ?? '--'],
              ['Universe time', debug?.universeTimeUnixMs
                ? new Date(debug.universeTimeUnixMs).toISOString() : '--'],
            ] as [string, string][]).map(([label, value]) => (
              <div className="debug-telemetry-row" key={label}>
                <span>{label}</span><b>{value}</b>
              </div>
            ))}
          </div>
        </details>
        {children}
      </CollapsiblePanel>
  );
}
