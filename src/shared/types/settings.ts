import type { Nullable } from './common';
import type { SimulatorScenario } from './telemetry';
import { DEFAULT_OFF_CUES, GAME_DUPLICATED_CUES, VOICE_CUES } from './alerts';
import type { KeySendMode } from '../keyBindings';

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
