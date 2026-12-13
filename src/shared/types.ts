// 共用型別：main / preload / renderer 三方共用。
// 原則：live Telemetry 沒有的欄位一律 nullable，UI 顯示 -- / N/A，不假裝有資料。
// 沒有 pitch/roll（人工地平線不可宣稱）；護盾方向未確認，只標 A-D。

import type { KeyBindingsState, KeySendMode, KeySendResult } from './keyBindings';
export type { KeyBindingsState, KeySendMode, KeySendResult, CockpitButtonId, CockpitKeyBinding } from './keyBindings';
import type { UpdateStatus } from './updater';
export type { UpdateStatus, UpdateStateKind, UpdateManifest } from './updater';

export type Nullable<T> = T | null;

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

export interface ShipState {
  headingDeg: Nullable<number>;
  radarAltitudeM: Nullable<number>;
  altitudeM: Nullable<number>;
  verticalSpeedMps: Nullable<number>;
  speedMps: Nullable<number>;
  gForce: Nullable<number>;
  /** 護盾面 0-100，方向未確認，UI 只標 A/B/C/D。長度可變。 */
  shields: number[];
  hullPercent: Nullable<number>;
  h2FuelPercent: Nullable<number>;
  qtFuelPercent: Nullable<number>;
  boostPercent: Nullable<number>;
  gearDown: Nullable<boolean>;
  vtol: Nullable<boolean>;
  /** 例如 'SCM' / 'NAV'，欄位不存在時 null。 */
  masterMode: Nullable<string>;
  quantumReady: Nullable<boolean>;
  quantumActive: Nullable<boolean>;
  missileLock: Nullable<boolean>;
  subsystems: SubsystemState[];
}

export interface CharacterState {
  healthPercent: Nullable<number>;
  heartRateBpm: Nullable<number>;
  bodyTempC: Nullable<number>;
  oxygenPercent: Nullable<number>;
  hydrationPercent: Nullable<number>;
  nutritionPercent: Nullable<number>;
}

export interface EnvironmentState {
  gravityG: Nullable<number>;
  pressureKpa: Nullable<number>;
  ambientTempC: Nullable<number>;
  /** 輻射等級數值（單位依來源，未確認前僅顯示數值）。 */
  radiation: Nullable<number>;
  radiationLabel: Nullable<string>;
}

export interface TelemetrySnapshot {
  timestamp: number;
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
    fuelMinutes: Nullable<number>;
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
    source: 'none',
    connected: false,
    hz: 0,
    inShip: null,
    shipName: null,
    shardId: null,
    shardName: null,
    shardSource: null,
    ship: {
      headingDeg: null, radarAltitudeM: null, altitudeM: null, verticalSpeedMps: null,
      speedMps: null, gForce: null, shields: [], hullPercent: null, h2FuelPercent: null,
      qtFuelPercent: null, boostPercent: null, gearDown: null, vtol: null,
      masterMode: null, quantumReady: null, quantumActive: null, missileLock: null,
      subsystems: [],
    },
    character: {
      healthPercent: null, heartRateBpm: null, bodyTempC: null,
      oxygenPercent: null, hydrationPercent: null, nutritionPercent: null,
    },
    environment: { gravityG: null, pressureKpa: null, ambientTempC: null, radiation: null, radiationLabel: null },
    walletAuec: null,
    simAttitude: null,
    estimates: {
      oxygenMinutes: null, hydrationMinutes: null, nutritionMinutes: null,
      fuelMinutes: null, shieldRegenEtaSec: null, hullDamagePerMin: null,
      touchdownSec: null, brakingMarginSec: null, brakingRequiredAltitudeM: null,
      horizontalBrakingDistM: null, brakingShipName: null,
      brakingShipSource: 'default', brakingVerticalIsProxy: true,
    },
  };
}

// ---------- 語音 cue ----------

export type VoiceCueKey =
  | 'systems_online' | 'telemetry_connected' | 'telemetry_lost'
  | 'shields_low' | 'shields_critical' | 'shields_restored' | 'hull_critical' | 'fuel_low' | 'fuel_endurance_low' | 'quantum_fuel_low'
  | 'pull_up' | 'terrain' | 'sink_rate' | 'high_g' | 'missile_lock'
  | 'braking_margin_low' | 'brake_now'
  | 'landing_gear_deployed' | 'landing_gear_retracted' | 'vtol_engaged' | 'vtol_disengaged'
  | 'mode_scm' | 'mode_nav' | 'quantum_ready' | 'quantum_active'
  | 'oxygen_low' | 'oxygen_critical' | 'hydration_low' | 'nutrition_low'
  | 'radiation_warning' | 'extreme_temperature' | 'health_low'
  | 'blueprint_drop_reminder';

/** 遊戲本身已有明確音效／播報的 cue：預設關閉，避免與遊戲雙聲；設定頁可手動重開。 */
export const GAME_DUPLICATED_CUES: ReadonlySet<VoiceCueKey> = new Set([
  'systems_online', 'missile_lock',
  'landing_gear_deployed', 'landing_gear_retracted',
  'vtol_engaged', 'vtol_disengaged',
  'mode_scm', 'mode_nav', 'quantum_ready', 'quantum_active',
]);

/** 預設關閉的 cue：遊戲已播報者 + high_g（使用者要求預設關，設定頁可手動開啟）。 */
export const DEFAULT_OFF_CUES: ReadonlySet<VoiceCueKey> = new Set([
  ...GAME_DUPLICATED_CUES, 'high_g',
]);

export interface VoiceCueMeta {
  key: VoiceCueKey;
  labelZh: string;
  categoryZh: string;
  /** speechSynthesis fallback / 自訂語音包對應台詞（英文）。 */
  speechEn: string;
}

export const VOICE_CUES: VoiceCueMeta[] = [
  { key: 'systems_online', labelZh: '系統啟動', categoryZh: '系統連線', speechEn: 'Systems online.' },
  { key: 'telemetry_connected', labelZh: 'Telemetry 已連線問候', categoryZh: '系統連線', speechEn: 'Welcome back. Telemetry connected.' },
  { key: 'telemetry_lost', labelZh: 'Telemetry 中斷', categoryZh: '系統連線', speechEn: 'Telemetry lost.' },
  { key: 'shields_low', labelZh: '護盾偏低', categoryZh: '飛船警報', speechEn: 'Shields low.' },
  { key: 'shields_critical', labelZh: '護盾危急', categoryZh: '飛船警報', speechEn: 'Shields critical.' },
  { key: 'shields_restored', labelZh: '護盾已回復', categoryZh: '飛船警報', speechEn: 'Shields restored.' },
  { key: 'hull_critical', labelZh: '船體危急', categoryZh: '飛船警報', speechEn: 'Hull critical.' },
  { key: 'fuel_low', labelZh: 'H2 燃料不足', categoryZh: '飛船警報', speechEn: 'Fuel low.' },
  { key: 'fuel_endurance_low', labelZh: '燃料續航不足', categoryZh: '飛船警報', speechEn: 'Fuel endurance low.' },
  { key: 'quantum_fuel_low', labelZh: 'QT 燃料不足', categoryZh: '飛船警報', speechEn: 'Quantum fuel low.' },
  { key: 'missile_lock', labelZh: '飛彈鎖定', categoryZh: '飛船警報', speechEn: 'Missile lock.' },
  { key: 'high_g', labelZh: '高 G 力', categoryZh: '飛船警報', speechEn: 'High G warning.' },
  { key: 'pull_up', labelZh: 'GPWS 拉起', categoryZh: 'GPWS 近地', speechEn: 'Pull up. Pull up.' },
  { key: 'terrain', labelZh: 'GPWS 地形', categoryZh: 'GPWS 近地', speechEn: 'Terrain. Terrain.' },
  { key: 'sink_rate', labelZh: '下墜率過高', categoryZh: 'GPWS 近地', speechEn: 'Sink rate.' },
  { key: 'braking_margin_low', labelZh: '煞車餘裕不足', categoryZh: 'GPWS 近地', speechEn: 'Braking margin low.' },
  { key: 'brake_now', labelZh: '立即煞車', categoryZh: 'GPWS 近地', speechEn: 'Brake now.' },
  { key: 'landing_gear_deployed', labelZh: '起落架放下', categoryZh: '座艙狀態回報', speechEn: 'Landing gear deployed.' },
  { key: 'landing_gear_retracted', labelZh: '起落架收起', categoryZh: '座艙狀態回報', speechEn: 'Landing gear retracted.' },
  { key: 'vtol_engaged', labelZh: 'VTOL 啟用', categoryZh: '座艙狀態回報', speechEn: 'V T O L engaged.' },
  { key: 'vtol_disengaged', labelZh: 'VTOL 停用', categoryZh: '座艙狀態回報', speechEn: 'V T O L disengaged.' },
  { key: 'mode_scm', labelZh: 'SCM 模式', categoryZh: '座艙狀態回報', speechEn: 'S C M mode.' },
  { key: 'mode_nav', labelZh: 'NAV 模式', categoryZh: '座艙狀態回報', speechEn: 'Nav mode.' },
  { key: 'quantum_ready', labelZh: '量子跳躍就緒', categoryZh: '座艙狀態回報', speechEn: 'Quantum ready.' },
  { key: 'quantum_active', labelZh: '量子跳躍啟動', categoryZh: '座艙狀態回報', speechEn: 'Quantum jump active.' },
  { key: 'oxygen_low', labelZh: '氧氣不足', categoryZh: '徒步生存與環境', speechEn: 'Oxygen low.' },
  { key: 'oxygen_critical', labelZh: '氧氣危急', categoryZh: '徒步生存與環境', speechEn: 'Oxygen critical.' },
  { key: 'hydration_low', labelZh: '水分不足', categoryZh: '徒步生存與環境', speechEn: 'Hydration low.' },
  { key: 'nutrition_low', labelZh: '食物不足', categoryZh: '徒步生存與環境', speechEn: 'Nutrition low.' },
  { key: 'radiation_warning', labelZh: '輻射警告', categoryZh: '徒步生存與環境', speechEn: 'Radiation warning.' },
  { key: 'extreme_temperature', labelZh: '極端溫度', categoryZh: '徒步生存與環境', speechEn: 'Extreme temperature.' },
  { key: 'health_low', labelZh: '血量偏低', categoryZh: '徒步生存與環境', speechEn: 'Health low.' },
  { key: 'blueprint_drop_reminder', labelZh: '藍圖掉落提醒', categoryZh: '合約', speechEn: 'Blueprint drop reminder. This contract can drop a blueprint you do not have.' },
];

export type AlertLevel = 'INFO' | 'CAUTION' | 'CRITICAL';

export interface AlertEvent {
  id: string;
  key: VoiceCueKey;
  level: AlertLevel;
  titleEn: string;
  titleZh: string;
  detail: string;
  value: Nullable<number>;
  timestamp: number;
}

// ---------- 設定 ----------

export interface Thresholds {
  shieldLowPercent: number;
  shieldCriticalPercent: number;
  hullCriticalPercent: number;
  fuelLowPercent: number;
  /** 燃料續航估算低門檻（分鐘）；跨入時播 fuel_endurance_low 一次。 */
  fuelEnduranceLowMinutes: number;
  qtFuelLowPercent: number;
  highG: number;
  gpwsRadarAltitudeM: number;
  gpwsSinkRateMps: number; // 負值，例如 -18
  oxygenLowPercent: number;
  oxygenCriticalPercent: number;
  hydrationLowPercent: number;
  nutritionLowPercent: number;
  radiationHigh: number;
  tempLowC: number;
  tempHighC: number;
  healthLowPercent: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  shieldLowPercent: 25,
  shieldCriticalPercent: 10,
  hullCriticalPercent: 30,
  fuelLowPercent: 15,
  fuelEnduranceLowMinutes: 15,
  qtFuelLowPercent: 15,
  highG: 6,
  gpwsRadarAltitudeM: 150,
  gpwsSinkRateMps: -18,
  oxygenLowPercent: 95,
  oxygenCriticalPercent: 50,
  hydrationLowPercent: 20,
  nutritionLowPercent: 20,
  radiationHigh: 50,
  tempLowC: -40,
  tempHighC: 60,
  healthLowPercent: 30,
};

export interface AppSettings {
  voiceEnabled: boolean;
  voiceVolume: number; // 0-1
  chimeEnabled: boolean;
  filterStrength: number; // 0-1
  speechSynthesisFallback: boolean;
  /** 系統英文 TTS voice 名稱；空字串 = 自動選 en-US/en-GB 女聲。 */
  speechVoiceName: string;
  combatFocus: boolean;
  cueEnabled: Record<string, boolean>;
  /** cue 預設值版本；<1 強制關遊戲已播報 cue 一次，<2 強制關 high_g 一次。 */
  cueDefaultsVersion: number;
  /** 門檻預設值版本；<1 時舊氧氣預設 25/10 遷移為 95/50（自訂值保留）。 */
  thresholdsDefaultsVersion: number;
  thresholds: Thresholds;
  /** 跨船型專屬門檻：key 為船名（不分大小寫比對）。 */
  shipProfiles: Record<string, Partial<Thresholds>>;
  overlayEnabled: boolean;
  overlaySeconds: number;
  overlayVignette: boolean;
  minimizeToTray: boolean;
  autoWakeOnTelemetry: boolean;
  grpcHost: string;
  grpcPort: number;
  /** 使用者自備外部 .proto 路徑；空字串 = 未設定，降級 Simulator。 */
  protoPath: string;
  gameLogPath: string;
  autoFlushSeconds: number;
  simulatorScenario: Nullable<SimulatorScenario>;
  /** Simulator 預設值版本；<1 時舊設定強制關閉 Simulator 一次（啟動不載入模擬資料）。 */
  simulatorDefaultsVersion: number;
  /** 煞車模型船型手動覆寫（資料集船名）；空字串 = 自動偵測。 */
  shipOverrideName: string;
  /** 艦船資料集遠端更新 URL（JSON）；空字串 = 只提示有新 patch、沿用內建。 */
  shipDataUpdateUrl: string;
  /** 網站橋接 API 開關；預設關，使用者於網站分頁開啟才監聽 loopback。 */
  bridgeEnabled: boolean;
  /** 橋接 API 埠（僅 127.0.0.1）。 */
  bridgePort: number;
  /** 橋接 token（本機設定保存；空字串時 main 啟動自動產生）。 */
  bridgeToken: string;
  /** 座艙一按一鍵 opt-in（預設關＝唯讀；使用者接受 ToS/帳號風險後才開啟）。 */
  keySendEnabled: boolean;
  /** 送鍵模式：postmessage 未聚焦優先；focus-sendinput 切前景後送鍵。 */
  keySendMode: KeySendMode;
}

export function defaultSettings(): AppSettings {
  const cueEnabled: Record<string, boolean> = {};
  for (const c of VOICE_CUES) cueEnabled[c.key] = !DEFAULT_OFF_CUES.has(c.key);
  return {
    voiceEnabled: true,
    voiceVolume: 0.9,
    chimeEnabled: true,
    filterStrength: 0.6,
    speechSynthesisFallback: true,
    speechVoiceName: '',
    combatFocus: false,
    cueEnabled,
    cueDefaultsVersion: 2,
    thresholdsDefaultsVersion: 1,
    thresholds: { ...DEFAULT_THRESHOLDS },
    shipProfiles: {},
    overlayEnabled: true,
    overlaySeconds: 6,
    overlayVignette: true,
    minimizeToTray: false,
    autoWakeOnTelemetry: true,
    grpcHost: '127.0.0.1',
    grpcPort: 2942,
    protoPath: '',
    gameLogPath: '',
    autoFlushSeconds: 30,
    simulatorScenario: null, // 啟動不載入模擬資料；使用者手動選情境才啟用
    simulatorDefaultsVersion: 1,
    shipOverrideName: '',
    shipDataUpdateUrl: '',
    bridgeEnabled: false,
    bridgePort: 2943,
    bridgeToken: '',
    keySendEnabled: false,
    keySendMode: 'postmessage',
  };
}

export function mergeSettings(partial: Partial<AppSettings> | null | undefined): AppSettings {
  const base = defaultSettings();
  if (!partial) return base;
  const cueEnabled = { ...base.cueEnabled, ...(partial.cueEnabled ?? {}) };
  if ((partial.cueDefaultsVersion ?? 0) < 1) {
    for (const key of GAME_DUPLICATED_CUES) cueEnabled[key] = false;
  }
  if ((partial.cueDefaultsVersion ?? 0) < 2) {
    cueEnabled['high_g'] = false;
  }
  const thresholds = { ...base.thresholds, ...(partial.thresholds ?? {}) };
  if ((partial.thresholdsDefaultsVersion ?? 0) < 1
    && thresholds.oxygenLowPercent === 25 && thresholds.oxygenCriticalPercent === 10) {
    // 舊預設（未自訂）遷移至 95/50；自訂值不動。
    thresholds.oxygenLowPercent = DEFAULT_THRESHOLDS.oxygenLowPercent;
    thresholds.oxygenCriticalPercent = DEFAULT_THRESHOLDS.oxygenCriticalPercent;
  }
  const bridgePortRaw = Number(partial.bridgePort ?? base.bridgePort);
  const bridgePort = Number.isInteger(bridgePortRaw) && bridgePortRaw >= 1024 && bridgePortRaw <= 65535
    ? bridgePortRaw : base.bridgePort;
  return {
    ...base,
    ...partial,
    // 舊設定（無版本）強制關閉 Simulator 一次；遷移後手動啟用保留於本次執行，
    // 但 main 啟動時一律清除，不自動恢復模擬。
    simulatorScenario: (partial.simulatorDefaultsVersion ?? 0) < 1
      ? null
      : (partial.simulatorScenario ?? null),
    simulatorDefaultsVersion: 1,
    bridgeEnabled: partial.bridgeEnabled === true,
    // 舊設定無此欄位一律遷移為關閉（唯讀）；只有明確 true 才啟用 opt-in 送鍵。
    keySendEnabled: partial.keySendEnabled === true,
    keySendMode: partial.keySendMode === 'focus-sendinput' ? 'focus-sendinput' : 'postmessage',
    bridgePort,
    bridgeToken: typeof partial.bridgeToken === 'string' ? partial.bridgeToken.slice(0, 128) : '',
    cueEnabled,
    cueDefaultsVersion: 2,
    thresholdsDefaultsVersion: 1,
    thresholds,
    shipProfiles: partial.shipProfiles ?? {},
  };
}

export function resolveThresholds(settings: AppSettings, shipName: Nullable<string>): Thresholds {
  if (!shipName) return settings.thresholds;
  const key = Object.keys(settings.shipProfiles).find(
    (k) => k.toLowerCase() === shipName.toLowerCase(),
  );
  if (!key) return settings.thresholds;
  return { ...settings.thresholds, ...settings.shipProfiles[key] };
}

// ---------- 紀錄器 ----------

export type ActivityEventType =
  | 'ALERT' | 'KILL' | 'DEATH' | 'VEHICLE_DESTROY' | 'ZONE'
  | 'VEHICLE_ENTER' | 'VEHICLE_EXIT' | 'AUEC_CHANGE'
  | 'MISSION_ACCEPTED' | 'MISSION_COMPLETED' | 'MISSION_FAILED' | 'MISSION_REWARD'
  | 'RUN_START' | 'RUN_END' | 'INFO';

export interface ActivityEvent {
  id: string;
  timestamp: number;
  type: ActivityEventType;
  title: string;
  detail?: string;
  auecDelta?: number;
  auecBalance?: number;
  /** 收支標籤（任務名或使用者自訂）；AUEC_CHANGE 未關聯時為「未分類」，可編輯。 */
  label?: string;
  /** 使用者手動編輯過標籤後，自動關聯不再覆寫。 */
  labelEdited?: boolean;
  /** Game.log 解析到的任務名（解析不到不填，不編造）。 */
  missionName?: string;
  /** Game.log 的 MissionId / 合約 ID（若有）。 */
  missionId?: string;
  /** Game.log 獎勵通知金額（Awarded N aUEC，若有）。 */
  rewardAuec?: number;
}

/** 每滿 1 小時結算一筆的收益（自 session 開始起算，不即時跳動）。 */
export interface HourlyEarning {
  /** 第幾小時（1 起算）。 */
  index: number;
  startedAt: number;
  endedAt: number;
  startAuec: Nullable<number>;
  endAuec: Nullable<number>;
  /** 該完整小時淨收支，即該小時的 aUEC/hr。 */
  netAuec: Nullable<number>;
}

export interface RunSegment {
  id: string;
  name: string;
  startedAt: number;
  endedAt: Nullable<number>;
  startAuec: Nullable<number>;
  endAuec: Nullable<number>;
  netAuec: Nullable<number>;
  auecPerHour: Nullable<number>;
}

export interface FlightSession {
  id: string;
  startedAt: number;
  endedAt: Nullable<number>;
  shipName: Nullable<string>;
  startAuec: Nullable<number>;
  endAuec: Nullable<number>;
  netAuec: Nullable<number>;
  /** 最近一個完整小時的結算收益；未滿 1 小時為 null（不即時估算）。 */
  auecPerHour: Nullable<number>;
  /** 每小時結算歷史（每滿 1 小時一筆）。 */
  hourlyEarnings: HourlyEarning[];
  maxSpeedMps: number;
  maxG: number;
  alertCount: number;
  recovered?: boolean;
  events: ActivityEvent[];
  runs: RunSegment[];
}

// ---------- 連線狀態 / IPC 狀態 ----------

export interface ConnectionStatus {
  grpcState: 'no-proto' | 'connecting' | 'connected' | 'error' | 'disabled';
  grpcMessage: string;
  gameLogState: 'watching' | 'not-found' | 'disabled';
  gameLogPath: string;
  gameLogMessage: string;
  customAudioDir: string;
  userDataDir: string;
}

export interface WizardCheck {
  id: 'env' | 'tcp' | 'proto' | 'grpc';
  titleZh: string;
  status: 'ok' | 'warn' | 'error';
  detail: string;
  hint: string;
}

export interface WizardReport {
  checkedAt: number;
  checks: WizardCheck[];
}

export interface UserCfgWriteResult {
  ok: boolean;
  message: string;
  written: string[];
}

export interface ShipDataStatus {
  patch: Nullable<string>;
  fetchedAt: string;
  sources: string[];
  shipCount: number;
  withDecelCount: number;
  shipNames: string[];
  latestPatch: Nullable<string>;
  updateState: 'idle' | 'checking' | 'up-to-date' | 'update-available' | 'updated' | 'error';
  message: string;
}

// ---------- 網站橋接（WolfSCTool） ----------

export const WOLFSC_SITE_URL = 'https://cyrus227.github.io/WolfSCTool/';
export const WOLFSC_SITE_ORIGIN = 'https://cyrus227.github.io';

export interface BridgeStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  /** 本機 API 位址，如 http://127.0.0.1:2943（僅 loopback）。 */
  apiBase: string;
  lastRequestAt: Nullable<number>;
  lastImportAt: Nullable<number>;
  message: string;
}

/** 網站回傳的摘要（藍圖/追蹤物品/合約）；只接受白名單欄位，main 端淨化後保存。 */
export interface WebsiteImportSummary {
  blueprintsObtained: Nullable<number>;
  blueprintsTotal: Nullable<number>;
  trackedItems: Nullable<number>;
  contractsAccepted: Nullable<number>;
  contractsCompleted: Nullable<number>;
  contractsFailed: Nullable<number>;
  estimatedIncomeAuec: Nullable<number>;
  playtimeHours: Nullable<number>;
  blueprintNames: string[];
  trackedItemNames: string[];
  /** 合約→歷史掉落藍圖對照（web 明細；mfd 接取時查未取得者提醒）。 */
  contractBlueprintDrops: ContractBlueprintDrop[];
  updatedAt: number;
}

export interface ContractBlueprintDrop {
  contract: string;
  blueprints: { name: string; found: boolean }[];
}

/** mfd 藍圖掉落提醒一行摘要（明細在 web）。 */
export interface BlueprintReminder {
  contract: string;
  missingCount: number;
  /** 未取得藍圖名（最多 3 個摘要顯示）。 */
  missingNames: string[];
  at: number;
}

/** 語言包載入狀態（設定頁顯示；找不到降級原文比對）。 */
export interface LocalizationStatus {
  state: 'loaded' | 'not-found';
  lang: Nullable<string>;
  mappedContracts: number;
  message: string;
}

/** 玩法分類（第二期玩法時薪；classifyContract 自動分類，web 可改分類覆寫）。 */
export type PlaystyleCategory =
  | 'cargo' | 'salvage' | 'mining' | 'bounty' | 'investigation' | 'other';

/** 單一玩法彙總（groupPlaystyles 輸出；perHour 無耗時依據為 null，不編造）。 */
export interface PlaystyleStat {
  category: PlaystyleCategory;
  labelZh: string;
  completions: number;
  /** 該玩法全部合約 totalIncome 合計（含未標記平攤 allocated）。 */
  totalIncomeAuec: number;
  /** 有耗時依據合約的估計總耗時合計；全無依據為 null。 */
  estimatedTotalDurationMs: Nullable<number>;
  /** 有耗時依據合約的收入 / 其估計總耗時（小時）；無依據為 null。 */
  perHourAuec: Nullable<number>;
  contractCount: number;
}

/** 單一合約實測統計（橋接 /api/state contractStats.contracts 元素）。 */
export interface ContractStat {
  /** 英文 canonical 合約名（語言包正規化後；無語言包為原文）。 */
  name: string;
  /** 玩法分類（關鍵字自動分類；web 可覆寫後重算）。 */
  category: PlaystyleCategory;
  accepted: number;
  completions: number;
  failed: number;
  /** 已標記到此合約的正收入合計。 */
  taggedIncomeAuec: number;
  /** 未標記收入依完成次數比例平攤到此合約的金額。 */
  allocatedUntaggedAuec: number;
  /** tagged + allocated。 */
  totalIncomeAuec: number;
  /** 成功配對接取→完成的筆數（耗時估計依據）。 */
  pairedDurations: number;
  avgDurationMs: Nullable<number>;
  /** avgDuration × completions 估計總耗時；無配對為 null。 */
  estimatedTotalDurationMs: Nullable<number>;
  /** totalIncome / 估計總耗時（小時）；無耗時依據為 null，不編造。 */
  perHourAuec: Nullable<number>;
  lastCompletedAt: Nullable<number>;
}

export interface ContractStatsSummary {
  generatedAt: number;
  totals: {
    completions: number;
    taggedIncomeAuec: number;
    untaggedIncomeAuec: number;
    /** 未標記收入是否已平攤（無完成合約時為 false，金額保留未分配）。 */
    untaggedAllocated: boolean;
  };
  /** 依 perHourAuec 降冪（null 在後），上限 200。明細排行在 web 顯示。 */
  contracts: ContractStat[];
}

// ---------- 黑盒子（第三期：事件前 5 分鐘 + 後 60 秒回放紀錄） ----------

export type BlackBoxTriggerKind = 'DEATH' | 'VEHICLE_DESTROY' | 'CRITICAL';

/** 4Hz 降頻樣本；缺欄位保留 null，不編造。t 為 epoch ms。 */
export interface BlackBoxSample {
  t: number;
  speedMps: Nullable<number>;
  altitudeM: Nullable<number>;
  radarAltitudeM: Nullable<number>;
  verticalSpeedMps: Nullable<number>;
  gForce: Nullable<number>;
  inShip: Nullable<boolean>;
  healthPercent: Nullable<number>;
}

export interface BlackBoxEvent {
  t: number;
  kind: 'alert' | 'activity' | 'trigger';
  level: Nullable<AlertLevel>;
  title: string;
  detail: Nullable<string>;
}

export interface BlackBoxTrigger {
  kind: BlackBoxTriggerKind;
  title: string;
  at: number;
}

export interface BlackBoxSummary {
  id: string;
  triggerKind: BlackBoxTriggerKind;
  title: string;
  triggeredAt: number;
  /** 樣本涵蓋起訖（前 5 分鐘緩衝至觸發後 60 秒；無樣本時為觸發時刻）。 */
  startedAt: number;
  endedAt: number;
  sampleCount: number;
  eventCount: number;
}

export interface BlackBoxRecord extends BlackBoxSummary {
  /** 合併的全部觸發（擷取期間新觸發延長/合併，不重複建檔）。 */
  triggers: BlackBoxTrigger[];
  samples: BlackBoxSample[];
  events: BlackBoxEvent[];
}

/** mfd 摘要：黑盒子總數 + 最新一筆（明細回放在 web）。 */
export interface BlackBoxStateSummary {
  count: number;
  latest: Nullable<BlackBoxSummary>;
}

export interface AppState {
  shipData: ShipDataStatus;
  snapshot: TelemetrySnapshot;
  settings: AppSettings;
  connection: ConnectionStatus;
  recentAlerts: AlertEvent[];
  /** 本次推送新觸發的警報（語音/疊加層用，renderer 以 id 去重）。 */
  newAlerts: AlertEvent[];
  currentSession: Nullable<FlightSession>;
  sessions: FlightSession[];
  activeRun: Nullable<RunSegment>;
  bridge: BridgeStatus;
  websiteImport: Nullable<WebsiteImportSummary>;
  localization: LocalizationStatus;
  /** 最高實測時薪合約一行摘要（明細排行在 web，避免重複顯示）。 */
  topContract: Nullable<ContractStat>;
  /** 最高玩法時薪一行摘要（all 窗；明細在 web）。 */
  topPlaystyle: Nullable<PlaystyleStat>;
  /** 黑盒子最新事件一行摘要（回放明細在 web）。 */
  blackboxSummary: BlackBoxStateSummary;
  blueprintReminder: Nullable<BlueprintReminder>;
  /** actionmaps.xml 四按鈕綁定狀態（唯讀解析）。 */
  keyBindings: KeyBindingsState;
  /** 最近一次一按一鍵結果；尚未送鍵為 null。 */
  lastKeySend: Nullable<KeySendResult>;
  /** Updater 狀態（公開 release repo；啟動檢查失敗靜默）。 */
  updater: UpdateStatus;
  /** true = 唯讀（keySendEnabled 關）；false = opt-in 一按一鍵已啟用。 */
  readonlyMode: boolean;
}

export function fmtNum(v: Nullable<number> | undefined, digits = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '--';
  return v.toFixed(digits);
}

export function fmtAuec(v: Nullable<number> | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '--';
  return Math.round(v).toLocaleString('en-US');
}

export function fmtDuration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
