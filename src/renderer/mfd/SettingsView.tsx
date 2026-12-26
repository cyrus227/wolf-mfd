import React, { useEffect, useState } from 'react';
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
  UI_LANGUAGE_OPTIONS, normalizeUiLanguage, t, uiLangFromState,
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
  ],
  theme: [
    'theme', 'appearance', 'style', 'skin', 'color',
    'language', 'english', '中文', '語言',
    'instrument', 'pitwall', 'tactical', 'daylight', 'light', 'dark',
    '主題', '外觀', '外觀主題', '配色', '風格', '德系', '賽車', '工業', '白晝', '亮色', '暗色',
  ],
  voice: [
    'voice', 'audio', 'sound', 'volume', 'chime', 'mute', 'custom-audio',
    'speech', 'tts', 'combat focus',
    '語音', '語音警告', '音量', '提示音', '靜音', '自訂語音', '戰鬥專注',
    '試聽', '濾波',
    ...VOICE_CUES.flatMap((cue) => [
      cue.labelZh, cue.key, cue.categoryZh, cue.speechEn,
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
  state, update, onStartGuide = () => undefined, tourPanel = null,
}: {
  state: AppState;
  update: (partial: Partial<AppSettings>) => void;
  /** Reopen the onboarding guide (TASK-010Q); optional for SSR tests. */
  onStartGuide?: () => void;
  /** TASK-010S3: onboarding expands this panel; null = user state. */
  tourPanel?: SettingsPanelId | null;
}) {
  const s = state.settings;
  const lang = uiLangFromState(state);
  const qt = clampOverlayQtSettings(s);
  const overlayEditMode = state.overlayEditMode === true;
  const savedTheme = normalizeMfdTheme(s.theme);
  const [previewTheme, setPreviewTheme] = useState<MfdThemeId>(savedTheme);
  useEffect(() => { setPreviewTheme(savedTheme); }, [savedTheme]);
  const themeDirty = previewTheme !== savedTheme;
  // 7 面板預設摺疊；Simulator 啟用時自動展開除錯與模擬器面板。
  // 自動展開只在條件變化時觸發，使用者手動摺疊後不會被輪詢強制重開。
  const simulatorActive = s.simulatorScenario !== null;
  const [openPanels, setOpenPanels] = useState<Record<SettingsPanelId, boolean>>(() => ({
    debug: simulatorActive,
    theme: false,
    voice: false,
    thresholds: false,
    shipData: false,
    window: false,
    connection: false,
  }));
  useEffect(() => {
    if (simulatorActive) {
      setOpenPanels((prev) => (prev.debug ? prev : { ...prev, debug: true }));
    }
  }, [simulatorActive]);
  const [query, setQuery] = useState('');
  const hasQuery = query.trim().length > 0;
  const panelMatches = (id: SettingsPanelId) => !hasQuery
    || fuzzyMatch(query, SETTINGS_PANEL_KEYWORDS[id]);
  const anyPanelMatches = (Object.keys(SETTINGS_PANEL_KEYWORDS) as SettingsPanelId[])
    .some((id) => panelMatches(id));
  const panel = (id: SettingsPanelId) => ({
    // Searching auto-expands matching panels; clearing restores the
    // user's own open/closed state untouched.
    open: hasQuery ? panelMatches(id)
      : tourPanel !== null ? tourPanel === id || openPanels[id]
      : openPanels[id],
    onToggle: () => setOpenPanels((prev) => ({ ...prev, [id]: !prev[id] })),
  });
  const setAllPanels = (open: boolean) => setOpenPanels({
    debug: open, theme: open, voice: open,
    thresholds: open, shipData: open, window: open, connection: open,
  });
  return (
    <div className="settings-page">
      <div className="settings-toolbar">
        <span className="search-box">
          <input type="text" className="search-input" value={query}
            placeholder="搜尋設定或語音（中/英）..."
            aria-label="搜尋設定或語音"
            onChange={(e) => setQuery(e.target.value)} />
          {query.length > 0 && (
            <button type="button" className="search-clear" aria-label="清除搜尋"
              onClick={() => setQuery('')}>
              ×
            </button>
          )}
        </span>
        <button type="button" className="btn" onClick={() => setAllPanels(true)}>全部展開</button>
        <button type="button" className="btn" onClick={() => setAllPanels(false)}>全部摺疊</button>
        <button type="button" className="btn" onClick={onStartGuide}>使用引導</button>
      </div>
      {hasQuery && !anyPanelMatches && (
        <p className="search-empty" role="status">找不到符合的設定項目</p>
      )}

      {panelMatches('debug') && (
      <UpdaterDebugSection snapshot={state.snapshot} debugPanel={panel('debug')}>
        <h3 className="settings-subheading">模擬器 SIMULATOR</h3>
        <div className="setting-row">
          <label>模擬情境 <HelpTip text="啟動預設關閉、不自動恢復；手動啟用僅本次執行有效，模擬資料不寫入紀錄、不經橋接外送" /></label>
          <select
            value={s.simulatorScenario ?? ''}
            onChange={(e) => {
              const v = e.target.value as SimulatorScenario | '';
              void window.mfdApi?.setSimulator(v === '' ? null : v);
              update({ simulatorScenario: v === '' ? null : v });
            }}
          >
            <option value="">關閉（僅 live）</option>
            {SIMULATOR_SCENARIOS.map((sc) => (
              <option key={sc.id} value={sc.id}>{sc.labelZh}</option>
            ))}
          </select>
        </div>
        {s.simulatorScenario && (
          <p className="note">模擬啟用中：飛行紀錄頁顯示模擬事件按鈕；橋接 /api/state 與 /api/sessions 回空並標記 simulated。</p>
        )}
      </UpdaterDebugSection>
      )}

      {panelMatches('theme') && (
      <CollapsiblePanel title="外觀主題 THEME" {...panel('theme')}>
        <div className="setting-row">
          <label>{t(lang, 'settings.languageLabel')}</label>
          <select aria-label="介面語言 / Language"
            value={normalizeUiLanguage(s.language)}
            onChange={(e) => update({
              language: normalizeUiLanguage(e.target.value),
            })}>
            {UI_LANGUAGE_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>{option.label}</option>
            ))}
          </select>
        </div>
        <div className="setting-row theme-picker-row">
          <div className="theme-preview-header">
            <label>主題風格預覽 <HelpTip text="點選下方主題先在迷你 MFD 預覽效果，按下「套用主題」才會套用到整個視窗；主螢幕透明疊加層維持獨立高對比設定。" /></label>
            <div className="theme-preview-actions">
              <span className={`theme-preview-status${themeDirty ? ' dirty' : ''}`}>
                {themeDirty ? '預覽中（尚未套用）' : '目前已套用'}
              </span>
              {themeDirty && (
                <button type="button" className="btn"
                  onClick={() => setPreviewTheme(savedTheme)}>
                  還原
                </button>
              )}
              <button type="button" className="btn primary"
                disabled={!themeDirty}
                onClick={() => update({ theme: previewTheme })}>
                套用主題 Apply
              </button>
            </div>
          </div>
          <div className="mfd-root theme-preview-stage" data-theme={previewTheme}
            aria-label="主題即時預覽">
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
          <div className="theme-picker-grid" role="radiogroup" aria-label="外觀主題">
            {MFD_THEMES.map((t) => {
              const selected = previewTheme === t.id;
              const applied = savedTheme === t.id;
              return (
                <button key={t.id} type="button" role="radio" aria-checked={selected}
                  className={`theme-card${selected ? ' active' : ''}`}
                  title={`${t.labelZh} — ${t.descZh}`}
                  onClick={() => setPreviewTheme(t.id)}>
                  <span className="theme-swatches" aria-hidden="true">
                    {t.swatches.map((hex, idx) => (
                      <span key={idx} className="theme-swatch" style={{ background: hex }} />
                    ))}
                  </span>
                  <span className="theme-card-text">
                    <span className="theme-card-name">
                      {t.labelZh}
                      {applied && <span className="theme-card-applied">使用中</span>}
                    </span>
                    <span className="theme-card-desc">{t.descZh}</span>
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
            update={update} voicePanel={panel('voice')} searchQuery={query} />
        </div>
      )}

      {(panelMatches('thresholds') || panelMatches('shipData')) && (
        <ThresholdsShipSection settings={s} shipName={state.snapshot.shipName}
          shipData={state.shipData} update={update}
          thresholdsPanel={panel('thresholds')} shipDataPanel={panel('shipData')} />
      )}

      {panelMatches('window') && (
      <CollapsiblePanel title="視窗 / 疊加層 / 系統列" dataTour="panel-window" {...panel('window')}>
        <div className="setting-row">
          <label>主螢幕關鍵警告疊加層 <HelpTip text="僅 CRITICAL 顯示、點擊穿透、不搶焦點；需遊戲 Borderless。Ctrl+Shift+T 測試。副螢幕定位：啟動時自動選非主螢幕（單螢幕則開在主螢幕）。全域快捷鍵：Ctrl+Shift+M 靜音、Ctrl+Shift+F 戰鬥專注、Ctrl+Shift+T 測試疊加層。" /></label>
          <input type="checkbox" checked={s.overlayEnabled} onChange={(e) => update({ overlayEnabled: e.target.checked })} />
          <button className="btn" onClick={() => void window.mfdApi?.testOverlay()}>測試警報</button>
        </div>
        <div className="setting-row">
          <label>疊加層顯示秒數</label>
          <input type="number" min={2} max={30} value={s.overlaySeconds} className="num-input-sm"
            onChange={(e) => update({ overlaySeconds: Number(e.target.value) })} />
        </div>
        <div className="setting-row">
          <label>邊緣光暈 Vignette</label>
          <input type="checkbox" checked={s.overlayVignette} onChange={(e) => update({ overlayVignette: e.target.checked })} />
        </div>
        <h3 className="settings-subheading">QT 疊加層自訂</h3>
        <div className="setting-row">
          <label>QT 位置／大小（主螢幕即時預覽拖曳）</label>
          <button type="button" className="btn" disabled={!s.overlayEnabled}
            aria-pressed={overlayEditMode}
            onClick={() => void window.mfdApi?.setOverlayEditMode(!overlayEditMode)}>
            {overlayEditMode ? '完成 QT 位置調整' : '調整 QT 位置（主螢幕拖曳）'}
          </button>
          <button type="button" className="btn"
            onClick={() => update({
              overlayQtX: OVERLAY_QT_DEFAULTS.x,
              overlayQtY: OVERLAY_QT_DEFAULTS.y,
              overlayQtEtaOpacity: OVERLAY_QT_DEFAULTS.etaOpacity,
              overlayQtScale: OVERLAY_QT_DEFAULTS.scale,
            })}>
            重設 QT 預設值
          </button>
        </div>
        <div className="setting-row">
          <label>ETA 底框透明度</label>
          <input type="range" className="range-input overlay-qt-slider"
            min={0} max={100} step={1}
            value={Math.round(qt.overlayQtEtaOpacity * 100)}
            aria-label="ETA 底框透明度"
            onChange={(e) => update({
              overlayQtEtaOpacity: Number(e.target.value) / 100,
            })} />
          <span className="overlay-qt-value">
            {Math.round(qt.overlayQtEtaOpacity * 100)}%
          </span>
        </div>
        <div className="setting-row">
          <label>QT 大小縮放</label>
          <input type="range" className="range-input overlay-qt-slider"
            min={50} max={200} step={5}
            value={Math.round(qt.overlayQtScale * 100)}
            aria-label="QT 大小縮放"
            onChange={(e) => update({
              overlayQtScale: Number(e.target.value) / 100,
            })} />
          <span className="overlay-qt-value">
            {Math.round(qt.overlayQtScale * 100)}%
          </span>
        </div>
        <div className="setting-row">
          <label>水平位置 X</label>
          <input type="range" className="range-input overlay-qt-slider"
            min={5} max={95} step={0.5} value={qt.overlayQtX}
            aria-label="水平位置 X"
            onChange={(e) => update({ overlayQtX: Number(e.target.value) })} />
          <span className="overlay-qt-value">{qt.overlayQtX}%</span>
        </div>
        <div className="setting-row">
          <label>垂直位置 Y</label>
          <input type="range" className="range-input overlay-qt-slider"
            min={0} max={90} step={0.5} value={qt.overlayQtY}
            aria-label="垂直位置 Y"
            onChange={(e) => update({ overlayQtY: Number(e.target.value) })} />
          <span className="overlay-qt-value">{qt.overlayQtY}%</span>
        </div>
        <div className="setting-row">
          <label>關閉視窗時最小化至系統列（頂欄 X 一律結束程式並關閉啟動器）</label>
          <input type="checkbox" checked={s.minimizeToTray} onChange={(e) => update({ minimizeToTray: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>偵測到 Telemetry 連線時自動喚醒 MFD</label>
          <input type="checkbox" checked={s.autoWakeOnTelemetry}
            onChange={(e) => update({ autoWakeOnTelemetry: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>飛行階段聚焦（Spotlight）<HelpTip text="依飛行階段強調相關面板、其餘變暗；版面不移動" /></label>
          <input type="checkbox" checked={s.flightSpotlight}
            onChange={(e) => update({ flightSpotlight: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>手動標記全域快捷鍵 <HelpTip text="標記此刻前後 3 分鐘黑盒子紀錄；預設關閉" /></label>
          <select value={s.markMomentHotkey}
            onChange={(e) => update({
              markMomentHotkey: e.target.value as AppSettings['markMomentHotkey'],
            })}>
            {MARK_MOMENT_HOTKEY_PRESETS.map((p) => (
              <option key={p.value || 'off'} value={p.value}>{p.labelZh}</option>
            ))}
          </select>
        </div>
      </CollapsiblePanel>
      )}

      {panelMatches('connection') && (
        <div data-tour="panel-connection">
          <ConnectionSection settings={s} connection={state.connection}
            localization={state.localization} snapshot={state.snapshot} update={update}
            actionsState={state.actionsState}
            connectionPanel={panel('connection')} />
        </div>
      )}

      <footer className="settings-disclaimer">
        <span className="settings-disclaimer-title">關於與免責聲明</span>
        Wolf MFD 為非官方社群粉絲專案，與 Cloud Imperium Games（CIG）及
        Roberts Space Industries（RSI）無關，亦未獲其背書；Star Citizen®、
        Roberts Space Industries® 與 Cloud Imperium® 為 Cloud Imperium
        Rights LLC 的註冊商標。本程式以 MIT License 提供（見根目錄
        LICENSE），內建官方 cig-oss/starcitizen-sdk（sc-5.0.0）Telemetry
        proto（授權與出處見 resources/proto/cig-sc-5.0.0/ 內 LICENSE 與
        NOTICE.md）；控制功能僅限玩家主動觸發，不含自動化或巨集。本程式
        依「現狀」（AS IS）提供，不附任何保證。所有遙測、紀錄、設定與
        自訂語音包皆只保存在本機，不外送任何遙測或分析資料。
      </footer>
    </div>
  );
}
