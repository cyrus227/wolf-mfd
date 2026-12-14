import { app, clipboard, dialog, ipcMain, shell } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  AppSettings, BridgeStatus, SimulatorScenario, WOLFSC_SITE_URL, emptySnapshot,
} from '../shared/types';
import { SessionFileStore, sessionsToCsv, sessionsToJson } from './recorder/sessionStore';
import { GameLogWatcher, detectGameLogPath } from './telemetry/gameLogWatcher';
import { GrpcTelemetryClient } from './telemetry/grpcClient';
import { SettingsStore } from './settingsStore';
import { ShipDataStore } from './shipDataStore';
import { WindowHandles, createWindows, registerShortcuts } from './windows';
import { cancelSystemTts, speakSystemTts } from './systemTts';
import { resolveCustomAudioFile } from './customAudio';
import { buildWizardReport, probeTcp, validateProto } from './telemetry/connectionWizard';
import { isGameRunning, writeDisplayInfoToUserCfg } from './userCfg';
import { BridgeServer, generateBridgeToken, sanitizeWebsiteImport } from './bridge';
import { loadLocalization } from './localization';
import { debugSummary, formatDebugLog, DebugLogInput } from './debugLog';
import { APP_VERSION } from '../shared/version';
import { BlackBoxRecorder } from './blackbox';
import { KeyBindingsStore } from './keyBindings';
import { UpdaterService } from './updater';
import { WolfRuntime } from './runtime';

// 主程序 Electron 接線：視窗 / IPC / 外部服務（gRPC、Game.log、橋接、
// updater）。核心狀態與邏輯在 Electron-free 的 WolfRuntime（runtime.ts）。
// 預設唯讀；座艙一按一鍵為 opt-in 例外（使用者接受風險後開啟），
// 仍禁 TriggerAction/序列/自動觸發。

let windows: WindowHandles | null = null;
let settingsStore: SettingsStore;
let fileStore: SessionFileStore;
let shipDataStore: ShipDataStore;
let grpc: GrpcTelemetryClient;
let gameLog: GameLogWatcher;
let runtime: WolfRuntime;
let lastBroadcastAt = 0;
let flushTimer: NodeJS.Timeout | null = null;
let tickTimer: NodeJS.Timeout | null = null;
let blackbox: BlackBoxRecorder | null = null;
let bridgeServer: BridgeServer | null = null;
const keyBindingsStore = new KeyBindingsStore();
let updater: UpdaterService | null = null;

const userData = () => app.getPath('userData');
const customAudioDir = () => path.join(userData(), 'custom-audio');

function bridgeStatus(): BridgeStatus {
  const s = settingsStore?.settings;
  const port = s?.bridgePort ?? 2943;
  return {
    enabled: s?.bridgeEnabled === true,
    running: bridgeServer?.running === true,
    port,
    apiBase: `http://127.0.0.1:${port}`,
    lastRequestAt: bridgeServer?.lastRequestAt ?? null,
    lastImportAt: bridgeServer?.lastImportAt ?? null,
    message: s?.bridgeEnabled
      ? (bridgeServer?.message ?? '橋接啟動中…')
      : '橋接關閉（網站分頁開啟；預設關）',
  };
}

/** 依設定啟停橋接 server；token 空缺時自動產生並保存。 */
function syncBridge(): void {
  const s = settingsStore.settings;
  if (!s.bridgeToken) {
    settingsStore.update({ bridgeToken: generateBridgeToken() });
  }
  if (!bridgeServer) {
    bridgeServer = new BridgeServer(
      () => settingsStore.settings.bridgeToken,
      {
        snapshot: () => runtime.lastSnapshot ?? emptySnapshot(),
        currentSession: () => runtime.currentSession,
        history: () => runtime.history,
        websiteImport: () => runtime.websiteImport,
        onImport: (summary) => runtime.setWebsiteImport(summary),
        blackboxList: () => blackbox?.listSummaries() ?? [],
        blackboxRecord: (id) => blackbox?.getRecord(id) ?? null,
      },
      () => { broadcast(true); },
    );
  }
  if (settingsStore.settings.bridgeEnabled) {
    bridgeServer.start(settingsStore.settings.bridgePort);
  } else {
    bridgeServer.stop();
    bridgeServer.message = '橋接關閉（網站分頁開啟；預設關）';
  }
}

function broadcast(force = false): void {
  const now = Date.now();
  if (!force && now - lastBroadcastAt < 200) return; // UI 推送上限 5Hz
  lastBroadcastAt = now;
  const state = runtime.buildState(runtime.drainPendingAlerts());
  for (const win of [windows?.mfd, windows?.overlay]) {
    if (win && !win.isDestroyed()) win.webContents.send('state:update', state);
  }
}

function startConnections(): void {
  const s = settingsStore.settings;
  grpc.start(s.grpcHost, s.grpcPort, s.protoPath);
  const gameLogPath = detectGameLogPath(s.gameLogPath);
  keyBindingsStore.load(gameLogPath, true); // connections restart 後重讀綁定
  // 語言包唯讀載入：翻譯合約名正規化為英文 canonical；找不到降級原文。
  const loaded = loadLocalization(gameLogPath);
  gameLog.setLocalization(loaded.index);
  runtime.setGameLogState(gameLogPath, runtime.gameLogWatching, loaded.status);
  const watching = gameLog.start(gameLogPath);
  runtime.setGameLogState(gameLogPath, watching);
}

function scheduleFlush(): void {
  if (flushTimer) clearInterval(flushTimer);
  const sec = Math.max(5, settingsStore.settings.autoFlushSeconds || 30);
  flushTimer = setInterval(() => {
    fileStore.flushCurrent(runtime.currentSession); // 30K/當機防遺失 auto-flush
  }, sec * 1000);
}

function syntheticCritical(): void {
  runtime.pushAlert({
    id: `test-${Date.now()}`, key: 'pull_up', level: 'CRITICAL',
    titleEn: 'PULL UP (TEST)', titleZh: 'GPWS 拉起（測試）',
    detail: '主螢幕疊加層測試警報', value: null, timestamp: Date.now(),
  });
  broadcast(true);
}

function registerIpc(): void {
  ipcMain.handle('renderer:ready', () => { runtime.onRendererReady(); });
  // 視窗控制（frameless 頂欄按鈕）
  ipcMain.handle('window:minimize', () => { windows?.mfd.minimize(); });
  ipcMain.handle('window:maximizeToggle', () => {
    if (!windows) return;
    if (windows.mfd.isMaximized()) windows.mfd.unmaximize(); else windows.mfd.maximize();
  });
  ipcMain.handle('window:close', () => {
    // 頂欄 X = 結束程式（繞過 minimizeToTray），dev 啟動器隨之關閉
    (app as unknown as { isQuitting?: boolean }).isQuitting = true;
    app.quit();
  });
  ipcMain.handle('settings:update', (_e, partial: Partial<AppSettings>) => {
    const before = settingsStore.settings;
    const next = settingsStore.update(partial);
    if (partial.simulatorScenario !== undefined && partial.simulatorScenario) {
      runtime.setSimulatorScenario(partial.simulatorScenario, { persist: false, broadcast: false });
    }
    if (partial.autoFlushSeconds !== undefined) scheduleFlush();
    keyBindingsStore.load(runtime.gameLogPath, true); // settings 變更後重讀 actionmaps 綁定
    if (partial.bridgeEnabled !== undefined || partial.bridgePort !== undefined ||
        partial.bridgeToken !== undefined) {
      if (before.bridgeEnabled !== next.bridgeEnabled || before.bridgePort !== next.bridgePort ||
          before.bridgeToken !== next.bridgeToken) syncBridge();
    }
    if (
      partial.grpcHost !== undefined || partial.grpcPort !== undefined ||
      partial.protoPath !== undefined || partial.gameLogPath !== undefined
    ) {
      if (JSON.stringify([before.grpcHost, before.grpcPort, before.protoPath, before.gameLogPath]) !==
          JSON.stringify([next.grpcHost, next.grpcPort, next.protoPath, next.gameLogPath])) {
        startConnections();
      }
    }
    broadcast(true);
    return next;
  });

  ipcMain.handle('simulator:set', (_e, scenario: SimulatorScenario | null) => {
    runtime.setSimulatorScenario(scenario);
  });

  ipcMain.handle('simulator:event', (_e, kind: string) => {
    runtime.triggerSimulatorEvent(kind);
  });

  // 座艙一按一鍵（opt-in）：白名單四按鈕、非 Simulator、同時一鍵、
  // 500ms cooldown、無 queue/序列/自動觸發。main 全面驗證，不信任 renderer。
  ipcMain.handle('cockpit:press', async (_e, button: unknown) => runtime.pressCockpitButton(button));

  ipcMain.handle('recorder:startRun', (_e, name: string) => {
    runtime.startRun(name);
  });
  ipcMain.handle('recorder:endRun', () => {
    runtime.endRun();
  });
  ipcMain.handle('recorder:export', (_e, format: 'json' | 'csv') => {
    const all = runtime.currentSession ? [runtime.currentSession, ...runtime.history] : runtime.history;
    const dir = path.join(userData(), 'exports');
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

  ipcMain.handle('voice:customAudio', (_e, key: string) => {
    // 使用者自訂語音優先：userData/custom-audio/<key>.mp3 或 .wav（.ogg 亦可，
    // 同名多格式優先序 mp3 > wav > ogg，見 customAudio.ts）。
    const resolved = resolveCustomAudioFile(customAudioDir(), String(key ?? ''), (f) => fs.existsSync(f));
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
    fs.mkdirSync(customAudioDir(), { recursive: true });
    runtime.loadWebsiteImport();
    await shell.openPath(customAudioDir());
    return customAudioDir();
  });

  ipcMain.handle('dialog:pickFile', async (_e, kind: 'proto' | 'gamelog') => {
    if (!windows) return null;
    const result = await dialog.showOpenDialog(windows.mfd, {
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
  ipcMain.handle('connections:restart', () => { startConnections(); broadcast(true); });

  // 網站橋接：token 重生、postMessage fallback 匯入、網站分頁 bounds。
  ipcMain.handle('bridge:regenToken', () => {
    settingsStore.update({ bridgeToken: generateBridgeToken() });
    syncBridge();
    broadcast(true);
    return bridgeStatus();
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
    windowBounds: windows && !windows.mfd.isDestroyed() ? windows.mfd.getBounds() : null,
    contentBounds: windows && !windows.mfd.isDestroyed() ? windows.mfd.getContentBounds() : null,
    website: 'n/a (link only, no embedded view)',
    consoleMessages: [],
    bridge: { ...bridgeStatus(), token: '<redacted>' },
    grpc: runtime.grpcStatus,
    devServerUrl: process.env.VITE_DEV_SERVER_URL ?? null,
    port5173Note: process.env.VITE_DEV_SERVER_URL
      ? `dev server at ${process.env.VITE_DEV_SERVER_URL} (auto-selected free port; 5173 held by an old process would be skipped, never connected)`
      : 'packaged build or VITE_DEV_SERVER_URL unset; if the UI looks stale, quit old processes holding port 5173',
  });
  ipcMain.handle('debug:exportLog', () => {
    const dir = path.join(userData(), 'exports');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `wolf-mfd-debug-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
    const input = collectDebug();
    fs.writeFileSync(file, formatDebugLog(input), 'utf8');
    return { file, summary: debugSummary(input) };
  });
  ipcMain.handle('debug:openExportsDir', async () => {
    const dir = path.join(userData(), 'exports');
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
    const st = await updater?.check();
    broadcast(true);
    return st;
  });
  ipcMain.handle('update:install', async (_e, confirmDependencies: unknown) => {
    const st = await updater?.install(confirmDependencies === true);
    broadcast(true);
    return st;
  });
  ipcMain.handle('update:rollback', async () => {
    const st = await updater?.rollback();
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
    let protoContent: string | null = null;
    if (s.protoPath.trim()) {
      try {
        const fd = fs.openSync(s.protoPath.trim(), 'r');
        try {
          const buf = Buffer.alloc(256 * 1024);
          const bytes = fs.readSync(fd, buf, 0, buf.length, 0);
          protoContent = buf.subarray(0, bytes).toString('utf8');
        } finally { fs.closeSync(fd); }
      } catch { protoContent = null; }
    }
    return buildWizardReport({
      envValue: process.env.GRPC_CLIENT_SERVER_ENABLED,
      tcp, host: s.grpcHost, port: s.grpcPort,
      protoPath: s.protoPath,
      proto: validateProto(s.protoPath, protoContent),
      grpcState: runtime.grpcStatus.state, grpcMessage: runtime.grpcStatus.message,
    });
  });
}

app.whenReady().then(() => {
  settingsStore = new SettingsStore(path.join(userData(), 'settings.json'));
  // 啟動不載入模擬資料：不自動恢復上次 Simulator 情境（手動選取僅本次執行有效）。
  if (settingsStore.settings.simulatorScenario !== null) {
    settingsStore.update({ simulatorScenario: null });
  }
  shipDataStore = new ShipDataStore(path.join(userData(), 'ship-data.json'));
  fileStore = new SessionFileStore(path.join(userData(), 'sessions'));
  // 黑盒子：載入既有紀錄清單（userData/blackbox/，上限 50 筆）。
  blackbox = new BlackBoxRecorder(path.join(userData(), 'blackbox'));
  runtime = new WolfRuntime({
    userDataDir: userData(),
    customAudioDir: customAudioDir(),
    settingsStore,
    shipDataStore,
    fileStore,
    blackbox,
    keyBindingsStore,
    getBridgeStatus: () => bridgeStatus(),
    getUpdaterStatus: () => updater?.currentStatus ?? {
      state: 'idle', currentVersion: APP_VERSION, latestVersion: null, notes: '',
      dependenciesChanged: false, message: '尚未檢查更新', lastCheckedAt: null, backupVersion: null,
    },
    onBroadcast: (force) => broadcast(force),
    onGrpcFirstConnect: () => {
      if (settingsStore.settings.autoWakeOnTelemetry && windows && !windows.mfd.isVisible()) {
        windows.mfd.show();
      }
    },
  });
  // 歷史模擬資料清理（備份原檔後移除模擬 sessions/事件）+ 恢復未結束 session。
  const cleaned = runtime.initHistoryAndSession();
  if (cleaned.removedSessions || cleaned.removedEvents) {
    console.warn(`[recorder] removed simulated history: ${cleaned.removedSessions} sessions, ${cleaned.removedEvents} events (backup: ${cleaned.backupPath ?? 'none'})`);
  }
  fs.mkdirSync(customAudioDir(), { recursive: true });
  runtime.loadWebsiteImport();
  blackbox.loadExisting();

  // Updater：專案根目錄 = dist/main 上兩層；打包版停用原始碼更新。
  updater = new UpdaterService({
    projectRoot: path.resolve(__dirname, '..', '..'),
    userDataDir: userData(),
    currentVersion: APP_VERSION,
    packaged: app.isPackaged,
    onStatus: () => broadcast(true),
    quitApp: () => {
      (app as unknown as { isQuitting?: boolean }).isQuitting = true;
      app.quit();
    },
  });

  grpc = new GrpcTelemetryClient(
    (snap) => { runtime.onGrpcSnapshot(snap); },
    (status) => { runtime.onGrpcStatus(status); },
  );
  gameLog = new GameLogWatcher(
    (event) => runtime.onActivity(event),
    (name) => { runtime.onDetectedShipName(name); },
    (shard) => { runtime.onLogShard(shard); },
  );

  windows = createWindows({
    minimizeToTray: () => settingsStore.settings.minimizeToTray,
    onTrayAction: (action) => {
      if (!windows) return;
      if (action === 'toggle-mfd') {
        if (windows.mfd.isVisible()) windows.mfd.hide(); else windows.mfd.show();
      } else if (action === 'combat-focus') {
        settingsStore.update({ combatFocus: !settingsStore.settings.combatFocus });
        broadcast(true);
      } else if (action === 'mute') {
        settingsStore.update({ voiceEnabled: !settingsStore.settings.voiceEnabled });
        broadcast(true);
      } else if (action === 'quit') {
        (app as unknown as { isQuitting?: boolean }).isQuitting = true;
        app.quit();
      }
    },
  });

  registerIpc();
  syncBridge();
  const failed = registerShortcuts({
    mute: () => { settingsStore.update({ voiceEnabled: !settingsStore.settings.voiceEnabled }); broadcast(true); },
    combatFocus: () => { settingsStore.update({ combatFocus: !settingsStore.settings.combatFocus }); broadcast(true); },
    testOverlay: () => syntheticCritical(),
  });
  if (failed.length) console.warn(`全域快捷鍵註冊失敗（可能被占用）：${failed.join(', ')}`);

  startConnections();
  scheduleFlush();
  // 啟動時檢查艦船資料集 patch（非阻塞；失敗沿用內建/快取）。
  void shipDataStore.checkForUpdate(settingsStore.settings.shipDataUpdateUrl)
    .then(() => broadcast(true));
  // 啟動檢查 mfd 更新（非阻塞；失敗靜默只記錄狀態）。
  void updater.check().then(() => broadcast(true));
  tickTimer = setInterval(() => runtime.tick(), 250);
  runtime.tick();
  broadcast(true);
  // 啟動語音 cue（renderer 依逐條開關決定是否播報）
  runtime.pushAlert({
    id: `boot-${Date.now()}`, key: 'systems_online', level: 'INFO',
    titleEn: 'SYSTEMS ONLINE', titleZh: '系統啟動', detail: settingsStore.settings.keySendEnabled ? '一按一鍵已啟用（opt-in）' : '唯讀模式', value: null, timestamp: Date.now(),
  });
  setTimeout(() => broadcast(true), 800);
});

app.on('before-quit', () => {
  (app as unknown as { isQuitting?: boolean }).isQuitting = true;
  if (tickTimer) clearInterval(tickTimer);
  if (flushTimer) clearInterval(flushTimer);
  grpc?.stop();
  gameLog?.stop();
  bridgeServer?.stop();
  runtime?.finishOnQuit(); // 黑盒子擷取中直接寫檔；session 結算入歷史
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
