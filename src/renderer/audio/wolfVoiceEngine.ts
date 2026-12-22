import {
  AlertEvent, AppSettings, VOICE_CUES, VoiceCueKey, formatEtaDurationSpeech,
} from '../../shared/types';

// Wolf MFD 離線語音引擎：
// - 不產生/不下載語音檔，不使用未授權 TTS endpoint。
// - 優先播放使用者自訂音檔 userData/custom-audio/<key>.(mp3|wav|ogg)（經 main IPC 讀取）。
// - 無自訂檔時可選系統 speechSynthesis fallback（可關）。
// - Web Audio：雙音階 chime + bandpass 駕駛艙濾波（僅 chime 與 custom-audio；
//   speechSynthesis 輸出無法經 Web Audio，TTS 不受濾波）；優先級佇列，CRITICAL 中斷一般播報。
// - 無自訂檔時多層 fallback：英文 voice > 任一系統 voice（台詞全英文單詞、數字已轉
//   英文，不會唸中文數字）> main process Windows SAPI。確保沒語音檔也能出聲；
//   之後放入自訂檔即自動優先改用。
// - 逐條開關與戰鬥專注模式在此再檢查一次（alertEngine 已過濾一次）。
// - 同一句只出聲一次（v0.1.11）：speakText 全域 single-flight 序列化（試聽與警報
//   不重疊）；utterance 一旦 onstart，之後 onerror/逾時絕不再用 SAPI 重唸；
//   只有從未開始且明確失敗、且 cancel 後確認無 speaking/pending 才 fallback SAPI。


const ONES = ['zero','one','two','three','four','five','six','seven','eight','nine','ten',
  'eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen'];
const TENS = ['', '', 'twenty','thirty','forty','fifty','sixty','seventy','eighty','ninety'];

function intToWords(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
  if (n < 1000) return `${ONES[Math.floor(n / 100)]} hundred` + (n % 100 ? ` ${intToWords(n % 100)}` : '');
  if (n < 1_000_000) return `${intToWords(Math.floor(n / 1000))} thousand` + (n % 1000 ? ` ${intToWords(n % 1000)}` : '');
  return String(n).split('').map((d) => ONES[Number(d)]).join(' ');
}

/** 數字轉英文單詞：76 -> "seventy-six"、-3.5 -> "minus three point five"。 */
export function numberToEnglishWords(value: number): string {
  if (!Number.isFinite(value)) return 'unknown';
  const sign = value < 0 ? 'minus ' : '';
  const abs = Math.abs(value);
  const intPart = Math.floor(abs);
  const frac = String(abs).split('.')[1];
  let out = sign + intToWords(intPart);
  if (frac) out += ` point ${frac.split('').map((d) => ONES[Number(d)]).join(' ')}`;
  return out;
}

/** 把台詞中的數字與 % 轉成英文單詞，避免中文 voice 把數字唸成中文。 */
export function englishSpeechText(text: string): string {
  return text
    .replace(/-?\d+(?:\.\d+)?/g, (m) => numberToEnglishWords(Number(m)))
    .replace(/%/g, ' percent');
}

/**
 * 自訂語音百分比拼接片段（組合式，只需 29 個數字片段）：
 * 32 -> ['num_30', 'num_2', 'percent']（thirty two percent）；
 * 0–19、整十（20/30/.../90）、100 為單一片段。
 * value 為 null／非有限值時不播；數值四捨五入後 clamp 至 0–100。
 * 片段缺失時播放端略過，不用 TTS 補數字。
 */
export function percentFragmentKeys(value: number | null): string[] {
  if (value === null || !Number.isFinite(value)) return [];
  const n = Math.max(0, Math.min(100, Math.round(value)));
  if (n < 20 || n === 100 || n % 10 === 0) return [`num_${n}`, 'percent'];
  return [`num_${Math.floor(n / 10) * 10}`, `num_${n % 10}`, 'percent'];
}

/** 帶百分比值的 cue（其餘帶值警報不可唸 percent）。 */
export const PERCENT_VALUE_CUES = new Set([
  'hull_critical', 'fuel_low', 'quantum_fuel_low', 'health_low',
]);

/** 警報數值語音片段：percent cue 拼接 percent；high_g 只唸數字（G 值）；其他不唸值。 */
export function valueFragmentKeys(key: string, value: number | null): string[] {
  if (value === null || !Number.isFinite(value)) return [];
  if (PERCENT_VALUE_CUES.has(key)) return percentFragmentKeys(value);
  if (key === 'high_g') {
    const n = Math.max(0, Math.min(100, Math.round(Math.abs(value))));
    return n < 20 || n === 100 || n % 10 === 0 ? [`num_${n}`]
      : [`num_${Math.floor(n / 10) * 10}`, `num_${n % 10}`];
  }
  return [];
}

/** TTS fallback 數值台詞：high_g 唸「seven point zero G」，percent cue 唸百分比。 */
export function valueSpeechText(key: string, value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '';
  if (key === 'high_g') return ` ${numberToEnglishWords(Math.round(Math.abs(value) * 10) / 10)} G.`;
  if (PERCENT_VALUE_CUES.has(key)) return ` ${numberToEnglishWords(Math.round(value))} percent.`;
  return '';
}

/**
 * 模組化詞片段組合：subject + state 兩片段（如 shields + low）。
 * 回傳 null = 非模組化 cue，走 legacy 單檔（<key>.mp3）或 TTS。
 */
export function resolveModularClips(
  alert: Pick<AlertEvent, 'key' | 'level'>,
): string[] | null {
  switch (alert.key) {
    case 'shields_low': return ['shields'];
    case 'shields_critical': return ['shields_critical'];
    case 'shields_restored': return ['shields', 'restored'];
    case 'hull_critical': return ['hull_critical'];
    case 'fuel_low': return ['hydrogen', 'low'];
    case 'quantum_fuel_low': return ['quantum', 'low'];
    case 'oxygen_low': return ['oxygen'];
    case 'oxygen_critical': return ['oxygen', 'critical'];
    case 'hydration_low': return ['hydration'];
    case 'nutrition_low': return ['nutrition'];
    case 'health_low': return ['health', 'low'];
    case 'countermeasures_low': return ['countermeasures', 'low'];
    case 'qt_aligning': return ['quantum', 'aligning'];
    case 'qt_traveling': return ['quantum', 'traveling'];
    case 'qt_cooldown': return ['quantum', 'cooldown'];
    case 'braking_margin_low': return ['braking_margin', 'low'];
    case 'radiation_warning': return ['radiation'];
    case 'high_g': return ['high_g', 'warning'];
    case 'intoxication_warning': return ['blood_drug_level'];
    case 'vtol_engaged': return ['vtol', 'engaged'];
    case 'vtol_disengaged': return ['vtol', 'disengaged'];
    case 'overheat_warning':
      return alert.level === 'CRITICAL' ? ['overheat', 'critical'] : ['overheat'];
    case 'hypothermia_warning':
      return alert.level === 'CRITICAL' ? ['hypothermia', 'critical'] : ['hypothermia'];
    // armistice_left / crimestat_gained 走單檔（customClipKeyForCue 改名後檔名）或 TTS；
    // contract_timeout_low 由 alert.voiceClips 帶模組化片段（contract_timeout_in + num_5/num_2 + minutes）。
    default: return null;
  }
}

/**
 * 組合式片段播放計畫：連續 label 片段（非 num_/percent）組成一個 segment，
 * segment 內所有 label 都存在才保留該 segment 及其後數字片段；
 * 任一 label 缺失時整段（含數字）略過（不唸孤立數字/殘句）。
 * 回傳空陣列 = 無可用自訂片段，呼叫端走 TTS fallback。
 */
export function planCompoundClips(clips: string[], available: ReadonlySet<string>): string[] {
  const out: string[] = [];
  let i = 0;
  const isNumber = (clip: string) => clip.startsWith('num_') || clip === 'percent';
  while (i < clips.length) {
    if (isNumber(clips[i])) { i++; continue; } // 無 label 的孤立數字略過
    const labels: string[] = [];
    while (i < clips.length && !isNumber(clips[i])) labels.push(clips[i++]);
    const numbers: string[] = [];
    while (i < clips.length && isNumber(clips[i])) numbers.push(clips[i++]);
    if (labels.every((label) => available.has(label))) {
      out.push(...labels, ...numbers.filter((n) => available.has(n)));
    }
  }
  return out;
}

/**
 * alert.voiceClips 播放計畫：ship_boarding_status 為多 segment 報告，
 * 沿用 planCompoundClips 的逐 segment 規則；其餘為單句模組化組合
 * （含獨立數字、數字開頭、句中數字），全部片段存在才播，否則回傳
 * 空陣列走 TTS fallback（不唸殘句）。
 */
export function planAlertVoiceClips(
  key: string, clips: string[], available: ReadonlySet<string>,
): string[] {
  if (key === 'ship_boarding_status') return planCompoundClips(clips, available);
  return clips.length > 0 && clips.every((c) => available.has(c)) ? [...clips] : [];
}

/**
 * Single-clip phrase cues whose .mp3 filename reflects the spoken line
 * rather than the cue key (TASK-010P): cue key -> clip stem.
 * contract_timeout_low is modular (contract_timeout_in + num + minutes
 * via alert.voiceClips / previewClipsForCue), not a single clip, so it
 * is deliberately not in this map.
 */
const CUSTOM_CLIP_KEY_BY_CUE: Partial<Record<VoiceCueKey, string>> = {
  proximity_warning: 'collision_alert',
  blueprint_drop_reminder: 'blueprint_available',
  qt_spool_ready: 'ready',
  qt_traveling: 'estimated_arrival',
  crimestat_gained: 'crime_stat_increased',
  telemetry_connected: 'welcome_back_telemetry_connected',
  doors_open: 'ship_doors_open',
  armistice_left: 'leaving_armistice_zone',
  mode_scm: 'scm_mode',
  mode_nav: 'nav_mode',
  quantum_active: 'quantum_jump_active',
};

/** Custom-audio clip stem for a single-clip phrase cue (TASK-010P). */
export function customClipKeyForCue(key: VoiceCueKey): string {
  return CUSTOM_CLIP_KEY_BY_CUE[key] ?? key;
}

/**
 * Settings preview clips (TASK-010L): every cue resolves to real .mp3
 * clip keys from VOICE_LIST.csv / VOICE_LIST_OPTIONAL.csv so preview
 * plays the custom pack instead of TTS. Modular cues reuse
 * resolveModularClips; aliased/modular-alert cues use their alert-time
 * composition; the rest are legacy single files (<key>.mp3).
 */
export function previewClipsForCue(key: VoiceCueKey): string[] | null {
  switch (key) {
    case 'engines_still_on': return ['engines'];
    case 'contract_timeout_low': return ['contract_timeout_in', 'num_5', 'minutes'];
    case 'player_death': return ['death_onfoot_1'];
    case 'shield_face_down': return ['front', 'shields_critical'];
    case 'qt_t_minus': return ['quantum', 'arrival', 'num_30', 'seconds'];
    // Playback intercepts qt_traveling into the ETA two-step; the
    // estimated_arrival clip is its real first-step .mp3.
    case 'qt_traveling': return [customClipKeyForCue(key)];
    case 'ship_boarding_status':
      return ['hydrogen', 'num_70', 'num_6', 'percent'];
    default: break;
  }
  const modular = resolveModularClips({ key, level: 'INFO' });
  if (modular) return modular;
  return [customClipKeyForCue(key)];
}

export interface VoiceLike { name: string; lang: string; default?: boolean }

const FEMALE_HINTS = /aria|jenny|zira|samantha|ava|emma|michelle|ana|sonia|libby|hazel|susan|female|woman/i;

/** 只選英文 voice：使用者指定 > en-US 女聲 > en-GB 女聲 > 英文女聲 > en-US > en-GB > 其他英文。 */
export function pickEnglishVoice<T extends VoiceLike>(voices: T[], preferredName = ''): T | null {
  const en = voices.filter((v) => /^en([-_]|$)/i.test(v.lang));
  if (preferredName) {
    const exact = en.find((v) => v.name === preferredName);
    if (exact) return exact;
  }
  const score = (v: T) => {
    let n = 0;
    if (/^en[-_]US/i.test(v.lang)) n += 40;
    else if (/^en[-_]GB/i.test(v.lang)) n += 30;
    if (FEMALE_HINTS.test(v.name)) n += 50;
    if (/natural|neural|online/i.test(v.name)) n += 10;
    return n;
  };
  return en.sort((a, b) => score(b) - score(a))[0] ?? null;
}

/**
 * Fallback voice 選擇：英文 voice（pickEnglishVoice）優先；
 * 無英文 voice 時用任一系統 voice（預設 voice 優先）——台詞已全英文單詞，不會唸中文數字。
 * 完全無 voice 回傳 null，改走 main process Windows SAPI。
 */
export function pickFallbackVoice<T extends VoiceLike>(voices: T[], preferredName = ''): T | null {
  return pickEnglishVoice(voices, preferredName)
    ?? voices.find((v) => v.default)
    ?? voices[0]
    ?? null;
}

/** utterance 結果分類：決定是否可 fallback SAPI 重唸同一句。 */
export type UtteranceOutcome =
  | 'ended'
  | 'error-before-start'
  | 'error-after-start'
  | 'timeout-started'
  | 'timeout-not-started'
  | 'interrupted';

/**
 * 是否可 fallback SAPI：只有「從未開始」且明確失敗（error-before-start，
 * 或逾時未開始且已 cancel 並確認閒置）才可以；已開始後任何錯誤/逾時、
 * 或已被 CRITICAL 中斷（generation 過期）都不可重唸，避免雙聲重疊。
 */
export function shouldFallbackToSapi(outcome: UtteranceOutcome, generationCurrent = true): boolean {
  if (!generationCurrent) return false;
  return outcome === 'error-before-start' || outcome === 'timeout-not-started';
}

/** 全域 single-flight 序列化佇列：任務依序執行，永不重疊。 */
export class SerialQueue {
  private chain: Promise<void> = Promise.resolve();
  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.chain.then(task, task);
    this.chain = result.then(() => undefined, () => undefined);
    return result;
  }
}

/** 相同台詞短時間去重；bypass（如 pull_up 重複警告、試聽）不去重但仍記錄。 */
export class SpeechTextDeduper {
  private lastSpokenAt = new Map<string, number>();
  constructor(private readonly windowMs = 2000) {}
  shouldSpeak(text: string, now = Date.now(), bypass = false): boolean {
    const prev = this.lastSpokenAt.get(text);
    if (!bypass && prev !== undefined && now - prev < this.windowMs) return false;
    this.lastSpokenAt.set(text, now);
    if (this.lastSpokenAt.size > 100) {
      for (const [k, t] of this.lastSpokenAt) {
        if (now - t >= this.windowMs) this.lastSpokenAt.delete(k);
      }
    }
    return true;
  }
}

interface QueueItem {
  alert: AlertEvent;
  settings: AppSettings;
  force: boolean;
}

/** Number clip keys (VOICE_LIST.csv num_0..num_100): 42 -> num_40+num_2. */
function numberClipKeys(n: number): string[] {
  if (n < 20 || n === 100 || n % 10 === 0) return [`num_${n}`];
  return [`num_${Math.floor(n / 10) * 10}`, `num_${n % 10}`];
}

/**
 * QT ETA duration as modular .mp3 clip keys (TASK-010M1):
 * 125 -> ['num_2', 'minutes', 'num_5', 'seconds'],
 * 42 -> ['num_40', 'num_2', 'seconds'], 60 -> ['num_1', 'minutes'].
 * Reuses the plural minutes/seconds clips even for 1 (no extra files).
 * Minutes cap at 100 (num_100 is the largest number clip).
 */
export function etaDurationClipKeys(etaSeconds: number | null): string[] {
  if (etaSeconds === null || !Number.isFinite(etaSeconds) || etaSeconds <= 0) {
    return [];
  }
  const total = Math.max(1, Math.round(etaSeconds));
  const mins = Math.min(100, Math.floor(total / 60));
  const secs = total % 60;
  const keys: string[] = [];
  if (mins > 0) keys.push(...numberClipKeys(mins), 'minutes');
  if (secs > 0) keys.push(...numberClipKeys(secs), 'seconds');
  return keys;
}

/**
 * 兩段式 QT ETA 播報：先播 estimated_arrival 片段（缺檔且 TTS fallback
 * 開啟時唸 'ETA'），播完才讀即時 etaSeconds（live provider 優先，缺席用
 * alert.value）再唸時長。時長優先播模組化 .mp3 片段（playDurationClips，
 * 與 TTS fallback 開關無關）；片段缺失才落回 TTS（fallback 開啟時）。
 * generation 過期（被 CRITICAL 中斷）不唸時長。
 * 自訂片段與 TTS fallback 皆無時不播任何聲音（不落回 legacy 片段）。
 */
export async function playQtEtaTwoStep(opts: {
  playEtaClip: () => Promise<boolean>;
  playDurationClips?: (keys: string[]) => Promise<boolean>;
  speak: (text: string) => Promise<void>;
  speechSynthesisFallback: boolean;
  etaProvider?: (() => number | null) | null;
  fallbackEta: number | null;
  isCurrent?: () => boolean;
}): Promise<void> {
  const playedEtaClip = await opts.playEtaClip();
  if (!playedEtaClip && opts.speechSynthesisFallback) {
    await opts.speak('ETA');
  }
  if (opts.isCurrent && !opts.isCurrent()) return;
  const liveEta = opts.etaProvider?.() ?? opts.fallbackEta;
  if (liveEta !== null && liveEta > 0) {
    const keys = etaDurationClipKeys(liveEta);
    let playedDuration = false;
    if (opts.playDurationClips && keys.length > 0) {
      playedDuration = await opts.playDurationClips(keys);
    }
    if (!playedDuration && opts.speechSynthesisFallback) {
      await opts.speak(formatEtaDurationSpeech(liveEta));
    }
  }
}

export class WolfVoiceEngine {
  private ctx: AudioContext | null = null;
  private queue: QueueItem[] = [];
  private playing = false;
  private currentSource: AudioBufferSourceNode | null = null;
  private seen = new Set<string>();
  private voicesCache: SpeechSynthesisVoice[] = [];
  private voicesPromise: Promise<SpeechSynthesisVoice[]> | null = null;
  private generation = 0; // CRITICAL 中斷時遞增，避免舊播報續播數字片段
  private speechQueue = new SerialQueue(); // speakText single-flight：試聽/警報不重疊
  private deduper = new SpeechTextDeduper(2000);
  private qtEtaProvider: (() => number | null) | null = null;

  constructor() {
    // 預先觸發 voice 載入並快取；getVoices() 首次常為空，需等 voiceschanged。
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const update = () => { this.voicesCache = window.speechSynthesis.getVoices(); };
      window.speechSynthesis.addEventListener('voiceschanged', update);
      update();
    }
  }

  /** 登記即時 QT etaSeconds 來源（App 以 ref 更新），兩段式 ETA 第二段讀取。 */
  setQtEtaProvider(fn: () => number | null): void {
    this.qtEtaProvider = fn;
  }

  /** 等待系統 voice 清單載入（最多 1.5 秒），避免落到中文預設聲。 */
  async ensureVoices(): Promise<SpeechSynthesisVoice[]> {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
    const now = window.speechSynthesis.getVoices();
    if (now.length) { this.voicesCache = now; return now; }
    if (this.voicesCache.length) return this.voicesCache;
    if (!this.voicesPromise) {
      this.voicesPromise = new Promise<SpeechSynthesisVoice[]>((resolve) => {
        const done = () => {
          window.speechSynthesis.removeEventListener('voiceschanged', done);
          this.voicesCache = window.speechSynthesis.getVoices();
          resolve(this.voicesCache);
        };
        window.speechSynthesis.addEventListener('voiceschanged', done);
        window.speechSynthesis.getVoices(); // 觸發非同步載入
        setTimeout(done, 1500);
      }).finally(() => { this.voicesPromise = null; });
    }
    return this.voicesPromise ?? this.voicesCache;
  }

  /** 設定頁下拉用：系統英文 voice 清單。 */
  async listEnglishVoices(): Promise<SpeechSynthesisVoice[]> {
    const voices = await this.ensureVoices();
    return voices.filter((v) => /^en([-_]|$)/i.test(v.lang));
  }

  /** 設定頁試聽目前將使用的語音來源。 */
  async previewVoice(settings: AppSettings): Promise<void> {
    await this.speakText('Systems online. Shields at seventy-six percent.', settings, { bypassDedupe: true });
  }

  /** 設定頁狀態：英文 voice 數與系統 voice 總數。 */
  async voiceStatus(): Promise<{ english: number; total: number }> {
    const voices = await this.ensureVoices();
    return {
      english: voices.filter((v) => /^en([-_]|$)/i.test(v.lang)).length,
      total: voices.length,
    };
  }

  /**
   * 朗讀一句台詞（single-flight 序列化，試聽與警報永不重疊）。
   * 同一句只出聲一次：utterance 已 onstart 後，onerror/逾時都不再 SAPI 重唸；
   * 只有從未開始且明確失敗、cancel 後確認無 speaking/pending，才 fallback SAPI。
   * generation 過期（已被 CRITICAL 中斷）直接跳過、不補唸。
   */
  private speakText(
    text: string,
    settings: AppSettings,
    opts: { gen?: number; bypassDedupe?: boolean } = {},
  ): Promise<void> {
    const gen = opts.gen ?? this.generation;
    return this.speechQueue.run(async () => {
      if (gen !== this.generation) return; // 已被中斷：舊句不補唸
      const clean = englishSpeechText(text);
      if (!this.deduper.shouldSpeak(clean, Date.now(), opts.bypassDedupe)) return;
      const voices = await this.ensureVoices();
      if (gen !== this.generation) return;
      const voice = pickFallbackVoice(voices, settings.speechVoiceName);
      if (!voice || !('speechSynthesis' in window)) {
        // renderer 完全無 voice：走 main process Windows SAPI 離線朗讀
        await window.mfdApi?.speakSystemTts(clean, settings.voiceVolume).catch(() => false);
        return;
      }
      const outcome = await this.speakUtterance(clean, voice, settings, gen);
      if (!shouldFallbackToSapi(outcome, gen === this.generation)) return;
      // fallback 前先 cancel 並確認無 speaking/pending，避免與殘留 utterance 重疊
      window.speechSynthesis.cancel();
      await new Promise((r) => setTimeout(r, 60));
      if (gen !== this.generation) return;
      if (window.speechSynthesis.speaking || window.speechSynthesis.pending) return;
      await window.mfdApi?.speakSystemTts(clean, settings.voiceVolume).catch(() => false);
    });
  }

  /** 播放單一 utterance 並分類結果；逾時或被中斷時主動 cancel，不留殘聲。 */
  private speakUtterance(
    clean: string,
    voice: SpeechSynthesisVoice,
    settings: AppSettings,
    gen: number,
  ): Promise<UtteranceOutcome> {
    return new Promise((resolve) => {
      let started = false;
      let settled = false;
      const finish = (outcome: UtteranceOutcome) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(watchdog);
        resolve(outcome);
      };
      const utter = new SpeechSynthesisUtterance(clean);
      utter.voice = voice;
      utter.lang = /^en/i.test(voice.lang) ? voice.lang : 'en-US';
      utter.pitch = 0.85; // 艦船播報感：略低沉
      utter.rate = 0.95;
      utter.volume = Math.max(0, Math.min(1, settings.voiceVolume));
      utter.onstart = () => { started = true; };
      utter.onend = () => finish('ended');
      utter.onerror = () => finish(
        gen !== this.generation ? 'interrupted' : started ? 'error-after-start' : 'error-before-start',
      );
      // 逾時依台詞長度估算；逾時主動 cancel，避免殘聲與下一句重疊（舊版只 resolve 不 cancel）
      const timeoutMs = Math.min(20000, Math.max(8000, clean.length * 140));
      const timer = setTimeout(() => {
        window.speechSynthesis.cancel();
        finish(started ? 'timeout-started' : 'timeout-not-started');
      }, timeoutMs);
      // CRITICAL 中斷後若引擎未觸發 onerror，watchdog 確保釋放 single-flight
      const watchdog = setInterval(() => {
        if (gen !== this.generation) {
          window.speechSynthesis.cancel();
          finish('interrupted');
        }
      }, 100);
      window.speechSynthesis.speak(utter);
    });
  }

  private audioCtx(): AudioContext {
    if (!this.ctx) this.ctx = new AudioContext();
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return this.ctx;
  }

  /** 收到新警報時呼叫（以 id 去重）。 */
  enqueueAlerts(alerts: AlertEvent[], settings: AppSettings): void {
    for (const alert of alerts) {
      if (this.seen.has(alert.id)) continue;
      this.seen.add(alert.id);
      if (this.seen.size > 500) this.seen = new Set([...this.seen].slice(-200));
      this.enqueue(alert, settings, false);
    }
  }

  /** 設定頁試聽：忽略逐條開關與戰鬥專注，仍受主音量控制。 */
  preview(key: VoiceCueKey, settings: AppSettings): void {
    const meta = VOICE_CUES.find((c) => c.key === key);
    this.enqueue({
      id: `preview-${Date.now()}-${key}`, key, level: 'INFO',
      titleEn: key.toUpperCase(), titleZh: meta?.labelZh ?? key,
      detail: '', value: null, timestamp: Date.now(),
      voiceClips: previewClipsForCue(key) ?? undefined,
    }, settings, true);
  }

  private enqueue(alert: AlertEvent, settings: AppSettings, force: boolean): void {
    if (!settings.voiceEnabled && !force) return;
    if (!force) {
      if (settings.cueEnabled[alert.key] === false) return;
      if (settings.combatFocus && alert.level === 'INFO' && alert.key !== 'telemetry_connected') return;
    }
    if (alert.level === 'CRITICAL') {
      this.queue = this.queue.filter((q) => q.alert.level === 'CRITICAL');
      this.interruptCurrent();
      this.queue.unshift({ alert, settings, force });
    } else {
      this.queue.push({ alert, settings, force });
    }
    void this.pump();
  }

  private interruptCurrent(): void {
    this.generation += 1;
    try { this.currentSource?.stop(); } catch { /* 已停止 */ }
    this.currentSource = null;
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    void window.mfdApi?.cancelSystemTts().catch(() => undefined);
    this.playing = false;
  }

  private async pump(): Promise<void> {
    if (this.playing) return;
    const item = this.queue.shift();
    if (!item) return;
    this.playing = true;
    try {
      await this.play(item);
    } catch { /* 單一 cue 失敗不阻塞佇列 */ }
    this.playing = false;
    void this.pump();
  }

  private async play(item: QueueItem): Promise<void> {
    const { alert, settings } = item;
    const ctx = this.audioCtx();
    const master = ctx.createGain();
    master.gain.value = Math.max(0, Math.min(1, settings.voiceVolume));
    // 駕駛艙帶通濾波 320Hz–4200Hz，強度可調（0 = 近乎直通）
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1400;
    filter.Q.value = 0.4 + settings.filterStrength * 1.6;
    const dry = ctx.createGain();
    dry.gain.value = 1 - settings.filterStrength * 0.7;
    const wet = ctx.createGain();
    wet.gain.value = settings.filterStrength;
    filter.connect(wet); wet.connect(master);
    dry.connect(master);
    master.connect(ctx.destination);
    const input = ctx.createGain();
    input.connect(dry); input.connect(filter);

    const gen = this.generation;
    if (settings.chimeEnabled && !alert.suppressChime) {
      await this.chime(ctx, input, alert.level === 'CRITICAL');
    }
    if (gen !== this.generation) return;

    // qt_traveling 兩段式 ETA：先播 "ETA"，再讀即時 etaSeconds 唸時長；
    // 不落回 quantum+traveling 模組片段 / legacy 單檔。
    if (alert.key === 'qt_traveling') {
      await playQtEtaTwoStep({
        playEtaClip: () => this.playCustomKey(ctx, input, 'estimated_arrival'),
        // Duration .mp3 clips: all-or-nothing (pre-check availability so
        // a missing clip falls back to TTS without a partial duration),
        // played sequentially; stale generation stops early.
        playDurationClips: async (keys) => {
          for (const key of keys) {
            if (gen !== this.generation) return false;
            const custom = await window.mfdApi?.getCustomAudio(key)
              .catch(() => null);
            if (!custom) return false;
          }
          for (const key of keys) {
            if (gen !== this.generation) return false;
            if (!await this.playCustomKey(ctx, input, key)) return false;
          }
          return gen === this.generation;
        },
        speak: (text) => this.speakText(text, settings, { gen, bypassDedupe: true }),
        speechSynthesisFallback: settings.speechSynthesisFallback,
        etaProvider: this.qtEtaProvider,
        fallbackEta: alert.value,
        isCurrent: () => gen === this.generation,
      });
      return;
    }

    // 1) alert.voiceClips（登船回報逐 segment；其餘單句模組化全有才播）；
    //    計畫為空 → 繼續往下（模組化/legacy/TTS speechEnOverride）。
    if (alert.voiceClips?.length) {
      const available = new Set<string>();
      for (const clip of new Set(alert.voiceClips)) {
        const custom = await window.mfdApi?.getCustomAudio(clip).catch(() => null);
        if (custom) available.add(clip);
      }
      const plan = planAlertVoiceClips(alert.key, alert.voiceClips, available);
      if (plan.length) {
        for (const clip of plan) {
          if (gen !== this.generation) return;
          await this.playCustomKey(ctx, input, clip);
        }
        return;
      }
    }
    if (gen !== this.generation) return;

    // 2) 模組化詞片段（subject + state）：全部存在才依序播放 + 數值片段。
    const modular = resolveModularClips(alert);
    if (modular) {
      let allAvailable = true;
      for (const clip of modular) {
        const custom = await window.mfdApi?.getCustomAudio(clip).catch(() => null);
        if (!custom) { allAvailable = false; break; }
      }
      if (allAvailable) {
        for (const clip of [...modular, ...valueFragmentKeys(alert.key, alert.value)]) {
          if (gen !== this.generation) return;
          await this.playCustomKey(ctx, input, clip);
        }
        return;
      }
    }
    if (gen !== this.generation) return;

    // 3) 單檔 fallback（customClipKeyForCue 改名後檔名，TASK-010P）：播完後拼接數值片段。
    if (await this.playCustomKey(ctx, input, customClipKeyForCue(alert.key))) {
      for (const fragmentKey of valueFragmentKeys(alert.key, alert.value)) {
        if (gen !== this.generation) return; // 已被 CRITICAL 中斷
        await this.playCustomKey(ctx, input, fragmentKey); // 缺失則略過，不用 TTS 補
      }
      return;
    }
    if (gen !== this.generation) return;

    // 4) 系統 speechSynthesis fallback（離線、零 API 費用，可在設定關閉）
    //    注意：TTS 輸出無法經 Web Audio bandpass，濾波僅作用於 chime/custom-audio。
    if (settings.speechSynthesisFallback) {
      const meta = VOICE_CUES.find((c) => c.key === alert.key);
      const text = alert.speechEnOverride ?? meta?.speechEn ?? alert.titleEn;
      const valueText = alert.speechEnOverride ? '' : valueSpeechText(alert.key, alert.value);
      await this.speakText(text + valueText, settings, {
        gen,
        bypassDedupe: alert.key === 'pull_up', // GPWS 重複警告不去重（台詞本身已含兩次）
      });
    }
  }

  /** 播放單一自訂音檔（cue 或數字片段）；缺失／失敗回傳 false，不報錯。 */
  private async playCustomKey(ctx: AudioContext, input: GainNode, key: string): Promise<boolean> {
    try {
      const custom = await window.mfdApi?.getCustomAudio(key).catch(() => null);
      if (!custom) return false;
      const res = await fetch(custom);
      const buf = await ctx.decodeAudioData(await res.arrayBuffer());
      await new Promise<void>((resolve) => {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(input);
        this.currentSource = src;
        src.onended = () => {
          if (this.currentSource === src) this.currentSource = null;
          resolve();
        };
        src.start();
      });
      return true;
    } catch {
      return false;
    }
  }

  /** 雙音階提示音（振盪器合成，不需音檔）。 */
  private chime(ctx: AudioContext, dest: AudioNode, critical: boolean): Promise<void> {
    return new Promise((resolve) => {
      const notes = critical ? [880, 659, 880] : [659, 880];
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const start = ctx.currentTime + i * 0.13;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);
        osc.connect(gain); gain.connect(dest);
        osc.start(start); osc.stop(start + 0.18);
      });
      setTimeout(resolve, notes.length * 130 + 60);
    });
  }
}

export const voiceEngine = new WolfVoiceEngine();
