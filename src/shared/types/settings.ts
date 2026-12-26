import type { Nullable } from './common';
import type { SimulatorScenario } from './telemetry';
import {
  DEFAULT_OFF_CUES, EXPERIMENTAL_CUES, GAME_DUPLICATED_CUES, VOICE_CUES,
} from './alerts';
import {
  LayoutProfilesSettings, sanitizeLayoutProfiles,
} from '../gridLayout';
import { OVERLAY_QT_DEFAULTS, clampOverlayQtSettings } from '../overlayQt';
import { DEFAULT_MFD_THEME, MfdThemeId, normalizeMfdTheme } from '../themes';
import {
  DEFAULT_UI_LANGUAGE, UiLanguage, normalizeUiLanguage,
} from '../i18n';

export type { LayoutProfilesSettings } from '../gridLayout';
export type { MfdThemeId } from '../themes';

// ---------- 設定 ----------

export interface Thresholds {
  shieldLowPercent: number;
  shieldCriticalPercent: number;
  hullCriticalPercent: number;
  fuelLowPercent: number;
  qtFuelLowPercent: number;
  highG: number;
  gpwsRadarAltitudeM: number;
  /** 起落架未放下提醒雷達高度門檻（m）；低於此高度且低速/下降時提醒。 */
  gearReminderAltitudeM: number;
  gpwsSinkRateMps: number; // 負值，例如 -18
  oxygenLowPercent: number;
  oxygenCriticalPercent: number;
  hydrationLowPercent: number;
  nutritionLowPercent: number;
  radiationHigh: number;
  /** 體溫門檻 °C：失溫警告/危急、過熱警告/危急。 */
  bodyTempLowC: number;
  bodyTempCriticalLowC: number;
  bodyTempHighC: number;
  bodyTempCriticalHighC: number;
  healthLowPercent: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  shieldLowPercent: 25,
  shieldCriticalPercent: 10,
  hullCriticalPercent: 30,
  fuelLowPercent: 15,
  qtFuelLowPercent: 15,
  highG: 6,
  gpwsRadarAltitudeM: 150,
  gearReminderAltitudeM: 50,
  gpwsSinkRateMps: -18,
  oxygenLowPercent: 70,
  oxygenCriticalPercent: 50,
  hydrationLowPercent: 20,
  nutritionLowPercent: 20,
  radiationHigh: 50,
  bodyTempLowC: 35.5,
  bodyTempCriticalLowC: 33.0,
  bodyTempHighC: 38.5,
  bodyTempCriticalHighC: 40.5,
  healthLowPercent: 30,
};

/** 手動標記全域快捷鍵白名單（預設關閉；永不含與 Windows 衝突或既有快捷鍵）。 */
export const MARK_MOMENT_HOTKEY_PRESETS = [
  { value: '', labelZh: '關閉（預設）' },
  { value: 'Control+Shift+B', labelZh: 'Ctrl+Shift+B' },
  { value: 'Control+Shift+K', labelZh: 'Ctrl+Shift+K' },
  { value: 'Control+Alt+M', labelZh: 'Ctrl+Alt+M' },
  { value: 'F9', labelZh: 'F9' },
] as const;

export type MarkMomentHotkeyPreset =
  (typeof MARK_MOMENT_HOTKEY_PRESETS)[number]['value'];

export interface AppSettings {
  voiceEnabled: boolean;
  voiceVolume: number; // 0-1
  chimeEnabled: boolean;
  filterStrength: number; // 0-1
  speechSynthesisFallback: boolean;
  /** 系統英文 TTS voice 名稱；空字串 = 自動選 en-US/en-GB 女聲。 */
  speechVoiceName: string;
  combatFocus: boolean;
  /** 飛行階段聚焦（Spotlight）：強調相關面板、其餘變暗；不移動版面。 */
  flightSpotlight: boolean;
  /** 手動標記全域快捷鍵（白名單 preset；'' = 關閉，預設）。 */
  markMomentHotkey: MarkMomentHotkeyPreset;
  cueEnabled: Record<string, boolean>;
  /** cue 預設值版本；<1 強制關遊戲已播報 cue，<2 強制關 high_g，<3 強制開 VTOL，<4 強制關 EXPERIMENTAL_CUES（各一次）。 */
  cueDefaultsVersion: number;
  /** 門檻預設值版本；<1 時舊氧氣預設 25/10、<2 時舊預設 95 遷移為 70/50（自訂值保留）。 */
  thresholdsDefaultsVersion: number;
  thresholds: Thresholds;
  /** 跨船型專屬門檻：key 為船名（不分大小寫比對）。 */
  shipProfiles: Record<string, Partial<Thresholds>>;
  overlayEnabled: boolean;
  overlaySeconds: number;
  overlayVignette: boolean;
  /** TASK-010S5 Overlay QT 錨點（視窗百分比；x 5-95、y 0-90）。 */
  overlayQtX: number;
  overlayQtY: number;
  /** ETA 底框不透明度 0-1（0 = 全透明，明確值必須保留）。 */
  overlayQtEtaOpacity: number;
  /** QT 使用者縮放 0.5-2（再乘解析度係數）。 */
  overlayQtScale: number;
  minimizeToTray: boolean;
  autoWakeOnTelemetry: boolean;
  grpcHost: string;
  grpcPort: number;
  /** 5.0 Game Telemetry passphrase（僅存本機 userData；勿外洩/勿入 log/橋接）。 */
  telemetryPassphrase: string;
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
  /**
   * SC 5.0 TriggerGameAction 控制開關（預設 true；使用者可於設定頁關閉）。
   * 遊戲內 Telemetry Actions opt-in 為遊戲端閘門，main ActionGate 另行驗證。
   */
  actionsEnabled: boolean;
  /** 遊戲未執行時自動下載/套用更新並重啟（預設 true；相依變更仍需手動確認）。 */
  autoUpdateWhenIdle: boolean;
  /** Suit HUD 12 槽 Emote 卡：actionName 或標籤（如 'Salute'）；null = 空槽。 */
  emoteSlots: (string | null)[];
  /** Grid-snapping 版面 profile：直式/橫式各自保存（TASK-010J）。 */
  layoutProfiles: LayoutProfilesSettings;
  /** 首次啟動使用引導是否已完成／略過（TASK-010Q；缺欄位 = 未完成）。 */
  onboardingDone?: boolean;
  /** MFD 視覺主題（見 src/shared/themes.ts；預設 instrument）。 */
  theme: MfdThemeId;
  /** UI language (TASK-019A; default 'zh-TW', see src/shared/i18n.ts). */
  language: UiLanguage;
}

export const DEFAULT_EMOTE_SLOTS: (string | null)[] = [
  'Salute', null, null, null, null, null, null, null, null, null, null, null,
];

/** emoteSlots 正規化：恆長 12；非字串/空字串 -> null，字串 trim 並截斷。 */
export function normalizeEmoteSlots(value: unknown): (string | null)[] {
  if (!Array.isArray(value)) return [...DEFAULT_EMOTE_SLOTS];
  const out: (string | null)[] = value.slice(0, 12).map((v) => {
    if (typeof v !== 'string') return null;
    const trimmed = v.trim().slice(0, 128);
    return trimmed ? trimmed : null;
  });
  while (out.length < 12) out.push(null);
  return out;
}

/** cue 預設值現行版本（TASK-010P 起為 4：EXPERIMENTAL_CUES 預設關）。 */
export const CURRENT_CUE_DEFAULTS_VERSION = 4;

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
    flightSpotlight: true,
    markMomentHotkey: '',
    cueEnabled,
    cueDefaultsVersion: CURRENT_CUE_DEFAULTS_VERSION,
    thresholdsDefaultsVersion: 2,
    thresholds: { ...DEFAULT_THRESHOLDS },
    shipProfiles: {},
    overlayEnabled: true,
    overlaySeconds: 6,
    overlayVignette: true,
    overlayQtX: OVERLAY_QT_DEFAULTS.x,
    overlayQtY: OVERLAY_QT_DEFAULTS.y,
    overlayQtEtaOpacity: OVERLAY_QT_DEFAULTS.etaOpacity,
    overlayQtScale: OVERLAY_QT_DEFAULTS.scale,
    minimizeToTray: false,
    autoWakeOnTelemetry: true,
    grpcHost: '127.0.0.1',
    grpcPort: 2942,
    telemetryPassphrase: '',
    gameLogPath: '',
    autoFlushSeconds: 30,
    simulatorScenario: null, // 啟動不載入模擬資料；使用者手動選情境才啟用
    simulatorDefaultsVersion: 1,
    shipOverrideName: '',
    shipDataUpdateUrl: '',
    bridgeEnabled: false,
    bridgePort: 2943,
    bridgeToken: '',
    actionsEnabled: true,
    autoUpdateWhenIdle: true,
    emoteSlots: [...DEFAULT_EMOTE_SLOTS],
    layoutProfiles: { portrait: {}, landscape: {} },
    onboardingDone: false,
    theme: DEFAULT_MFD_THEME,
    language: DEFAULT_UI_LANGUAGE,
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
  if ((partial.cueDefaultsVersion ?? 0) < 3) {
    cueEnabled['vtol_engaged'] = true;
    cueEnabled['vtol_disengaged'] = true;
  }
  if ((partial.cueDefaultsVersion ?? 0) < 4) {
    for (const key of EXPERIMENTAL_CUES) cueEnabled[key] = false;
  }
  // 已移除 cue 的遺留開關不帶入，儲存時即消失。
  delete cueEnabled['fuel_endurance_low'];
  delete cueEnabled['extreme_temperature'];
  delete cueEnabled['pull_up'];
  delete cueEnabled['brake_now'];
  // thresholds 只取 DEFAULT_THRESHOLDS 的鍵：遺留鍵（如舊續航門檻）儲存時即消失。
  const thresholds = { ...base.thresholds };
  for (const key of Object.keys(DEFAULT_THRESHOLDS) as (keyof Thresholds)[]) {
    const v = partial.thresholds?.[key];
    if (typeof v === 'number') thresholds[key] = v;
  }
  if ((partial.thresholdsDefaultsVersion ?? 0) < 1
    && thresholds.oxygenLowPercent === 25 && thresholds.oxygenCriticalPercent === 10) {
    // 舊預設（未自訂）遷移至現行預設 70/50；自訂值不動。
    thresholds.oxygenLowPercent = DEFAULT_THRESHOLDS.oxygenLowPercent;
    thresholds.oxygenCriticalPercent = DEFAULT_THRESHOLDS.oxygenCriticalPercent;
  }
  if ((partial.thresholdsDefaultsVersion ?? 0) < 2
    && thresholds.oxygenLowPercent === 95) {
    // TASK-010R：舊預設 95% 一次遷移至 70%；自訂值（如 80）保留。
    thresholds.oxygenLowPercent = DEFAULT_THRESHOLDS.oxygenLowPercent;
  }
  const bridgePortRaw = Number(partial.bridgePort ?? base.bridgePort);
  const bridgePort = Number.isInteger(bridgePortRaw) && bridgePortRaw >= 1024 && bridgePortRaw <= 65535
    ? bridgePortRaw : base.bridgePort;
  // 明確白名單組裝（不 spread partial）：舊 settings.json 中已移除功能的
  // 遺留鍵不會被帶入，儲存時即消失；未知鍵一律丟棄。
  return {
    voiceEnabled: partial.voiceEnabled ?? base.voiceEnabled,
    voiceVolume: partial.voiceVolume ?? base.voiceVolume,
    chimeEnabled: partial.chimeEnabled ?? base.chimeEnabled,
    filterStrength: partial.filterStrength ?? base.filterStrength,
    speechSynthesisFallback: partial.speechSynthesisFallback ?? base.speechSynthesisFallback,
    speechVoiceName: partial.speechVoiceName ?? base.speechVoiceName,
    combatFocus: partial.combatFocus ?? base.combatFocus,
    flightSpotlight: partial.flightSpotlight ?? base.flightSpotlight,
    markMomentHotkey: MARK_MOMENT_HOTKEY_PRESETS.some(
      (p) => p.value === partial.markMomentHotkey,
    ) ? partial.markMomentHotkey as MarkMomentHotkeyPreset : '',    cueEnabled,
    cueDefaultsVersion: CURRENT_CUE_DEFAULTS_VERSION,
    thresholdsDefaultsVersion: 2,
    thresholds,
    shipProfiles: partial.shipProfiles ?? {},
    overlayEnabled: partial.overlayEnabled ?? base.overlayEnabled,
    overlaySeconds: partial.overlaySeconds ?? base.overlaySeconds,
    overlayVignette: partial.overlayVignette ?? base.overlayVignette,
    // TASK-010S5: clamp + 非有限值回預設；明確 0（透明度）保留。
    ...clampOverlayQtSettings(partial),
    minimizeToTray: partial.minimizeToTray ?? base.minimizeToTray,
    autoWakeOnTelemetry: partial.autoWakeOnTelemetry ?? base.autoWakeOnTelemetry,
    grpcHost: partial.grpcHost ?? base.grpcHost,
    grpcPort: partial.grpcPort ?? base.grpcPort,
    telemetryPassphrase: typeof partial.telemetryPassphrase === 'string' ? partial.telemetryPassphrase.slice(0, 512) : '',
    gameLogPath: partial.gameLogPath ?? base.gameLogPath,
    autoFlushSeconds: partial.autoFlushSeconds ?? base.autoFlushSeconds,
    // 舊設定（無版本）強制關閉 Simulator 一次；遷移後手動啟用保留於本次執行，
    // 但 main 啟動時一律清除，不自動恢復模擬。
    simulatorScenario: (partial.simulatorDefaultsVersion ?? 0) < 1
      ? null
      : (partial.simulatorScenario ?? null),
    simulatorDefaultsVersion: 1,
    shipOverrideName: partial.shipOverrideName ?? base.shipOverrideName,
    shipDataUpdateUrl: partial.shipDataUpdateUrl ?? base.shipDataUpdateUrl,
    bridgeEnabled: partial.bridgeEnabled === true,
    bridgePort,
    bridgeToken: typeof partial.bridgeToken === 'string' ? partial.bridgeToken.slice(0, 128) : '',
    // 控制開關預設開：僅明確 boolean 才覆寫（false 必須被尊重）；
    // 缺欄位/非 boolean 用預設 true（遺留鍵由上方白名單組裝自然丟棄）。
    actionsEnabled: typeof partial.actionsEnabled === 'boolean'
      ? partial.actionsEnabled : base.actionsEnabled,
    autoUpdateWhenIdle: typeof partial.autoUpdateWhenIdle === 'boolean'
      ? partial.autoUpdateWhenIdle : base.autoUpdateWhenIdle,
    emoteSlots: normalizeEmoteSlots(partial.emoteSlots),
    // 版面 profile 嚴格 sanitize：只接受 portrait/landscape 與合法
    // LayoutPageId，逐頁以 gridLayout 引擎驗證，永不 spread 原始值。
    layoutProfiles: sanitizeLayoutProfiles(partial.layoutProfiles),
    // TASK-010S3: never reset on upgrade — explicit true stays true;
    // a pre-onboarding settings file (other keys, no field) is an
    // existing install, not a first launch.
    onboardingDone: partial.onboardingDone === true
      || (partial.onboardingDone === undefined
        && Object.keys(partial).length > 0),
    theme: normalizeMfdTheme(partial.theme),
    language: normalizeUiLanguage(partial.language),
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
