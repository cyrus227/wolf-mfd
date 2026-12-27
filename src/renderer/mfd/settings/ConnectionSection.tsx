import React, { useEffect, useId, useRef, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { AppSettings, AppState, UserCfgWriteResult, WizardReport } from '../../../shared/types';
import { UiLanguage, t } from '../../../shared/i18n';
import { CollapsiblePanel, PanelControl } from './CollapsiblePanel';
import { HelpTip } from './HelpTip';
import { clampNumericInput, validateHost } from './settingsValidation';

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
  const idPrefix = useId();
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
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [passphraseSaved, setPassphraseSaved] = useState(false);
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    setPassphraseDraft(s.telemetryPassphrase);
  }, [s.telemetryPassphrase]);
  useEffect(() => () => {
    if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
  }, []);
  // TASK-021C: string drafts for host/port/autosave so clearing a
  // field mid-edit never commits 0/NaN; commit clamped on blur/Enter.
  const [hostDraft, setHostDraft] = useState(s.grpcHost);
  const [portDraft, setPortDraft] = useState(String(s.grpcPort));
  const [autoFlushDraft, setAutoFlushDraft] = useState(String(s.autoFlushSeconds));
  useEffect(() => { setHostDraft(s.grpcHost); }, [s.grpcHost]);
  useEffect(() => { setPortDraft(String(s.grpcPort)); }, [s.grpcPort]);
  useEffect(() => {
    setAutoFlushDraft(String(s.autoFlushSeconds));
  }, [s.autoFlushSeconds]);
  const commitHost = () => {
    const next = validateHost(hostDraft, s.grpcHost);
    setHostDraft(next);
    if (next !== s.grpcHost) update({ grpcHost: next });
  };
  const commitPort = () => {
    const next = clampNumericInput(portDraft, s.grpcPort, {
      min: 1, max: 65535, step: 1,
    });
    setPortDraft(String(next));
    if (next !== s.grpcPort) update({ grpcPort: next });
  };
  const portDraftNum = Number(portDraft);
  const portInvalid = portDraft.trim() !== ''
    && (!Number.isFinite(portDraftNum)
      || portDraftNum < 1 || portDraftNum > 65535);
  const commitAutoFlush = () => {
    const next = clampNumericInput(autoFlushDraft, s.autoFlushSeconds, {
      min: 5, max: 300, step: 1,
    });
    setAutoFlushDraft(String(next));
    if (next !== s.autoFlushSeconds) update({ autoFlushSeconds: next });
  };
  const autoFlushDraftNum = Number(autoFlushDraft);
  const autoFlushInvalid = autoFlushDraft.trim() !== ''
    && (!Number.isFinite(autoFlushDraftNum)
      || autoFlushDraftNum < 5 || autoFlushDraftNum > 300);
  const savePassphrase = () => {
    update({ telemetryPassphrase: passphraseDraft.trim() });
    setPassphraseSaved(true);
    if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    savedTimerRef.current = setTimeout(() => setPassphraseSaved(false), 2500);
  };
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
          <button type="button" className="btn primary" disabled={wizardBusy} onClick={() => void runWizard()}>
            {wizardBusy ? t(lang, 'settings.connection.checking') : t(lang, 'settings.connection.runCheck')}
          </button>
          <button type="button" className="btn" disabled={wizardBusy} onClick={() => void reconnectAndCheck()}>
            {t(lang, 'settings.connection.reconnectCheck')}
          </button>
          <button type="button" className="btn" disabled={cfgBusy || gameRunning} onClick={() => void writeDisplayInfo()}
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
          <p className={`note cfg-result ${cfgResult.ok ? 'ok' : 'error'}`}
            role={cfgResult.ok ? 'status' : 'alert'}
            aria-live="polite">{cfgResult.message}</p>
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
          <label htmlFor={`${idPrefix}-host`}>{t(lang, 'settings.connection.hostPort')} <HelpTip lang={lang} text={t(lang, 'settings.connection.hostPortHelp')} /></label>
          <input id={`${idPrefix}-host`} type="text" value={hostDraft} className="text-input-host mono-input"
            onChange={(e) => setHostDraft(e.target.value)}
            onBlur={commitHost}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
          <input id={`${idPrefix}-port`} type="number" min={1} max={65535} step={1}
            value={portDraft} className="num-input"
            aria-label={t(lang, 'settings.connection.portAria')}
            aria-invalid={portInvalid || undefined}
            onChange={(e) => setPortDraft(e.target.value)}
            onBlur={commitPort}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
          <button type="button" className="btn" onClick={() => void window.mfdApi?.restartConnections()}>{t(lang, 'settings.connection.reconnect')}</button>
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-pass`}>{t(lang, 'settings.connection.passphraseLabel')} <HelpTip lang={lang} text={t(lang, 'settings.connection.passphraseHelp')} /></label>
          <span className="passphrase-input-wrap">
            <input id={`${idPrefix}-pass`} type={showPassphrase ? 'text' : 'password'}
              value={passphraseDraft} placeholder={t(lang, 'settings.connection.passphrasePlaceholder')}
              className="text-input-lg mono-input"
              autoComplete="off" spellCheck={false}
              onChange={(e) => setPassphraseDraft(e.target.value)} />
            <button type="button" className="btn passphrase-toggle-btn"
              aria-label={showPassphrase
                ? t(lang, 'settings.connection.hidePassphrase')
                : t(lang, 'settings.connection.showPassphrase')}
              aria-pressed={showPassphrase}
              title={showPassphrase
                ? t(lang, 'settings.connection.hidePassphrase')
                : t(lang, 'settings.connection.showPassphrase')}
              onClick={() => setShowPassphrase((v) => !v)}>
              {showPassphrase ? <EyeOff size={14} aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />}
            </button>
          </span>
          <button type="button" className="btn" onClick={savePassphrase}>
            {t(lang, 'settings.connection.saveReconnect')}
          </button>
          {passphraseSaved && (
            <span className="note cfg-result ok" role="status">
              {t(lang, 'settings.connection.passphraseSaved')}
            </span>
          )}
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-actions`}>
            {t(lang, 'settings.connection.actionsLabel')}
            <HelpTip lang={lang} text={t(lang, 'settings.connection.actionsHelp', { count: actionsState?.actions.length ?? 0 })} />
            <small>{t(lang, 'settings.connection.actionsDiscovered', { count: actionsState?.actions.length ?? 0 })}</small>
          </label>
          <input id={`${idPrefix}-actions`} type="checkbox" checked={s.actionsEnabled === true}
            aria-label={t(lang, 'settings.connection.actionsAria')}
            onChange={(e) => update({ actionsEnabled: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-gamelog`}>{t(lang, 'settings.connection.gameLogPath')}<small>{connection.gameLogMessage}</small></label>
          <input id={`${idPrefix}-gamelog`} type="text" value={s.gameLogPath} placeholder={t(lang, 'settings.connection.gameLogPlaceholder')} className="text-input-lg mono-input"
            onChange={(e) => update({ gameLogPath: e.target.value })} />
          <button type="button" className="btn" onClick={async () => {
            const p = await window.mfdApi?.pickFile('gamelog');
            if (p) update({ gameLogPath: p });
          }}>{t(lang, 'settings.connection.pickFile')}</button>
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-autosave`}>{t(lang, 'settings.connection.autosave')}</label>
          <input id={`${idPrefix}-autosave`} type="number" min={5} max={300} step={1}
            value={autoFlushDraft} className="num-input-sm"
            aria-invalid={autoFlushInvalid || undefined}
            onChange={(e) => {
              setAutoFlushDraft(e.target.value);
              const next = Number(e.target.value);
              if (e.target.value.trim() !== '' && Number.isFinite(next)
                && Number.isInteger(next) && next >= 5 && next <= 300) {
                update({ autoFlushSeconds: next });
              }
            }}
            onBlur={commitAutoFlush}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        </div>
        <h2 className="panel-subhead">{t(lang, 'settings.connection.guideTitle')}</h2>
        <pre className="guide">{t(lang, 'settings.connection.guideBody')}</pre>
        <button type="button" className="btn" onClick={async () => {
          try { await navigator.clipboard.writeText(t(lang, 'settings.connection.guideBody')); setCopied(true); } catch { setCopied(false); }
        }}>{copied ? t(lang, 'website.copied') : t(lang, 'settings.connection.copyGuide')}</button>
      </CollapsiblePanel>
    </>
  );
}
