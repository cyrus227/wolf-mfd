import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  ActivityEvent, AlertEvent, AppState, BlueprintReminder, BridgeStatus,
  ConnectionStatus, ContractStat, FlightSession, LocalizationStatus,
  PlaystyleStat, RunSegment, SimulatorScenario, TelemetrySnapshot,
  UpdateStatus, WebsiteImportSummary, emptySnapshot,
} from '../shared/types';
import { Simulator } from '../shared/simulator';
import { AlertEngine } from './engine/alertEngine';
import { VitalsEstimator } from './engine/vitalsEstimator';
import {
  SessionFileStore, SessionRecorder, cleanSimulatedSessions,
} from './recorder/sessionStore';
import type { GrpcStatus } from './telemetry/grpcClient';
import type { SettingsStore } from './settingsStore';
import type { ShipDataStore } from './shipDataStore';
import { findShip } from '../shared/shipData';
import {
  MetricTrend, computeBraking, fuelMinutesRemaining, hullDamagePerMin,
  shieldRegenEtaSec, touchdownSec,
} from './engine/shipEstimator';
import { GreetingGate } from './greeting';
import { sanitizeWebsiteImport } from './bridge';
import { APP_VERSION } from '../shared/version';
import { computeContractStats, isSimulatorEvent, topContractStat } from '../shared/contractStats';
import { groupPlaystyles, topPlaystyle } from '../shared/playstyle';
import { BlackBoxRecorder, sampleFromSnapshot } from './blackbox';
import { findBlueprintReminder } from '../shared/blueprintReminder';
import type { KeyBindingsStore } from './keyBindings';
import { KeySendGate, sendCockpitKey, validateCockpitPress } from './keySender';
import {
  CockpitButtonId, CockpitKeyBinding, KeySendMode, KeySendResult, isCockpitButtonId,
} from '../shared/keyBindings';

// Electron-free 核心 runtime：Telemetry（gRPC 唯讀 / Simulator 降級）+
// Game.log 事件 → 警報引擎 + 紀錄器 + AppState 組裝。index.ts 只負責
// Electron 視窗 / IPC / 外部服務接線，經 adapter 回呼 broadcast 與喚醒視窗。
// 預設唯讀；座艙一按一鍵為 opt-in 例外（使用者接受風險後開啟），
// 仍禁 TriggerAction / 序列 / 自動觸發 / queue。

export type SendKeyFn = (
  button: CockpitButtonId,
  binding: CockpitKeyBinding,
  mode: KeySendMode,
) => Promise<KeySendResult>;

export interface WolfRuntimeOptions {
  userDataDir: string;
  /** 預設 userDataDir/custom-audio。 */
  customAudioDir?: string;
  settingsStore: SettingsStore;
  shipDataStore: ShipDataStore;
  fileStore: SessionFileStore;
  blackbox?: BlackBoxRecorder | null;
  keyBindingsStore: KeyBindingsStore;
  /** 送鍵 adapter；預設 sendCockpitKey（Windows PowerShell）。 */
  sendKey?: SendKeyFn;
  getBridgeStatus?: () => BridgeStatus;
  getUpdaterStatus?: () => UpdateStatus;
  /** 狀態變更通知（index.ts 推送 renderer；force = 略過節流）。 */
  onBroadcast?: (force: boolean) => void;
  /** gRPC 首次連上（index.ts 依設定喚醒視窗）。 */
  onGrpcFirstConnect?: () => void;
}

export interface TopStats {
  contract: ContractStat | null;
  playstyle: PlaystyleStat | null;
}

export interface InitHistoryResult {
  removedSessions: number;
  removedEvents: number;
  backupPath: string | null;
}

export class WolfRuntime {
  private readonly userDataDir: string;
  private readonly customAudioDirPath: string;
  private readonly settingsStore: SettingsStore;
  private readonly shipDataStore: ShipDataStore;
  private readonly fileStore: SessionFileStore;
  private readonly blackbox: BlackBoxRecorder | null;
  private readonly keyBindingsStore: KeyBindingsStore;
  private readonly sendKey: SendKeyFn;
  private readonly getBridgeStatusFn?: () => BridgeStatus;
  private readonly getUpdaterStatusFn?: () => UpdateStatus;
  private readonly onBroadcast?: (force: boolean) => void;
  private readonly onGrpcFirstConnect?: () => void;

  private readonly recorder = new SessionRecorder();
  private historyState: FlightSession[] = [];
  private readonly simulator = new Simulator();
  private readonly alertEngine = new AlertEngine();
  private readonly vitals = new VitalsEstimator();
  private readonly shipTrend = new MetricTrend();
  private detectedShipName: string | null = null;
  private logShard: { shardId: string | null; shardName: string | null } = { shardId: null, shardName: null };
  private latestGrpc: TelemetrySnapshot | null = null;
  private grpcStatusState: GrpcStatus = { state: 'disabled', message: '尚未啟動' };
  private gameLogPathState = '';
  private gameLogWatchingState = false;
  private recentAlerts: AlertEvent[] = [];
  private pendingNewAlerts: AlertEvent[] = [];
  private wasGrpcConnected = false;
  private readonly greetingGate = new GreetingGate();
  private localizationStatus: LocalizationStatus = {
    state: 'not-found', lang: null, mappedContracts: 0,
    message: '語言包尚未載入',
  };
  private blueprintReminderState: BlueprintReminder | null = null;
  private topStatsCache: {
    key: string; contract: ContractStat | null; playstyle: PlaystyleStat | null;
  } = { key: '', contract: null, playstyle: null };
  private websiteImportState: WebsiteImportSummary | null = null;
  private readonly keySendGate = new KeySendGate();
  private lastKeySendState: KeySendResult | null = null;
  private lastSnapshotState: TelemetrySnapshot | null = null;

  constructor(options: WolfRuntimeOptions) {
    this.userDataDir = options.userDataDir;
    this.customAudioDirPath = options.customAudioDir
      ?? path.join(options.userDataDir, 'custom-audio');
    this.settingsStore = options.settingsStore;
    this.shipDataStore = options.shipDataStore;
    this.fileStore = options.fileStore;
    this.blackbox = options.blackbox ?? null;
    this.keyBindingsStore = options.keyBindingsStore;
    this.sendKey = options.sendKey ?? sendCockpitKey;
    this.getBridgeStatusFn = options.getBridgeStatus;
    this.getUpdaterStatusFn = options.getUpdaterStatus;
    this.onBroadcast = options.onBroadcast;
    this.onGrpcFirstConnect = options.onGrpcFirstConnect;
  }

  get lastSnapshot(): TelemetrySnapshot | null { return this.lastSnapshotState; }
  get currentSession(): FlightSession | null { return this.recorder.current; }
  get activeRun(): RunSegment | null { return this.recorder.activeRun; }
  get history(): FlightSession[] { return this.historyState; }
  get websiteImport(): WebsiteImportSummary | null { return this.websiteImportState; }
  get grpcStatus(): GrpcStatus { return this.grpcStatusState; }
  get gameLogPath(): string { return this.gameLogPathState; }
  get gameLogWatching(): boolean { return this.gameLogWatchingState; }
  get lastKeySend(): KeySendResult | null { return this.lastKeySendState; }
  get blueprintReminder(): BlueprintReminder | null { return this.blueprintReminderState; }

  private broadcast(force = false): void {
    this.onBroadcast?.(force);
  }

  /**
   * 啟動載入歷史（清理模擬資料，備份原檔）並恢復未正常結束的 session
   * （30K/當機防遺失）；無未結束 session 則開新 session。
   */
  initHistoryAndSession(now = Date.now()): InitHistoryResult {
    const cleaned = this.fileStore.cleanSimulatedHistory();
    this.historyState = cleaned.sessions;
    const unfinishedRaw = this.fileStore.loadUnfinished();
    const unfinished = unfinishedRaw
      ? cleanSimulatedSessions([unfinishedRaw]).sessions[0] ?? null : null;
    if (unfinished) {
      this.recorder.restore(unfinished);
    } else {
      this.recorder.start(now);
    }
    return {
      removedSessions: cleaned.removedSessions,
      removedEvents: cleaned.removedEvents,
      backupPath: cleaned.backupPath,
    };
  }

  /** 程式結束：黑盒子擷取中直接寫檔，session 結算入歷史並清未結束檔。 */
  finishOnQuit(now = Date.now()): FlightSession | null {
    this.blackbox?.finalizeNow(now);
    const done = this.recorder.finish(now);
    if (done) {
      this.historyState = [done, ...this.historyState].slice(0, 200);
      this.fileStore.saveHistory(this.historyState);
      this.fileStore.clearCurrent();
    }
    return done;
  }

  onGrpcSnapshot(snap: TelemetrySnapshot): void {
    this.latestGrpc = snap;
  }

  onGrpcStatus(status: GrpcStatus, now = Date.now()): void {
    this.grpcStatusState = status;
    this.greetingGate.onGrpcState(status.state, now); // 問候由 tick 排程送出（等 renderer 就緒+2 秒）
    if (status.state === 'connected' && !this.wasGrpcConnected) {
      this.wasGrpcConnected = true;
      this.onGrpcFirstConnect?.();
    }
    if (status.state !== 'connected') this.wasGrpcConnected = false;
    this.broadcast(true);
  }

  onRendererReady(): void {
    this.greetingGate.onRendererReady();
  }

  onDetectedShipName(name: string | null): void {
    this.detectedShipName = name;
  }

  onLogShard(shard: { shardId: string | null; shardName: string | null }): void {
    this.logShard = {
      shardId: shard.shardId ?? this.logShard.shardId,
      shardName: shard.shardName ?? this.logShard.shardName,
    };
  }

  setGameLogState(
    logPath: string,
    watching: boolean,
    locStatus?: LocalizationStatus,
  ): void {
    this.gameLogPathState = logPath;
    this.gameLogWatchingState = watching;
    if (locStatus) this.localizationStatus = locStatus;
  }

  connectionStatus(): ConnectionStatus {
    return {
      grpcState: this.grpcStatusState.state,
      grpcMessage: this.grpcStatusState.message,
      gameLogState: this.gameLogWatchingState ? 'watching' : 'not-found',
      gameLogPath: this.gameLogPathState,
      gameLogMessage: this.gameLogWatchingState
        ? `監看中：${this.gameLogPathState}`
        : '找不到 Game.log（可在設定頁手動指定；不影響 Simulator）',
      customAudioDir: this.customAudioDirPath,
      userDataDir: this.userDataDir,
    };
  }

  private bridgeStatus(): BridgeStatus {
    if (this.getBridgeStatusFn) return this.getBridgeStatusFn();
    const s = this.settingsStore.settings;
    return {
      enabled: s.bridgeEnabled === true,
      running: false,
      port: s.bridgePort,
      apiBase: `http://127.0.0.1:${s.bridgePort}`,
      lastRequestAt: null,
      lastImportAt: null,
      message: s.bridgeEnabled
        ? '橋接啟動中…'
        : '橋接關閉（網站分頁開啟；預設關）',
    };
  }

  private updaterStatus(): UpdateStatus {
    if (this.getUpdaterStatusFn) return this.getUpdaterStatusFn();
    return {
      state: 'idle', currentVersion: APP_VERSION, latestVersion: null, notes: '',
      dependenciesChanged: false, message: '尚未檢查更新', lastCheckedAt: null, backupVersion: null,
    };
  }

  private websiteImportPath(): string {
    return path.join(this.userDataDir, 'website-import.json');
  }

  loadWebsiteImport(): WebsiteImportSummary | null {
    try {
      const raw = JSON.parse(fs.readFileSync(this.websiteImportPath(), 'utf8')) as unknown;
      this.websiteImportState = sanitizeWebsiteImport(raw, Date.now());
      if (this.websiteImportState && raw && typeof raw === 'object') {
        const t = (raw as Record<string, unknown>).updatedAt;
        if (typeof t === 'number' && Number.isFinite(t)) this.websiteImportState.updatedAt = t;
      }
    } catch { this.websiteImportState = null; }
    return this.websiteImportState;
  }

  /** 保存網站回傳摘要（呼叫端先淨化）並推送狀態。 */
  setWebsiteImport(summary: WebsiteImportSummary): void {
    this.websiteImportState = summary;
    try {
      fs.mkdirSync(this.userDataDir, { recursive: true });
      const tmp = `${this.websiteImportPath()}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(summary, null, 2), 'utf8');
      fs.renameSync(tmp, this.websiteImportPath());
    } catch { /* 保存失敗不影響即時顯示 */ }
    this.broadcast(true);
  }

  private currentSnapshot(now: number): TelemetrySnapshot {
    // gRPC 有新鮮資料（3 秒內）優先；否則 Simulator（若啟用）；否則空快照，不假裝連線。
    if (this.latestGrpc && now - this.latestGrpc.timestamp < 3000) return this.latestGrpc;
    const scenario = this.settingsStore.settings.simulatorScenario;
    if (scenario) {
      if (this.simulator.scenario !== scenario) this.simulator.setScenario(scenario);
      return this.simulator.tick(now);
    }
    const empty = emptySnapshot(now);
    return empty;
  }

  /** 最高實測時薪合約 + 最高玩法時薪一行摘要（快取：事件總數/最後事件不變不重算）。 */
  getTopStats(): TopStats {
    const all = this.recorder.current ? [this.recorder.current, ...this.historyState] : this.historyState;
    const lastEvent = this.recorder.current?.events[this.recorder.current.events.length - 1];
    const key = `${all.length}:${all.reduce((s, x) => s + x.events.length, 0)}:${lastEvent?.id ?? ''}:${this.recorder.current?.netAuec ?? ''}`;
    if (this.topStatsCache.key !== key) {
      const stats = computeContractStats(all);
      this.topStatsCache = {
        key,
        contract: topContractStat(stats),
        playstyle: topPlaystyle(groupPlaystyles(stats.contracts)),
      };
    }
    return { contract: this.topStatsCache.contract, playstyle: this.topStatsCache.playstyle };
  }

  buildState(newAlerts: AlertEvent[] = [], now = Date.now()): AppState {
    const topStats = this.getTopStats();
    return {
      snapshot: this.lastSnapshotState ?? emptySnapshot(now),
      settings: this.settingsStore.settings,
      connection: this.connectionStatus(),
      shipData: this.shipDataStore.status(),
      recentAlerts: this.recentAlerts.slice(-30),
      newAlerts,
      currentSession: this.recorder.current,
      sessions: this.historyState,
      activeRun: this.recorder.activeRun,
      bridge: this.bridgeStatus(),
      websiteImport: this.websiteImportState,
      localization: this.localizationStatus,
      topContract: topStats.contract,
      topPlaystyle: topStats.playstyle,
      blackboxSummary: {
        count: this.blackbox?.count ?? 0,
        latest: this.blackbox?.latestSummary() ?? null,
      },
      blueprintReminder: this.blueprintReminderState,
      keyBindings: this.keyBindingsStore.state,
      lastKeySend: this.lastKeySendState,
      updater: this.updaterStatus(),
      readonlyMode: !this.settingsStore.settings.keySendEnabled,
    };
  }

  drainPendingAlerts(): AlertEvent[] {
    const drained = this.pendingNewAlerts;
    this.pendingNewAlerts = [];
    return drained;
  }

  pushAlert(alert: AlertEvent): void {
    this.recentAlerts.push(alert);
    if (this.recentAlerts.length > 100) this.recentAlerts = this.recentAlerts.slice(-100);
    this.pendingNewAlerts.push(alert);
    this.recorder.addEvent({
      id: alert.id, timestamp: alert.timestamp, type: 'ALERT',
      title: `${alert.level} ${alert.titleZh}`, detail: alert.detail,
    });
    // 黑盒子：警報事件記入（模擬/測試警報排除）；CRITICAL 且實機來源才觸發擷取。
    if (this.blackbox && this.lastSnapshotState?.source !== 'simulator' && !alert.id.startsWith('test-')) {
      this.blackbox.recordEvent({
        t: alert.timestamp, kind: 'alert', level: alert.level,
        title: `${alert.level} ${alert.titleZh}`, detail: alert.detail || null,
      });
      if (alert.level === 'CRITICAL' && this.lastSnapshotState?.source === 'grpc') {
        this.blackbox.trigger('CRITICAL', alert.titleZh, alert.timestamp);
      }
    }
  }

  onActivity(event: ActivityEvent): void {
    this.recorder.addEvent(event);
    // 黑盒子：活動事件記入（模擬事件排除）；死亡/載具摧毀觸發擷取。
    if (this.blackbox && !isSimulatorEvent(event)) {
      this.blackbox.recordEvent({
        t: event.timestamp, kind: 'activity', level: null,
        title: event.title, detail: event.detail ?? null,
      });
      if (event.type === 'DEATH' || event.type === 'VEHICLE_DESTROY') {
        this.blackbox.trigger(event.type, event.title, event.timestamp);
      }
    }
    // 藍圖掉落提醒：接取合約時查 web 回傳對照，未取得藍圖才提醒一行＋語音。
    if (event.type === 'MISSION_ACCEPTED' && event.missionName) {
      const reminder = findBlueprintReminder(
        this.websiteImportState?.contractBlueprintDrops, event.missionName, event.timestamp);
      if (reminder) {
        this.blueprintReminderState = reminder;
        this.pushAlert({
          id: `bp-${event.timestamp}`, key: 'blueprint_drop_reminder', level: 'INFO',
          titleEn: 'BLUEPRINT DROP', titleZh: '藍圖掉落提醒',
          detail: `${reminder.contract} 可掉未取得藍圖 ${reminder.missingCount} 張：${reminder.missingNames.join('、')}`,
          value: reminder.missingCount, timestamp: event.timestamp,
        });
      }
    }
    this.broadcast(true);
  }

  tick(now = Date.now()): TelemetrySnapshot {
    const snap = this.currentSnapshot(now);
    this.vitals.add('oxygen', now, snap.character.oxygenPercent);
    this.vitals.add('hydration', now, snap.character.hydrationPercent);
    this.vitals.add('nutrition', now, snap.character.nutritionPercent);
    if (!snap.shipName && this.detectedShipName && snap.inShip) snap.shipName = this.detectedShipName;
    if (!snap.shardId && this.logShard.shardId) snap.shardId = this.logShard.shardId;
    if (!snap.shardName && this.logShard.shardName) snap.shardName = this.logShard.shardName;
    if (!snap.shardSource && (snap.shardId || snap.shardName)) snap.shardSource = 'gamelog';
    const minShield = snap.ship.shields.length ? Math.min(...snap.ship.shields) : null;
    this.shipTrend.add('h2', now, snap.ship.h2FuelPercent);
    this.shipTrend.add('shieldMin', now, minShield);
    this.shipTrend.add('hull', now, snap.ship.hullPercent);
    const overrideName = this.settingsStore.settings.shipOverrideName.trim();
    const overrideShip = overrideName ? findShip(this.shipDataStore.dataset, overrideName) : null;
    const detectedShip = overrideShip ?? findShip(this.shipDataStore.dataset, snap.shipName);
    const braking = computeBraking({
      radarAltitudeM: snap.ship.radarAltitudeM,
      verticalSpeedMps: snap.ship.verticalSpeedMps,
      speedMps: snap.ship.speedMps,
      gravityG: snap.environment.gravityG,
      ship: detectedShip,
    });
    snap.estimates = {
      oxygenMinutes: this.vitals.estimateMinutes('oxygen'),
      hydrationMinutes: this.vitals.estimateMinutes('hydration'),
      nutritionMinutes: this.vitals.estimateMinutes('nutrition'),
      fuelMinutes: fuelMinutesRemaining(snap.ship.h2FuelPercent, this.shipTrend.slope('h2')),
      shieldRegenEtaSec: shieldRegenEtaSec(minShield, this.shipTrend.slope('shieldMin')),
      hullDamagePerMin: hullDamagePerMin(this.shipTrend.slope('hull')),
      touchdownSec: touchdownSec(snap.ship.radarAltitudeM, snap.ship.verticalSpeedMps),
      brakingMarginSec: braking.marginSec,
      brakingRequiredAltitudeM: braking.requiredAltitudeM !== null && Number.isFinite(braking.requiredAltitudeM)
        ? braking.requiredAltitudeM : null,
      horizontalBrakingDistM: braking.horizontalBrakingDistM,
      brakingShipName: detectedShip?.name ?? null,
      brakingShipSource: overrideShip ? 'override' : detectedShip ? 'dataset' : 'default',
      brakingVerticalIsProxy: braking.verticalIsProxy,
    };
    this.lastSnapshotState = snap;
    // 黑盒子只收實機 gRPC 樣本（模擬絕不入）；poll 讓到期擷取無新樣本也寫檔。
    if (this.blackbox) {
      if (snap.source === 'grpc') this.blackbox.addSample(sampleFromSnapshot(snap));
      this.blackbox.poll(now);
    }
    // 模擬快照不寫入紀錄器：避免模擬 aUEC/船名/極速混入實測 session 與橋接資料。
    if (snap.source !== 'simulator') this.recorder.update(snap);
    const alerts = this.alertEngine.evaluate(snap, this.settingsStore.settings, now);
    for (const a of alerts) this.pushAlert(a);
    if (this.greetingGate.poll(now)) {
      this.pushAlert({
        id: `conn-${now}`, key: 'telemetry_connected', level: 'INFO',
        titleEn: 'WELCOME BACK', titleZh: 'Telemetry 已連線',
        detail: this.grpcStatusState.message, value: null, timestamp: now,
      });
      this.broadcast(true);
      return snap;
    }
    this.broadcast(alerts.length > 0);
    return snap;
  }

  resetEstimators(): void {
    this.alertEngine.reset();
    this.vitals.reset();
    this.shipTrend.reset();
  }

  /**
   * 切換 Simulator 情境。預設同步保存設定並推送（simulator:set 行為）；
   * settings:update 路徑已先保存設定，傳 persist/broadcast false 只切換+重置。
   */
  setSimulatorScenario(
    scenario: SimulatorScenario | null,
    options: { persist?: boolean; broadcast?: boolean } = {},
  ): void {
    if (options.persist !== false) {
      this.settingsStore.update({ simulatorScenario: scenario });
    }
    if (scenario) this.simulator.setScenario(scenario);
    this.resetEstimators();
    if (options.broadcast !== false) this.broadcast(true);
  }

  triggerSimulatorEvent(kind: string, now?: number): void {
    const at = now ?? Date.now();
    if (kind === 'auec-gain') this.simulator.adjustWallet(45000);
    else if (kind === 'auec-spend') this.simulator.adjustWallet(-12000);
    else if (kind === 'mission-complete') this.onActivity({
      id: `sim-${at}`, timestamp: at, type: 'MISSION_COMPLETED',
      title: '任務完成：模擬合約（SIM）', missionName: '模擬合約（SIM）', missionId: 'sim-mission',
    });
    else if (kind === 'kill') this.onActivity({ id: `sim-${at}`, timestamp: at, type: 'KILL', title: '擊殺事件（模擬 Game.log）', detail: 'SIM' });
    else if (kind === 'vehicle-destroy') this.onActivity({ id: `sim-${at}`, timestamp: at, type: 'VEHICLE_DESTROY', title: '載具軟死（模擬 Game.log）', detail: 'SIM' });
    if (now === undefined) this.tick(); else this.tick(now);
    this.broadcast(true);
  }

  startRun(name: string, now = Date.now()): RunSegment {
    const run = this.recorder.startRun(typeof name === 'string' ? name : '', now);
    this.broadcast(true);
    return run;
  }

  endRun(now = Date.now()): RunSegment | null {
    const done = this.recorder.endRun(now);
    this.fileStore.flushCurrent(this.recorder.current);
    this.broadcast(true);
    return done;
  }

  deleteSession(id: string): void {
    this.historyState = this.historyState.filter((s) => s.id !== id);
    this.fileStore.saveHistory(this.historyState);
    this.broadcast(true);
  }

  updateEventLabel(sessionId: string, eventId: string, label: string): boolean {
    const clean = String(label ?? '').slice(0, 120);
    let ok = false;
    if (this.recorder.current && this.recorder.current.id === sessionId) {
      ok = this.recorder.updateEventLabel(eventId, clean);
      if (ok) this.fileStore.flushCurrent(this.recorder.current);
    } else {
      const sess = this.historyState.find((x) => x.id === sessionId);
      const ev = sess?.events.find((e) => e.id === eventId);
      if (ev) {
        ev.label = clean.trim() || '未分類';
        ev.labelEdited = true;
        ok = true;
        this.fileStore.saveHistory(this.historyState);
      }
    }
    this.broadcast(true);
    return ok;
  }

  /**
   * 座艙一按一鍵（opt-in）：白名單四按鈕、非 Simulator、同時一鍵、
   * 500ms cooldown、無 queue/序列/自動觸發。不信任 renderer，全面驗證。
   */
  async pressCockpitButton(button: unknown, now = Date.now()): Promise<KeySendResult> {
    const mode = this.settingsStore.settings.keySendMode;
    this.keyBindingsStore.load(this.gameLogPathState); // mtime 快取；綁定變更即時反映
    const binding = isCockpitButtonId(button)
      ? this.keyBindingsStore.state.buttons[button] : null;
    const gate = validateCockpitPress({
      button,
      enabled: this.settingsStore.settings.keySendEnabled,
      source: this.lastSnapshotState?.source ?? null,
      binding,
      busy: this.keySendGate.busy,
      lastStartedAt: this.keySendGate.lastStartedAt,
      now,
    });
    if (!gate.ok) {
      this.lastKeySendState = { ok: false, message: gate.message, mode, button: gate.button, at: now };
      this.broadcast(true);
      return this.lastKeySendState;
    }
    if (!this.keySendGate.tryAcquire(now)) {
      this.lastKeySendState = {
        ok: false, mode, button: gate.button, at: now,
        message: '上一鍵送出中或冷卻中，不排隊（無序列）',
      };
      this.broadcast(true);
      return this.lastKeySendState;
    }
    try {
      this.lastKeySendState = await this.sendKey(gate.button, binding!, mode);
    } finally {
      this.keySendGate.release();
    }
    this.broadcast(true);
    return this.lastKeySendState;
  }
}
