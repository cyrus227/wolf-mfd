// Sandboxed preload for the layout regression harness only.
// sandbox: true means only 'electron' may be required here.
const { contextBridge, ipcRenderer } = require('electron');

const resolved = (value) => () => Promise.resolve(value);
const noop = resolved(undefined);

contextBridge.exposeInMainWorld('mfdApi', {
  onState(cb) {
    const listener = (_event, state) => cb(state);
    ipcRenderer.on('layout:state', listener);
    return () => ipcRenderer.removeListener('layout:state', listener);
  },
  notifyReady: () => {
    ipcRenderer.send('layout:ready');
    return Promise.resolve();
  },
  updateSettings: (partial) => Promise.resolve(partial),
  setSimulator: noop,
  simulatorEvent: noop,
  startRun: noop,
  endRun: noop,
  newSession: noop,
  exportSessions: resolved(''),
  deleteSession: noop,
  updateEventLabel: resolved(false),
  getCustomAudio: resolved(null),
  speakSystemTts: resolved(false),
  cancelSystemTts: noop,
  openCustomAudioDir: resolved(''),
  scanVoicePack: resolved(null),
  importVoiceFiles: resolved(null),
  importVoiceZip: resolved(null),
  pickFile: resolved(null),
  testOverlay: noop,
  setOverlayEditMode: resolved(false),
  restartConnections: noop,
  updateShipData: resolved(null),
  wizardCheck: resolved(null),
  writeDisplayInfo: resolved(null),
  gameRunning: resolved(false),
  windowMinimize: noop,
  windowMaximizeToggle: noop,
  windowClose: noop,
  bridgeRegenToken: resolved(null),
  bridgeImport: resolved(false),
  websiteOpenExternal: noop,
  exportDebugLog: resolved({ file: '', summary: '' }),
  openExportsDir: resolved(''),
  copyDebugSummary: resolved(''),
  updateCheck: resolved(null),
  updateInstall: resolved(null),
  updateRollback: resolved(null),
  markMoment: resolved(null),
  listBlackBox: resolved([]),
  getBlackBoxRecord: resolved(null),
  finalizeBlackBox: resolved(null),
  exportBlackBox: resolved(null),
  triggerAction: resolved(null),
  refreshActions: resolved(null),
});
