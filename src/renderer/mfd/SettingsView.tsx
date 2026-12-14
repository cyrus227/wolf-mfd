import React from 'react';
import {
  AppSettings, AppState, SIMULATOR_SCENARIOS, SimulatorScenario,
} from '../../shared/types';
import { UpdaterDebugSection } from './settings/UpdaterDebugSection';
import { CockpitKeySendSection } from './settings/CockpitKeySendSection';
import { VoiceSection } from './settings/VoiceSection';
import { ThresholdsShipSection } from './settings/ThresholdsShipSection';
import { ConnectionSection } from './settings/ConnectionSection';

export function SettingsView({ state, update }: {
  state: AppState;
  update: (partial: Partial<AppSettings>) => void;
}) {
  const s = state.settings;
  return (
    <div>
      <UpdaterDebugSection updater={state.updater} />

      <section className="panel">
        <h2>模擬器 SIMULATOR</h2>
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
      </section>

      <CockpitKeySendSection settings={s} keyBindings={state.keyBindings}
        lastKeySend={state.lastKeySend} update={update} />

      <VoiceSection settings={s} customAudioDir={state.connection.customAudioDir} update={update} />

      <ThresholdsShipSection settings={s} shipName={state.snapshot.shipName}
        shipData={state.shipData} update={update} />

      <section className="panel">
        <h2>視窗 / 疊加層 / 系統列</h2>
        <div className="setting-row">
          <label>主螢幕關鍵警告疊加層<small>僅 CRITICAL 顯示、點擊穿透、不搶焦點；需遊戲 Borderless。Ctrl+Shift+T 測試</small></label>
          <input type="checkbox" checked={s.overlayEnabled} onChange={(e) => update({ overlayEnabled: e.target.checked })} />
          <button className="btn" onClick={() => void window.mfdApi?.testOverlay()}>測試警報</button>
        </div>
        <div className="setting-row">
          <label>疊加層顯示秒數</label>
          <input type="number" min={2} max={30} value={s.overlaySeconds} style={{ width: 80 }}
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
        <p className="note">副螢幕定位：啟動時自動選非主螢幕（單螢幕則開在主螢幕）。全域快捷鍵：Ctrl+Shift+M 靜音、Ctrl+Shift+F 戰鬥專注、Ctrl+Shift+T 測試疊加層。</p>
      </section>

      <ConnectionSection settings={s} connection={state.connection}
        localization={state.localization} snapshot={state.snapshot} update={update} />
    </div>
  );
}
