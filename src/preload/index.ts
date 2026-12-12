import { contextBridge, ipcRenderer } from 'electron';
import type { AppSettings, AppState, BridgeStatus, ShipDataStatus, SimulatorScenario, UserCfgWriteResult, WizardReport } from '../shared/types';

// 安全 IPC 橋接：contextIsolation 開、nodeIntegration 關。
// 第一版唯讀：不暴露任何 TriggerAction / 雙向控制通道。

export interface MfdApi {
  onState(cb: (state: AppState) => void): () => void;
  updateSettings(partial: Partial<AppSettings>): Promise<AppSettings>;
  setSimulator(scenario: SimulatorScenario | null): Promise<void>;
  simulatorEvent(kind: 'auec-gain' | 'auec-spend' | 'kill' | 'vehicle-destroy' | 'mission-complete'): Promise<void>;
  startRun(name: string): Promise<void>;
  endRun(): Promise<void>;
  exportSessions(format: 'json' | 'csv'): Promise<string>;
  deleteSession(id: string): Promise<void>;
  updateEventLabel(sessionId: string, eventId: string, label: string): Promise<boolean>;
  getCustomAudio(key: string): Promise<string | null>;
  speakSystemTts(text: string, volume: number): Promise<boolean>;
  cancelSystemTts(): Promise<void>;
  openCustomAudioDir(): Promise<string>;
  pickFile(kind: 'proto' | 'gamelog'): Promise<string | null>;
  testOverlay(): Promise<void>;
  restartConnections(): Promise<void>;
  updateShipData(): Promise<ShipDataStatus>;
  wizardCheck(): Promise<WizardReport>;
  writeDisplayInfo(): Promise<UserCfgWriteResult>;
  gameRunning(): Promise<boolean>;
  notifyReady(): Promise<void>;
  windowMinimize(): Promise<void>;
  windowMaximizeToggle(): Promise<void>;
  windowClose(): Promise<void>;
  bridgeRegenToken(): Promise<BridgeStatus>;
  bridgeImport(summary: unknown): Promise<boolean>;
  websiteSetBounds(bounds: { x: number; y: number; width: number; height: number; visible: boolean }): Promise<void>;
  websiteReload(): Promise<void>;
  websiteOpenExternal(): Promise<void>;
  websiteHide(): Promise<void>;
  exportDebugLog(): Promise<{ file: string; summary: string }>;
  openExportsDir(): Promise<string>;
  copyDebugSummary(): Promise<string>;
}

const api: MfdApi = {
  onState(cb) {
    const listener = (_e: unknown, state: AppState) => cb(state);
    ipcRenderer.on('state:update', listener);
    return () => ipcRenderer.removeListener('state:update', listener);
  },
  updateSettings: (partial) => ipcRenderer.invoke('settings:update', partial),
  setSimulator: (scenario) => ipcRenderer.invoke('simulator:set', scenario),
  simulatorEvent: (kind) => ipcRenderer.invoke('simulator:event', kind),
  startRun: (name) => ipcRenderer.invoke('recorder:startRun', name),
  endRun: () => ipcRenderer.invoke('recorder:endRun'),
  exportSessions: (format) => ipcRenderer.invoke('recorder:export', format),
  deleteSession: (id) => ipcRenderer.invoke('recorder:delete', id),
  updateEventLabel: (sessionId, eventId, label) => ipcRenderer.invoke('recorder:updateEventLabel', sessionId, eventId, label),
  getCustomAudio: (key) => ipcRenderer.invoke('voice:customAudio', key),
  speakSystemTts: (text, volume) => ipcRenderer.invoke('voice:systemTts', text, volume),
  cancelSystemTts: () => ipcRenderer.invoke('voice:cancelSystemTts'),
  openCustomAudioDir: () => ipcRenderer.invoke('voice:openCustomAudioDir'),
  pickFile: (kind) => ipcRenderer.invoke('dialog:pickFile', kind),
  testOverlay: () => ipcRenderer.invoke('overlay:test'),
  restartConnections: () => ipcRenderer.invoke('connections:restart'),
  updateShipData: () => ipcRenderer.invoke('shipData:update'),
  wizardCheck: () => ipcRenderer.invoke('telemetry:wizardCheck'),
  writeDisplayInfo: () => ipcRenderer.invoke('telemetry:writeDisplayInfo'),
  gameRunning: () => ipcRenderer.invoke('telemetry:gameRunning'),
  notifyReady: () => ipcRenderer.invoke('renderer:ready'),
  windowMinimize: () => ipcRenderer.invoke('window:minimize'),
  windowMaximizeToggle: () => ipcRenderer.invoke('window:maximizeToggle'),
  windowClose: () => ipcRenderer.invoke('window:close'),
  bridgeRegenToken: () => ipcRenderer.invoke('bridge:regenToken'),
  bridgeImport: (summary) => ipcRenderer.invoke('bridge:import', summary),
  websiteSetBounds: (bounds) => ipcRenderer.invoke('website:setBounds', bounds),
  websiteReload: () => ipcRenderer.invoke('website:reload'),
  websiteOpenExternal: () => ipcRenderer.invoke('website:openExternal'),
  websiteHide: () => ipcRenderer.invoke('website:hide'),
  exportDebugLog: () => ipcRenderer.invoke('debug:exportLog'),
  openExportsDir: () => ipcRenderer.invoke('debug:openExportsDir'),
  copyDebugSummary: () => ipcRenderer.invoke('debug:copySummary'),
};

contextBridge.exposeInMainWorld('mfdApi', api);
