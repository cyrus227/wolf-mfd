import { contextBridge, ipcRenderer } from 'electron';
import type {
  ActionsState, AppSettings, AppState, BlackBoxMarkResult, BlackBoxRecord,
  BlackBoxSummary, BridgeStatus, ShipDataStatus, SimulatorScenario,
  TriggerActionRequest, TriggerActionResult, UpdateStatus,
  VoicePackImportResponse, VoicePackScanResult,
  UserCfgWriteResult, WizardReport,
} from '../shared/types';
import type { HeavyStateCache } from '../shared/statePayload';

// IMPORTANT: windows.ts enables `sandbox: true`. Electron's sandboxed preload
// CANNOT `require()` relative modules (only `'electron'` is available at
// runtime). Never add non-type relative imports to this file.

// 安全 IPC 橋接：contextIsolation 開、nodeIntegration 關。
// 控制僅暴露 actions:trigger / actions:refresh 兩條通道，main ActionGate
// 驗證 opt-in + denylist + 已發現清單；不暴露任意控制通道。

export interface MfdApi {
  onState(cb: (state: AppState) => void): () => void;
  updateSettings(partial: Partial<AppSettings>): Promise<AppSettings>;
  setSimulator(scenario: SimulatorScenario | null): Promise<void>;
  simulatorEvent(kind: 'auec-gain' | 'auec-spend' | 'kill' | 'vehicle-destroy' | 'mission-complete'): Promise<void>;
  startRun(name: string): Promise<void>;
  endRun(): Promise<void>;
  newSession(): Promise<void>;
  exportSessions(format: 'json' | 'csv'): Promise<string>;
  deleteSession(id: string): Promise<void>;
  updateEventLabel(sessionId: string, eventId: string, label: string): Promise<boolean>;
  getCustomAudio(key: string): Promise<string | null>;
  speakSystemTts(text: string, volume: number): Promise<boolean>;
  cancelSystemTts(): Promise<void>;
  openCustomAudioDir(): Promise<string>;
  scanVoicePack(): Promise<VoicePackScanResult>;
  importVoiceFiles(): Promise<VoicePackImportResponse>;
  importVoiceZip(): Promise<VoicePackImportResponse>;
  pickFile(kind: 'proto' | 'gamelog'): Promise<string | null>;
  testOverlay(): Promise<void>;
  setOverlayEditMode(enabled: boolean): Promise<boolean>;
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
  websiteOpenExternal(): Promise<void>;
  exportDebugLog(): Promise<{ file: string; summary: string }>;
  openExportsDir(): Promise<string>;
  copyDebugSummary(): Promise<string>;
  updateCheck(): Promise<UpdateStatus>;
  updateInstall(confirmDependencies: boolean): Promise<UpdateStatus>;
  updateRollback(): Promise<UpdateStatus>;
  markMoment(note?: string): Promise<BlackBoxMarkResult>;
  listBlackBox(): Promise<BlackBoxSummary[]>;
  getBlackBoxRecord(id: string): Promise<BlackBoxRecord | null>;
  finalizeBlackBox(): Promise<BlackBoxRecord | null>;
  exportBlackBox(id: string): Promise<string | null>;
  triggerAction(request: TriggerActionRequest): Promise<TriggerActionResult>;
  refreshActions(): Promise<ActionsState>;
}

// TASK-013: per-preload-context heavy-field cache. Main omits
// unchanged heavy fields (sessions/shipData/actionsState/
// websiteImport) from steady 'state:update' payloads; reconstruct
// the full AppState here so renderer code is unchanged. The first
// payload after launch / a force broadcast always carries all heavy
// fields, seeding this cache. There is no getState() IPC in this
// codebase (state is push-only via onState + notifyReady), so the
// cache is seeded from those full payloads instead.
const HEAVY_STATE_KEYS = [
  'sessions', 'shipData', 'actionsState', 'websiteImport',
] as const;

function mergeHeavyFields(
  incoming: Record<string, unknown>,
  cache: HeavyStateCache,
): { state: AppState; nextCache: HeavyStateCache } {
  const nextCache: HeavyStateCache = { ...cache };
  const state: Record<string, unknown> = { ...incoming };
  for (const key of HEAVY_STATE_KEYS) {
    if (key in incoming) {
      (nextCache as Record<string, unknown>)[key] = incoming[key];
    } else if (key in cache) {
      state[key] = cache[key];
    }
  }
  return { state: state as unknown as AppState, nextCache };
}

let heavyStateCache: HeavyStateCache = {
  // Safe defaults so a delta arriving before the first full payload
  // (late subscribe / reload) never yields undefined heavy fields;
  // main resends full heavy fields on force and at least every 5 s.
  sessions: [],
  shipData: {
    patch: null, fetchedAt: '', sources: [], shipCount: 0,
    withDecelCount: 0, shipNames: [], latestPatch: null,
    updateState: 'idle', message: '',
  },
  actionsState: {
    available: false,
    actions: [],
    discoveredAt: null,
    error: null,
    lastResult: null,
  },
  websiteImport: null,
};

const api: MfdApi = {
  onState(cb) {
    const listener = (_e: unknown, raw: Record<string, unknown>) => {
      const merged = mergeHeavyFields(raw, heavyStateCache);
      heavyStateCache = merged.nextCache;
      cb(merged.state);
    };
    ipcRenderer.on('state:update', listener);
    return () => ipcRenderer.removeListener('state:update', listener);
  },
  updateSettings: (partial) => ipcRenderer.invoke('settings:update', partial),
  setSimulator: (scenario) => ipcRenderer.invoke('simulator:set', scenario),
  simulatorEvent: (kind) => ipcRenderer.invoke('simulator:event', kind),
  startRun: (name) => ipcRenderer.invoke('recorder:startRun', name),
  endRun: () => ipcRenderer.invoke('recorder:endRun'),
  newSession: () => ipcRenderer.invoke('recorder:newSession'),
  exportSessions: (format) => ipcRenderer.invoke('recorder:export', format),
  deleteSession: (id) => ipcRenderer.invoke('recorder:delete', id),
  updateEventLabel: (sessionId, eventId, label) => ipcRenderer.invoke('recorder:updateEventLabel', sessionId, eventId, label),
  getCustomAudio: (key) => ipcRenderer.invoke('voice:customAudio', key),
  speakSystemTts: (text, volume) => ipcRenderer.invoke('voice:systemTts', text, volume),
  cancelSystemTts: () => ipcRenderer.invoke('voice:cancelSystemTts'),
  openCustomAudioDir: () => ipcRenderer.invoke('voice:openCustomAudioDir'),
  scanVoicePack: () => ipcRenderer.invoke('voice:scanPack'),
  importVoiceFiles: () => ipcRenderer.invoke('voice:importFiles'),
  importVoiceZip: () => ipcRenderer.invoke('voice:importZip'),
  pickFile: (kind) => ipcRenderer.invoke('dialog:pickFile', kind),
  testOverlay: () => ipcRenderer.invoke('overlay:test'),
  setOverlayEditMode: (enabled) => ipcRenderer.invoke('overlay:setEditMode', enabled),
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
  websiteOpenExternal: () => ipcRenderer.invoke('website:openExternal'),
  exportDebugLog: () => ipcRenderer.invoke('debug:exportLog'),
  openExportsDir: () => ipcRenderer.invoke('debug:openExportsDir'),
  copyDebugSummary: () => ipcRenderer.invoke('debug:copySummary'),
  updateCheck: () => ipcRenderer.invoke('update:check'),
  updateInstall: (confirmDependencies) => ipcRenderer.invoke('update:install', confirmDependencies),
  updateRollback: () => ipcRenderer.invoke('update:rollback'),
  markMoment: (note) => ipcRenderer.invoke('blackbox:mark', note),
  listBlackBox: () => ipcRenderer.invoke('blackbox:list'),
  getBlackBoxRecord: (id) => ipcRenderer.invoke('blackbox:get', id),
  finalizeBlackBox: () => ipcRenderer.invoke('blackbox:finalize'),
  exportBlackBox: (id) => ipcRenderer.invoke('blackbox:export', id),
  triggerAction: (request) => ipcRenderer.invoke('actions:trigger', request),
  refreshActions: () => ipcRenderer.invoke('actions:refresh'),
};

contextBridge.exposeInMainWorld('mfdApi', api);
