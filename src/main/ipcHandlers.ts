import { clipboard, dialog, ipcMain, shell } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  ActionsState, AppSettings, BridgeStatus, SimulatorScenario,
  TriggerActionResult, WOLFSC_SITE_URL,
} from '../shared/types';
import { sessionsToCsv, sessionsToJson } from './recorder/sessionStore';
import { detectGameLogPath } from './telemetry/gameLogWatcher';
import { SettingsStore } from './settingsStore';
import { ShipDataStore } from './shipDataStore';
import { WindowHandles } from './windows';
import { cancelSystemTts, speakSystemTts } from './systemTts';
import { resolveCustomAudioFile, syncCustomAudioDocs } from './customAudio';
import {
  importCustomAudioFiles, importCustomAudioZip, scanCustomAudioPack,
} from './voicePack';
import { buildWizardReport, probeTcp } from './telemetry/connectionWizard';
import { isGameRunning, readUserCfgExternal, writeDisplayInfoToUserCfg } from './userCfg';
import { generateBridgeToken, sanitizeWebsiteImport } from './bridge';
import { isValidBlackBoxId } from './blackbox';
import {
  debugSummary, formatDebugLog, getDiagEntries, DebugLogInput,
} from './debugLog';
import { isShipPowerOff } from './engine/alertEngine';
import { APP_VERSION } from '../shared/version';
import { UpdaterService } from './updater';
import { WolfRuntime } from './runtime';

// Electron IPC handlers（自 index.ts 抽出）：channel 名稱、參數驗證與
// 回傳形狀與抽出前完全相同；依賴經 IpcHandlerDeps 明確注入。

export interface IpcHandlerDeps {
  runtime: WolfRuntime;
  settingsStore: SettingsStore;
  shipDataStore: ShipDataStore;
  getWindows: () => WindowHandles | null;
  getUpdater: () => UpdaterService | null;
  getBridgeStatus: () => BridgeStatus;
  getUserDataDir: () => string;
  getCustomAudioDir: () => string;
  syncBridge: () => void;
  startConnections: () => void;
  scheduleFlush: () => void;
  broadcast: (force?: boolean) => void;
  syntheticCritical: () => void;
  /** TASK-010S5 session-only QT edit mode toggle. */
  setOverlayEditMode: (enabled: boolean) => boolean;
  quitApp: () => void;
  /** 同步手動標記全域快捷鍵（settings 變更時呼叫）。 */
  syncMarkMomentShortcut: (accel: string) => void;
  /** TriggerGameAction 安全閘門（index.ts 以 ActionGate 接線）。 */
  triggerAction: (request: unknown) => Promise<TriggerActionResult>;
  /** 手動重新發現動作（ListTriggerableActions）。 */
  refreshActions: () => Promise<ActionsState>;
}

export function registerIpcHandlers(deps: IpcHandlerDeps): void {
  const {
    runtime, settingsStore, shipDataStore, getWindows, getUpdater,
    getBridgeStatus, getUserDataDir, getCustomAudioDir, syncBridge, startConnections,
    scheduleFlush, broadcast, syntheticCritical, setOverlayEditMode, quitApp,
    syncMarkMomentShortcut,
    triggerAction, refreshActions,
  } = deps;
  ipcMain.handle('renderer:ready', () => { runtime.onRendererReady(); });
  // 視窗控制（frameless 頂欄按鈕）
  ipcMain.handle('window:minimize', () => { getWindows()?.mfd.minimize(); });
  ipcMain.handle('window:maximizeToggle', () => {
    if (!getWindows()) return;
    if (getWindows()!.mfd.isMaximized()) getWindows()!.mfd.unmaximize(); else getWindows()!.mfd.maximize();
  });
  ipcMain.handle('window:close', () => {
    // 頂欄 X = 結束程式（繞過 minimizeToTray），dev 啟動器隨之關閉
    quitApp();
  });
  ipcMain.handle('settings:update', (_e, partial: Partial<AppSettings>) => {
    const before = settingsStore.settings;
    const next = settingsStore.update(partial);
    // TASK-010S5: turning the overlay off ends QT edit mode at once
    // (restores click-through; never persisted either way).
    if (!next.overlayEnabled) setOverlayEditMode(false);
    if (partial.simulatorScenario !== undefined && partial.simulatorScenario) {
      runtime.setSimulatorScenario(partial.simulatorScenario, { persist: false, broadcast: false });
    }
    if (partial.autoFlushSeconds !== undefined) scheduleFlush();
    if (partial.markMomentHotkey !== undefined
      && before.markMomentHotkey !== next.markMomentHotkey) {
      syncMarkMomentShortcut(next.markMomentHotkey);
    }
    if (partial.bridgeEnabled !== undefined || partial.bridgePort !== undefined ||
        partial.bridgeToken !== undefined) {
      if (before.bridgeEnabled !== next.bridgeEnabled || before.bridgePort !== next.bridgePort ||
          before.bridgeToken !== next.bridgeToken) syncBridge();
    }
    if (
      partial.grpcHost !== undefined || partial.grpcPort !== undefined ||
      partial.telemetryPassphrase !== undefined || partial.gameLogPath !== undefined
    ) {
      if (JSON.stringify([before.grpcHost, before.grpcPort, before.telemetryPassphrase, before.gameLogPath]) !==
          JSON.stringify([next.grpcHost, next.grpcPort, next.telemetryPassphrase, next.gameLogPath])) {
        startConnections();
      }
    }
    broadcast(true);
    return next;
  });

  // 控制（TASK-010D）：renderer 僅能請求單一動作，main ActionGate 全面驗證
  // （opt-in 預設關 / Simulator / denylist / 已發現清單 / hold / in-flight）。
  ipcMain.handle('actions:trigger', async (_e, request: unknown) => {
    const result = await triggerAction(request);
    runtime.onActionResult(result);
    broadcast(true);
    return result;
  });
  ipcMain.handle('actions:refresh', async () => {
    const state = await refreshActions();
    broadcast(true);
    return state;
  });

  ipcMain.handle('simulator:set', (_e, scenario: SimulatorScenario | null) => {
    runtime.setSimulatorScenario(scenario);
  });

  ipcMain.handle('simulator:event', (_e, kind: string) => {
    runtime.triggerSimulatorEvent(kind);
  });

  ipcMain.handle('recorder:startRun', (_e, name: string) => {
    runtime.startRun(name);
  });
  ipcMain.handle('recorder:endRun', () => {
    runtime.endRun();
  });
  ipcMain.handle('recorder:newSession', () => {
    runtime.newSession();
  });
  ipcMain.handle('recorder:export', (_e, format: 'json' | 'csv') => {
    const all = runtime.currentSession ? [runtime.currentSession, ...runtime.history] : runtime.history;
    const dir = path.join(getUserDataDir(), 'exports');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `wolf-telemetry-${new Date().toISOString().replace(/[:.]/g, '-')}.${format}`);
    fs.writeFileSync(file, format === 'csv' ? sessionsToCsv(all) : sessionsToJson(all), 'utf8');
    return file;
  });
  ipcMain.handle('recorder:updateEventLabel', (_e, sessionId: string, eventId: string, label: string) =>
    runtime.updateEventLabel(sessionId, eventId, label));
  ipcMain.handle('recorder:delete', (_e, id: string) => {
    runtime.deleteSession(id);
  });

  // 黑盒子手動標記 / 回放 / 匯出（摘錄已遮蔽，僅本機）。
  ipcMain.handle('blackbox:mark', (_e, note?: unknown) =>
    runtime.markMoment(typeof note === 'string' ? note : undefined));
  ipcMain.handle('blackbox:list', () => runtime.listBlackBox());
  ipcMain.handle('blackbox:get', (_e, id: unknown) =>
    (typeof id === 'string' && isValidBlackBoxId(id)
      ? runtime.getBlackBoxRecord(id) : null));
  ipcMain.handle('blackbox:finalize', () => runtime.finalizeBlackBox());
  ipcMain.handle('blackbox:export', (_e, id: unknown) => {
    if (typeof id !== 'string' || !isValidBlackBoxId(id)) return null;
    const record = runtime.getBlackBoxRecord(id);
    if (!record) return null;
    const dir = path.join(getUserDataDir(), 'exports');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `wolf-blackbox-${id}.json`);
    fs.writeFileSync(file, JSON.stringify(record, null, 2), 'utf8');
    return file;
  });

  ipcMain.handle('voice:customAudio', (_e, key: string) => {
    // 使用者自訂語音優先：userData/custom-audio/<key>.mp3 或 .wav（.ogg 亦可，
    // 同名多格式優先序 mp3 > wav > ogg，見 customAudio.ts）。
    const resolved = resolveCustomAudioFile(getCustomAudioDir(), String(key ?? ''), (f) => fs.existsSync(f));
    if (!resolved) return null;
    try {
      const data = fs.readFileSync(resolved.file);
      if (data.length > 5 * 1024 * 1024) return null;
      return `data:${resolved.mime};base64,${data.toString('base64')}`;
    } catch {
      return null;
    }
  });
  ipcMain.handle('voice:systemTts', (_e, text: string, volume: number) =>
    speakSystemTts(String(text ?? ''), Number(volume) || 0));
  ipcMain.handle('voice:cancelSystemTts', () => { cancelSystemTts(); });
  ipcMain.handle('voice:openCustomAudioDir', async () => {
    syncCustomAudioDocs(getCustomAudioDir());
    await shell.openPath(getCustomAudioDir());
    return getCustomAudioDir();
  });

  // Custom Voice Pack Manager (TASK-018): coverage scan + canonical-only
  // file/ZIP import. Main validates every filename/size/ZIP entry;
  // renderer only receives counts, skipped names and scan summaries.
  ipcMain.handle('voice:scanPack', () => scanCustomAudioPack(getCustomAudioDir()));
  ipcMain.handle('voice:importFiles', async () => {
    const win = getWindows();
    if (!win) return { cancelled: true };
    const picked = await dialog.showOpenDialog(win.mfd, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio Files', extensions: ['mp3', 'wav', 'ogg'] }],
    });
    if (picked.canceled || picked.filePaths.length === 0) return { cancelled: true };
    const result = importCustomAudioFiles(getCustomAudioDir(), picked.filePaths);
    return { cancelled: false, result, scan: scanCustomAudioPack(getCustomAudioDir()) };
  });
  ipcMain.handle('voice:importZip', async () => {
    const win = getWindows();
    if (!win) return { cancelled: true };
    const picked = await dialog.showOpenDialog(win.mfd, {
      properties: ['openFile'],
      filters: [{ name: 'ZIP Archive', extensions: ['zip'] }],
    });
    if (picked.canceled || picked.filePaths.length === 0) return { cancelled: true };
    const result = await importCustomAudioZip(getCustomAudioDir(), picked.filePaths[0]);
    return { cancelled: false, result, scan: scanCustomAudioPack(getCustomAudioDir()) };
  });

  ipcMain.handle('dialog:pickFile', async (_e, kind: 'proto' | 'gamelog') => {
    const win = getWindows();
    if (!win) return null;
    const result = await dialog.showOpenDialog(win.mfd, {
      properties: ['openFile'],
      filters: kind === 'proto'
        ? [{ name: 'Proto', extensions: ['proto'] }]
        : [{ name: 'Game.log', extensions: ['log'] }],
    });
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle('shipData:update', async () => {
    await shipDataStore.checkForUpdate(settingsStore.settings.shipDataUpdateUrl);
    broadcast(true);
    return shipDataStore.status();
  });
  ipcMain.handle('overlay:test', () => syntheticCritical());
  ipcMain.handle('overlay:setEditMode', (_e, enabled: unknown) => {
    const result = setOverlayEditMode(enabled === true);
    broadcast(true);
    return result;
  });
  ipcMain.handle('connections:restart', () => { startConnections(); broadcast(true); });

  // 網站橋接：token 重生、postMessage fallback 匯入、網站分頁 bounds。
  ipcMain.handle('bridge:regenToken', () => {
    settingsStore.update({ bridgeToken: generateBridgeToken() });
    syncBridge();
    broadcast(true);
    return getBridgeStatus();
  });
  ipcMain.handle('bridge:import', (_e, summary: unknown) => {
    const clean = sanitizeWebsiteImport(summary);
    if (!clean) return false;
    runtime.setWebsiteImport(clean);
    return true;
  });
  // 除錯 log：匯出至 userData/exports，遮蔽 token/個人路徑；可開資料夾/複製摘要。
  const collectDebug = (): DebugLogInput => ({
    version: APP_VERSION,
    generatedAt: new Date().toISOString(),
    platform: `${process.platform} ${process.arch} electron=${process.versions.electron ?? ''} node=${process.versions.node}`,
    windowBounds: getWindows() && !getWindows()!.mfd.isDestroyed() ? getWindows()!.mfd.getBounds() : null,
    contentBounds: getWindows() && !getWindows()!.mfd.isDestroyed() ? getWindows()!.mfd.getContentBounds() : null,
    website: 'n/a (link only, no embedded view)',
    consoleMessages: [],
    bridge: { ...getBridgeStatus(), token: '<redacted>' },
    grpc: runtime.grpcStatus,
    actions: {
      actionsEnabled: settingsStore.settings.actionsEnabled === true,
      discoveredActionsCount: runtime.actionsState.actions.length,
    },
    // 即時狀態（安全非 PII）：gameState/menuOpen/masterMode/vtol/powerOff/isLanded
    // + combatFocus/QT 狀態/子系統摘要（normalizeLiveState 白名單再過濾）。
    liveState: (() => {
      const snap = runtime.lastSnapshot;
      if (!snap) return null;
      const qt = snap.ship.quantumTravel;
      return {
        gameState: snap.gameState,
        menuOpen: snap.menuOpen,
        masterMode: snap.ship.masterMode,
        vtol: snap.ship.vtol,
        powerOff: isShipPowerOff(snap.ship),
        isLanded: snap.ship.isLanded,
        combatFocus: settingsStore.settings.combatFocus === true,
        qt: qt ? {
          state: qt.state,
          spoolPercent: qt.spoolPercent,
          calibrationPercent: qt.calibrationPercent,
          etaSeconds: qt.etaSeconds,
        } : null,
        subsystems: snap.ship.subsystems.slice(0, 16).map((sub) => ({
          name: (sub.name ?? '').slice(0, 32),
          on: sub.on,
        })),
      };
    })(),
    // TASK-010S4: bounded non-PII diagnostic ring buffer + redacted
    // active Game.log path (formatDebugLog redacts the path again).
    diagnostics: {
      gameLogPath: runtime.gameLogPath,
      entries: getDiagEntries(Date.now()),
    },
    devServerUrl: process.env.VITE_DEV_SERVER_URL ?? null,
    port5173Note: process.env.VITE_DEV_SERVER_URL
      ? `dev server at ${process.env.VITE_DEV_SERVER_URL} (auto-selected free port; 5173 held by an old process would be skipped, never connected)`
      : 'packaged build or VITE_DEV_SERVER_URL unset; if the UI looks stale, quit old processes holding port 5173',
  });
  ipcMain.handle('debug:exportLog', () => {
    const dir = path.join(getUserDataDir(), 'exports');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `wolf-mfd-debug-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
    const input = collectDebug();
    fs.writeFileSync(file, formatDebugLog(input), 'utf8');
    return { file, summary: debugSummary(input) };
  });
  ipcMain.handle('debug:openExportsDir', async () => {
    const dir = path.join(getUserDataDir(), 'exports');
    fs.mkdirSync(dir, { recursive: true });
    await shell.openPath(dir);
    return dir;
  });
  ipcMain.handle('debug:copySummary', () => {
    const summary = debugSummary(collectDebug());
    clipboard.writeText(summary);
    return summary;
  });
  ipcMain.handle('website:openExternal', async () => { await shell.openExternal(WOLFSC_SITE_URL); });

  // Updater：公開 release repo 檢查/更新/回復（main 驗證 SHA 與路徑白名單）。
  ipcMain.handle('update:check', async () => {
    const st = await getUpdater()?.check();
    broadcast(true);
    return st;
  });
  ipcMain.handle('update:install', async (_e, confirmDependencies: unknown) => {
    const st = await getUpdater()?.install(confirmDependencies === true);
    broadcast(true);
    return st;
  });
  ipcMain.handle('update:rollback', async () => {
    const st = await getUpdater()?.rollback();
    broadcast(true);
    return st;
  });

  // 合規版連線精靈：唯讀檢查（環境變數/TCP/.proto 格式/gRPC 狀態），
  // 不產生 .proto、不讀取遊戲程序、不送控制指令。
  // 一鍵寫入 USER.cfg displayinfo：僅使用者按鈕授權時執行，備份 .bak 後 upsert。
  ipcMain.handle('telemetry:gameRunning', () => isGameRunning());
  ipcMain.handle('telemetry:writeDisplayInfo', async () => {
    if (await isGameRunning()) {
      return { ok: false, message: '遊戲執行中，未寫入。請先關閉遊戲再按一次。', written: [] };
    }
    const detected = detectGameLogPath(settingsStore.settings.gameLogPath);
    return writeDisplayInfoToUserCfg(detected || runtime.gameLogPath);
  });

  ipcMain.handle('telemetry:wizardCheck', async () => {
    const s = settingsStore.settings;
    const tcp = await probeTcp(s.grpcHost, s.grpcPort, 2000);
    const detected = detectGameLogPath(s.gameLogPath);
    return buildWizardReport({
      tcp, host: s.grpcHost, port: s.grpcPort,
      passphraseSet: s.telemetryPassphrase.trim().length > 0,
      userCfgExternal: readUserCfgExternal(detected || runtime.gameLogPath),
      grpcState: runtime.grpcStatus.state, grpcMessage: runtime.grpcStatus.message,
    });
  });
}
