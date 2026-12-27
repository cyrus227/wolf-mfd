import React, { useEffect, useId, useState } from 'react';
import {
  AppSettings, AppState, MARK_MOMENT_HOTKEY_PRESETS, MFD_THEMES, MfdThemeId,
  SIMULATOR_SCENARIOS, SimulatorScenario, VOICE_CUES, normalizeMfdTheme,
} from '../../shared/types';
import { Bar, CircleDial } from './components';
import { fuzzyMatch } from '../../shared/fuzzySearch';
import {
  OVERLAY_QT_DEFAULTS, clampOverlayQtSettings,
} from '../../shared/overlayQt';
import { UpdaterDebugSection } from './settings/UpdaterDebugSection';
import { VoiceSection } from './settings/VoiceSection';
import { ThresholdsShipSection } from './settings/ThresholdsShipSection';
import { ConnectionSection } from './settings/ConnectionSection';
import { CollapsiblePanel } from './settings/CollapsiblePanel';
import { HelpTip } from './settings/HelpTip';
import {
  UI_LANGUAGE_OPTIONS, hotkeyPresetLabel, normalizeUiLanguage,
  simulatorScenarioLabel, t, themeDesc, themeLabel, uiLangFromState,
  voiceCueCategory, voiceCueLabel,
} from '../../shared/i18n';

// 7 panels (Debug + Simulator merged, plus dedicated Theme panel);
// updater lives in the title-bar version badge popup.
export type SettingsPanelId =
  | 'debug' | 'theme' | 'voice'
  | 'thresholds' | 'shipData' | 'window' | 'connection';

/**
 * Bilingual search keywords per Settings panel (TASK-010Q). The voice
 * panel also matches every cue's label/key/category/spoken line, so
 * searching a cue name opens Voice and filters its rows.
 */
export const SETTINGS_PANEL_KEYWORDS: Record<SettingsPanelId, string[]> = {
  debug: [
    'debug', 'simulator scenario', 'updater', 'update', 'version', 'export',
    '除錯', '模擬器', '模擬情境', '更新', '版本', '匯出除錯資訊',
    ...SIMULATOR_SCENARIOS.map((sc) => simulatorScenarioLabel('en', sc)),
  ],
  theme: [
    'theme', 'appearance', 'style', 'skin', 'color',
    'language', 'english', '中文', '語言',
    'instrument', 'pitwall', 'tactical', 'daylight', 'light', 'dark',
    '主題', '外觀', '外觀主題', '配色', '風格', '德系', '賽車', '工業', '白晝', '亮色', '暗色',
    ...MFD_THEMES.flatMap((theme) => [
      theme.labelZh, themeLabel('en', theme),
      theme.descZh, themeDesc('en', theme),
    ]),
  ],
  voice: [
    'voice', 'audio', 'sound', 'volume', 'chime', 'mute', 'custom-audio',
    'speech', 'tts', 'combat focus',
    '語音', '語音警告', '音量', '提示音', '靜音', '自訂語音', '戰鬥專注',
    '試聽', '濾波',
    ...VOICE_CUES.flatMap((cue) => [
      cue.labelZh, voiceCueLabel('en', cue), cue.key,
      cue.categoryZh, voiceCueCategory('en', cue.categoryZh), cue.speechEn,
    ]),
  ],
  thresholds: [
    'threshold', 'thresholds', 'shield', 'hull', 'fuel', 'oxygen',
    'hydration', 'nutrition', 'radiation', 'temperature', 'health', 'gpws',
    'per-ship', 'profile',
    '警報門檻', '門檻', '護盾', '船體', '燃料', '氧氣', '水分', '食物',
    '輻射', '失溫', '過熱', '血量', '起落架', '下墜率', '跨船型', '專屬門檻',
  ],
  shipData: [
    'ship data', 'dataset', 'braking', 'deceleration', 'ship override',
    '艦船資料集', '資料集', '煞車模型', '煞車', '船型覆寫', '船型',
  ],
  window: [
    'window', 'overlay', 'tray', 'vignette', 'spotlight', 'hotkey',
    'mark moment', 'auto wake', 'qt', 'quantum', 'eta',
    '視窗', '疊加層', '系統列', '邊緣光暈', '飛行階段聚焦', '快捷鍵',
    '手動標記', '自動喚醒', '量子', '目的地',
  ],
  connection: [
    'connection', 'telemetry', 'grpc', 'passphrase', 'game.log', 'log',
    'wizard', 'user.cfg', 'triggergameaction', 'actions', 'autosave',
    '連線', '連線與日誌', '連線精靈', '日誌', '主機', '埠號', '駕駛艙控制',
    '自動存檔', '啟用指南',
  ],
};

export function SettingsView({
  state, update, onStartGuide = () => undefined, tourPanel = null, focusPanel = null,
}: {
  state: AppState;
  update: (partial: Partial<AppSettings>) => void;
  /** Reopen the onboarding guide (TASK-010Q); optional for SSR tests. */
  onStartGuide?: () => void;
  /** TASK-010S3: onboarding expands this panel; null = user state. */
  tourPanel?: SettingsPanelId | null;
  /** Optional one-shot panel to expand when arriving from standby/onboarding. */
  focusPanel?: SettingsPanelId | null;
}) {
  const s = state.settings;
  const idPrefix = useId();
  const lang = uiLangFromState(state);
  const qt = clampOverlayQtSettings(s);
  const overlayEditMode = state.overlayEditMode === true;
  const savedTheme = normalizeMfdTheme(s.theme);
  const [previewTheme, setPreviewTheme] = useState<MfdThemeId>(savedTheme);
  useEffect(() => { setPreviewTheme(savedTheme); }, [savedTheme]);
  const themeDirty = previewTheme !== savedTheme;
  // TASK-021B (F7): CONNECTION defaults open while disconnected
  // (not simulator); DEBUG defaults open while a simulator scenario
  // is active. Auto-expand is initial-mount / state-transition only,
  // never overriding a manual collapse on polling ticks.
  const simulatorActive = s.simulatorScenario !== null;
  const [openPanels, setOpenPanels] = useState<Record<SettingsPanelId, boolean>>(() => ({
    debug: simulatorActive,
    theme: false,
    voice: false,
    thresholds: false,
    shipData: false,
    window: false,
    connection: !state.snapshot.connected
      && state.snapshot.source !== 'simulator',
  }));
  useEffect(() => {
    if (simulatorActive) {
      setOpenPanels((prev) => (prev.debug ? prev : { ...prev, debug: true }));
    }
  }, [simulatorActive]);
  useEffect(() => {
    if (focusPanel) {
      setOpenPanels((prev) => (prev[focusPanel] ? prev : { ...prev, [focusPanel]: true }));
    }
  }, [focusPanel]);
  const [query, setQuery] = useState('');
  const hasQuery = query.trim().length > 0;
  const panelMatches = (id: SettingsPanelId) => !hasQuery
    || fuzzyMatch(query, SETTINGS_PANEL_KEYWORDS[id]);
  const anyPanelMatches = (Object.keys(SETTINGS_PANEL_KEYWORDS) as SettingsPanelId[])
    .some((id) => panelMatches(id));
  type SummaryTone = 'ok' | 'warn' | 'muted';
  const panel = (id: SettingsPanelId, summary?: string, summaryTone?: SummaryTone) => ({
    // Searching auto-expands matching panels; clearing restores the
    // user's own open/closed state untouched.
    open: hasQuery ? panelMatches(id)
      : tourPanel !== null ? tourPanel === id || openPanels[id]
      : openPanels[id],
    onToggle: () => setOpenPanels((prev) => ({ ...prev, [id]: !prev[id] })),
    summary,
    summaryTone,
  });
  // TASK-021B (F7): compact bilingual header summaries for all 7
  // panels (zero CJK in en; the saved-theme label is localized).
  const overrideCount = Object.values(s.shipProfiles)
    .filter((profile) => Object.keys(profile).length > 0).length;
  const savedThemeMeta = MFD_THEMES.find((theme) => theme.id === savedTheme);
  const summaries: Record<SettingsPanelId, { text: string; tone: SummaryTone }> = {
    connection: state.snapshot.source === 'simulator'
      ? { text: 'SIM', tone: 'muted' }
      : state.snapshot.connected
        ? { text: 'gRPC', tone: 'ok' }
        : { text: t(lang, 'settings.summary.offline'), tone: 'warn' },
    theme: {
      text: savedThemeMeta ? themeLabel(lang, savedThemeMeta) : savedTheme,
      tone: 'muted',
    },
    voice: s.voiceEnabled
      ? { text: `${Math.round(s.voiceVolume * 100)}%`, tone: 'ok' }
      : { text: t(lang, 'settings.summary.muted'), tone: 'muted' },
    thresholds: overrideCount > 0
      ? { text: t(lang, 'settings.summary.shipOverrides', { n: overrideCount }), tone: 'muted' }
      : { text: t(lang, 'settings.summary.global'), tone: 'muted' },
    shipData: state.shipData.patch
      ? {
        text: t(lang, 'settings.summary.shipData', {
          patch: state.shipData.patch, n: state.shipData.shipCount,
        }),
        tone: 'muted',
      }
      : { text: '--', tone: 'muted' },
    window: s.overlayEnabled
      ? { text: 'ON', tone: 'ok' }
      : { text: 'OFF', tone: 'muted' },
    debug: simulatorActive
      ? { text: 'SIM', tone: 'warn' }
      : { text: 'OFF', tone: 'muted' },
  };
  const setAllPanels = (open: boolean) => setOpenPanels({
    debug: open, theme: open, voice: open,
    thresholds: open, shipData: open, window: open, connection: open,
  });
  return (
    <div className="settings-page">
      <div className="settings-toolbar">
        <span className="search-box">
          <input type="text" className="search-input" value={query}
            placeholder={t(lang, 'settings.searchPlaceholder')}
            aria-label={t(lang, 'settings.searchAria')}
            onChange={(e) => setQuery(e.target.value)} />
          {query.length > 0 && (
            <button type="button" className="search-clear" aria-label={t(lang, 'controls.clearSearch')}
              onClick={() => setQuery('')}>
              ×
            </button>
          )}
        </span>
        <button type="button" className="btn" onClick={() => setAllPanels(true)}>{t(lang, 'settings.expandAll')}</button>
        <button type="button" className="btn" onClick={() => setAllPanels(false)}>{t(lang, 'settings.collapseAll')}</button>
        <button type="button" className="btn" onClick={onStartGuide}>{t(lang, 'onboarding.ariaLabel')}</button>
        <select className="settings-toolbar-lang"
          aria-label={t(lang, 'settings.languageLabel')}
          title={t(lang, 'settings.languageLabel')}
          value={normalizeUiLanguage(s.language)}
          onChange={(e) => update({
            language: normalizeUiLanguage(e.target.value),
          })}>
          {UI_LANGUAGE_OPTIONS.map((option) => (
            <option key={option.id} value={option.id}>{option.label}</option>
          ))}
        </select>
      </div>
      {hasQuery && !anyPanelMatches && (
        <p className="search-empty" role="status">{t(lang, 'settings.noMatches')}</p>
      )}

      {panelMatches('connection') && (
        <div data-tour="panel-connection">
          <ConnectionSection settings={s} connection={state.connection}
            localization={state.localization} snapshot={state.snapshot} update={update}
            actionsState={state.actionsState}
            connectionPanel={panel('connection', summaries.connection.text, summaries.connection.tone)} lang={lang} />
        </div>
      )}

      {panelMatches('theme') && (
      <CollapsiblePanel title={t(lang, 'settings.theme.title')} {...panel('theme', summaries.theme.text, summaries.theme.tone)}>
        <div className="setting-row theme-picker-row">
          <div className="theme-preview-header">
            <label>{t(lang, 'settings.theme.previewLabel')} <HelpTip lang={lang} text={t(lang, 'settings.theme.previewHelp')} /></label>
            <div className="theme-preview-actions">
              <span className={`theme-preview-status${themeDirty ? ' dirty' : ''}`}>
                {themeDirty ? t(lang, 'settings.theme.previewing') : t(lang, 'settings.theme.applied')}
              </span>
              {themeDirty && (
                <button type="button" className="btn"
                  onClick={() => setPreviewTheme(savedTheme)}>
                  {t(lang, 'app.restore')}
                </button>
              )}
              <button type="button" className="btn primary"
                disabled={!themeDirty}
                onClick={() => update({ theme: previewTheme })}>
                {t(lang, 'settings.theme.apply')}
              </button>
            </div>
          </div>
          <div className="mfd-root theme-preview-stage" data-theme={previewTheme}
            aria-label={t(lang, 'settings.theme.previewAria')}>
            <div className="theme-preview-topbar">
              <span className="theme-preview-brand">WOLF MFD</span>
              <span className="conn-dot ok" aria-hidden="true" />
              <span className="status-chip"><b>SCM</b></span>
              <span className="status-chip crimestat-chip"><b>CS 1</b></span>
              <span className="topbar-auec">aUEC 1.25M</span>
              <span className="tab-btn active theme-preview-tab">SHIP</span>
            </div>
            <div className="theme-preview-grid">
              <div className="theme-preview-card">
                <div className="theme-preview-card-head">
                  <h2>FLIGHT / FUEL</h2>
                  <span className="big-num theme-preview-speed">214<small> m/s</small></span>
                </div>
                <div className="theme-preview-dials">
                  <CircleDial label="H2" value={86} warnBelow={25} critBelow={10} />
                  <CircleDial label="QT" value={22} warnBelow={30} critBelow={10} />
                </div>
              </div>
              <div className="theme-preview-card">
                <h2>HULL / COCKPIT</h2>
                <div className="theme-preview-bars">
                  <div className="value-row"><span className="label">SHLD</span><b>92%</b></div>
                  <Bar value={92} warnBelow={30} critBelow={15} />
                  <div className="value-row"><span className="label">HULL</span><b className="crit-glow">18%</b></div>
                  <Bar value={18} warnBelow={50} critBelow={25} />
                </div>
                <div className="theme-preview-btns">
                  <span className="bb-btn on">
                    <span className="action-btn-main">
                      <span className="action-btn-label">GEAR</span>
                      <span className="action-led led-on" aria-hidden="true" />
                    </span>
                  </span>
                  <span className="bb-btn">
                    <span className="action-btn-main">
                      <span className="action-btn-label">VTOL</span>
                      <span className="action-led" aria-hidden="true" />
                    </span>
                  </span>
                </div>
              </div>
            </div>
          </div>
          <div className="theme-picker-grid" role="radiogroup" aria-label={t(lang, 'settings.theme.pickerAria')}>
            {MFD_THEMES.map((theme) => {
              const selected = previewTheme === theme.id;
              const applied = savedTheme === theme.id;
              return (
                <button key={theme.id} type="button" role="radio" aria-checked={selected}
                  className={`theme-card${selected ? ' active' : ''}`}
                  title={`${themeLabel(lang, theme)} — ${themeDesc(lang, theme)}`}
                  onClick={() => setPreviewTheme(theme.id)}>
                  <span className="theme-swatches" aria-hidden="true">
                    {theme.swatches.map((hex, idx) => (
                      <span key={idx} className="theme-swatch" style={{ background: hex }} />
                    ))}
                  </span>
                  <span className="theme-card-text">
                    <span className="theme-card-name">
                      {themeLabel(lang, theme)}
                      {applied && <span className="theme-card-applied">{t(lang, 'settings.theme.inUse')}</span>}
                    </span>
                    <span className="theme-card-desc">{themeDesc(lang, theme)}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </CollapsiblePanel>
      )}

      {panelMatches('voice') && (
        <div data-tour="panel-voice">
          <VoiceSection settings={s} customAudioDir={state.connection.customAudioDir}
            update={update} voicePanel={panel('voice', summaries.voice.text, summaries.voice.tone)} searchQuery={query} lang={lang} />
        </div>
      )}

      {(panelMatches('thresholds') || panelMatches('shipData')) && (
        <ThresholdsShipSection settings={s} shipName={state.snapshot.shipName}
          shipData={state.shipData} update={update}
          thresholdsPanel={panel('thresholds', summaries.thresholds.text, summaries.thresholds.tone)}
          shipDataPanel={panel('shipData', summaries.shipData.text, summaries.shipData.tone)} lang={lang} />
      )}

      {panelMatches('window') && (
      <CollapsiblePanel title={t(lang, 'settings.window.title')} dataTour="panel-window" {...panel('window', summaries.window.text, summaries.window.tone)}>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-overlay-en`}>{t(lang, 'settings.window.overlayLabel')} <HelpTip lang={lang} text={t(lang, 'settings.window.overlayHelp')} /></label>
          <input id={`${idPrefix}-overlay-en`} type="checkbox" checked={s.overlayEnabled} onChange={(e) => update({ overlayEnabled: e.target.checked })} />
          <button type="button" className="btn" onClick={() => void window.mfdApi?.testOverlay()}>{t(lang, 'settings.window.testAlert')}</button>
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-overlay-sec`}>{t(lang, 'settings.window.overlaySeconds')}</label>
          <input id={`${idPrefix}-overlay-sec`} type="number" min={2} max={30} value={s.overlaySeconds} className="num-input-sm"
            onChange={(e) => update({ overlaySeconds: Number(e.target.value) })} />
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-overlay-vig`}>{t(lang, 'settings.window.vignette')}</label>
          <input id={`${idPrefix}-overlay-vig`} type="checkbox" checked={s.overlayVignette} onChange={(e) => update({ overlayVignette: e.target.checked })} />
        </div>
        <h3 className="settings-subheading">{t(lang, 'settings.window.qtCustom')}</h3>
        <div className="setting-row">
          <label>{t(lang, 'settings.window.qtPosLabel')}</label>
          <button type="button" className="btn" disabled={!s.overlayEnabled}
            aria-pressed={overlayEditMode}
            onClick={() => void window.mfdApi?.setOverlayEditMode(!overlayEditMode)}>
            {overlayEditMode ? t(lang, 'settings.window.qtDone') : t(lang, 'settings.window.qtAdjust')}
          </button>
          <button type="button" className="btn"
            onClick={() => update({
              overlayQtX: OVERLAY_QT_DEFAULTS.x,
              overlayQtY: OVERLAY_QT_DEFAULTS.y,
              overlayQtEtaOpacity: OVERLAY_QT_DEFAULTS.etaOpacity,
              overlayQtScale: OVERLAY_QT_DEFAULTS.scale,
            })}>
            {t(lang, 'settings.window.qtReset')}
          </button>
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-qt-opacity`}>{t(lang, 'settings.window.etaOpacity')}</label>
          <input id={`${idPrefix}-qt-opacity`} type="range" className="range-input overlay-qt-slider"
            min={0} max={100} step={1}
            value={Math.round(qt.overlayQtEtaOpacity * 100)}
            aria-label={t(lang, 'settings.window.etaOpacity')}
            onChange={(e) => update({
              overlayQtEtaOpacity: Number(e.target.value) / 100,
            })} />
          <span className="overlay-qt-value">
            {Math.round(qt.overlayQtEtaOpacity * 100)}%
          </span>
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-qt-scale`}>{t(lang, 'settings.window.qtScale')}</label>
          <input id={`${idPrefix}-qt-scale`} type="range" className="range-input overlay-qt-slider"
            min={50} max={200} step={5}
            value={Math.round(qt.overlayQtScale * 100)}
            aria-label={t(lang, 'settings.window.qtScale')}
            onChange={(e) => update({
              overlayQtScale: Number(e.target.value) / 100,
            })} />
          <span className="overlay-qt-value">
            {Math.round(qt.overlayQtScale * 100)}%
          </span>
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-qt-x`}>{t(lang, 'settings.window.posX')}</label>
          <input id={`${idPrefix}-qt-x`} type="range" className="range-input overlay-qt-slider"
            min={5} max={95} step={0.5} value={qt.overlayQtX}
            aria-label={t(lang, 'settings.window.posX')}
            onChange={(e) => update({ overlayQtX: Number(e.target.value) })} />
          <span className="overlay-qt-value">{qt.overlayQtX}%</span>
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-qt-y`}>{t(lang, 'settings.window.posY')}</label>
          <input id={`${idPrefix}-qt-y`} type="range" className="range-input overlay-qt-slider"
            min={0} max={90} step={0.5} value={qt.overlayQtY}
            aria-label={t(lang, 'settings.window.posY')}
            onChange={(e) => update({ overlayQtY: Number(e.target.value) })} />
          <span className="overlay-qt-value">{qt.overlayQtY}%</span>
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-tray`}>{t(lang, 'settings.window.tray')}</label>
          <input id={`${idPrefix}-tray`} type="checkbox" checked={s.minimizeToTray} onChange={(e) => update({ minimizeToTray: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-autowake`}>{t(lang, 'settings.window.autoWake')}</label>
          <input id={`${idPrefix}-autowake`} type="checkbox" checked={s.autoWakeOnTelemetry}
            onChange={(e) => update({ autoWakeOnTelemetry: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-spotlight`}>{t(lang, 'settings.window.spotlight')}<HelpTip lang={lang} text={t(lang, 'settings.window.spotlightHelp')} /></label>
          <input id={`${idPrefix}-spotlight`} type="checkbox" checked={s.flightSpotlight}
            onChange={(e) => update({ flightSpotlight: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-hotkey`}>{t(lang, 'settings.window.hotkeyLabel')} <HelpTip lang={lang} text={t(lang, 'settings.window.hotkeyHelp')} /></label>
          <select id={`${idPrefix}-hotkey`} value={s.markMomentHotkey}
            onChange={(e) => update({
              markMomentHotkey: e.target.value as AppSettings['markMomentHotkey'],
            })}>
            {MARK_MOMENT_HOTKEY_PRESETS.map((p) => (
              <option key={p.value || 'off'} value={p.value}>{hotkeyPresetLabel(lang, p)}</option>
            ))}
          </select>
        </div>
      </CollapsiblePanel>
      )}

      {panelMatches('debug') && (
      <UpdaterDebugSection snapshot={state.snapshot} debugPanel={panel('debug', summaries.debug.text, summaries.debug.tone)} lang={lang}>
        <h3 className="settings-subheading">{t(lang, 'settings.simulator.title')}</h3>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-simulator`}>{t(lang, 'settings.simulator.scenario')} <HelpTip lang={lang} text={t(lang, 'settings.simulator.scenarioHelp')} /></label>
          <select
            id={`${idPrefix}-simulator`}
            value={s.simulatorScenario ?? ''}
            onChange={(e) => {
              const v = e.target.value as SimulatorScenario | '';
              void window.mfdApi?.setSimulator(v === '' ? null : v);
              update({ simulatorScenario: v === '' ? null : v });
            }}
          >
            <option value="">{t(lang, 'settings.simulator.off')}</option>
            {SIMULATOR_SCENARIOS.map((sc) => (
              <option key={sc.id} value={sc.id}>{simulatorScenarioLabel(lang, sc)}</option>
            ))}
          </select>
        </div>
        {s.simulatorScenario && (
          <p className="note">{t(lang, 'settings.simulator.activeNote')}</p>
        )}
      </UpdaterDebugSection>
      )}

      <footer className="settings-disclaimer">
        <span className="settings-disclaimer-title">{t(lang, 'settings.disclaimer.title')}</span>
        {t(lang, 'settings.disclaimer.body')}
      </footer>
    </div>
  );
}
