import type { Nullable } from './common';
import { UiLanguage, t } from '../i18n';

export type SimulatorScenario =
  | 'ship_cruise'
  | 'ship_gpws'
  | 'ship_combat'
  | 'onfoot_normal'
  | 'onfoot_hazard';

export const SIMULATOR_SCENARIOS: { id: SimulatorScenario; labelZh: string }[] = [
  { id: 'ship_cruise', labelZh: '飛船巡航' },
  { id: 'ship_gpws', labelZh: 'GPWS 近地危險' },
  { id: 'ship_combat', labelZh: '飛船戰鬥' },
  { id: 'onfoot_normal', labelZh: '徒步巡邏' },
  { id: 'onfoot_hazard', labelZh: '徒步環境危害' },
];

export interface SubsystemState {
  name: string;
  on: Nullable<boolean>;
}

/** 座艙 annunciator 燈號狀態（4.10.3 gRPC enum；未知/缺欄位 null）。 */
export type AnnunciatorState =
  | 'nominal' | 'off' | 'minor_flashing' | 'minor_on' | 'major_flashing' | 'major_on';

export interface Annunciators {
  pwr: Nullable<AnnunciatorState>;
  wpn: Nullable<AnnunciatorState>;
  thr: Nullable<AnnunciatorState>;
  shld: Nullable<AnnunciatorState>;
  cool: Nullable<AnnunciatorState>;
  qdrv: Nullable<AnnunciatorState>;
  radr: Nullable<AnnunciatorState>;
  prox: Nullable<AnnunciatorState>;
  hit: Nullable<AnnunciatorState>;
  misl: Nullable<AnnunciatorState>;
}

export interface IfcsState {
  coupled: Nullable<boolean>;
  esp: Nullable<boolean>;
  gSafe: Nullable<boolean>;
  cruise: Nullable<boolean>;
  speedLimiter: Nullable<boolean>;
  proximityAssist: Nullable<boolean>;
  lightAmplification: Nullable<boolean>;
  // TASK-010M2A flight.settings states. Optional in the type so
  // out-of-scope literal constructors (simulator) keep compiling;
  // emptySnapshot/grpc mapping always populate them (null = unknown).
  gravityCompensation?: Nullable<boolean>;
  proximityAssistLanding?: Nullable<boolean>;
  stability?: Nullable<boolean>;
  core?: Nullable<boolean>;
  windCompensation?: Nullable<boolean>;
  commandBehaviour?: Nullable<boolean>;
  spacebrakeEnablesBoost?: Nullable<boolean>;
  gSafeDisabledByBoost?: Nullable<boolean>;
  advancedHudScm?: Nullable<boolean>;
  advancedHudNav?: Nullable<boolean>;
  advancedHudLabels?: Nullable<boolean>;
  coursePrediction?: Nullable<boolean>;
}

export interface CountermeasuresState {
  decoy: Nullable<number>;
  noise: Nullable<number>;
}

export interface WeaponsState {
  presetName: Nullable<string>;
  gimbalsLocked: Nullable<boolean>;
  count: Nullable<number>;
  readyCount: Nullable<number>;
  // TASK-010M2A weapons.settings states (optional in type, see IfcsState).
  staggeredFire?: Nullable<boolean>;
  precisionLines?: Nullable<boolean>;
  useLagPips?: Nullable<boolean>;
  useSinglePips?: Nullable<boolean>;
  useFadingPips?: Nullable<boolean>;
  fallbackConvergenceDistance?: Nullable<boolean>;
  magnifiedUi?: Nullable<boolean>;
}

/** 起落架部署狀態（VehicleComponentDeploymentState 1-4）；未知 null。 */
export type GearDeploymentState = 'retracted' | 'deploying' | 'deployed' | 'retracting';

/** 停火區 / 監控空域狀態（Game.log 解析）；未知 null，不編造。 */
export interface ZoneStatus {
  armistice: Nullable<boolean>;
  monitored: Nullable<boolean>;
}

/** actor.state.operator_mode（5.0 ActorOperatorMode；10 reserved 跳過）；缺欄位 null。 */
export type OperatorMode =
  | 'inactive' | 'flight' | 'combat' | 'turret' | 'missile' | 'scanning'
  | 'mining' | 'quantum_navigation' | 'refuel' | 'salvage';

/** vehicle.state.quantum_travel.state（5.0 QuantumTravelState）。 */
export type QuantumTravelState = 'off' | 'idle' | 'aligning' | 'traveling' | 'cooldown';

/** vehicle.state.quantum_travel（5.0）；quantum_travel 缺席時整個為 null。 */
export interface QuantumTravelInfo {
  state: QuantumTravelState;
  /** spool_ratio 0-100。 */
  spoolPercent: number;
  /** calibration_ratio 0-100。 */
  calibrationPercent: number;
  destinationName: Nullable<string>;
  etaSeconds: Nullable<number>;
  remainingDistanceM: Nullable<number>;
}

export interface ShipState {
  headingDeg: Nullable<number>;
  radarAltitudeM: Nullable<number>;
  altitudeM: Nullable<number>;
  verticalSpeedMps: Nullable<number>;
  speedMps: Nullable<number>;
  gForce: Nullable<number>;
  /** 護盾面 0-100，5.0 官方順序 Front/Back/Left/Right。長度可變（1/2/4）。 */
  shields: number[];
  /** vehicle.state.shields.level 0-100；無 shields 欄位 null。 */
  shieldLevelPercent: Nullable<number>;
  hullPercent: Nullable<number>;
  h2FuelPercent: Nullable<number>;
  qtFuelPercent: Nullable<number>;
  boostPercent: Nullable<number>;
  gearDown: Nullable<boolean>;
  /** 部署過渡狀態（DEPLOYING/RETRACTING 顯示用）；與 gearDown 分離，不影響警報引擎。 */
  gearState: Nullable<GearDeploymentState>;
  vtol: Nullable<boolean>;
  /** VTOL 部署過渡狀態（orange middle LED 用）；缺欄位 null。 */
  vtolState?: Nullable<GearDeploymentState>;
  /** 例如 'SCM' / 'NAV' / 'NAVIGATION' / 'STEALTH'，欄位不存在時 null。 */
  masterMode: Nullable<string>;
  /** vehicle.state.master_mode.spooled；缺欄位 null。 */
  masterModeSpooled: Nullable<boolean>;
  /** vehicle.state.quantum_travel；缺欄位 null。 */
  quantumTravel: Nullable<QuantumTravelInfo>;
  quantumReady: Nullable<boolean>;
  quantumActive: Nullable<boolean>;
  missileLock: Nullable<boolean>;
  subsystems: SubsystemState[];
  /** 4.10.3 新增欄位（缺欄位一律 null，不編造）。 */
  annunciators: Annunciators;
  manufacturer: Nullable<string>;
  vehicleType: Nullable<string>;
  isLanded: Nullable<boolean>;
  lightsEnabled: Nullable<boolean>;
  doorsOpen: Nullable<boolean>;
  doorsLocked: Nullable<boolean>;
  transformation: Nullable<string>;
  atmosphericDensity: Nullable<number>;
  ifcs: IfcsState;
  countermeasures: CountermeasuresState;
  weapons: WeaponsState;
}

export interface CharacterState {
  healthPercent: Nullable<number>;
  heartRateBpm: Nullable<number>;
  bodyTempC: Nullable<number>;
  oxygenPercent: Nullable<number>;
  hydrationPercent: Nullable<number>;
  nutritionPercent: Nullable<number>;
  /** 例如 'seated' / 'walking'（小寫正規化）；缺欄位 null。 */
  locomotion: Nullable<string>;
  /** 例如 'pilot' / 'gunner' / 'crew'（小寫正規化）；缺欄位 null。 */
  crewRole: Nullable<string>;
  /** 0-100；缺欄位 null。 */
  intoxicationLevel: Nullable<number>;
  /** actor.state.operator_mode（5.0）；缺欄位 null。 */
  operatorMode: Nullable<OperatorMode>;
}

export interface EnvironmentState {
  gravityG: Nullable<number>;
  pressureKpa: Nullable<number>;
  ambientTempC: Nullable<number>;
  /** 輻射等級數值（單位依來源，未確認前僅顯示數值）。 */
  radiation: Nullable<number>;
  radiationLabel: Nullable<string>;
  breathableAtmosphere: Nullable<boolean>;
}

export type GameState = 'UNSPECIFIED' | 'FRONT_END' | 'LOADING' | 'IN_GAME';

/** actor.state.location（5.0 ActorLocation）；hierarchy 由外而內，末項為最內層位置。 */
export interface LocationTelemetry {
  hierarchy: string[];
  jurisdiction: Nullable<string>;
  armisticeZone: boolean;
}

/** actor.state.tracked_contract（5.0 ActorContract + delta details 快取後）。 */
export interface TrackedContractTelemetry {
  revision: number;
  contractId: string;
  title: string;
  giverName: Nullable<string>;
  currentObjective: Nullable<string>;
  objectivesCompleted: number;
  objectivesTotal: number;
  endsAtUnixMs: Nullable<number>;
}

/** game.debug（5.0 GameDebugInfo）；optional 子訊息缺席時對應欄位 null，不編造。 */
export interface GameDebugTelemetry {
  fps: Nullable<number>;
  frameTimeMs: Nullable<number>;
  mainThreadMs: Nullable<number>;
  renderThreadMs: Nullable<number>;
  gpuMs: Nullable<number>;
  vramUsedMb: Nullable<number>;
  vramBudgetMb: Nullable<number>;
  networkPingMs: Nullable<number>;
  networkPacketLossPercent: Nullable<number>;
  networkBpsIn: Nullable<number>;
  networkBpsOut: Nullable<number>;
  serverFps: Nullable<number>;
  serverMinFrameTimeMs: Nullable<number>;
  serverMaxFrameTimeMs: Nullable<number>;
  serverHitchCount: Nullable<number>;
  universeTimeUnixMs: Nullable<number>;
}

/** 伺服器降級判定：server FPS < 5 或封包遺失 >= 5%；無資料不判定降級。 */
export function isServerDegraded(debug: Nullable<GameDebugTelemetry>): boolean {
  if (!debug) return false;
  return (debug.serverFps !== null && debug.serverFps < 5)
    || (debug.networkPacketLossPercent !== null && debug.networkPacketLossPercent >= 5);
}

export interface TelemetrySnapshot {
  timestamp: number;
  /** Telemetry schema 版本（gRPC 5.0 = 'sc-5.0.0'；Simulator/無資料 null）。 */
  schemaVersion: 'sc-5.0.0' | null;
  /** game.state（5.0）；Simulator/預設 IN_GAME。 */
  gameState: GameState;
  /** game.menu_open（5.0 暫停選單）；Simulator/預設 false。 */
  menuOpen: boolean;
  /** header.sequence；無 header 時 null。 */
  headerSequence: Nullable<number>;
  /** header.game_time_unix_ms；無 header 時 null。 */
  gameTimeUnixMs: Nullable<number>;
  source: 'simulator' | 'grpc' | 'none';
  connected: boolean;
  hz: number;
  inShip: Nullable<boolean>;
  shipName: Nullable<string>;
  /** game.debug.shardId / shardName（需 displayinfo cvar）或 Game.log fallback；無資料 null。 */
  shardId: Nullable<string>;
  shardName: Nullable<string>;
  /** shard 資料來源：telemetry=game.debug、gamelog=Game.log fallback、null=無資料。 */
  shardSource: 'telemetry' | 'gamelog' | null;
  /** 目前位置顯示名（Game.log 解析或 Simulator）；無資料 null，不編造。 */
  location: Nullable<string>;
  /** 停火區 / 監控空域（5.0 native 優先，Game.log fallback）；無資料兩者皆 null。 */
  zoneStatus: ZoneStatus;
  /** actor.state.location（5.0）；缺席 null（location/zoneStatus 走 Game.log fallback）。 */
  locationInfo: Nullable<LocationTelemetry>;
  /** actor.state.tracked_contract（5.0，delta details 已快取）；未追蹤合約 null。 */
  trackedContract: Nullable<TrackedContractTelemetry>;
  /** actor.state.crime_stat（5.0）；actor.state 缺席 null，明確 0 保留 0。 */
  crimeStat: Nullable<number>;
  /** game.debug（5.0，需 displayinfo）；缺席 null。永不含 player_name。 */
  debugInfo: Nullable<GameDebugTelemetry>;
  /** gRPC events 含 ACTOR_DEAD 時 true（死亡語音觸發來源之一）。 */
  actorDead: boolean;
  /** gRPC events 含 GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT 時 true（離座事件幀）。 */
  actorLeftSeat: boolean;
  ship: ShipState;
  character: CharacterState;
  environment: EnvironmentState;
  walletAuec: Nullable<number>;
  /** 僅 Simulator 提供；live 永遠 null。UI 必須標示 SIM ONLY。 */
  simAttitude: Nullable<{ pitchDeg: number; rollDeg: number }>;
  estimates: {
    oxygenMinutes: Nullable<number>;
    hydrationMinutes: Nullable<number>;
    nutritionMinutes: Nullable<number>;
    /** 第一期估算（滑動視窗回歸/煞車模型，缺資料 null）。 */
    shieldRegenEtaSec: Nullable<number>;
    hullDamagePerMin: Nullable<number>;
    touchdownSec: Nullable<number>;
    brakingMarginSec: Nullable<number>;
    brakingRequiredAltitudeM: Nullable<number>;
    horizontalBrakingDistM: Nullable<number>;
    /** 煞車模型採用的船名與來源：dataset=自動偵測、override=手動覆寫、default=保守預設。 */
    brakingShipName: Nullable<string>;
    brakingShipSource: 'dataset' | 'override' | 'default';
    brakingVerticalIsProxy: boolean;
  };
}

export function emptySnapshot(now = Date.now()): TelemetrySnapshot {
  return {
    timestamp: now,
    schemaVersion: null,
    gameState: 'IN_GAME',
    menuOpen: false,
    headerSequence: null,
    gameTimeUnixMs: null,
    source: 'none',
    connected: false,
    hz: 0,
    inShip: null,
    shipName: null,
    shardId: null,
    shardName: null,
    shardSource: null,
    location: null,
    zoneStatus: { armistice: null, monitored: null },
    locationInfo: null,
    trackedContract: null,
    crimeStat: null,
    debugInfo: null,
    actorDead: false,
    actorLeftSeat: false,
    ship: {
      headingDeg: null, radarAltitudeM: null, altitudeM: null, verticalSpeedMps: null,
      speedMps: null, gForce: null, shields: [], shieldLevelPercent: null, hullPercent: null, h2FuelPercent: null,
      qtFuelPercent: null, boostPercent: null, gearDown: null, gearState: null, vtol: null, vtolState: null,
      masterMode: null, masterModeSpooled: null, quantumTravel: null,
      quantumReady: null, quantumActive: null, missileLock: null,
      subsystems: [],
      annunciators: {
        pwr: null, wpn: null, thr: null, shld: null, cool: null,
        qdrv: null, radr: null, prox: null, hit: null, misl: null,
      },
      manufacturer: null, vehicleType: null, isLanded: null, lightsEnabled: null,
      doorsOpen: null, doorsLocked: null, transformation: null, atmosphericDensity: null,
      ifcs: {
        coupled: null, esp: null, gSafe: null, cruise: null,
        speedLimiter: null, proximityAssist: null, lightAmplification: null,
        gravityCompensation: null, proximityAssistLanding: null,
        stability: null, core: null, windCompensation: null,
        commandBehaviour: null, spacebrakeEnablesBoost: null,
        gSafeDisabledByBoost: null, advancedHudScm: null,
        advancedHudNav: null, advancedHudLabels: null,
        coursePrediction: null,
      },
      countermeasures: { decoy: null, noise: null },
      weapons: {
        presetName: null, gimbalsLocked: null, count: null, readyCount: null,
        staggeredFire: null, precisionLines: null, useLagPips: null,
        useSinglePips: null, useFadingPips: null,
        fallbackConvergenceDistance: null, magnifiedUi: null,
      },
    },
    character: {
      healthPercent: null, heartRateBpm: null, bodyTempC: null,
      oxygenPercent: null, hydrationPercent: null, nutritionPercent: null,
      locomotion: null, crewRole: null, intoxicationLevel: null, operatorMode: null,
    },
    environment: { gravityG: null, pressureKpa: null, ambientTempC: null, radiation: null, radiationLabel: null, breathableAtmosphere: null },
    walletAuec: null,
    simAttitude: null,
    estimates: {
      oxygenMinutes: null, hydrationMinutes: null, nutritionMinutes: null,
      shieldRegenEtaSec: null, hullDamagePerMin: null,
      touchdownSec: null, brakingMarginSec: null, brakingRequiredAltitudeM: null,
      horizontalBrakingDistM: null, brakingShipName: null,
      brakingShipSource: 'default', brakingVerticalIsProxy: true,
    },
  };
}

/**
 * 5.0 gating：僅 gRPC 來源在主選單/載入中時停用警報、語音、錄製與 MFD。
 * 遊戲內 Options/暫停選單（menuOpen）永不 gating（連線遊戲世界不停止）。
 */
export function isTelemetryGated(
  snap: Pick<TelemetrySnapshot, 'source' | 'gameState'>,
): boolean {
  return snap.source === 'grpc'
    && (snap.gameState === 'FRONT_END' || snap.gameState === 'LOADING');
}

/** gating 時的 standby banner 文案；未 gating 回 null。 */
export function telemetryStandbyLabel(
  snap: TelemetrySnapshot, lang?: UiLanguage,
): string | null {
  if (!isTelemetryGated(snap)) return null;
  return snap.gameState === 'LOADING'
    ? t(lang, 'telemetry.standbyLoading')
    : t(lang, 'telemetry.standbyMainMenu');
}

/** NAV master mode 判定（接受 'NAV' 與官方 'NAVIGATION'，大小寫不敏感）。 */
export function isNavMasterMode(masterMode: string | null | undefined): boolean {
  if (!masterMode) return false;
  const m = masterMode.trim().toUpperCase();
  return m === 'NAV' || m === 'NAVIGATION';
}

/**
 * Ship MFD 護盾槽 ↔ QT 資訊槽切換：NAV 模式或 QT aligning/traveling/cooldown
 * 顯示 QT 資訊；SCM/STEALTH/未知且 QT off/idle/缺席顯示方向護盾。
 */
export function shouldShowQtPanel(ship: Pick<ShipState, 'masterMode' | 'quantumTravel'>): boolean {
  if (isNavMasterMode(ship.masterMode)) return true;
  const st = ship.quantumTravel?.state;
  return st === 'aligning' || st === 'traveling' || st === 'cooldown';
}
