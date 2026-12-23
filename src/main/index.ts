import { app } from 'electron';
import * as path from 'node:path';
import {
  BridgeStatus, EMPTY_ACTIONS_STATE, TriggerActionRequest, emptySnapshot,
} from '../shared/types';
import { ActionGate } from './actionGate';
import { isGameMenuBlocked } from '../shared/actionsCatalog';
import { SessionFileStore } from './recorder/sessionStore';
import { GameLogWatcher, detectGameLogPath } from './telemetry/gameLogWatcher';
import { GrpcTelemetryClient } from './telemetry/grpcClient';
import { SettingsStore } from './settingsStore';
import { ShipDataStore } from './shipDataStore';
import { WindowHandles, createWindows, registerShortcuts, syncMarkMomentShortcut } from './windows';
import { BridgeServer, generateBridgeToken } from './bridge';
import { loadLocalization } from './localization';
import { APP_VERSION } from '../shared/version';
import { BlackBoxRecorder } from './blackbox';
import { ElectronAutoUpdaterLike, UpdaterService } from './updater';
import { isGameRunning } from './userCfg';
import { WolfRuntime } from './runtime';
import { registerIpcHandlers } from './ipcHandlers';
import { syncCustomAudioDocs } from './customAudio';
import { readRedactedGameLogTail } from './debugLog';
import { ForegroundWindowMonitor } from './foregroundWindow';
import {
  HeavyStateCache, buildSlimOverlayState, stripUnchangedHeavyFields,
} from '../shared/statePayload';

// TASK-013: cap Chromium disk cache (default grows unbounded).
app.commandLine.appendSwitch('disk-cache-size', '10485760');

// 主程序 Electron 接線：視窗 / IPC / 外部服務（gRPC、Game.log、橋接、
// updater）。核心狀態與邏輯在 Electron-free 的 WolfRuntime（runtime.ts）。
// 控制（TASK-010E）：TriggerGameAction 預設開（遊戲內 Telemetry Actions
// opt-in 為遊戲端閘門），僅經 ActionGate（已發現清單 + 危險動作按住
// 確認 + 1 press = 1 action）；禁序列/巨集/自動觸發，Simulator 與
// 主選單/載入中阻擋，遊戲內暫停選單不阻擋。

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
let updater: UpdaterService | null = null;
let foregroundMonitor: ForegroundWindowMonitor | null = null;
/** TASK-013: whether the PowerShell foreground monitor should be
 *  running (live gRPC + overlay enabled); transitions start/stop it. */
let foregroundMonitorRunning = false;
/** TASK-013: heavy fields last sent to the MFD window (delta IPC). */
let lastMfdHeavyCache: HeavyStateCache = {};
/** TASK-013: last full-heavy MFD send; resent at least every 5 s so
 *  a renderer that subscribed late / reloaded (empty preload cache)
 *  resyncs within seconds instead of waiting for a force broadcast. */
let lastMfdFullHeavyAt = 0;
/** TASK-013: overlay was sent state while visible; a visible->hidden
 *  transition sends one final slim state so it clears stale UI. */
let lastOverlaySentVisible = false;
/** TASK-010S5 QT edit mode: session-only, never persisted; false
 *  on launch, auto-reset when overlayEnabled turns off / on quit. */
let overlayEditMode = false;
/** TASK-012A: overlay test banner keeps the window visible until this. */
let overlayTestUntil = 0;
let overlayTestTimer: ReturnType<typeof setTimeout> | null = null;

/** TASK-012A: overlay window is really hidden unless enabled and
 *  (QT edit mode, game foreground, or overlay test running). */
function syncOverlayVisibility(): void {
  const visible = settingsStore?.settings.overlayEnabled === true
    && (overlayEditMode
      || (foregroundMonitor?.isForeground() ?? false)
      || Date.now() < overlayTestUntil);
  windows?.setOverlayVisible(visible);
}

/**
 * TASK-013: gate the ~97 MB PowerShell ForegroundWindowMonitor to
 * live gRPC + overlay-enabled sessions only. Edit mode, test alerts
 * and Simulator bypass gameForeground, so stopping it while
 * idle/offline/overlay-off breaks no feature. Called from
 * broadcast() (every tick / settings change) and at startup.
 */
function syncForegroundMonitor(): void {
  const snap = runtime?.lastSnapshot;
  const needMonitor = Boolean(
    settingsStore?.settings.overlayEnabled
    && snap?.source === 'grpc' && snap.connected,
  );
  if (needMonitor && !foregroundMonitorRunning) {
    foregroundMonitorRunning = true;
    foregroundMonitor?.start();
  } else if (!needMonitor && foregroundMonitorRunning) {
    foregroundMonitorRunning = false;
    foregroundMonitor?.stop();
  }
}

/**
 * TASK-013: whether the overlay should receive state IPC. Mirrors
 * syncOverlayVisibility, plus Simulator (which bypasses the
 * foreground gate in the renderer, so its state must keep flowing
 * even though the window itself stays hidden until foreground).
 */
function overlayShouldReceiveState(): boolean {
  if (settingsStore?.settings.overlayEnabled !== true) return false;
  return overlayEditMode
    || (foregroundMonitor?.isForeground() ?? false)
    || Date.now() < overlayTestUntil
    || settingsStore.settings.simulatorScenario !== null
    || runtime?.lastSnapshot?.source === 'simulator';
}

const userData = () => app.getPath('userData');
const customAudioDir = () => path.join(userData(), 'custom-audio');

function quitApp(): void {
  overlayEditMode = false;
  windows?.setOverlayEditMode(false);
  windows?.setOverlayVisible(false);
  (app as unknown as { isQuitting?: boolean }).isQuitting = true;
  app.quit();
}

/** Toggle QT edit mode; refuses to enable while overlay is off.
 *  Broadcasts immediately on change. Returns the resulting state. */
function setOverlayEditMode(enabled: boolean): boolean {
  const next = enabled && settingsStore?.settings.overlayEnabled === true;
  if (next === overlayEditMode) {
    windows?.setOverlayEditMode(next);
    syncOverlayVisibility();
    return next;
  }
  overlayEditMode = next;
  windows?.setOverlayEditMode(next);
  // Exiting edit mode with the game not foreground hides the window
  // immediately (click-through already restored above).
  syncOverlayVisibility();
  broadcast(true);
  return next;
}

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
  // Settings updates and foreground changes both funnel through
  // broadcast(true); keep the overlay window visibility in sync.
  // TASK-013: monitor gating first (a stop clears gameForeground),
  // then visibility, both before the 5 Hz throttle so toggles and
  // disconnects take effect immediately.
  syncForegroundMonitor();
  syncOverlayVisibility();
  const now = Date.now();
  if (!force && now - lastBroadcastAt < 200) return; // UI 推送上限 5Hz
  lastBroadcastAt = now;
  const state = {
    ...runtime.buildState(runtime.drainPendingAlerts()),
    gameForeground: foregroundMonitor?.isForeground() ?? false,
    overlayEditMode,
  };
  // TASK-013 MFD window: skip while hidden/minimized (tray) unless
  // forced or voice alerts must play; delta-omit unchanged heavy
  // fields. A force broadcast resends all heavy fields, resyncing
  // the preload cache after e.g. a renderer reload or an in-place
  // history mutation (event-label edit).
  const mfd = windows?.mfd;
  if (mfd && !mfd.isDestroyed()
    && (force || state.newAlerts.length > 0
      || (mfd.isVisible() && !mfd.isMinimized()))) {
    if (force || now - lastMfdFullHeavyAt >= 5000) {
      lastMfdHeavyCache = {};
      lastMfdFullHeavyAt = now;
    }
    const { payload, nextCache } = stripUnchangedHeavyFields(
      state, lastMfdHeavyCache,
    );
    lastMfdHeavyCache = nextCache;
    mfd.webContents.send('state:update', payload);
  }
  // TASK-013 overlay window: slim state only while visible, plus
  // one final slim state on the visible->hidden transition so stale
  // banner/QT state clears; zero IPC while it stays hidden.
  const overlay = windows?.overlay;
  const overlayVisible = overlayShouldReceiveState();
  if (overlay && !overlay.isDestroyed()
    && (overlayVisible || lastOverlaySentVisible)) {
    overlay.webContents.send('state:update', buildSlimOverlayState(state));
  }
  lastOverlaySentVisible = overlayVisible;
}

function startConnections(): void {
  const s = settingsStore.settings;
  grpc.start(s.grpcHost, s.grpcPort, s.telemetryPassphrase);
  const gameLogPath = detectGameLogPath(s.gameLogPath);
  // 語言包唯讀載入：翻譯合約名正規化為英文 canonical；找不到降級原文。
  const loaded = loadLocalization(gameLogPath);
  gameLog.setLocalization(loaded.index);
  const watching = gameLog.start(gameLogPath);
  runtime.setGameLogState(gameLogPath, watching, loaded.status);
}

function scheduleFlush(): void {
  if (flushTimer) clearInterval(flushTimer);
  const sec = Math.max(5, settingsStore.settings.autoFlushSeconds || 30);
  flushTimer = setInterval(() => {
    fileStore.flushCurrent(runtime.currentSession); // 30K/當機防遺失 auto-flush
  }, sec * 1000);
}

function syntheticCritical(): void {
  overlayTestUntil = Date.now() + 3500;
  if (overlayTestTimer) clearTimeout(overlayTestTimer);
  overlayTestTimer = setTimeout(() => syncOverlayVisibility(), 3600);
  syncOverlayVisibility();
  runtime.pushAlert({
    id: `test-${Date.now()}`, key: 'shields_critical', level: 'CRITICAL',
    titleEn: 'CRITICAL ALERT (TEST)', titleZh: '關鍵警報（測試）',
    detail: '主螢幕疊加層測試警報', value: null, timestamp: Date.now(),
    speechEnOverride: 'Shields critical.',
  });
  broadcast(true);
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
  blackbox = new BlackBoxRecorder(
    path.join(userData(), 'blackbox'),
    // 手動標記摘錄：finalize 時讀 Game.log 尾段並遮蔽（本機限定）。
    () => readRedactedGameLogTail(detectGameLogPath(settingsStore.settings.gameLogPath)),
  );
  runtime = new WolfRuntime({
    userDataDir: userData(),
    customAudioDir: customAudioDir(),
    settingsStore,
    shipDataStore,
    fileStore,
    blackbox,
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
  syncCustomAudioDocs(customAudioDir());
  runtime.loadWebsiteImport();
  blackbox.loadExisting();

  // Updater：專案根目錄 = dist/main 上兩層；打包版走 electron-updater，
  // 原始碼版走 manifest + zip。electron-updater 僅打包版 lazy require，
  // dev/原始碼啟動不載入；載入失敗回 undefined（唯讀版本檢查 fallback）。
  const loadAutoUpdater = (): ElectronAutoUpdaterLike | undefined => {
    if (!app.isPackaged) return undefined;
    try {
      return (require('electron-updater') as {
        autoUpdater: ElectronAutoUpdaterLike;
      }).autoUpdater;
    } catch { return undefined; }
  };
  const autoUpdater = loadAutoUpdater();
  updater = new UpdaterService({
    projectRoot: path.resolve(__dirname, '..', '..'),
    userDataDir: userData(),
    currentVersion: APP_VERSION,
    packaged: app.isPackaged,
    autoUpdater,
    onStatus: () => broadcast(true),
    quitApp,
    isGameRunning,
    isAutoUpdateEnabled: () => settingsStore.settings.autoUpdateWhenIdle,
  });

  grpc = new GrpcTelemetryClient(
    (snap) => { runtime.onGrpcSnapshot(snap); },
    (status) => { runtime.onGrpcStatus(status); },
    { onActionsUpdate: (state) => { runtime.onActionsUpdate(state); } },
  );
  // TriggerGameAction 安全閘門：所有 renderer 控制請求的唯一入口。
  const actionGate = new ActionGate({
    getActionsEnabled: () => settingsStore.settings.actionsEnabled === true,
    getSource: () => (settingsStore.settings.simulatorScenario !== null
      ? 'simulator'
      : runtime.lastSnapshot?.source ?? 'none'),
    getActionsState: () => runtime.actionsState,
    isGameMenuBlocked: () => isGameMenuBlocked({
      gameState: runtime.lastSnapshot?.gameState,
      source: runtime.lastSnapshot?.source,
    }),
    triggerRpc: (actionName, holdMs) => grpc.triggerGameAction(actionName, holdMs),
  });
  gameLog = new GameLogWatcher(
    (event) => runtime.onActivity(event),
    (name) => { runtime.onDetectedShipName(name); },
    (shard) => { runtime.onLogShard(shard); },
    (loc) => { runtime.onLogLocation(loc); },
    (patch) => { runtime.onLogZoneStatus(patch); },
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
        quitApp();
      }
    },
  });

  registerIpcHandlers({
    runtime,
    settingsStore,
    shipDataStore,
    getWindows: () => windows,
    getUpdater: () => updater,
    getBridgeStatus: () => bridgeStatus(),
    getUserDataDir: userData,
    getCustomAudioDir: customAudioDir,
    syncBridge,
    startConnections,
    scheduleFlush,
    broadcast,
    syntheticCritical,
    setOverlayEditMode,
    quitApp,
    triggerAction: (request) => {
      const req = (request ?? {}) as Partial<TriggerActionRequest>;
      return actionGate.trigger({
        actionName: typeof req.actionName === 'string' ? req.actionName.slice(0, 128) : '',
        holdMs: typeof req.holdMs === 'number' ? req.holdMs : undefined,
        confirmedHoldMs: typeof req.confirmedHoldMs === 'number'
          ? req.confirmedHoldMs : undefined,
      });
    },
    refreshActions: async () => {
      // Simulator 中不發現、不回傳已發現動作。
      if (settingsStore.settings.simulatorScenario !== null) {
        runtime.onActionsUpdate(EMPTY_ACTIONS_STATE);
        return EMPTY_ACTIONS_STATE;
      }
      return grpc.refreshActions();
    },
    syncMarkMomentShortcut: (accel) => {
      if (!syncMarkMomentShortcut(accel, () => { runtime.markMoment('快捷鍵標記'); })) {
        console.warn(`手動標記快捷鍵註冊失敗（可能被占用）：${accel}`);
      }
    },
  });
  // 啟動時依設定註冊手動標記快捷鍵（預設關閉）。
  if (settingsStore.settings.markMomentHotkey) {
    const accel = settingsStore.settings.markMomentHotkey;
    if (!syncMarkMomentShortcut(accel, () => { runtime.markMoment('快捷鍵標記'); })) {
      console.warn(`手動標記快捷鍵註冊失敗（可能被占用）：${accel}`);
    }
  }
  syncBridge();
  const failed = registerShortcuts({
    mute: () => { settingsStore.update({ voiceEnabled: !settingsStore.settings.voiceEnabled }); broadcast(true); },
    combatFocus: () => { settingsStore.update({ combatFocus: !settingsStore.settings.combatFocus }); broadcast(true); },
    testOverlay: () => syntheticCritical(),
  });
  if (failed.length) console.warn(`全域快捷鍵註冊失敗（可能被占用）：${failed.join(', ')}`);

  // TASK-010R: overlay only while StarCitizen.exe is foreground;
  // focus changes broadcast immediately. Fail closed off-Windows.
  foregroundMonitor = new ForegroundWindowMonitor(() => {
    syncOverlayVisibility();
    broadcast(true);
  });
  // TASK-013: do not start the PowerShell monitor unconditionally;
  // syncForegroundMonitor starts it only once live gRPC is
  // connected and the overlay is enabled (broadcast re-checks).
  syncForegroundMonitor();
  syncOverlayVisibility();
  // TASK-013: restoring/showing the MFD from tray refreshes the UI
  // immediately (force also resends all heavy fields).
  windows.mfd.on('show', () => broadcast(true));
  windows.mfd.on('restore', () => broadcast(true));
  // TASK-013: renderer (re)load resets its preload heavy cache;
  // resend full state (the 5 s periodic resend covers a listener
  // that subscribes after this broadcast).
  windows.mfd.webContents.on('did-finish-load', () => broadcast(true));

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
    titleEn: 'SYSTEMS ONLINE', titleZh: '系統啟動',
    detail: settingsStore.settings.actionsEnabled ? '控制已啟用' : '唯讀模式',
    value: null, timestamp: Date.now(),
  });
  setTimeout(() => broadcast(true), 800);
});

app.on('before-quit', () => {
  overlayEditMode = false;
  windows?.setOverlayEditMode(false);
  windows?.setOverlayVisible(false);
  (app as unknown as { isQuitting?: boolean }).isQuitting = true;
  if (tickTimer) clearInterval(tickTimer);
  if (flushTimer) clearInterval(flushTimer);
  foregroundMonitorRunning = false;
  foregroundMonitor?.stop();
  grpc?.stop();
  gameLog?.stop();
  bridgeServer?.stop();
  runtime?.finishOnQuit(); // 黑盒子擷取中直接寫檔；session 結算入歷史
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
