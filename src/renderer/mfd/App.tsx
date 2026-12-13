import React, { useEffect, useMemo, useRef, useState } from 'react';
import { APP_TITLE, APP_VERSION } from '../../shared/version';
import { parseShardDisplay } from '../../shared/shard';
import { Crosshair, Globe, History, Minus, MonitorSmartphone, Settings as SettingsIcon, Square, Volume2, VolumeX, X } from 'lucide-react';
import {
  AppSettings, AppState,
  defaultSettings, emptySnapshot,
} from '../../shared/types';
import { Simulator } from '../../shared/simulator';
import { defaultKeyBindingsState } from '../../shared/keyBindings';
import { defaultUpdateStatus } from '../../shared/updater';
import { voiceEngine } from '../audio/wolfVoiceEngine';
import { ShipMfdView } from './ShipMfdView';
import { SuitHudView } from './SuitHudView';
import { RecorderView } from './RecorderView';
import { SettingsView } from './SettingsView';
import { WebsiteView } from './WebsiteView';

type Tab = 'auto' | 'ship' | 'suit' | 'recorder' | 'website' | 'settings';

const fallbackState = (): AppState => ({
  snapshot: emptySnapshot(),
  settings: defaultSettings(),
  connection: {
    grpcState: 'no-proto', grpcMessage: '瀏覽器預覽模式（無 Electron IPC），使用本機 Simulator',
    gameLogState: 'not-found', gameLogPath: '', gameLogMessage: '瀏覽器預覽模式',
    customAudioDir: '(Electron userData)/custom-audio', userDataDir: '(Electron userData)',
  },
  shipData: {
    patch: null, fetchedAt: '', sources: [], shipCount: 0, withDecelCount: 0,
    shipNames: [], latestPatch: null, updateState: 'idle', message: '瀏覽器預覽模式',
  },
  recentAlerts: [], newAlerts: [], currentSession: null, sessions: [], activeRun: null,
  bridge: {
    enabled: false, running: false, port: 2943, apiBase: 'http://127.0.0.1:2943',
    lastRequestAt: null, lastImportAt: null, message: '瀏覽器預覽模式',
  },
  websiteImport: null,
  localization: {
    state: 'not-found', lang: null, mappedContracts: 0, message: '瀏覽器預覽模式',
  },
  topContract: null,
  topPlaystyle: null,
  blackboxSummary: { count: 0, latest: null },
  blueprintReminder: null,
  keyBindings: defaultKeyBindingsState('瀏覽器預覽模式，使用已知預設鍵'),
  lastKeySend: null,
  updater: defaultUpdateStatus(APP_VERSION),
  readonlyMode: true,
});

export function App() {
  useEffect(() => { document.title = APP_TITLE; }, []);
  const [state, setState] = useState<AppState>(fallbackState);
  const [tab, setTab] = useState<Tab>('auto');
  const settingsRef = useRef(state.settings);
  settingsRef.current = state.settings;

  useEffect(() => {
    if (window.mfdApi) {
      const off = window.mfdApi.onState((next) => {
        setState(next);
        if (next.newAlerts.length) voiceEngine.enqueueAlerts(next.newAlerts, next.settings);
      });
      void window.mfdApi.notifyReady(); // 語音引擎已訂閱，main 可補送連線問候
      return off;
    }
    // 非 Electron（vite 預覽）fallback：本機 Simulator，方便驗收 UI。
    const sim = new Simulator();
    const id = setInterval(() => {
      setState((prev) => ({
        ...prev,
        snapshot: sim.tick(),
        settings: { ...prev.settings, simulatorScenario: sim.scenario },
      }));
    }, 250);
    return () => clearInterval(id);
  }, []);

  const update = (partial: Partial<AppSettings>) => {
    setState((prev) => ({ ...prev, settings: { ...prev.settings, ...partial } }));
    void window.mfdApi?.updateSettings(partial);
    if (partial.keySendEnabled !== undefined) setState((prev) => ({ ...prev, readonlyMode: !partial.keySendEnabled }));
  };

  const snap = state.snapshot;
  const effectiveTab = tab === 'auto' ? (snap.inShip ? 'ship' : 'suit') : tab;
  const sourceLabel = snap.source === 'grpc'
    ? `gRPC ${snap.hz.toFixed(0)} Hz`
    : snap.source === 'simulator' ? 'SIMULATOR' : '未連線';
  const tabs = useMemo<{ id: Tab; label: string; icon: React.ReactNode }[]>(() => [
    { id: 'auto', label: 'AUTO', icon: <MonitorSmartphone size={14} /> },
    { id: 'ship', label: 'SHIP MFD', icon: <Crosshair size={14} /> },
    { id: 'suit', label: 'SUIT HUD', icon: <MonitorSmartphone size={14} /> },
    { id: 'recorder', label: '飛行紀錄', icon: <History size={14} /> },
    { id: 'website', label: '網站', icon: <Globe size={14} /> },
    { id: 'settings', label: '設定', icon: <SettingsIcon size={14} /> },
  ], []);

  const switchTab = (id: Tab) => setTab(id);
  const fitPage = effectiveTab === 'ship' || effectiveTab === 'suit';
  return (
    <div className={`mfd-root${fitPage ? ' fit-mode' : ''}`}>
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">W</div>
          <div>
            <h1>WOLF MFD <span className="app-version">v{APP_VERSION}</span></h1>
            <small>TELEMETRY · STAR CITIZEN</small>
          </div>
        </div>
        {state.readonlyMode
          ? <span className="readonly-badge">唯讀模式</span>
          : <span className="readonly-badge keysend-badge" title="座艙一按一鍵 opt-in 已啟用">一按一鍵 ON</span>}
        {(state.updater.state === 'available' || state.updater.state === 'needs-dependency-confirm') && (
          <button className="btn" title={state.updater.notes || state.updater.message}
            style={{ color: 'var(--amber)', borderColor: 'var(--amber)' }}
            onClick={() => switchTab('settings')}>
            新版 v{state.updater.latestVersion} 更新
          </button>
        )}
        <span className={`status-chip ${snap.connected ? 'ok' : 'warn'}`}>
          來源 <b>{sourceLabel}</b>
        </span>
        <span className="status-chip">
          {snap.inShip ? <>飛船 <b>{snap.shipName ?? '--'}</b></> : <b>{snap.inShip === false ? '徒步' : '狀態 --'}</b>}
        </span>
        <span className="status-chip" title={state.connection.grpcMessage}>
          gRPC <b>{state.connection.grpcState}</b>
        </span>
        {(() => {
          const shard = parseShardDisplay(snap.shardName, snap.shardId);
          const shardTitle = snap.shardName || snap.shardId
            ? `${snap.shardName ?? ''}${snap.shardId ? ` · Shard ID: ${snap.shardId}` : ''}`
            : '無 shard 資料：在 USER.cfg 加入 server.game.telemetry.debug.displayinfo = 1 後重啟遊戲';
          return (<>
            {shard.regionLabel && (
              <span className="status-chip region-chip" title={shardTitle}><b>{shard.regionLabel}</b></span>
            )}
            <span className="status-chip shard-chip" title={shardTitle}><b>{shard.shardLabel}</b></span>
          </>);
        })()}
        <button className="btn" title="戰鬥專注模式 Ctrl+Shift+F"
          style={state.settings.combatFocus ? { color: 'var(--amber)', borderColor: 'var(--amber)' } : undefined}
          onClick={() => update({ combatFocus: !state.settings.combatFocus })}>
          <Crosshair size={14} /> 戰鬥專注{state.settings.combatFocus ? ' ON' : ''}
        </button>
        <button className="btn" title="靜音 Ctrl+Shift+M"
          onClick={() => update({ voiceEnabled: !state.settings.voiceEnabled })}>
          {state.settings.voiceEnabled ? <Volume2 size={14} /> : <VolumeX size={14} />}
        </button>
        <span className="window-controls">
          <button className="win-btn" title="最小化" onClick={() => void window.mfdApi?.windowMinimize()}><Minus size={14} /></button>
          <button className="win-btn" title="最大化／還原" onClick={() => void window.mfdApi?.windowMaximizeToggle()}><Square size={12} /></button>
          <button className="win-btn win-close" title="關閉（結束程式）" onClick={() => void window.mfdApi?.windowClose()}><X size={14} /></button>
        </span>
        <nav className="tabs">
          {tabs.map((t) => (
            <button key={t.id} className={`tab-btn ${tab === t.id ? 'active' : ''}`}
              onClick={() => switchTab(t.id)}>
              {t.icon} {t.label}
            </button>
          ))}
        </nav>
      </header>

      <main className={`content${fitPage ? ' content-fit' : ''}`}>
        {effectiveTab === 'ship' && <ShipMfdView state={state} />}
        {effectiveTab === 'suit' && <SuitHudView state={state} />}
        {effectiveTab === 'recorder' && <RecorderView state={state} />}
        {effectiveTab === 'website' && <WebsiteView state={state} update={update} />}
        {effectiveTab === 'settings' && <SettingsView state={state} update={update} />}
      </main>
    </div>
  );
}
