import type { Nullable } from './common';

// ---------- 語音 cue ----------

export type VoiceCueKey =
  | 'systems_online' | 'telemetry_connected' | 'telemetry_lost'
  | 'shields_low' | 'shields_critical' | 'shields_restored' | 'hull_critical' | 'fuel_low' | 'quantum_fuel_low'
  | 'terrain' | 'sink_rate' | 'high_g' | 'missile_lock'
  | 'braking_margin_low'
  | 'landing_gear_deployed' | 'landing_gear_retracted' | 'vtol_engaged' | 'vtol_disengaged'
  | 'mode_scm' | 'mode_nav' | 'quantum_ready' | 'quantum_active'
  | 'oxygen_low' | 'oxygen_critical' | 'hydration_low' | 'nutrition_low'
  | 'radiation_warning' | 'overheat_warning' | 'hypothermia_warning' | 'health_low'
  | 'blueprint_drop_reminder'
  | 'ship_boarding_status' | 'deploy_landing_gear' | 'countermeasures_low'
  | 'doors_open' | 'proximity_warning' | 'intoxication_warning' | 'player_death'
  | 'shield_face_down' | 'qt_t_minus' | 'qt_aligning' | 'qt_traveling' | 'qt_cooldown'
  | 'armistice_left' | 'contract_timeout_low' | 'crimestat_gained'
  | 'qt_spool_ready' | 'engines_still_on';

/** 遊戲本身已有明確音效／播報的 cue：預設關閉，避免與遊戲雙聲；設定頁可手動重開。 */
export const GAME_DUPLICATED_CUES: ReadonlySet<VoiceCueKey> = new Set([
  'systems_online', 'missile_lock',
  'landing_gear_deployed', 'landing_gear_retracted',
  'mode_scm', 'mode_nav', 'quantum_ready', 'quantum_active',
]);

/** 下降／進場啟發式 cue（TASK-010P）：推斷可能誤報，預設關閉，設定頁標示 Experimental。 */
export const EXPERIMENTAL_CUES: ReadonlySet<VoiceCueKey> = new Set([
  'terrain', 'sink_rate',
  'braking_margin_low', 'deploy_landing_gear',
]);

/** 預設關閉的 cue：遊戲已播報者 + high_g + player_death + EXPERIMENTAL_CUES（設定頁可手動開啟）。 */
export const DEFAULT_OFF_CUES: ReadonlySet<VoiceCueKey> = new Set([
  ...GAME_DUPLICATED_CUES, ...EXPERIMENTAL_CUES, 'high_g', 'player_death',
  // 5.0 QT 狀態轉換 cue 預設關（遊戲已有 QT 音效）；qt_t_minus 倒數預設開。
  // qt_traveling 預設開：跳躍開始播報預估航行時間（ETA）。
  'qt_aligning', 'qt_cooldown',
  // 離開停火區預設關（進出頻繁易吵）；合約逾時與 CrimeStat 上升預設開。
  'armistice_left',
  // 船門未關預設關（TASK-010H2 實機回饋）；設定頁可手動開啟。
  'doors_open',
]);

/** QT ETA 時長台詞（不含 ETA 前綴）：125 -> '2 minutes 5 seconds.'。 */
export function formatEtaDurationSpeech(etaSeconds: number): string {
  const total = Math.max(1, Math.round(etaSeconds));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  const parts: string[] = [];
  if (minutes > 0) parts.push(`${minutes} minute${minutes === 1 ? '' : 's'}`);
  if (seconds > 0 || minutes === 0) {
    parts.push(`${seconds} second${seconds === 1 ? '' : 's'}`);
  }
  return `${parts.join(' ')}.`;
}

/** QT 跳躍開始 ETA 播報台詞：125 -> 'ETA 2 minutes 5 seconds.'。 */
export function formatEtaSpeech(etaSeconds: number): string {
  return `ETA ${formatEtaDurationSpeech(etaSeconds)}`;
}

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
  { key: 'shields_low', labelZh: '護盾偏低', categoryZh: '飛船警報', speechEn: 'Shields.' },
  { key: 'shields_critical', labelZh: '護盾危急', categoryZh: '飛船警報', speechEn: 'Shields critical!' },
  { key: 'shields_restored', labelZh: '護盾已回復', categoryZh: '飛船警報', speechEn: 'Shields restored.' },
  { key: 'hull_critical', labelZh: '船體危急', categoryZh: '飛船警報', speechEn: 'Hull critical!' },
  { key: 'fuel_low', labelZh: 'H2 燃料不足', categoryZh: '飛船警報', speechEn: 'Fuel low.' },
  { key: 'quantum_fuel_low', labelZh: 'QT 燃料不足', categoryZh: '飛船警報', speechEn: 'Quantum fuel low.' },
  { key: 'missile_lock', labelZh: '飛彈鎖定', categoryZh: '飛船警報', speechEn: 'Missile lock.' },
  { key: 'high_g', labelZh: '高 G 力', categoryZh: '飛船警報', speechEn: 'High G warning.' },
  { key: 'terrain', labelZh: 'GPWS 地形', categoryZh: 'GPWS 近地', speechEn: 'Terrain. Terrain.' },
  { key: 'sink_rate', labelZh: '下墜率過高', categoryZh: 'GPWS 近地', speechEn: 'Sink rate.' },
  { key: 'braking_margin_low', labelZh: '煞車餘裕不足', categoryZh: 'GPWS 近地', speechEn: 'Braking margin low.' },
  { key: 'landing_gear_deployed', labelZh: '起落架放下', categoryZh: '座艙狀態回報', speechEn: 'Landing gear deployed.' },
  { key: 'landing_gear_retracted', labelZh: '起落架收起', categoryZh: '座艙狀態回報', speechEn: 'Landing gear retracted.' },
  { key: 'vtol_engaged', labelZh: 'VTOL 啟用', categoryZh: '座艙狀態回報', speechEn: 'Vee-tol engaged.' },
  { key: 'vtol_disengaged', labelZh: 'VTOL 停用', categoryZh: '座艙狀態回報', speechEn: 'Vee-tol disengaged.' },
  { key: 'mode_scm', labelZh: 'SCM 模式', categoryZh: '座艙狀態回報', speechEn: 'S C M mode.' },
  { key: 'mode_nav', labelZh: 'NAV 模式', categoryZh: '座艙狀態回報', speechEn: 'Nav mode.' },
  { key: 'quantum_ready', labelZh: '量子跳躍就緒', categoryZh: '座艙狀態回報', speechEn: 'Quantum ready.' },
  { key: 'quantum_active', labelZh: '量子跳躍啟動', categoryZh: '座艙狀態回報', speechEn: 'Quantum jump active.' },
  { key: 'oxygen_low', labelZh: '氧氣不足', categoryZh: '徒步生存與環境', speechEn: 'Oxygen.' },
  { key: 'oxygen_critical', labelZh: '氧氣危急', categoryZh: '徒步生存與環境', speechEn: 'Oxygen critical.' },
  { key: 'hydration_low', labelZh: '水分不足', categoryZh: '徒步生存與環境', speechEn: 'Hydration.' },
  { key: 'nutrition_low', labelZh: '食物不足', categoryZh: '徒步生存與環境', speechEn: 'Nutrition.' },
  { key: 'radiation_warning', labelZh: '輻射警告', categoryZh: '徒步生存與環境', speechEn: 'Radiation.' },
  { key: 'overheat_warning', labelZh: '過熱警告', categoryZh: '徒步生存與環境', speechEn: 'Overheat.' },
  { key: 'hypothermia_warning', labelZh: '失溫警告', categoryZh: '徒步生存與環境', speechEn: 'Hypothermia.' },
  { key: 'health_low', labelZh: '血量偏低', categoryZh: '徒步生存與環境', speechEn: 'Health low.' },
  { key: 'blueprint_drop_reminder', labelZh: '藍圖掉落提醒', categoryZh: '合約', speechEn: 'Blueprint available.' },
  { key: 'ship_boarding_status', labelZh: '登船狀態回報', categoryZh: '座艙狀態回報', speechEn: 'Welcome aboard.' },
  { key: 'deploy_landing_gear', labelZh: '起落架未放下提醒', categoryZh: '飛船警報', speechEn: 'Deploy landing gear.' },
  { key: 'countermeasures_low', labelZh: '反制措施不足', categoryZh: '飛船警報', speechEn: 'Countermeasures low.' },
  { key: 'doors_open', labelZh: '船門未關警告', categoryZh: '飛船警報', speechEn: 'Warning. Ship doors are open.' },
  { key: 'proximity_warning', labelZh: '碰撞警告', categoryZh: '飛船警報', speechEn: 'Collision alert.' },
  { key: 'intoxication_warning', labelZh: '醉酒警告', categoryZh: '徒步生存與環境', speechEn: 'Blood drug level.' },
  { key: 'player_death', labelZh: '死亡語音', categoryZh: '徒步生存與環境', speechEn: 'Vital signs lost.' },
  { key: 'shield_face_down', labelZh: '護盾面失效（方向）', categoryZh: '飛船警報', speechEn: 'Shield down.' },
  { key: 'qt_t_minus', labelZh: 'QT 到達倒數', categoryZh: '座艙狀態回報', speechEn: 'Quantum arrival imminent.' },
  { key: 'qt_aligning', labelZh: 'QT 對準中', categoryZh: '座艙狀態回報', speechEn: 'Quantum aligning.' },
  { key: 'qt_traveling', labelZh: 'QT 預估到達時間（ETA）', categoryZh: '座艙狀態回報', speechEn: 'Quantum traveling.' },
  { key: 'qt_cooldown', labelZh: 'QT 冷卻中', categoryZh: '座艙狀態回報', speechEn: 'Quantum drive cooldown.' },
  { key: 'armistice_left', labelZh: '離開停火區', categoryZh: '座艙狀態回報', speechEn: 'Leaving armistice zone.' },
  { key: 'contract_timeout_low', labelZh: '合約即將逾時', categoryZh: '合約', speechEn: 'Contract timeout warning.' },
  { key: 'crimestat_gained', labelZh: 'CrimeStat 上升', categoryZh: '合約', speechEn: 'Crime stat increased.' },
  { key: 'qt_spool_ready', labelZh: 'QT 系統就緒', categoryZh: '座艙狀態回報', speechEn: 'Ready.' },
  { key: 'engines_still_on', labelZh: '下船引擎未關', categoryZh: '座艙狀態回報', speechEn: 'Engines.' },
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
  /** 組合式自訂語音片段鍵（如 hydrogen + num_70 + num_6 + percent）；缺檔時走 TTS。 */
  voiceClips?: string[];
  /** TTS fallback 專用英文台詞（覆寫 cue 預設 speechEn）。 */
  speechEnOverride?: string;
  /** true 時語音引擎不播 chime/beep 前導音（如 qt_t_minus 5..1 倒數）。 */
  suppressChime?: boolean;
}

// ---------- Custom Voice Pack Manager (TASK-018) ----------

export type VoicePackTier = 'default' | 'optional';

export interface VoicePackClipEntry {
  key: string;
  category: string;
  text: string;
  tier: VoicePackTier;
  installedExt: 'mp3' | 'wav' | 'ogg' | null;
  sizeBytes: number | null;
}

export interface VoicePackTierSummary {
  total: number;
  installed: number;
  missing: VoicePackClipEntry[];
}

export interface VoicePackScanResult {
  defaultPack: VoicePackTierSummary;
  optionalPack: VoicePackTierSummary;
  unknownFiles: string[];
  catalogError: string | null;
}

export type VoicePackSkipReason =
  | 'unrecognized_key' | 'unsupported_ext' | 'too_large' | 'invalid_name';

export interface VoicePackImportSkipped {
  name: string;
  reason: VoicePackSkipReason;
}

export interface VoicePackImportResult {
  imported: number;
  overwritten: number;
  skipped: VoicePackImportSkipped[];
  error: string | null;
}

export interface VoicePackImportResponse {
  cancelled: boolean;
  result?: VoicePackImportResult;
  scan?: VoicePackScanResult;
}
