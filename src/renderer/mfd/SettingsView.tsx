import React, { useEffect, useState } from 'react';
import {
  AppSettings, AppState, MARK_MOMENT_HOTKEY_PRESETS, SIMULATOR_SCENARIOS, SimulatorScenario,
} from '../../shared/types';
import { UpdaterDebugSection } from './settings/UpdaterDebugSection';
import { VoiceSection } from './settings/VoiceSection';
import { ThresholdsShipSection } from './settings/ThresholdsShipSection';
import { ConnectionSection } from './settings/ConnectionSection';
import { CollapsiblePanel } from './settings/CollapsiblePanel';

type SettingsPanelId =
  | 'updater' | 'debug' | 'simulator' | 'voice'
  | 'thresholds' | 'shipData' | 'window' | 'connection';

export function SettingsView({ state, update }: {
  state: AppState;
  update: (partial: Partial<AppSettings>) => void;
}) {
  const s = state.settings;
  // 8 面板預設摺疊；Updater 有更新/相依變更、Simulator 啟用時自動展開。
  // 自動展開只在條件變化時觸發，使用者手動摺疊後不會被輪詢強制重開。
  const updaterNeedsAttention = state.updater.state !== 'up-to-date'
    || state.updater.dependenciesChanged;
  const simulatorActive = s.simulatorScenario !== null;
  const [openPanels, setOpenPanels] = useState<Record<SettingsPanelId, boolean>>(() => ({
    updater: updaterNeedsAttention,
    debug: false,
    simulator: simulatorActive,
    voice: false,
    thresholds: false,
    shipData: false,
    window: false,
    connection: false,
  }));
  useEffect(() => {
    if (updaterNeedsAttention) {
      setOpenPanels((prev) => (prev.updater ? prev : { ...prev, updater: true }));
    }
  }, [updaterNeedsAttention]);
  useEffect(() => {
    if (simulatorActive) {
      setOpenPanels((prev) => (prev.simulator ? prev : { ...prev, simulator: true }));
    }
  }, [simulatorActive]);
  const panel = (id: SettingsPanelId) => ({
    open: openPanels[id],
    onToggle: () => setOpenPanels((prev) => ({ ...prev, [id]: !prev[id] })),
  });
  const setAllPanels = (open: boolean) => setOpenPanels({
    updater: open, debug: open, simulator: open, voice: open,
    thresholds: open, shipData: open, window: open, connection: open,
  });
  return (
    <div className="settings-page">
      <div className="settings-toolbar">
        <button type="button" className="btn" onClick={() => setAllPanels(true)}>全部展開</button>
        <button type="button" className="btn" onClick={() => setAllPanels(false)}>全部摺疊</button>
      </div>

      <UpdaterDebugSection updater={state.updater} snapshot={state.snapshot}
        updaterPanel={panel('updater')} debugPanel={panel('debug')} />

      <CollapsiblePanel title="模擬器 SIMULATOR" {...panel('simulator')}>
        <div className="setting-row">
          <label>模擬情境<small>啟動預設關閉、不自動恢復；手動啟用僅本次執行有效，模擬資料不寫入紀錄、不經橋接外送</small></label>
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
      </CollapsiblePanel>

      <VoiceSection settings={s} customAudioDir={state.connection.customAudioDir} update={update}
        voicePanel={panel('voice')} />

      <ThresholdsShipSection settings={s} shipName={state.snapshot.shipName}
        shipData={state.shipData} update={update}
        thresholdsPanel={panel('thresholds')} shipDataPanel={panel('shipData')} />

      <CollapsiblePanel title="視窗 / 疊加層 / 系統列" {...panel('window')}>
        <div className="setting-row">
          <label>主螢幕關鍵警告疊加層<small>僅 CRITICAL 顯示、點擊穿透、不搶焦點；需遊戲 Borderless。Ctrl+Shift+T 測試</small></label>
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
          <label>飛行階段聚焦（Spotlight）<small>依飛行階段強調相關面板、其餘變暗；版面不移動</small></label>
          <input type="checkbox" checked={s.flightSpotlight}
            onChange={(e) => update({ flightSpotlight: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>手動標記全域快捷鍵<small>標記此刻前後 3 分鐘黑盒子紀錄；預設關閉</small></label>
          <select value={s.markMomentHotkey}
            onChange={(e) => update({
              markMomentHotkey: e.target.value as AppSettings['markMomentHotkey'],
            })}>
            {MARK_MOMENT_HOTKEY_PRESETS.map((p) => (
              <option key={p.value || 'off'} value={p.value}>{p.labelZh}</option>
            ))}
          </select>
        </div>
        <p className="note">副螢幕定位：啟動時自動選非主螢幕（單螢幕則開在主螢幕）。全域快捷鍵：Ctrl+Shift+M 靜音、Ctrl+Shift+F 戰鬥專注、Ctrl+Shift+T 測試疊加層。</p>
      </CollapsiblePanel>

      <ConnectionSection settings={s} connection={state.connection}
        localization={state.localization} snapshot={state.snapshot} update={update}
        actionsState={state.actionsState}
        connectionPanel={panel('connection')} />
    </div>
  );
}
