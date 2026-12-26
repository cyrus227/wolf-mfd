import React, { useEffect, useState } from 'react';
import { AppSettings, AppState, UserCfgWriteResult, WizardReport } from '../../../shared/types';
import { UiLanguage, t } from '../../../shared/i18n';
import { CollapsiblePanel, PanelControl } from './CollapsiblePanel';
import { HelpTip } from './HelpTip';

export function ConnectionSection({ settings, connection, localization, snapshot, update, actionsState, connectionPanel, lang }: {
  settings: AppSettings;
  lang?: UiLanguage;
  connection: AppState['connection'];
  localization: AppState['localization'];
  snapshot: AppState['snapshot'];
  update: (partial: Partial<AppSettings>) => void;
  actionsState?: AppState['actionsState'];
  connectionPanel: PanelControl;
}) {
  const s = settings;
  const [copied, setCopied] = useState(false);
  const [wizard, setWizard] = useState<WizardReport | null>(null);
  const [wizardBusy, setWizardBusy] = useState(false);
  const runWizard = async () => {
    setWizardBusy(true);
    try { setWizard(await window.mfdApi?.wizardCheck() ?? null); }
    finally { setWizardBusy(false); }
  };
  const reconnectAndCheck = async () => {
    setWizardBusy(true);
    try {
      await window.mfdApi?.restartConnections();
      await new Promise((r) => setTimeout(r, 1500));
      setWizard(await window.mfdApi?.wizardCheck() ?? null);
    } finally { setWizardBusy(false); }
  };
  const [cfgResult, setCfgResult] = useState<UserCfgWriteResult | null>(null);
  const [gameRunning, setGameRunning] = useState(false);
  useEffect(() => {
    let alive = true;
    const check = () => { void window.mfdApi?.gameRunning().then((r) => { if (alive) setGameRunning(!!r); }); };
    check();
    const t = setInterval(check, 5000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  const [passphraseDraft, setPassphraseDraft] = useState(s.telemetryPassphrase);
  const [cfgBusy, setCfgBusy] = useState(false);
  const writeDisplayInfo = async () => {
    setCfgBusy(true);
    try { setCfgResult(await window.mfdApi?.writeDisplayInfo() ?? null); }
    finally { setCfgBusy(false); }
  };
  return (
    <>
      <CollapsiblePanel title={t(lang, 'settings.connection.title')} {...connectionPanel}>
        <h2 className="panel-subhead panel-subhead-tight">{t(lang, 'settings.connection.wizardTitle')} <HelpTip lang={lang} text={t(lang, 'settings.connection.wizardHelp')} /></h2>
        <div className="action-row action-row-compact">
          <button className="btn primary" disabled={wizardBusy} onClick={() => void runWizard()}>
            {wizardBusy ? t(lang, 'settings.connection.checking') : t(lang, 'settings.connection.runCheck')}
          </button>
          <button className="btn" disabled={wizardBusy} onClick={() => void reconnectAndCheck()}>
            {t(lang, 'settings.connection.reconnectCheck')}
          </button>
          <button className="btn" disabled={cfgBusy || gameRunning} onClick={() => void writeDisplayInfo()}
            title={gameRunning ? t(lang, 'settings.connection.writeCfgTitleGameRunning') : t(lang, 'settings.connection.writeCfgTitle')}>
            {cfgBusy ? t(lang, 'settings.connection.writing') : gameRunning ? t(lang, 'settings.connection.closeGameFirst') : t(lang, 'settings.connection.writeCfg')}
          </button>
          {wizard && (
            <span className="note action-note">
              {t(lang, 'settings.connection.lastCheck', { time: new Date(wizard.checkedAt).toLocaleTimeString() })}
            </span>
          )}
        </div>
        {wizard?.checks.map((c) => (
          <div className="setting-row wizard-row" key={c.id}>
            <label>
              <span className={`wizard-status ${c.status}`}>
                {c.status === 'ok' ? t(lang, 'settings.connection.wizardPass') : c.status === 'warn' ? t(lang, 'settings.connection.wizardWarn') : t(lang, 'settings.connection.wizardFail')}
              </span>
              {c.titleZh}
              <small>{c.detail}<br />{c.hint}</small>
            </label>
          </div>
        ))}
        {cfgResult && (
          <p className={`note cfg-result ${cfgResult.ok ? 'ok' : 'error'}`}>{cfgResult.message}</p>
        )}
        <p className="note">
          {t(lang, 'settings.connection.grpcStatus', { state: connection.grpcState, message: connection.grpcMessage })}
        </p>
        <p className="note">
          {t(lang, 'settings.connection.localization', { message: localization.message })}
        </p>
        <p className="note">
          {t(lang, 'settings.connection.shardDiag', {
            name: snapshot.shardName ?? t(lang, 'settings.connection.none'),
            id: snapshot.shardId ?? t(lang, 'settings.connection.none'),
            source: snapshot.shardSource === 'telemetry' ? 'Telemetry'
              : snapshot.shardSource === 'gamelog' ? 'Game.log'
              : t(lang, 'settings.connection.sourceNone'),
          })}
        </p>
        <div className="setting-row">
          <label>{t(lang, 'settings.connection.hostPort')} <HelpTip lang={lang} text={t(lang, 'settings.connection.hostPortHelp')} /></label>
          <input type="text" value={s.grpcHost} className="text-input-host mono-input"
            onChange={(e) => update({ grpcHost: e.target.value })} />
          <input type="number" value={s.grpcPort} className="num-input"
            onChange={(e) => update({ grpcPort: Number(e.target.value) })} />
        </div>
        <div className="setting-row">
          <label>Game Telemetry passphrase <HelpTip lang={lang} text={t(lang, 'settings.connection.passphraseHelp')} /></label>
          <input type="password" value={passphraseDraft} placeholder={t(lang, 'settings.connection.passphrasePlaceholder')} className="text-input-lg mono-input"
            autoComplete="off" spellCheck={false}
            onChange={(e) => setPassphraseDraft(e.target.value)} />
          <button className="btn" onClick={() => update({ telemetryPassphrase: passphraseDraft.trim() })}>
            {t(lang, 'settings.connection.saveReconnect')}
          </button>
        </div>
        <div className="setting-row">
          <label>
            {t(lang, 'settings.connection.actionsLabel')}
            <HelpTip lang={lang} text={t(lang, 'settings.connection.actionsHelp', { count: actionsState?.actions.length ?? 0 })} />
            <small>{t(lang, 'settings.connection.actionsDiscovered', { count: actionsState?.actions.length ?? 0 })}</small>
          </label>
          <input type="checkbox" checked={s.actionsEnabled === true}
            aria-label={t(lang, 'settings.connection.actionsAria')}
            onChange={(e) => update({ actionsEnabled: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>{t(lang, 'settings.connection.gameLogPath')}<small>{connection.gameLogMessage}</small></label>
          <input type="text" value={s.gameLogPath} placeholder={t(lang, 'settings.connection.gameLogPlaceholder')} className="text-input-lg mono-input"
            onChange={(e) => update({ gameLogPath: e.target.value })} />
          <button className="btn" onClick={async () => {
            const p = await window.mfdApi?.pickFile('gamelog');
            if (p) update({ gameLogPath: p });
          }}>{t(lang, 'settings.connection.pickFile')}</button>
        </div>
        <div className="setting-row">
          <label>{t(lang, 'settings.connection.autosave')}</label>
          <input type="number" min={5} max={300} value={s.autoFlushSeconds} className="num-input-sm"
            onChange={(e) => update({ autoFlushSeconds: Number(e.target.value) })} />
          <button className="btn" onClick={() => void window.mfdApi?.restartConnections()}>{t(lang, 'settings.connection.reconnect')}</button>
        </div>
        <h2 className="panel-subhead">{t(lang, 'settings.connection.guideTitle')}</h2>
        <pre className="guide">{t(lang, 'settings.connection.guideBody')}</pre>
        <button className="btn" onClick={async () => {
          try { await navigator.clipboard.writeText(t(lang, 'settings.connection.guideBody')); setCopied(true); } catch { setCopied(false); }
        }}>{copied ? t(lang, 'website.copied') : t(lang, 'settings.connection.copyGuide')}</button>
      </CollapsiblePanel>
    </>
  );
}
