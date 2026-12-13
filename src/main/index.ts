import { app, clipboard, dialog, ipcMain, shell } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  ActivityEvent, AlertEvent, AppSettings, AppState, BridgeStatus, ConnectionStatus,
  BlueprintReminder, ContractStat, FlightSession, LocalizationStatus, PlaystyleStat,
  SimulatorScenario, TelemetrySnapshot, WebsiteImportSummary,
  WOLFSC_SITE_URL, emptySnapshot,
} from '../shared/types';
import { Simulator } from '../shared/simulator';
import { AlertEngine } from './engine/alertEngine';
import { VitalsEstimator } from './engine/vitalsEstimator';
import { SessionFileStore, SessionRecorder, cleanSimulatedSessions, sessionsToCsv, sessionsToJson } from './recorder/sessionStore';
import { GameLogWatcher, detectGameLogPath } from './telemetry/gameLogWatcher';
import { GrpcStatus, GrpcTelemetryClient } from './telemetry/grpcClient';
import { SettingsStore } from './settingsStore';
import { ShipDataStore } from './shipDataStore';
import { findShip } from '../shared/shipData';
import {
  MetricTrend, computeBraking, fuelMinutesRemaining, hullDamagePerMin,
  shieldRegenEtaSec, touchdownSec,
} from './engine/shipEstimator';
import { WindowHandles, createWindows, registerShortcuts } from './windows';
import { cancelSystemTts, speakSystemTts } from './systemTts';
import { resolveCustomAudioFile } from './customAudio';
import { buildWizardReport, probeTcp, validateProto } from './telemetry/connectionWizard';
import { isGameRunning, writeDisplayInfoToUserCfg } from './userCfg';
import { GreetingGate } from './greeting';
import { BridgeServer, generateBridgeToken, sanitizeWebsiteImport } from './bridge';
import { loadLocalization } from './localization';
import { debugSummary, formatDebugLog, DebugLogInput } from './debugLog';
import { APP_VERSION } from '../shared/version';
import { computeContractStats, isSimulatorEvent, topContractStat } from '../shared/contractStats';
import { groupPlaystyles, topPlaystyle } from '../shared/playstyle';
import { BlackBoxRecorder, sampleFromSnapshot } from './blackbox';
import { findBlueprintReminder } from '../shared/blueprintReminder';
import { KeyBindingsStore } from './keyBindings';
import { KeySendGate, sendCockpitKey, validateCockpitPress } from './keySender';
import { KeySendResult, isCockpitButtonId } from '../shared/keyBindings';
import { UpdaterService } from './updater';

// 主程序 State Hub：Telemetry（gRPC 唯讀 / Simulator 降級）+ Game.log →
// 警報引擎 + 紀錄器 → IPC 推送雙 renderer。預設唯讀；座艙一按一鍵為
// opt-in 例外（使用者接受風險後開啟），仍禁 TriggerAction/序列/自動觸發。

let windows: WindowHandles | null = null;
let settingsStore: SettingsStore;
let recorder = new SessionRecorder();
let fileStore: SessionFileStore;
let history: FlightSession[] = [];
const simulator = new Simulator();
const alertEngine = new AlertEngine();
const vitals = new VitalsEstimator();
const shipTrend = new MetricTrend();
let shipDataStore: ShipDataStore;
let detectedShipName: string | null = null;
let logShard: { shardId: string | null; shardName: string | null } = { shardId: null, shardName: null };
let grpc: GrpcTelemetryClient;
let gameLog: GameLogWatcher;

let latestGrpc: TelemetrySnapshot | null = null;
let grpcStatus: GrpcStatus = { state: 'disabled', message: '尚未啟動' };
let gameLogPath = '';
let gameLogWatching = false;
let recentAlerts: AlertEvent[] = [];
let pendingNewAlerts: AlertEvent[] = [];
let lastBroadcastAt = 0;
let flushTimer: NodeJS.Timeout | null = null;
let tickTimer: NodeJS.Timeout | null = null;
let wasGrpcConnected = false;
const greetingGate = new GreetingGate();
let localizationStatus: LocalizationStatus = {
  state: 'not-found', lang: null, mappedContracts: 0,
  message: '語言包尚未載入',
};
let blueprintReminder: BlueprintReminder | null = null;
let topStatsCache: {
  key: string; contract: ContractStat | null; playstyle: PlaystyleStat | null;
} = { key: '', contract: null, playstyle: null };
let blackbox: BlackBoxRecorder | null = null;
let bridgeServer: BridgeServer | null = null;
let websiteImport: WebsiteImportSummary | null = null;
const keyBindingsStore = new KeyBindingsStore();
const keySendGate = new KeySendGate();
let lastKeySend: KeySendResult | null = null;
let updater: UpdaterService | null = null;

const userData = () => app.getPath('userData');
const customAudioDir = () => path.join(userData(), 'custom-audio');

function connectionStatus(): ConnectionStatus {
  return {
    grpcState: grpcStatus.state,
    grpcMessage: grpcStatus.message,
    gameLogState: gameLogWatching ? 'watching' : 'not-found',
    gameLogPath,
    gameLogMessage: gameLogWatching
      ? `監看中：${gameLogPath}`
      : '找不到 Game.log（可在設定頁手動指定；不影響 Simulator）',
    customAudioDir: customAudioDir(),
    userDataDir: userData(),
  };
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

function websiteImportPath(): string {
  return path.join(userData(), 'website-import.json');
}

function loadWebsiteImport(): void {
  try {
    const raw = JSON.parse(fs.readFileSync(websiteImportPath(), 'utf8')) as unknown;
    websiteImport = sanitizeWebsiteImport(raw, Date.now());
    if (websiteImport && raw && typeof raw === 'object') {
      const t = (raw as Record<string, unknown>).updatedAt;
      if (typeof t === 'number' && Number.isFinite(t)) websiteImport.updatedAt = t;
    }
  } catch { websiteImport = null; }
}

function saveWebsiteImport(summary: WebsiteImportSummary): void {
  websiteImport = summary;
  try {
    fs.mkdirSync(userData(), { recursive: true });
    const tmp = `${websiteImportPath()}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(summary, null, 2), 'utf8');
    fs.renameSync(tmp, websiteImportPath());
  } catch { /* 保存失敗不影響即時顯示 */ }
  broadcast(true);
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
        snapshot: () => lastSnapshot ?? emptySnapshot(),
        currentSession: () => recorder.current,
        history: () => history,
        websiteImport: () => websiteImport,
        onImport: (summary) => saveWebsiteImport(summary),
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

function currentSnapshot(now: number): TelemetrySnapshot {
  // gRPC 有新鮮資料（3 秒內）優先；否則 Simulator（若啟用）；否則空快照，不假裝連線。
  if (latestGrpc && now - latestGrpc.timestamp < 3000) return latestGrpc;
  const scenario = settingsStore.settings.simulatorScenario;
  if (scenario) {
    if (simulator.scenario !== scenario) simulator.setScenario(scenario);
    return simulator.tick(now);
  }
  const empty = emptySnapshot(now);
  return empty;
}

/** 最高實測時薪合約 + 最高玩法時薪一行摘要（快取：事件總數/最後事件不變不重算）。 */
function currentTopStats(): { contract: ContractStat | null; playstyle: PlaystyleStat | null } {
  const all = recorder.current ? [recorder.current, ...history] : history;
  const lastEvent = recorder.current?.events[recorder.current.events.length - 1];
  const key = `${all.length}:${all.reduce((s, x) => s + x.events.length, 0)}:${lastEvent?.id ?? ''}:${recorder.current?.netAuec ?? ''}`;
  if (topStatsCache.key !== key) {
    const stats = computeContractStats(all);
    topStatsCache = {
      key,
      contract: topContractStat(stats),
      playstyle: topPlaystyle(groupPlaystyles(stats.contracts)),
    };
  }
  return topStatsCache;
}

function buildState(newAlerts: AlertEvent[]): AppState {
  const now = Date.now();
  return {
    snapshot: lastSnapshot ?? emptySnapshot(now),
    settings: settingsStore.settings,
    connection: connectionStatus(),
    shipData: shipDataStore.status(),
    recentAlerts: recentAlerts.slice(-30),
    newAlerts,
    currentSession: recorder.current,
    sessions: history,
    activeRun: recorder.activeRun,
    bridge: bridgeStatus(),
    websiteImport,
    localization: localizationStatus,
    topContract: currentTopStats().contract,
    topPlaystyle: currentTopStats().playstyle,
    blackboxSummary: {
      count: blackbox?.count ?? 0,
      latest: blackbox?.latestSummary() ?? null,
    },
    blueprintReminder,
    keyBindings: keyBindingsStore.state,
    lastKeySend,
    updater: updater?.currentStatus ?? {
      state: 'idle', currentVersion: APP_VERSION, latestVersion: null, notes: '',
      dependenciesChanged: false, message: '尚未檢查更新', lastCheckedAt: null, backupVersion: null,
    },
    readonlyMode: !settingsStore.settings.keySendEnabled,
  };
}

let lastSnapshot: TelemetrySnapshot | null = null;

function broadcast(force = false): void {
  const now = Date.now();
  if (!force && now - lastBroadcastAt < 200) return; // UI 推送上限 5Hz
  lastBroadcastAt = now;
  const state = buildState(pendingNewAlerts);
  pendingNewAlerts = [];
  for (const win of [windows?.mfd, windows?.overlay]) {
    if (win && !win.isDestroyed()) win.webContents.send('state:update', state);
  }
}

function pushAlert(alert: AlertEvent): void {
  recentAlerts.push(alert);
  if (recentAlerts.length > 100) recentAlerts = recentAlerts.slice(-100);
  pendingNewAlerts.push(alert);
  recorder.addEvent({
    id: alert.id, timestamp: alert.timestamp, type: 'ALERT',
    title: `${alert.level} ${alert.titleZh}`, detail: alert.detail,
  });
  // 黑盒子：警報事件記入（模擬/測試警報排除）；CRITICAL 且實機來源才觸發擷取。
  if (blackbox && lastSnapshot?.source !== 'simulator' && !alert.id.startsWith('test-')) {
    blackbox.recordEvent({
      t: alert.timestamp, kind: 'alert', level: alert.level,
      title: `${alert.level} ${alert.titleZh}`, detail: alert.detail || null,
    });
    if (alert.level === 'CRITICAL' && lastSnapshot?.source === 'grpc') {
      blackbox.trigger('CRITICAL', alert.titleZh, alert.timestamp);
    }
  }
}

function addActivity(event: ActivityEvent): void {
  recorder.addEvent(event);
  // 黑盒子：活動事件記入（模擬事件排除）；死亡/載具摧毀觸發擷取。
  if (blackbox && !isSimulatorEvent(event)) {
    blackbox.recordEvent({
      t: event.timestamp, kind: 'activity', level: null,
      title: event.title, detail: event.detail ?? null,
    });
    if (event.type === 'DEATH' || event.type === 'VEHICLE_DESTROY') {
      blackbox.trigger(event.type, event.title, event.timestamp);
    }
  }
  // 藍圖掉落提醒：接取合約時查 web 回傳對照，未取得藍圖才提醒一行＋語音。
  if (event.type === 'MISSION_ACCEPTED' && event.missionName) {
    const reminder = findBlueprintReminder(
      websiteImport?.contractBlueprintDrops, event.missionName, event.timestamp);
    if (reminder) {
      blueprintReminder = reminder;
      pushAlert({
        id: `bp-${event.timestamp}`, key: 'blueprint_drop_reminder', level: 'INFO',
        titleEn: 'BLUEPRINT DROP', titleZh: '藍圖掉落提醒',
        detail: `${reminder.contract} 可掉未取得藍圖 ${reminder.missingCount} 張：${reminder.missingNames.join('、')}`,
        value: reminder.missingCount, timestamp: event.timestamp,
      });
    }
  }
  broadcast(true);
}

function tick(): void {
  const now = Date.now();
  const snap = currentSnapshot(now);
  vitals.add('oxygen', now, snap.character.oxygenPercent);
  vitals.add('hydration', now, snap.character.hydrationPercent);
  vitals.add('nutrition', now, snap.character.nutritionPercent);
  if (!snap.shipName && detectedShipName && snap.inShip) snap.shipName = detectedShipName;
  if (!snap.shardId && logShard.shardId) snap.shardId = logShard.shardId;
  if (!snap.shardName && logShard.shardName) snap.shardName = logShard.shardName;
  if (!snap.shardSource && (snap.shardId || snap.shardName)) snap.shardSource = 'gamelog';
  const minShield = snap.ship.shields.length ? Math.min(...snap.ship.shields) : null;
  shipTrend.add('h2', now, snap.ship.h2FuelPercent);
  shipTrend.add('shieldMin', now, minShield);
  shipTrend.add('hull', now, snap.ship.hullPercent);
  const overrideName = settingsStore.settings.shipOverrideName.trim();
  const overrideShip = overrideName ? findShip(shipDataStore.dataset, overrideName) : null;
  const detectedShip = overrideShip ?? findShip(shipDataStore.dataset, snap.shipName);
  const braking = computeBraking({
    radarAltitudeM: snap.ship.radarAltitudeM,
    verticalSpeedMps: snap.ship.verticalSpeedMps,
    speedMps: snap.ship.speedMps,
    gravityG: snap.environment.gravityG,
    ship: detectedShip,
  });
  snap.estimates = {
    oxygenMinutes: vitals.estimateMinutes('oxygen'),
    hydrationMinutes: vitals.estimateMinutes('hydration'),
    nutritionMinutes: vitals.estimateMinutes('nutrition'),
    fuelMinutes: fuelMinutesRemaining(snap.ship.h2FuelPercent, shipTrend.slope('h2')),
    shieldRegenEtaSec: shieldRegenEtaSec(minShield, shipTrend.slope('shieldMin')),
    hullDamagePerMin: hullDamagePerMin(shipTrend.slope('hull')),
    touchdownSec: touchdownSec(snap.ship.radarAltitudeM, snap.ship.verticalSpeedMps),
    brakingMarginSec: braking.marginSec,
    brakingRequiredAltitudeM: braking.requiredAltitudeM !== null && Number.isFinite(braking.requiredAltitudeM)
      ? braking.requiredAltitudeM : null,
    horizontalBrakingDistM: braking.horizontalBrakingDistM,
    brakingShipName: detectedShip?.name ?? null,
    brakingShipSource: overrideShip ? 'override' : detectedShip ? 'dataset' : 'default',
    brakingVerticalIsProxy: braking.verticalIsProxy,
  };
  lastSnapshot = snap;
  // 黑盒子只收實機 gRPC 樣本（模擬絕不入）；poll 讓到期擷取無新樣本也寫檔。
  if (blackbox) {
    if (snap.source === 'grpc') blackbox.addSample(sampleFromSnapshot(snap));
    blackbox.poll(now);
  }
  // 模擬快照不寫入紀錄器：避免模擬 aUEC/船名/極速混入實測 session 與橋接資料。
  if (snap.source !== 'simulator') recorder.update(snap);
  const alerts = alertEngine.evaluate(snap, settingsStore.settings, now);
  for (const a of alerts) pushAlert(a);
  if (greetingGate.poll(now)) {
    pushAlert({
      id: `conn-${now}`, key: 'telemetry_connected', level: 'INFO',
      titleEn: 'WELCOME BACK', titleZh: 'Telemetry 已連線',
      detail: grpcStatus.message, value: null, timestamp: now,
    });
    broadcast(true);
    return;
  }
  broadcast(alerts.length > 0);
}

function startConnections(): void {
  const s = settingsStore.settings;
  grpc.start(s.grpcHost, s.grpcPort, s.protoPath);
  gameLogPath = detectGameLogPath(s.gameLogPath);
  keyBindingsStore.load(gameLogPath, true); // connections restart 後重讀綁定
  // 語言包唯讀載入：翻譯合約名正規化為英文 canonical；找不到降級原文。
  const loaded = loadLocalization(gameLogPath);
  localizationStatus = loaded.status;
  gameLog.setLocalization(loaded.index);
  gameLogWatching = gameLog.start(gameLogPath);
}

function scheduleFlush(): void {
  if (flushTimer) clearInterval(flushTimer);
  const sec = Math.max(5, settingsStore.settings.autoFlushSeconds || 30);
  flushTimer = setInterval(() => {
    fileStore.flushCurrent(recorder.current); // 30K/當機防遺失 auto-flush
  }, sec * 1000);
}

function syntheticCritical(): void {
  pushAlert({
    id: `test-${Date.now()}`, key: 'pull_up', level: 'CRITICAL',
    titleEn: 'PULL UP (TEST)', titleZh: 'GPWS 拉起（測試）',
    detail: '主螢幕疊加層測試警報', value: null, timestamp: Date.now(),
  });
  broadcast(true);
}

function registerIpc(): void {
  ipcMain.handle('renderer:ready', () => { greetingGate.onRendererReady(); });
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
      simulator.setScenario(partial.simulatorScenario);
      alertEngine.reset();
      vitals.reset();
      shipTrend.reset();
    }
    if (partial.autoFlushSeconds !== undefined) scheduleFlush();
    keyBindingsStore.load(gameLogPath, true); // settings 變更後重讀 actionmaps 綁定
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
    settingsStore.update({ simulatorScenario: scenario });
    if (scenario) simulator.setScenario(scenario);
    alertEngine.reset();
    vitals.reset();
    shipTrend.reset();
    broadcast(true);
  });

  ipcMain.handle('simulator:event', (_e, kind: string) => {
    const now = Date.now();
    if (kind === 'auec-gain') simulator.adjustWallet(45000);
    else if (kind === 'auec-spend') simulator.adjustWallet(-12000);
    else if (kind === 'mission-complete') addActivity({
      id: `sim-${now}`, timestamp: now, type: 'MISSION_COMPLETED',
      title: '任務完成：模擬合約（SIM）', missionName: '模擬合約（SIM）', missionId: 'sim-mission',
    });
    else if (kind === 'kill') addActivity({ id: `sim-${now}`, timestamp: now, type: 'KILL', title: '擊殺事件（模擬 Game.log）', detail: 'SIM' });
    else if (kind === 'vehicle-destroy') addActivity({ id: `sim-${now}`, timestamp: now, type: 'VEHICLE_DESTROY', title: '載具軟死（模擬 Game.log）', detail: 'SIM' });
    tick();
    broadcast(true);
  });

  // 座艙一按一鍵（opt-in）：白名單四按鈕、非 Simulator、同時一鍵、
  // 500ms cooldown、無 queue/序列/自動觸發。main 全面驗證，不信任 renderer。
  ipcMain.handle('cockpit:press', async (_e, button: unknown) => {
    const mode = settingsStore.settings.keySendMode;
    keyBindingsStore.load(gameLogPath); // mtime 快取；綁定變更即時反映
    const binding = isCockpitButtonId(button)
      ? keyBindingsStore.state.buttons[button] : null;
    const gate = validateCockpitPress({
      button,
      enabled: settingsStore.settings.keySendEnabled,
      source: lastSnapshot?.source ?? null,
      binding,
      busy: keySendGate.busy,
      lastStartedAt: keySendGate.lastStartedAt,
      now: Date.now(),
    });
    if (!gate.ok) {
      lastKeySend = { ok: false, message: gate.message, mode, button: gate.button, at: Date.now() };
      broadcast(true);
      return lastKeySend;
    }
    if (!keySendGate.tryAcquire(Date.now())) {
      lastKeySend = {
        ok: false, mode, button: gate.button, at: Date.now(),
        message: '上一鍵送出中或冷卻中，不排隊（無序列）',
      };
      broadcast(true);
      return lastKeySend;
    }
    try {
      lastKeySend = await sendCockpitKey(gate.button, binding!, mode);
    } finally {
      keySendGate.release();
    }
    broadcast(true);
    return lastKeySend;
  });

  ipcMain.handle('recorder:startRun', (_e, name: string) => {
    recorder.startRun(typeof name === 'string' ? name : '', Date.now());
    broadcast(true);
  });
  ipcMain.handle('recorder:endRun', () => {
    recorder.endRun(Date.now());
    fileStore.flushCurrent(recorder.current);
    broadcast(true);
  });
  ipcMain.handle('recorder:export', (_e, format: 'json' | 'csv') => {
    const all = recorder.current ? [recorder.current, ...history] : history;
    const dir = path.join(userData(), 'exports');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `wolf-telemetry-${new Date().toISOString().replace(/[:.]/g, '-')}.${format}`);
    fs.writeFileSync(file, format === 'csv' ? sessionsToCsv(all) : sessionsToJson(all), 'utf8');
    return file;
  });
  ipcMain.handle('recorder:updateEventLabel', (_e, sessionId: string, eventId: string, label: string) => {
    const clean = String(label ?? '').slice(0, 120);
    let ok = false;
    if (recorder.current && recorder.current.id === sessionId) {
      ok = recorder.updateEventLabel(eventId, clean);
      if (ok) fileStore.flushCurrent(recorder.current);
    } else {
      const sess = history.find((x) => x.id === sessionId);
      const ev = sess?.events.find((e) => e.id === eventId);
      if (ev) {
        ev.label = clean.trim() || '未分類';
        ev.labelEdited = true;
        ok = true;
        fileStore.saveHistory(history);
      }
    }
    broadcast(true);
    return ok;
  });
  ipcMain.handle('recorder:delete', (_e, id: string) => {
    history = history.filter((s) => s.id !== id);
    fileStore.saveHistory(history);
    broadcast(true);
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
  loadWebsiteImport();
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
    saveWebsiteImport(clean);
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
    grpc: grpcStatus,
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
    return writeDisplayInfoToUserCfg(detected || gameLogPath);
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
      grpcState: grpcStatus.state, grpcMessage: grpcStatus.message,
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
  // 歷史模擬資料清理（備份原檔後移除模擬 sessions/事件）。
  const cleaned = fileStore.cleanSimulatedHistory();
  history = cleaned.sessions;
  if (cleaned.removedSessions || cleaned.removedEvents) {
    console.warn(`[recorder] removed simulated history: ${cleaned.removedSessions} sessions, ${cleaned.removedEvents} events (backup: ${cleaned.backupPath ?? 'none'})`);
  }
  const unfinishedRaw = fileStore.loadUnfinished();
  const unfinished = unfinishedRaw
    ? cleanSimulatedSessions([unfinishedRaw]).sessions[0] ?? null : null;
  if (unfinished) {
    recorder.restore(unfinished); // 啟動恢復未正常結束的 session（30K/當機防遺失）
  } else {
    recorder.start(Date.now());
  }
  fs.mkdirSync(customAudioDir(), { recursive: true });
  loadWebsiteImport();
  // 黑盒子：載入既有紀錄清單（userData/blackbox/，上限 50 筆）。
  blackbox = new BlackBoxRecorder(path.join(userData(), 'blackbox'));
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
    (snap) => { latestGrpc = snap; },
    (status) => {
      grpcStatus = status;
      greetingGate.onGrpcState(status.state); // 問候由 tick 排程送出（等 renderer 就緒+2 秒）
      if (status.state === 'connected' && !wasGrpcConnected) {
        wasGrpcConnected = true;
        if (settingsStore.settings.autoWakeOnTelemetry && windows && !windows.mfd.isVisible()) {
          windows.mfd.show();
        }
      }
      if (status.state !== 'connected') wasGrpcConnected = false;
      broadcast(true);
    },
  );
  gameLog = new GameLogWatcher((event) => addActivity(event), (name) => { detectedShipName = name; },
    (shard) => { logShard = { shardId: shard.shardId ?? logShard.shardId, shardName: shard.shardName ?? logShard.shardName }; });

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
  tickTimer = setInterval(tick, 250);
  tick();
  broadcast(true);
  // 啟動語音 cue（renderer 依逐條開關決定是否播報）
  pushAlert({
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
  blackbox?.finalizeNow(); // 擷取中直接寫檔，不等 60 秒到期
  const done = recorder.finish(Date.now());
  if (done) {
    history = [done, ...history].slice(0, 200);
    fileStore.saveHistory(history);
    fileStore.clearCurrent();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
