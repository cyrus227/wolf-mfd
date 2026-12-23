import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  ActionsState, ActivityEvent, AlertEvent, AppState, BlackBoxMarkResult,
  BlackBoxRecord, BlackBoxSummary, BlueprintReminder, BridgeStatus,
  ConnectionStatus, ContractStat, EMPTY_ACTIONS_STATE, FlightSession,
  LocalizationStatus, Nullable, PlaystyleStat, RunSegment, ShipDataStatus,
  SimulatorScenario,
  TelemetrySnapshot, TriggerActionResult, UpdateStatus, WebsiteImportSummary,
  ZoneStatus, emptySnapshot, isTelemetryGated,
} from '../shared/types';
import { filterSafeActions } from '../shared/actionsCatalog';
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
  MetricTrend, computeBraking, hullDamagePerMin,
  shieldRegenEtaSec, touchdownSec,
} from './engine/shipEstimator';
import { GreetingGate } from './greeting';
import { sanitizeWebsiteImport } from './bridge';
import { APP_VERSION } from '../shared/version';
import { computeContractStats, isSimulatorEvent, topContractStat } from '../shared/contractStats';
import { groupPlaystyles, topPlaystyle } from '../shared/playstyle';
import { BlackBoxRecorder, sampleFromSnapshot } from './blackbox';
import { findBlueprintReminder } from '../shared/blueprintReminder';
import { recordDiag, redactDiagPath } from './debugLog';

// Electron-free 核心 runtime：Telemetry（gRPC / Simulator 降級）+
// Game.log 事件 → 警報引擎 + 紀錄器 + AppState 組裝。index.ts 只負責
// Electron 視窗 / IPC / 外部服務接線，經 adapter 回呼 broadcast 與喚醒視窗。
// 控制（TASK-010D）：opt-in 預設關，TriggerGameAction 僅經 main ActionGate
// （denylist + 已發現清單 + 1 press = 1 action）；禁序列 / 巨集 / 自動觸發。
// 本 runtime 只保存已發現安全動作狀態與最近結果，不直接送 RPC。

export interface WolfRuntimeOptions {
  userDataDir: string;
  /** 預設 userDataDir/custom-audio。 */
  customAudioDir?: string;
  settingsStore: SettingsStore;
  shipDataStore: ShipDataStore;
  fileStore: SessionFileStore;
  blackbox?: BlackBoxRecorder | null;
  getBridgeStatus?: () => BridgeStatus;
  getUpdaterStatus?: () => UpdateStatus;
  /** 狀態變更通知（index.ts 推送 renderer；force = 略過節流）。 */
  onBroadcast?: (force: boolean) => void;
  /** gRPC 首次連上（index.ts 依設定喚醒視窗）。 */
  onGrpcFirstConnect?: () => void;
}

/**
 * 5.0 native location/armistice 優先；Game.log 只補 null 欄位，
 * 不覆寫 native gRPC zoneStatus.armistice（monitored 仍由 Game.log 提供）。
 */
export function mergeLogLocationFallback(
  snap: TelemetrySnapshot,
  logLocation: string | null,
  logZoneStatus: ZoneStatus,
): TelemetrySnapshot {
  if (snap.source === 'simulator') return snap;
  if (!snap.location) snap.location = logLocation;
  const nativeArmistice = snap.locationInfo ? snap.locationInfo.armisticeZone : null;
  snap.zoneStatus = {
    armistice: nativeArmistice ?? logZoneStatus.armistice ?? snap.zoneStatus.armistice,
    monitored: logZoneStatus.monitored ?? snap.zoneStatus.monitored,
  };
  return snap;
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
  private logLocation: string | null = null;
  private logZoneStatus: ZoneStatus = { armistice: null, monitored: null };
  // player_death 語音：20 秒去重、離船 3 秒內死亡仍算船上、隨機不重複上一句。
  private lastInShipAt = Number.NEGATIVE_INFINITY;
  private lastDeathVoiceAt = Number.NEGATIVE_INFINITY;
  private lastDeathOnFootIdx = -1;
  private lastDeathOnShipIdx = -1;
  private latestGrpc: TelemetrySnapshot | null = null;
  // TASK-010N: ACTOR_DEAD is a single ~52ms gRPC frame; latch it in
  // onGrpcSnapshot so the 250ms tick() cannot miss it.
  private pendingActorDead = false;
  private pendingActorDeadInShip: boolean | null = null;
  // TASK-010S2: ACTOR_LEAVE_SEAT is likewise a 1-frame burst; latch
  // it (with the seat role) until the next tick consumes it.
  // TASK-012A: live gRPC health edge for Backspace suicide when
  // ACTOR_DEAD/ACTOR_DOWNED are omitted (IN_GAME >0 -> <=0 = death).
  private prevLiveHealth: number | null = null;
  private pendingActorLeftSeat = false;
  private pendingActorLeftSeatRole: string | null = null;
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
  private lastSnapshotState: TelemetrySnapshot | null = null;
  private actionsStateState: ActionsState = EMPTY_ACTIONS_STATE;
  // TASK-013: cached ShipDataStatus so buildState() returns a stable
  // reference while the dataset/status is unchanged (delta IPC can
  // then omit shipData on steady ticks). sessions / actionsState /
  // websiteImport are already reference-stable: every mutation
  // assigns a fresh array/object (history prepend/filter, actions
  // update, website import set/load).
  private shipDataCache: ShipDataStatus | null = null;

  constructor(options: WolfRuntimeOptions) {
    this.userDataDir = options.userDataDir;
    this.customAudioDirPath = options.customAudioDir
      ?? path.join(options.userDataDir, 'custom-audio');
    this.settingsStore = options.settingsStore;
    this.shipDataStore = options.shipDataStore;
    this.fileStore = options.fileStore;
    this.blackbox = options.blackbox ?? null;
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
  get blueprintReminder(): BlueprintReminder | null { return this.blueprintReminderState; }
  get actionsState(): ActionsState {
    // Simulator 模式永遠回空：已發現動作不可用、按鈕全停用。
    return this.settingsStore.settings.simulatorScenario !== null
      ? EMPTY_ACTIONS_STATE : this.actionsStateState;
  }

  /** gRPC 動作發現更新（已過濾；此處再過濾一次防禦縱深）。 */
  onActionsUpdate(state: ActionsState): void {
    this.actionsStateState = {
      ...state,
      actions: filterSafeActions(state.actions),
    };
    this.broadcast(true);
  }

  /** 最近一次 TriggerGameAction 結果（Ship MFD / 控制分頁 feedback 共用）。 */
  onActionResult(result: TriggerActionResult): void {
    // TASK-010L: PWR/THR/flight-ready actions suppress VTOL callout 500 ms.
    if (result.actionName === 'v_power_toggle'
      || result.actionName === 'v_power_all_toggle'
      || result.actionName === 'v_power_toggle_thrusters'
      || result.actionName === 'v_engines_toggle'
      || result.actionName === 'v_flightready') {
      this.alertEngine.notifyPowerAction(Date.now());
    }
    this.actionsStateState = { ...this.actionsStateState, lastResult: result };
    this.broadcast(true);
  }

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

  /**
   * TASK-010S3: normal quit pauses the session — flush
   * current-session.json and keep it for restore on next startup
   * (activeDurationMs preserved). Archiving is manual only
   * (newSession / 結束並開新場次).
   */
  finishOnQuit(now = Date.now()): FlightSession | null {
    this.blackbox?.finalizeNow(now);
    this.recorder.pauseActive();
    if (this.recorder.current) {
      this.fileStore.flushCurrent(this.recorder.current);
    }
    return this.recorder.current;
  }

  /** TASK-010S3: archive current session and start a fresh one. */
  newSession(now = Date.now()): FlightSession {
    const done = this.recorder.finish(now);
    if (done) {
      this.historyState = [done, ...this.historyState].slice(0, 200);
      this.fileStore.saveHistory(this.historyState);
    }
    const seed = this.lastSnapshotState?.source === 'grpc'
      ? this.lastSnapshotState : null;
    const fresh = this.recorder.start(
      now, seed?.shipName ?? null, seed?.walletAuec ?? null,
    );
    this.fileStore.flushCurrent(fresh);
    this.broadcast(true);
    return fresh;
  }

  /** 手動標記此刻（±3 分鐘黑盒子擷取）；Simulator 中不建立紀錄。 */
  markMoment(note?: string, now = Date.now()): BlackBoxMarkResult {
    const capturing = this.blackbox?.capturing ?? false;
    if (this.settingsStore.settings.simulatorScenario !== null
      || this.lastSnapshotState?.source === 'simulator') {
      return {
        ok: false, status: 'simulator', capturing,
        message: 'Simulator 模式不建立黑盒子紀錄',
      };
    }
    if (!this.blackbox) {
      return { ok: false, status: 'cooldown', capturing: false, message: '黑盒子未啟用' };
    }
    const status = this.blackbox.triggerManual(note?.trim() || '手動標記', now);
    this.broadcast(true);
    return {
      ok: status !== 'cooldown',
      status,
      capturing: this.blackbox.capturing,
      message: status === 'started' ? '已標記，擷取前後 3 分鐘'
        : status === 'merged' ? '已標記，併入擷取中紀錄並延長'
          : '標記冷卻中，請稍候再試',
    };
  }

  /** 立即寫檔擷取中的黑盒子紀錄；無擷取中回 null。 */
  finalizeBlackBox(now = Date.now()): Nullable<BlackBoxRecord> {
    const record = this.blackbox?.finalizeNow(now) ?? null;
    if (record) this.broadcast(true);
    return record;
  }

  listBlackBox(): BlackBoxSummary[] {
    return this.blackbox?.listSummaries() ?? [];
  }

  getBlackBoxRecord(id: string): Nullable<BlackBoxRecord> {
    return this.blackbox?.getRecord(id) ?? null;
  }

  onGrpcSnapshot(snap: TelemetrySnapshot): void {
    this.latestGrpc = snap;
    // TASK-012A health-zero death edge (live gRPC, IN_GAME only).
    if (snap.source === 'grpc' && snap.gameState === 'IN_GAME') {
      const health = snap.character.healthPercent;
      if (this.prevLiveHealth !== null && this.prevLiveHealth > 0
        && health !== null && health <= 0) {
        const now = snap.timestamp || Date.now();
        recordDiag('death-health-zero',
          `prevHealth=${this.prevLiveHealth} health=${health}`
          + ` inShip=${snap.inShip} gameState=${snap.gameState}`, now);
        // Shares the 20s death dedupe with ACTOR_DEAD/Game.log death.
        this.emitDeathVoice(now, snap.inShip, 'grpc-health-zero');
      }
      if (health !== null) this.prevLiveHealth = health;
    } else if (snap.gameState === 'FRONT_END' || snap.gameState === 'LOADING') {
      this.prevLiveHealth = null;
    }
    // Gated (FRONT_END/LOADING) frames never latch events: a bogus
    // ACTOR_DEAD / LEAVE_SEAT there is not a real in-game event. An
    // event latched in-game still survives a later LOADING frame.
    if (snap.actorDead === true && !isTelemetryGated(snap)) {
      this.pendingActorDead = true;
      this.pendingActorDeadInShip = snap.inShip;
      recordDiag('grpc-actor-dead-latched',
        `inShip=${snap.inShip} gameState=${snap.gameState}`);
    } else if (snap.actorDead === true) {
      recordDiag('grpc-actor-dead-gated-ignored',
        `inShip=${snap.inShip} gameState=${snap.gameState}`);
    }
    if (snap.actorLeftSeat === true && !isTelemetryGated(snap)) {
      this.pendingActorLeftSeat = true;
      this.pendingActorLeftSeatRole = snap.character.crewRole;
      recordDiag('grpc-leave-seat-latched',
        `role=${snap.character.crewRole ?? 'null'} inShip=${snap.inShip}`
        + ` isLanded=${snap.ship.isLanded}`);
    } else if (snap.actorLeftSeat === true) {
      recordDiag('grpc-leave-seat-gated-ignored',
        `role=${snap.character.crewRole ?? 'null'}`
        + ` gameState=${snap.gameState} inShip=${snap.inShip}`);
    }
  }

  onGrpcStatus(status: GrpcStatus, now = Date.now()): void {
    this.grpcStatusState = status;
    this.greetingGate.onGrpcState(status.state, now); // 問候由 tick 排程送出（等 renderer 就緒+2 秒）
    if (status.state === 'connected' && !this.wasGrpcConnected) {
      this.wasGrpcConnected = true;
      this.onGrpcFirstConnect?.();
    }
    if (status.state !== 'connected') {
      this.wasGrpcConnected = false;
      this.prevLiveHealth = null;
      // TASK-010S2: pendingActorDead is NOT cleared on disconnect —
      // a latched ACTOR_DEAD is a real death and must survive an
      // immediate LOADING/disconnect transition. Leave-seat is
      // cleared (stale seat context after reconnect).
      this.pendingActorLeftSeat = false;
      this.pendingActorLeftSeatRole = null;
      // 斷線/未連線即清已發現動作（client 亦會推送 EMPTY，此為第二道防線）。
      if (this.actionsStateState !== EMPTY_ACTIONS_STATE) {
        this.actionsStateState = EMPTY_ACTIONS_STATE;
      }
    }
    this.broadcast(true);
  }

  onRendererReady(): void {
    this.greetingGate.onRendererReady();
  }

  onDetectedShipName(name: string | null): void {
    this.detectedShipName = name;
  }

  onLogLocation(location: string | null): void {
    if (location) this.logLocation = location;
  }

  onLogZoneStatus(patch: { armistice?: boolean; monitored?: boolean }): void {
    if (patch.armistice !== undefined) this.logZoneStatus.armistice = patch.armistice;
    if (patch.monitored !== undefined) this.logZoneStatus.monitored = patch.monitored;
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
    if (logPath && logPath !== this.gameLogPathState) {
      recordDiag('gamelog-path',
        `${redactDiagPath(logPath)} watching=${watching}`);
    }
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

  /**
   * TASK-013: reference-stable shipData. ShipDataStore.status()
   * allocates a fresh object + shipNames array per call; reuse the
   * cached object while every field (including each ship name) is
   * unchanged, and adopt the fresh object immediately on any change.
   */
  private stableShipData(): ShipDataStatus {
    const next = this.shipDataStore.status();
    const prev = this.shipDataCache;
    if (prev
      && prev.patch === next.patch
      && prev.fetchedAt === next.fetchedAt
      && prev.sources.length === next.sources.length
      && prev.sources.every((s, i) => s === next.sources[i])
      && prev.shipCount === next.shipCount
      && prev.withDecelCount === next.withDecelCount
      && prev.latestPatch === next.latestPatch
      && prev.updateState === next.updateState
      && prev.message === next.message
      && prev.shipNames.length === next.shipNames.length
      && prev.shipNames.every((name, i) => name === next.shipNames[i])) {
      return prev;
    }
    this.shipDataCache = next;
    return next;
  }

  buildState(newAlerts: AlertEvent[] = [], now = Date.now()): AppState {
    const topStats = this.getTopStats();
    return {
      snapshot: this.lastSnapshotState ?? emptySnapshot(now),
      settings: this.settingsStore.settings,
      connection: this.connectionStatus(),
      shipData: this.stableShipData(),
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
        capturing: this.blackbox?.capturing ?? false,
      },
      blueprintReminder: this.blueprintReminderState,
      updater: this.updaterStatus(),
      actionsState: this.actionsState,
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

  /** 死亡語音（player_death，預設關）：徒步/船上各 3 句隨機、不重複上一句、20 秒去重。 */
  private emitDeathVoice(
    now: number, inShip: boolean | null,
    source: 'grpc-actor-dead' | 'gamelog-death' | 'grpc-health-zero' = 'grpc-actor-dead',
  ): void {
    // TASK-010S4 diagnostics: which trigger fired (or was deduped).
    recordDiag('player-death-trigger',
      `source=${source} inShip=${inShip}`
      + ` deduped=${now - this.lastDeathVoiceAt < 20000}`, now);
    if (now - this.lastDeathVoiceAt < 20000) return;
    const onShip = inShip === true || (now - this.lastInShipAt <= 3000);
    const pool = onShip
      ? [
        { clip: 'death_onship_1', speech: 'Vessel lost. Filing an insurance claim.' },
        { clip: 'death_onship_2', speech: 'Ship destroyed. Hope you had insurance.' },
        { clip: 'death_onship_3', speech: 'Catastrophic failure 404. Ship not found.' },
      ]
      : [
        { clip: 'death_onfoot_1', speech: 'Vital signs lost. Enjoy the hospital gown.' },
        { clip: 'death_onfoot_2', speech: 'Operator down. Back to the medbay.' },
        { clip: 'death_onfoot_3', speech: 'Snake? Snake? Snaaaaake!' },
      ];
    const lastIdx = onShip ? this.lastDeathOnShipIdx : this.lastDeathOnFootIdx;
    let idx = Math.floor(Math.random() * pool.length);
    if (idx === lastIdx) idx = (idx + 1) % pool.length;
    if (onShip) this.lastDeathOnShipIdx = idx; else this.lastDeathOnFootIdx = idx;
    this.lastDeathVoiceAt = now;
    const chosen = pool[idx];
    // CRITICAL priority; notify before evaluate() on the same tick so
    // health_low ("Health 0%") never interrupts the death line.
    this.alertEngine.notifyPlayerDeath(now);
    this.pushAlert({
      id: `death-${now}`, key: 'player_death', level: 'CRITICAL',
      titleEn: onShip ? 'VESSEL LOST' : 'OPERATOR DOWN',
      titleZh: onShip ? '飛船摧毀死亡' : '徒步死亡',
      detail: chosen.speech, value: null, timestamp: now,
      voiceClips: [chosen.clip], speechEnOverride: chosen.speech,
    });
  }

  onActivity(event: ActivityEvent): void {
    if (event.type === 'DEATH' && !isSimulatorEvent(event)) {
      this.emitDeathVoice(
        event.timestamp, this.lastSnapshotState?.inShip ?? null,
        'gamelog-death',
      );
    }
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
    mergeLogLocationFallback(snap, this.logLocation, this.logZoneStatus);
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
    // 5.0 gating：主選單/載入中/暫停選單停用黑盒子樣本、飛行紀錄更新與死亡語音。
    const gated = isTelemetryGated(snap);
    // gated 時 overlay 不得繼續顯示 TOUCHDOWN 倒數。
    if (gated) snap.estimates.touchdownSec = null;
    // 黑盒子只收實機 gRPC 樣本（模擬絕不入）；poll 讓到期擷取無新樣本也寫檔。
    if (this.blackbox) {
      if (snap.source === 'grpc' && !gated) this.blackbox.addSample(sampleFromSnapshot(snap), snap.debugInfo);
      this.blackbox.poll(now);
    }
    // TASK-010S3: active time accumulates in recorder.update only
    // while live gRPC connected+ungated; any other tick pauses it.
    const activeNow = snap.source === 'grpc' && snap.connected && !gated;
    if (!activeNow) this.recorder.pauseActive();
    // 模擬快照不寫入紀錄器：避免模擬 aUEC/船名/極速混入實測 session 與橋接資料。
    if (snap.source !== 'simulator' && !gated) this.recorder.update(snap);
    if (snap.inShip === true) this.lastInShipAt = now;
    // TASK-010S2: death delivery is never gated — an ACTOR_DEAD
    // followed immediately by LOADING must still reach overlay/voice
    // this tick. Game.log <Actor Death> arrives via onActivity.
    const pendingBefore = this.pendingNewAlerts.length;
    // Latched death consumes unconditionally (survives LOADING /
    // disconnect); an unlatched actorDead on this tick's snapshot
    // only counts from a live, ungated gRPC frame.
    if (snap.source !== 'simulator'
      && (this.pendingActorDead
        || (snap.source === 'grpc' && !gated && snap.actorDead))) {
      const deathInShip = this.pendingActorDead
        ? this.pendingActorDeadInShip : snap.inShip;
      this.pendingActorDead = false;
      this.pendingActorDeadInShip = null;
      this.emitDeathVoice(now, deathInShip, 'grpc-actor-dead');
    }
    // TASK-010S2: replay latched leave-seat into this tick's snapshot
    // so alertEngine sees the event exactly once. Gunner/crew seats
    // are excluded here and again in alertEngine (last-role cache).
    if (this.pendingActorLeftSeat
      && snap.source === 'grpc' && !gated) {
      const role = this.pendingActorLeftSeatRole
        ?? snap.character.crewRole;
      if (role !== 'gunner' && role !== 'crew') {
        snap.actorLeftSeat = true;
      }
      this.pendingActorLeftSeat = false;
      this.pendingActorLeftSeatRole = null;
    }
    const alerts = this.alertEngine.evaluate(snap, this.settingsStore.settings, now);
    // One-shot event: never replay from a stalled latestGrpc frame.
    snap.actorLeftSeat = false;
    for (const a of alerts) this.pushAlert(a);
    if (!gated && this.greetingGate.poll(now)) {
      this.pushAlert({
        id: `conn-${now}`, key: 'telemetry_connected', level: 'INFO',
        titleEn: 'WELCOME BACK', titleZh: 'Telemetry 已連線',
        detail: this.grpcStatusState.message, value: null, timestamp: now,
      });
      this.broadcast(true);
      return snap;
    }
    // Force broadcast whenever this tick produced alerts (death
    // included) so 5 Hz throttling never delays overlay/voice.
    this.broadcast(this.pendingNewAlerts.length > pendingBefore);
    return snap;
  }

  resetEstimators(): void {
    this.prevLiveHealth = null;
    this.pendingActorDead = false;
    this.pendingActorDeadInShip = null;
    this.pendingActorLeftSeat = false;
    this.pendingActorLeftSeatRole = null;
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
    if (scenario) {
      this.simulator.setScenario(scenario);
      this.actionsStateState = EMPTY_ACTIONS_STATE; // Simulator 中動作不可用
    }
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
}
