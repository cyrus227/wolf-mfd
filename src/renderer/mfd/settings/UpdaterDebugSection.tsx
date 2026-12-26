import React, { useId, useState } from 'react';
import { Copy, Download, FolderOpen, RefreshCw, RotateCcw } from 'lucide-react';
import { AppState } from '../../../shared/types';
import { UiLanguage, t } from '../../../shared/i18n';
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
  onToggleAutoUpdateWhenIdle, lang }: {
  updater: AppState['updater'];
  lang?: UiLanguage;
  /** TASK-011：遊戲未執行時自動更新（預設開；舊呼叫端不傳亦可）。 */
  autoUpdateWhenIdle?: boolean;
  onToggleAutoUpdateWhenIdle?: (enabled: boolean) => void;
}) {
  const idPrefix = useId();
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
          <label>{t(lang, 'settings.updater.version')} <HelpTip lang={lang} text={t(lang, 'settings.updater.versionHelp')} />{updater.backupVersion && (
            <small className="mono-text">{t(lang, 'settings.updater.backupAvailable', { version: updater.backupVersion })}</small>
          )}</label>
          {updater.state !== 'up-to-date' && updater.message && (
            <span className="updater-message" role="status" aria-live="polite">{updater.message}</span>
          )}
        </div>
        {updater.notes && <p className="note updater-notes">{updater.notes}</p>}
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-auto-update`}>{t(lang, 'settings.updater.autoUpdate')} <HelpTip lang={lang} text={t(lang, 'settings.updater.autoUpdateHelp')} /></label>
          <input id={`${idPrefix}-auto-update`} type="checkbox" checked={autoUpdateWhenIdle}
            onChange={(e) => onToggleAutoUpdateWhenIdle?.(e.target.checked)} />
        </div>
        {updater.dependenciesChanged && updater.state !== 'up-to-date' && (
          <div className="setting-row">
            <label htmlFor={`${idPrefix}-deps-confirm`}>{t(lang, 'settings.updater.depsConfirm')} <HelpTip lang={lang} text={t(lang, 'settings.updater.depsHelp')} /></label>
            <input id={`${idPrefix}-deps-confirm`} type="checkbox" checked={confirmDeps}
              onChange={(e) => setConfirmDeps(e.target.checked)} />
          </div>
        )}
        <div className="action-row action-row-flush">
          <button type="button" className="btn" disabled={updateBusy}
            onClick={() => void runUpdate(() => window.mfdApi!.updateCheck())}>
            <RefreshCw size={13} /> {t(lang, 'settings.updater.check')}
          </button>
          <button type="button" className="btn primary" disabled={updateBusy
            || (updater.state !== 'available' && updater.state !== 'needs-dependency-confirm')}
            onClick={() => void runUpdate(() => window.mfdApi!.updateInstall(confirmDeps))}>
            <Download size={13} /> {t(lang, 'settings.updater.updateRestart')}
          </button>
          <button type="button" className="btn" disabled={updateBusy || !updater.backupVersion}
            onClick={() => void runUpdate(() => window.mfdApi!.updateRollback())}>
            <RotateCcw size={13} /> {t(lang, 'settings.updater.rollback')}
          </button>
        </div>
    </div>
  );
}

// Alias matching the Locked Decisions naming.
export const UpdaterPanelContent = UpdaterPopupContent;

export function UpdaterDebugSection({ snapshot, debugPanel, children, lang }: {
  snapshot: AppState['snapshot'];
  debugPanel: PanelControl;
  lang?: UiLanguage;
  /** Simulator subsection (TASK-010J2B merged panel), rendered last. */
  children?: React.ReactNode;
}) {
  const debug = snapshot.debugInfo;
  const [debugMsg, setDebugMsg] = useState('');
  const exportDebug = async () => {
    const r = await window.mfdApi?.exportDebugLog();
    setDebugMsg(r ? t(lang, 'settings.debug.exported', { file: r.file }) : t(lang, 'recorder.exportFailed'));
  };
  return (
      <CollapsiblePanel title={t(lang, 'settings.debug.title')} {...debugPanel}>
        <div className="setting-row">
          <label>{t(lang, 'settings.debug.exportLabel')} <HelpTip lang={lang} text={t(lang, 'settings.debug.exportHelp')} /></label>
        </div>
        <div className="action-row action-row-flush">
          <button type="button" className="btn primary" onClick={() => void exportDebug()}>{t(lang, 'settings.debug.exportLog')}</button>
          <button type="button" className="btn" onClick={() => void window.mfdApi?.openExportsDir()}>
            <FolderOpen size={13} /> {t(lang, 'settings.openFolder')}
          </button>
          <button type="button" className="btn" onClick={() => void window.mfdApi?.copyDebugSummary().then(() => setDebugMsg(t(lang, 'settings.debug.summaryCopied')))}>
            <Copy size={13} /> {t(lang, 'settings.debug.copySummary')}
          </button>
        </div>
        {debugMsg && <p className="note debug-msg" role="status" aria-live="polite">{debugMsg}</p>}
        <details className="debug-telemetry">
          <summary>{t(lang, 'settings.debug.diagnostics')}</summary>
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
