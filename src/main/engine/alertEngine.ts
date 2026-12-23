import {
  AlertEvent, AlertLevel, AppSettings, ShipState, TelemetrySnapshot, VoiceCueKey,
  VOICE_CUES, formatEtaSpeech, isNavMasterMode, isTelemetryGated, resolveThresholds,
} from '../../shared/types';

export { formatEtaDurationSpeech, formatEtaSpeech } from '../../shared/types';
import { recordDiag } from '../debugLog';

// 警報規則引擎：門檻（per-ship profile fallback）、debounce、cooldown、
// INFO/CAUTION/CRITICAL 分級、戰鬥專注模式過濾、座艙狀態變化 callout。
// 只輸出「本次新觸發」的警報；語音逐條開關在派發層（renderer）再檢查一次。

const COMBAT_KEYS = new Set<VoiceCueKey>([
  'shields_low', 'shields_critical', 'shield_face_down', 'hull_critical', 'pull_up', 'terrain',
  'sink_rate', 'missile_lock', 'high_g', 'oxygen_critical', 'health_low', 'brake_now',
  'countermeasures_low', 'proximity_warning', 'player_death',
]);

interface RuleState {
  since: number | null; // 條件成立起始時間（debounce）
  lastFired: number;
  cooldownUntil: number;
}

/**
 * Zero-Mute Gate：耗竭型 % 錶停在 0% 時不重複播報。
 * 開機即 0%（從未見正值）立即靜音；由正值跌至 0% 最多播最後一次警告後靜音；
 * 回到 >0% 持續 5 秒才解除靜音。null 不改變狀態。
 */
interface ZeroMuteGate {
  seenPositive: boolean;
  muted: boolean;
  positiveSince: number | null;
}

type MeterKey = 'shields' | 'hull' | 'h2Fuel' | 'qtFuel'
  | 'oxygen' | 'hydration' | 'nutrition' | 'health';

function newZeroMuteGates(): Record<MeterKey, ZeroMuteGate> {
  const gate = (): ZeroMuteGate => ({ seenPositive: false, muted: false, positiveSince: null });
  return {
    shields: gate(), hull: gate(), h2Fuel: gate(), qtFuel: gate(),
    oxygen: gate(), hydration: gate(), nutrition: gate(), health: gate(),
  };
}

function updateZeroMuteGate(g: ZeroMuteGate, value: number | null, now: number): void {
  if (value === null) return;
  if (value <= 0) {
    g.positiveSince = null;
    if (!g.seenPositive) g.muted = true;
    return;
  }
  g.seenPositive = true;
  if (g.muted) {
    if (g.positiveSince === null) g.positiveSince = now;
    if (now - g.positiveSince >= 5000) {
      g.muted = false;
      g.positiveSince = null;
    }
  }
}

/** 百分比數字片段鍵（與語音引擎 percentFragmentKeys 相同組合規則）。 */
function percentClipKeys(value: number): string[] {
  const n = Math.max(0, Math.min(100, Math.round(value)));
  if (n < 20 || n === 100 || n % 10 === 0) return [`num_${n}`, 'percent'];
  return [`num_${Math.floor(n / 10) * 10}`, `num_${n % 10}`, 'percent'];
}

/** 護盾視為全滿的門檻（TASK-010R2 transition latch 解除條件 A）。 */
export const SHIELD_FULL_PCT = 99.5;
/** 靜音期間自峰值跌幅超過此 % 即解除 latch（條件 B，真受擊）。 */
export const SHIELD_TRANSITION_DROP_PCT = 5;

const finiteOrNull = (v: number | null | undefined): number | null => (
  typeof v === 'number' && Number.isFinite(v) ? v : null
);

/**
 * TASK-010S4: shields have a real reading and it is below full.
 * Overall or any face below SHIELD_FULL_PCT counts; no reading at
 * all is unknown (never treated as below-full).
 */
export function shieldsBelowFull(
  s: Pick<ShipState, 'shieldLevelPercent' | 'shields'>,
): boolean {
  const overall = finiteOrNull(s.shieldLevelPercent);
  if (overall !== null && overall < SHIELD_FULL_PCT) return true;
  return s.shields.some(
    (f) => Number.isFinite(f) && f < SHIELD_FULL_PCT,
  );
}

/**
 * TASK-010S4B: SC 5.0 sometimes flips shipName between the class
 * name and class name + entity id (e.g. `CNOU_Mustang_Beta` <->
 * `CNOU_Mustang_Beta_1020264126165`). Strip a trailing entity-ID
 * suffix (`_` + 6 or more digits) so that flip is not mistaken for
 * a ship change wiping the leave-seat cache. Short numeric tokens
 * (`_2`, `Mk2`) are part of the class name and stay untouched.
 */
export function normalizeShipClassName(
  name: string | null,
): string | null {
  if (name === null) return null;
  return name.trim().replace(/_\d{6,}$/, '');
}

/**
 * 船體電力關閉判定：pwr annunciator off、全數已回報子系統皆 off，
 * 或名為 power/main/pwr 的子系統 off。無資料不判定關閉。
 */
export function isShipPowerOff(
  s: Pick<ShipState, 'annunciators' | 'subsystems'>,
): boolean {
  if (s.annunciators.pwr === 'off') return true;
  const present = s.subsystems.filter((sub) => sub.on !== null);
  if (present.length > 0 && present.every((sub) => sub.on === false)) return true;
  return s.subsystems.some((sub) => sub.on === false
    && ['power', 'main', 'pwr', 'main power', '電力核心', '電力']
      .includes((sub.name ?? '').trim().toLowerCase()));
}

/**
 * QT 系統就緒判定：spoolPercent 與 calibrationPercent 兩者皆存在且 >= 99.5。
 * quantumTravel 缺席或任一百分比 null/缺失 = 未就緒（不以 quantumReady/
 * masterModeSpooled 代替，實機兩者會先於校準完成而誤報）。
 */
export function isQtSpoolReady(
  s: Pick<ShipState, 'quantumTravel'>,
): boolean {
  const qt = s.quantumTravel;
  if (!qt || qt.state === 'cooldown') return false;
  return (qt.spoolPercent ?? -1) >= 99.5
    && (qt.calibrationPercent ?? -1) >= 99.5;
}

/**
 * TASK-012A: shield-generator power-off判定 — shld annunciator off,
 * or a shield subsystem explicitly off with none on. While true,
 * shield alerts are hard-suppressed; power-on latches the recharge
 * transition mute.
 */
export function isShieldPowerOff(
  s: Pick<ShipState, 'annunciators' | 'subsystems'>,
): boolean {
  if (s.annunciators.shld === 'off') return true;
  const shieldSubs = s.subsystems.filter((sub) =>
    /shield|護盾/i.test(sub.name ?? ''));
  return shieldSubs.some((sub) => sub.on === false)
    && !shieldSubs.some((sub) => sub.on === true);
}

let seq = 0;
function makeAlert(key: VoiceCueKey, level: AlertLevel, detail: string, value: number | null, now: number): AlertEvent {
  const meta = VOICE_CUES.find((c) => c.key === key);
  return {
    id: `${now}-${seq++}-${key}`,
    key, level,
    titleEn: key.replace(/_/g, ' ').toUpperCase(),
    titleZh: meta?.labelZh ?? key,
    detail, value, timestamp: now,
  };
}

export class AlertEngine {
  private rules = new Map<string, RuleState>();
  private prev: {
    gearDown: boolean | null; vtol: boolean | null;
    masterMode: string | null; quantumReady: boolean | null; quantumActive: boolean | null;
    missileLock: boolean | null;
  } = { gearDown: null, vtol: null, masterMode: null, quantumReady: null, quantumActive: null, missileLock: null };
  // shields_restored：曾低於警戒門檻後回復至近滿才播一次。
  private shieldWasLow = false;
  private shieldRestoredSince: number | null = null;
  private shieldRestoredLastFired = Number.NEGATIVE_INFINITY;
  // ship_boarding_status：只認 false -> true 邊緣，等 H2 燃料欄位填入才回報。
  private prevInShip: boolean | null = null;
  private boardingWaiting = false;
  private boardingLastFired = Number.NEGATIVE_INFINITY;
  // deploy_landing_gear：gear true -> false 後 2 分鐘抑制、cooldown 5 分鐘。
  private prevGearDown: boolean | null = null;
  private gearRetractedAt = Number.NEGATIVE_INFINITY;
  // countermeasures_low：曾高於門檻才算「耗低」；離船/換船重置。
  private zeroMute = newZeroMuteGates();
  // shield_face_down（TASK-010O 2-level directional）：multi-face
  // per-face CAUTION (45s) / CRITICAL (20s); per-face positive
  // baseline so startup/offline 0% never spams.
  private prevShieldFaces: number[] | null = null;
  private shieldFaceLowLastFired: number[] = [];
  private shieldFaceCritLastFired: number[] = [];
  private shieldFaceSeenPositive: boolean[] = [];
  private shieldFaceZeroMuted: boolean[] = [];
  // QT cues：狀態轉換邊緣 + qt_t_minus 30/10 秒各一次（離開 traveling/換目的地重置）。
  private prevQtState: string | null = null;
  private qtTMinusFired = new Set<number>();
  private qtDestination: string | null = null;
  private sawDecoyAbove3 = false;
  private sawNoiseAbove1 = false;
  private prevShipName: string | null = null;
  // TASK-010S4 review: locomotion edge tracking for seat-ship-transition diag.
  private prevLocomotion: string | null = null;
  // 5.0 context cues：邊緣追蹤（首次觀測/gated 只同步，不觸發）。
  private prevArmistice: boolean | null = null;
  private prevCrimeStat: number | null = null;
  // 護盾抑制（TASK-010R2）：NAV/未 spool/電力關閉/落地 hard-suppressed；
  // NAV<->SCM 或電力 OFF->ON 觸發無逾時 transition latch，護盾回滿
  // (>=99.5%) 或自靜音期峰值跌 >5% 才解除。
  private prevMasterModeSeen: string | null = null;
  private shieldTransitionMuted = false;
  // TASK-012A: vehicle entry / ship change with no shield reading
  // yet — timeout-free pending flag (long seat-entry animations and
  // newly claimed ships can take >3s); latch the transition mute
  // when the first below-full reading arrives, however late. A full
  // first reading cancels; full->drop is a real hit, never latched.
  private vehicleEntryShieldPending = false;
  private prevShieldPowerOff = false;
  private shieldMutePeakOverall: number | null = null;
  private shieldMutePeakFaces: (number | null)[] | null = null;
  // 電力 OFF->ON 邊緣：開電後護盾自 0% 漸進回充，觸發 transition latch。
  private prevPowerOff = false;
  // qt_spool_ready 邊緣追蹤（首次觀測只同步不播；離開雙就緒即重置）。
  private qtSpoolReadyPrev: boolean | null = null;
  private contractTimeout: { key: string; fired5m: boolean; fired2m: boolean } | null = null;
  // QT ETA 播報時刻：10 秒內 qt_t_minus 30 秒門檻跳過（避免緊接重複）。
  private qtEtaAnnouncedAt = Number.NEGATIVE_INFINITY;
  // engines_still_on：船上快取落地/引擎狀態，下船邊緣判定（下船幀船體資料已失效）。
  private lastLandedInShip: boolean | null = null;
  private lastEnginesOnInShip: boolean | null = null;
  // TASK-010M2B 5s latch: seat-exit transition frames can carry
  // protobuf-default false for isLanded/engines right before inShip
  // flips false; remember when each was last truly true in-ship.
  private lastLandedTrueAt = Number.NEGATIVE_INFINITY;
  private lastEnginesOnTrueAt = Number.NEGATIVE_INFINITY;
  // TASK-010M2B: death voice timestamp (runtime notifyPlayerDeath);
  // health_low suppressed for 10s so it never interrupts player_death.
  private lastPlayerDeathAt = Number.NEGATIVE_INFINITY;
  private enginesStillOnLastFired = Number.NEGATIVE_INFINITY;
  // TASK-010S2: last crew role seen in ship, for leave-seat exclusion
  // (role is often already null on the ACTOR_LEAVE_SEAT frame).
  private lastCrewRoleInShip: string | null = null;
  // TASK-010L: VTOL callout suppressed within 500 ms of a power action
  // (MFD PWR/THR button via notifyPowerAction, or telemetry-side
  // annunciator/subsystem toggle detected in evaluate).
  private lastPowerActionAt = Number.NEGATIVE_INFINITY;
  private prevPwrAnnunciator: string | null = null;
  private prevThrAnnunciator: string | null = null;
  private prevPowerplantOn: boolean | null = null;
  private prevThrusterOn: boolean | null = null;
  // TASK-010M1/N: last detected hit (annunciator / shield / hull
  // drop); for 3 minutes after a hit proximity_warning ignores the
  // low-speed suppression (combat: warn no matter how slow).
  private lastHitAt = Number.NEGATIVE_INFINITY;
  private prevShieldLevelPercent: number | null = null;
  private prevHullPercent: number | null = null;
  // TASK-010M1: jump-start ETA captured once per jump (first traveling
  // frame with non-null etaSeconds) for short-jump countdown skips.
  private qtJumpEtaInitialized = false;

  /** Player death voice fired (runtime): suppress health_low 10s. */
  notifyPlayerDeath(now = Date.now()): void {
    this.lastPlayerDeathAt = Math.max(this.lastPlayerDeathAt, now);
  }

  /** MFD PWR/THR/flight-ready action executed: suppress VTOL callout. */
  notifyPowerAction(now = Date.now()): void {
    this.lastPowerActionAt = Math.max(this.lastPowerActionAt, now);
  }

  /**
   * Telemetry-side power/engine toggle detection (TASK-010N): ANY of
   * pwr/thr annunciators, powerplant subsystem, engine/thruster
   * subsystem changing opens the 500ms VTOL suppression window.
   */
  private trackPowerToggles(s: TelemetrySnapshot['ship'], now: number): void {
    const track = <T,>(
      value: T | null, prev: T | null, store: (v: T) => void,
    ) => {
      if (value !== null && prev !== null && value !== prev) {
        this.lastPowerActionAt = Math.max(this.lastPowerActionAt, now);
      }
      if (value !== null) store(value);
    };
    track(s.annunciators.pwr, this.prevPwrAnnunciator,
      (v) => { this.prevPwrAnnunciator = v; });
    track(s.annunciators.thr, this.prevThrAnnunciator,
      (v) => { this.prevThrAnnunciator = v; });
    const powerplant = s.subsystems.find((sub) =>
      sub.name === '電力核心' || /powerplant|power.*core/i.test(sub.name ?? ''));
    track(powerplant?.on ?? null, this.prevPowerplantOn,
      (v) => { this.prevPowerplantOn = v; });
    const thruster = s.subsystems.find((sub) =>
      /thrusters?|engines?|引擎/i.test(sub.name ?? ''));
    track(thruster?.on ?? null, this.prevThrusterOn,
      (v) => { this.prevThrusterOn = v; });
  }

  private clearShieldFaceTrackers(): void {
    this.shieldFaceSeenPositive = [];
    this.shieldFaceZeroMuted = [];
    this.shieldFaceLowLastFired = [];
    this.shieldFaceCritLastFired = [];
  }

  reset(): void {
    this.rules.clear();
    this.prev = { gearDown: null, vtol: null, masterMode: null, quantumReady: null, quantumActive: null, missileLock: null };
    this.shieldWasLow = false;
    this.shieldRestoredSince = null;
    this.shieldRestoredLastFired = Number.NEGATIVE_INFINITY;
    this.prevInShip = null;
    this.boardingWaiting = false;
    this.boardingLastFired = Number.NEGATIVE_INFINITY;
    this.prevGearDown = null;
    this.gearRetractedAt = Number.NEGATIVE_INFINITY;
    this.sawDecoyAbove3 = false;
    this.sawNoiseAbove1 = false;
    this.prevShipName = null;
    this.prevLocomotion = null;
    this.prevShieldFaces = null;
    this.clearShieldFaceTrackers();
    this.prevQtState = null;
    this.qtTMinusFired.clear();
    this.qtDestination = null;
    this.prevArmistice = null;
    this.prevCrimeStat = null;
    this.prevMasterModeSeen = null;
    this.shieldTransitionMuted = false;
    this.vehicleEntryShieldPending = false;
    this.prevShieldPowerOff = false;
    this.shieldMutePeakOverall = null;
    this.shieldMutePeakFaces = null;
    this.prevPowerOff = false;
    this.qtSpoolReadyPrev = null;
    this.contractTimeout = null;
    this.qtEtaAnnouncedAt = Number.NEGATIVE_INFINITY;
    this.lastLandedInShip = null;
    this.lastEnginesOnInShip = null;
    this.lastLandedTrueAt = Number.NEGATIVE_INFINITY;
    this.lastEnginesOnTrueAt = Number.NEGATIVE_INFINITY;
    this.lastCrewRoleInShip = null;
    this.lastPlayerDeathAt = Number.NEGATIVE_INFINITY;
    this.enginesStillOnLastFired = Number.NEGATIVE_INFINITY;
    this.lastPowerActionAt = Number.NEGATIVE_INFINITY;
    this.prevPwrAnnunciator = null;
    this.prevThrAnnunciator = null;
    this.prevPowerplantOn = null;
    this.prevThrusterOn = null;
    this.lastHitAt = Number.NEGATIVE_INFINITY;
    this.prevShieldLevelPercent = null;
    this.prevHullPercent = null;
    this.qtJumpEtaInitialized = false;
    this.zeroMute = newZeroMuteGates();
  }

  /** 條件型警報：debounceMs 持續成立才觸發，cooldownMs 內不重複。 */
  private check(
    out: AlertEvent[], key: VoiceCueKey, level: AlertLevel, condition: boolean,
    detail: string, value: number | null, now: number,
    debounceMs = 800, cooldownMs = 30000,
    opts: {
      gate?: ZeroMuteGate; titleEn?: string;
      /** 內部 rule 狀態鍵（同 cue 分級獨立 debounce/cooldown，如體溫 CAUTION/CRITICAL）。 */
      ruleKey?: string; speechEnOverride?: string;
      /** 若任一指定高階（CRITICAL）規則仍在冷卻中，本低階規則亦不觸發。 */
      blockedByCooldownOf?: string[];
    } = {},
  ): void {
    const ruleKey = opts.ruleKey ?? key;
    let st = this.rules.get(ruleKey);
    if (!st) {
      st = { since: null, lastFired: Number.NEGATIVE_INFINITY, cooldownUntil: Number.NEGATIVE_INFINITY };
      this.rules.set(ruleKey, st);
    }
    if (!condition || opts.gate?.muted) { st.since = null; return; }
    if (st.since === null) st.since = now;
    if (now - st.since < debounceMs) return;
    if (now - st.lastFired < cooldownMs) return;
    if (opts.blockedByCooldownOf?.some((k) => {
      const parent = this.rules.get(k);
      return parent !== undefined && now < parent.cooldownUntil;
    })) return;
    st.lastFired = now;
    st.cooldownUntil = now + cooldownMs;
    const alert = makeAlert(key, level, detail, value, now);
    if (opts.titleEn) alert.titleEn = opts.titleEn;
    if (opts.speechEnOverride) alert.speechEnOverride = opts.speechEnOverride;
    out.push(alert);
    // 跌至 0% 的最後一次警告播出後立即靜音，直到 >0% 持續 5 秒。
    if (opts.gate && value !== null && value <= 0) opts.gate.muted = true;
  }

  /** 合約逾時追蹤鍵與剩餘秒數；無合約/無期限回 null。 */
  private contractTimeoutState(snapshot: TelemetrySnapshot, now: number):
    { key: string; remainingSec: number } | null {
    const c = snapshot.trackedContract;
    if (!c || c.endsAtUnixMs === null) return null;
    return {
      key: `${c.contractId}|${c.endsAtUnixMs}`,
      remainingSec: (c.endsAtUnixMs - now) / 1000,
    };
  }

  /** gated 時靜默同步 5.0 context 追蹤器，解除 gating 不補播 stale 轉換。 */
  private syncContextTrackers(snapshot: TelemetrySnapshot, now: number): void {
    const armistice = snapshot.zoneStatus.armistice;
    if (armistice !== null) this.prevArmistice = armistice;
    if (snapshot.crimeStat !== null) this.prevCrimeStat = snapshot.crimeStat;
    const ct = this.contractTimeoutState(snapshot, now);
    if (ct) {
      if (!this.contractTimeout || this.contractTimeout.key !== ct.key) {
        this.contractTimeout = { key: ct.key, fired5m: false, fired2m: false };
      }
      if (ct.remainingSec <= 300) this.contractTimeout.fired5m = true;
      if (ct.remainingSec <= 120) this.contractTimeout.fired2m = true;
    }
  }

  /** armistice_left / contract_timeout_low / crimestat_gained（無 server_degraded cue）。 */
  private evaluateContextCues(out: AlertEvent[], snapshot: TelemetrySnapshot, now: number): void {
    const armistice = snapshot.zoneStatus.armistice;
    if (this.prevArmistice === true && armistice === false) {
      out.push(makeAlert('armistice_left', 'INFO',
        snapshot.location ?? '', null, now));
    }
    if (armistice !== null) this.prevArmistice = armistice;

    const crime = snapshot.crimeStat;
    if (this.prevCrimeStat !== null && crime !== null && crime > this.prevCrimeStat) {
      const jurisdiction = snapshot.locationInfo?.jurisdiction;
      const alert = makeAlert('crimestat_gained', 'CAUTION',
        `CrimeStat ${crime}${jurisdiction ? ` · ${jurisdiction}` : ''}`, crime, now);
      alert.speechEnOverride = `Crime stat ${crime}.`;
      out.push(alert);
    }
    if (crime !== null) this.prevCrimeStat = crime;

    const ct = this.contractTimeoutState(snapshot, now);
    if (!ct) return;
    if (!this.contractTimeout || this.contractTimeout.key !== ct.key) {
      this.contractTimeout = { key: ct.key, fired5m: false, fired2m: false };
    }
    const state = this.contractTimeout;
    if (ct.remainingSec <= 0) return; // 已逾時不播（門檻標記保留，避免回跳重播）
    // 短期限守衛：首次見到已 <=120s 時 5 分鐘標記已過，只播 2 分鐘一次。
    if (ct.remainingSec <= 120 && !state.fired2m) state.fired5m = true;
    const title = snapshot.trackedContract?.title ?? '';
    if (ct.remainingSec <= 300 && !state.fired5m) {
      state.fired5m = true;
      const alert = makeAlert('contract_timeout_low', 'CAUTION',
        `${title} 剩餘約 5 分鐘`, Math.round(ct.remainingSec), now);
      alert.speechEnOverride = 'Contract timeout in five minutes.';
      alert.voiceClips = ['contract_timeout_in', 'num_5', 'minutes'];
      out.push(alert);
    }
    if (ct.remainingSec <= 120 && !state.fired2m) {
      state.fired2m = true;
      const alert = makeAlert('contract_timeout_low', 'CAUTION',
        `${title} 剩餘約 2 分鐘`, Math.round(ct.remainingSec), now);
      alert.speechEnOverride = 'Contract timeout in two minutes.';
      alert.voiceClips = ['contract_timeout_in', 'num_2', 'minutes'];
      out.push(alert);
    }
  }

  /**
   * 護盾警報抑制判定（TASK-010R2，無逾時 latch）：
   * - hardSuppressed（NAV / 未 spool / 電力關閉 / 落地）永遠抑制；
   *   NAV/未 spool/電力關閉期間峰值追蹤保持清除，模式切換的護盾
   *   落差永不誤判為 >5% 受擊跌幅。
   * - NAV<->non-NAV 或電力 OFF->ON 觸發 shieldTransitionMuted；
   *   護盾回滿 (>=99.5%) 或自靜音期峰值跌 >5% 才解除，解除幀
   *   立即照常評估護盾警報。
   * gated 幀只同步 prev 追蹤並清除峰值，不觸發/解除 latch。
   */
  private updateShieldSuppression(
    s: ShipState,
    opts: { gated?: boolean; vehicleEntry?: boolean } = {},
  ): boolean {
    const powerOff = isShipPowerOff(s);
    const shieldPowerOff = isShieldPowerOff(s);
    const navMode = isNavMasterMode(s.masterMode);
    const hardSuppressed = navMode
      || s.masterModeSpooled === false
      || powerOff
      || shieldPowerOff
      || s.isLanded === true;
    const clearPeaks = navMode || s.masterModeSpooled === false
      || powerOff || shieldPowerOff;

    if (opts.gated) {
      const mode = s.masterMode?.trim().toUpperCase() || null;
      if (mode !== null) this.prevMasterModeSeen = mode;
      this.prevPowerOff = powerOff;
      this.prevShieldPowerOff = shieldPowerOff;
      if (clearPeaks) {
        this.shieldMutePeakOverall = null;
        this.shieldMutePeakFaces = null;
      }
      return hardSuppressed || this.shieldTransitionMuted;
    }

    // Transition latch triggers (mode null gaps keep last seen mode).
    const mode = s.masterMode?.trim().toUpperCase() || null;
    let latch = (this.prevPowerOff && !powerOff)
      || (this.prevShieldPowerOff && !shieldPowerOff);
    // TASK-010S4 hoverbike / vehicle entry: entering a vehicle whose
    // shields are still recharging (hovering bike: isLanded false,
    // masterMode null, so no NAV/power/landed hard suppression and
    // no mode/power edge) latches the same transition mute. It
    // clears on the existing paths only: shields full, >5% drop
    // from the mute-window peak, leaving the ship, ship change, or
    // reset() on disconnect/simulator switch.
    if (opts.vehicleEntry && shieldsBelowFull(s)) latch = true;
    if (mode !== null && this.prevMasterModeSeen !== null) {
      const prevWasNav = isNavMasterMode(this.prevMasterModeSeen);
      const curIsNav = isNavMasterMode(mode);
      if (prevWasNav !== curIsNav) latch = true;
    }
    if (mode !== null) this.prevMasterModeSeen = mode;
    this.prevPowerOff = powerOff;
    this.prevShieldPowerOff = shieldPowerOff;

    if (latch) {
      this.shieldTransitionMuted = true;
      this.shieldMutePeakOverall = null;
      this.shieldMutePeakFaces = null;
      this.shieldWasLow = false;
      this.shieldRestoredSince = null;
      this.clearShieldFaceTrackers();
    }
    if (clearPeaks) {
      this.shieldMutePeakOverall = null;
      this.shieldMutePeakFaces = null;
    }

    if (!hardSuppressed && this.shieldTransitionMuted) {
      const overall = finiteOrNull(s.shieldLevelPercent);
      const multiFace = s.shields.length === 2 || s.shields.length === 4;
      if (overall !== null) {
        this.shieldMutePeakOverall = Math.max(
          this.shieldMutePeakOverall ?? overall, overall,
        );
      }
      if (multiFace) {
        if (this.shieldMutePeakFaces === null
          || this.shieldMutePeakFaces.length !== s.shields.length) {
          this.shieldMutePeakFaces = s.shields.map(() => null);
        }
        s.shields.forEach((face, i) => {
          if (Number.isFinite(face)) {
            const peak = this.shieldMutePeakFaces![i];
            this.shieldMutePeakFaces![i] = Math.max(peak ?? face, face);
          }
        });
      }
      const hasReading = overall !== null
        || (multiFace && s.shields.some((f) => Number.isFinite(f)));
      const overallFull = overall === null || overall >= SHIELD_FULL_PCT;
      const facesFull = !multiFace || s.shields.every(
        (f) => Number.isFinite(f) && f >= SHIELD_FULL_PCT,
      );
      const full = hasReading && overallFull && facesFull;
      const overallDrop = overall !== null
        && this.shieldMutePeakOverall !== null
        && overall < this.shieldMutePeakOverall - SHIELD_TRANSITION_DROP_PCT;
      const faceDrop = multiFace && this.shieldMutePeakFaces !== null
        && s.shields.some((f, i) => Number.isFinite(f)
          && this.shieldMutePeakFaces![i] !== null
          && f < this.shieldMutePeakFaces![i]! - SHIELD_TRANSITION_DROP_PCT);
      if (full || overallDrop || faceDrop) {
        // Peak-positive faces/overall count as seen-positive and
        // zero-unmuted so a real hit (or later drop after full)
        // warns immediately instead of hitting the zero-mute gate.
        const peakOverall = this.shieldMutePeakOverall;
        const peakFaces = this.shieldMutePeakFaces;
        this.shieldTransitionMuted = false;
        this.vehicleEntryShieldPending = false;
        this.shieldMutePeakOverall = null;
        this.shieldMutePeakFaces = null;
        this.shieldWasLow = false;
        this.shieldRestoredSince = null;
        const anyPeakPositive = (peakOverall !== null && peakOverall > 0)
          || (peakFaces?.some((peak) => peak !== null && peak > 0) ?? false)
          || (overall !== null && overall > 0);
        if (anyPeakPositive) {
          this.zeroMute.shields.seenPositive = true;
          this.zeroMute.shields.muted = false;
          this.zeroMute.shields.positiveSince = null;
        }
        if (multiFace) {
          s.shields.forEach((face, i) => {
            const peak = peakFaces?.[i] ?? null;
            if ((peak !== null && peak > 0) || face > 0) {
              this.shieldFaceSeenPositive[i] = true;
              this.shieldFaceZeroMuted[i] = false;
            }
          });
        }
      }
    }
    return hardSuppressed || this.shieldTransitionMuted;
  }

  evaluate(snapshot: TelemetrySnapshot, settings: AppSettings, now = snapshot.timestamp): AlertEvent[] {
    // 5.0 gating：主選單/載入中不產生任何警報（連帶無語音/疊加層）；menuOpen 不 gating。
    // 邊緣追蹤照常同步，避免解除 gating 後補播暫停期間的 stale 轉換。
    if (isTelemetryGated(snapshot)) {
      // TASK-010S4 diagnostics: gated death/leave-seat frames are
      // ignored by design; record that they arrived at all.
      if (snapshot.actorDead === true || snapshot.actorLeftSeat === true) {
        recordDiag('gated-event-ignored',
          `actorDead=${snapshot.actorDead === true}`
          + ` actorLeftSeat=${snapshot.actorLeftSeat === true}`
          + ` gameState=${snapshot.gameState} inShip=${snapshot.inShip}`,
          now);
      }
      this.syncContextTrackers(snapshot, now);
      // QT travel starting while gated still clears post-hit suppression.
      if (snapshot.ship.quantumTravel?.state === 'traveling'
        && this.prevQtState !== 'traveling') {
        this.lastHitAt = Number.NEGATIVE_INFINITY;
      }
      if (this.prevShieldFaces !== null
        && this.prevShieldFaces.length !== snapshot.ship.shields.length) {
        this.clearShieldFaceTrackers();
      }
      this.prevShieldFaces = snapshot.ship.shields.length ? [...snapshot.ship.shields] : null;
      if (snapshot.ship.shields.length === 2
        || snapshot.ship.shields.length === 4) {
        snapshot.ship.shields.forEach((face, i) => {
          if (face > 0) {
            this.shieldFaceSeenPositive[i] = true;
            this.shieldFaceZeroMuted[i] = false;
          }
        });
      }
      this.prevQtState = snapshot.ship.quantumTravel?.state ?? null;
      if (this.prevQtState !== 'traveling') this.qtTMinusFired.clear();
      // 邊緣追蹤同步：VTOL null 不跨幀攜帶、spool 邊緣與模式轉換不補播。
      this.prev.vtol = snapshot.ship.vtol;
      this.qtSpoolReadyPrev = isQtSpoolReady(snapshot.ship);
      this.updateShieldSuppression(snapshot.ship, { gated: true });
      this.lastLandedInShip = null;
      this.lastEnginesOnInShip = null;
      this.lastLandedTrueAt = Number.NEGATIVE_INFINITY;
      this.lastEnginesOnTrueAt = Number.NEGATIVE_INFINITY;
      this.lastCrewRoleInShip = null;
      // Sync power trackers only; gated toggles open no suppression window.
      this.prevPwrAnnunciator = snapshot.ship.annunciators.pwr
        ?? this.prevPwrAnnunciator;
      this.prevThrAnnunciator = snapshot.ship.annunciators.thr
        ?? this.prevThrAnnunciator;
      this.prevPowerplantOn = snapshot.ship.subsystems.find((sub) =>
        sub.name === '電力核心'
        || /powerplant|power.*core/i.test(sub.name ?? ''))?.on
        ?? this.prevPowerplantOn;
      this.prevThrusterOn = snapshot.ship.subsystems.find((sub) =>
        /thrusters?|engines?|引擎/i.test(sub.name ?? ''))?.on
        ?? this.prevThrusterOn;
      // Hit trackers sync only: gated frames never register a hit, and
      // ungating must not compare against a stale pre-gate value.
      this.prevShieldLevelPercent = snapshot.ship.shieldLevelPercent;
      this.prevHullPercent = snapshot.ship.hullPercent;
      if (this.prevQtState !== 'traveling') this.qtJumpEtaInitialized = false;
      return [];
    }
    const out: AlertEvent[] = [];
    const t = resolveThresholds(settings, snapshot.shipName);
    const s = snapshot.ship;
    const c = snapshot.character;
    const e = snapshot.environment;

    // 跨幀追蹤先行：countermeasures saw 旗標離船/換船重置；
    // gear 收起時刻供 deploy_landing_gear 60 秒抑制。
    if (snapshot.inShip === false) {
      this.sawDecoyAbove3 = false;
      this.sawNoiseAbove1 = false;
      this.prevShieldFaces = null;
      this.clearShieldFaceTrackers();
      this.prevQtState = null;
      this.qtTMinusFired.clear();
      this.prev.vtol = null;
      this.qtSpoolReadyPrev = null;
      this.prevMasterModeSeen = null;
      this.shieldTransitionMuted = false;
      this.vehicleEntryShieldPending = false;
      this.prevShieldPowerOff = false;
      // TASK-012A: a prior ship's positive shield reading must not
      // leak into the next boarded/claimed ship.
      this.zeroMute.shields = { seenPositive: false, muted: false, positiveSince: null };
      this.shieldMutePeakOverall = null;
      this.shieldMutePeakFaces = null;
      this.prevPowerOff = false;
      this.qtEtaAnnouncedAt = Number.NEGATIVE_INFINITY;
      this.prevShieldLevelPercent = null;
      this.prevHullPercent = null;
      this.qtJumpEtaInitialized = false;
    }
    const shipChanged = snapshot.shipName !== null && this.prevShipName !== null
      && normalizeShipClassName(snapshot.shipName)
        !== normalizeShipClassName(this.prevShipName);
    if (snapshot.shipName !== null && this.prevShipName !== null
      && normalizeShipClassName(snapshot.shipName)
        !== normalizeShipClassName(this.prevShipName)) {
      this.sawDecoyAbove3 = false;
      this.sawNoiseAbove1 = false;
      this.prevShieldFaces = null;
      this.clearShieldFaceTrackers();
      this.prevQtState = null;
      this.qtTMinusFired.clear();
      this.prev.vtol = null;
      this.qtSpoolReadyPrev = null;
      this.prevMasterModeSeen = null;
      this.shieldTransitionMuted = false;
      this.vehicleEntryShieldPending = false;
      this.prevShieldPowerOff = false;
      this.zeroMute.shields = { seenPositive: false, muted: false, positiveSince: null };
      this.shieldMutePeakOverall = null;
      this.shieldMutePeakFaces = null;
      this.prevPowerOff = false;
      this.qtEtaAnnouncedAt = Number.NEGATIVE_INFINITY;
      this.lastLandedInShip = null;
      this.lastEnginesOnInShip = null;
      this.lastLandedTrueAt = Number.NEGATIVE_INFINITY;
      this.lastEnginesOnTrueAt = Number.NEGATIVE_INFINITY;
      this.lastCrewRoleInShip = null;
      // 換船：起落架提醒 cooldown 與收輪抑制一併重置，新船可立即提醒。
      this.rules.delete('deploy_landing_gear');
      this.gearRetractedAt = Number.NEGATIVE_INFINITY;
      this.prevGearDown = null;
      this.lastHitAt = Number.NEGATIVE_INFINITY;
      this.prevShieldLevelPercent = null;
      this.prevHullPercent = null;
      this.qtJumpEtaInitialized = false;
    }
    const prevShipNameForDiag = this.prevShipName;
    if (snapshot.shipName !== null) this.prevShipName = snapshot.shipName;
    if (this.prevGearDown === true && s.gearDown === false) this.gearRetractedAt = now;
    if (s.gearDown !== null) this.prevGearDown = s.gearDown;

    // 護盾抑制先判定：抑制期間 zeroMute.shields 不更新（僅正值標記
    // seenPositive，見下），避免 NAV 0% 把 gate 觸發成 mute；開機即 0%
    // 從未見正值則維持靜音，不因抑制解除而誤標 seenPositive。
    // TASK-010S4 diagnostics: seat/ship transitions (prevInShip is
    // only overwritten at the end of evaluate, so this is the edge).
    // Review Round 1: also log shipName / locomotion changes so a
    // 1-frame shipName flip wiping the engines cache before
    // actorLeftSeat is visible. Both-non-null only (matches the
    // cache-wipe gate; null flicker neither wipes nor spams the ring).
    const inShipEdge = this.prevInShip !== null && snapshot.inShip !== null
      && this.prevInShip !== snapshot.inShip;
    const shipNameChanged = snapshot.shipName !== null
      && prevShipNameForDiag !== null
      && snapshot.shipName !== prevShipNameForDiag;
    const locomotionChanged = c.locomotion !== null
      && this.prevLocomotion !== null
      && c.locomotion !== this.prevLocomotion;
    if (inShipEdge || shipNameChanged || locomotionChanged) {
      recordDiag('seat-ship-transition',
        `inShip ${this.prevInShip}->${snapshot.inShip}`
        + ` shipName=${snapshot.shipName ?? 'null'}`
        + ` prevShipName=${prevShipNameForDiag ?? 'null'}`
        + ` locomotion=${c.locomotion ?? 'null'}`
        + ` prevLocomotion=${this.prevLocomotion ?? 'null'}`
        + ` gearDown=${s.gearDown} speedMps=${s.speedMps}`
        + ` combatFocus=${settings.combatFocus === true}`
        + ` role=${c.crewRole ?? this.lastCrewRoleInShip ?? 'null'}`
        + ` isLanded=${s.isLanded} masterMode=${s.masterMode ?? 'null'}`
        + ` shield=${s.shieldLevelPercent} actorLeftSeat=${snapshot.actorLeftSeat === true}`,
        now);
    }
    if (c.locomotion !== null) this.prevLocomotion = c.locomotion;
    const vehicleEntryEdge = this.prevInShip === false
      && snapshot.inShip === true;
    const shieldReadingKnown = finiteOrNull(s.shieldLevelPercent) !== null
      || s.shields.some((f) => Number.isFinite(f));
    // TASK-012A: pending on seat entry and on ship change while in
    // ship (newly claimed ship name arriving after a long entry
    // animation); never on first observation already in ship.
    if (vehicleEntryEdge || (shipChanged && snapshot.inShip === true)) {
      this.vehicleEntryShieldPending = true;
    }
    const shieldSuppressed = snapshot.inShip
      ? this.updateShieldSuppression(s, {
        vehicleEntry: this.vehicleEntryShieldPending && shieldReadingKnown,
      }) : false;
    if (shieldReadingKnown) {
      // First real reading consumed the pending entry: below-full
      // latched the transition mute above; full cancels it.
      this.vehicleEntryShieldPending = false;
    }
    const minShieldAll = s.shields.length ? Math.min(...s.shields) : null;
    // 電力關閉守衛：關電期間清除 shields_restored / VTOL 邊緣追蹤，
    // 重新開電時護盾 0->100 或 VTOL 切換不誤報（prev.vtol 於下方指派處
    // 亦維持 null，避免關電幀把當前值寫回）。
    const powerOff = snapshot.inShip === true && isShipPowerOff(s);
    if (powerOff) {
      this.shieldWasLow = false;
      this.shieldRestoredSince = null;
      this.prev.vtol = null;
    }
    // Zero-Mute Gate：8 個耗竭型 % 錶每幀更新（null 不改變狀態）。
    if (!shieldSuppressed) {
      updateZeroMuteGate(this.zeroMute.shields, minShieldAll, now);
    } else if (minShieldAll !== null && minShieldAll > 0) {
      // 抑制期間正值只標記 seenPositive（不解除 mute、不觸發 mute）：
      // NAV 滿盾後切 SCM 掉到 0 才是真警報，不能因 gate 從未見正值而 mute。
      this.zeroMute.shields.seenPositive = true;
    }
    updateZeroMuteGate(this.zeroMute.hull, s.hullPercent, now);
    updateZeroMuteGate(this.zeroMute.h2Fuel, s.h2FuelPercent, now);
    updateZeroMuteGate(this.zeroMute.qtFuel, s.qtFuelPercent, now);
    updateZeroMuteGate(this.zeroMute.oxygen, c.oxygenPercent, now);
    updateZeroMuteGate(this.zeroMute.hydration, c.hydrationPercent, now);
    updateZeroMuteGate(this.zeroMute.nutrition, c.nutritionPercent, now);
    updateZeroMuteGate(this.zeroMute.health, c.healthPercent, now);

    if (snapshot.inShip) {
      // TASK-010M1 hit detection: runs before prevShieldFaces / prev
      // shield+hull are overwritten and before proximity_warning is
      // evaluated, so a same-frame hit suppresses collision immediately.
      // Shield drops only count powered + non-NAV (mode switch / power
      // cycle shield collapse is not a hit); hull drop always counts.
      const hitLamp = s.annunciators.hit;
      const shieldDropCounts = !powerOff && !isNavMasterMode(s.masterMode);
      const facesNow = s.shields;
      const hitDetected =
        hitLamp === 'minor_on' || hitLamp === 'minor_flashing'
        || hitLamp === 'major_on' || hitLamp === 'major_flashing'
        || (shieldDropCounts && s.shieldLevelPercent !== null
          && this.prevShieldLevelPercent !== null
          && this.prevShieldLevelPercent - s.shieldLevelPercent > 0.5)
        || (shieldDropCounts && this.prevShieldFaces !== null
          && facesNow.length === this.prevShieldFaces.length
          && facesNow.some((face, i) => this.prevShieldFaces![i] - face > 0.5))
        || (s.hullPercent !== null && this.prevHullPercent !== null
          && this.prevHullPercent - s.hullPercent > 0.5);
      if (hitDetected) this.lastHitAt = Math.max(this.lastHitAt, now);
      this.prevShieldLevelPercent = s.shieldLevelPercent;
      this.prevHullPercent = s.hullPercent;

      const minShield = s.shields.length ? Math.min(...s.shields) : null;
      // TASK-010O: directional ships hear per-face callouts instead
      // of duplicate overall shields_low/shields_critical.
      const multiFaceShields = s.shields.length === 2
        || s.shields.length === 4;
      this.check(out, 'shields_critical', 'CRITICAL',
        !shieldSuppressed && !multiFaceShields && minShield !== null && minShield < t.shieldCriticalPercent,
        `最低護盾面 ${minShield?.toFixed(0)}%`, minShield, now, 500, 20000, { gate: this.zeroMute.shields });
      this.check(out, 'shields_low', 'CAUTION',
        !shieldSuppressed && !multiFaceShields && minShield !== null && minShield >= t.shieldCriticalPercent && minShield < t.shieldLowPercent,
        `最低護盾面 ${minShield?.toFixed(0)}%`, minShield, now, 1000, 45000,
        { gate: this.zeroMute.shields, blockedByCooldownOf: ['shields_critical'] });
      this.check(out, 'hull_critical', 'CRITICAL',
        s.hullPercent !== null && s.hullPercent < t.hullCriticalPercent,
        `船體 ${s.hullPercent?.toFixed(0)}%`, s.hullPercent, now, 500, 30000, { gate: this.zeroMute.hull });
      this.check(out, 'fuel_low', 'CAUTION',
        s.h2FuelPercent !== null && s.h2FuelPercent < t.fuelLowPercent,
        `H2 燃料 ${s.h2FuelPercent?.toFixed(0)}%`, s.h2FuelPercent, now, 2000, 120000, { gate: this.zeroMute.h2Fuel });
      // 護盾回復：曾低於警戒（shieldLowPercent）後，最弱面回復至 >=95% 持續 2 秒播一次；
      // 從未低過不播（開機滿盾不誤報），播後需再次跌破警戒才會再播。
      // 抑制期間不更新 shieldWasLow/shieldRestoredSince，避免 NAV 0% 後
      // 切回 SCM 回滿時誤播 shields_restored。
      if (!shieldSuppressed && minShield !== null) {
        if (minShield < t.shieldLowPercent) {
          this.shieldWasLow = true;
          this.shieldRestoredSince = null;
        } else if (this.shieldWasLow && minShield >= 95) {
          if (this.shieldRestoredSince === null) this.shieldRestoredSince = now;
          if (now - this.shieldRestoredSince >= 2000 && now - this.shieldRestoredLastFired >= 60000) {
            this.shieldRestoredLastFired = now;
            this.shieldWasLow = false;
            this.shieldRestoredSince = null;
            out.push(makeAlert('shields_restored', 'INFO', `最低護盾面 ${minShield.toFixed(0)}%`, null, now));
          }
        } else {
          this.shieldRestoredSince = null;
        }
      }

      // shield_face_down 2-level directional (TASK-010O): only on
      // 2/4-face ships; 1-face bubble and unknown counts are covered
      // by overall shields_low/shields_critical (no double-fire).
      const faces = s.shields;
      if (this.prevShieldFaces !== null
        && this.prevShieldFaces.length !== faces.length) {
        this.clearShieldFaceTrackers();
      }
      if (!shieldSuppressed && multiFaceShields
        && this.prevShieldFaces !== null) {
        const dirEn = faces.length === 4
          ? ['Front', 'Rear', 'Left', 'Right'] : ['Front', 'Rear'];
        const dirZh = faces.length === 4
          ? ['前', '後', '左', '右'] : ['前', '後'];
        for (let i = 0; i < faces.length; i++) {
          const face = faces[i];
          if (!this.shieldFaceSeenPositive[i]) continue;
          const dir = dirEn[i].toLowerCase();
          if (face < t.shieldCriticalPercent
            && !this.shieldFaceZeroMuted[i]
            && now - (this.shieldFaceCritLastFired[i]
              ?? Number.NEGATIVE_INFINITY) >= 20000) {
            this.shieldFaceCritLastFired[i] = now;
            if (face <= 0) this.shieldFaceZeroMuted[i] = true;
            const alert = makeAlert('shield_face_down', 'CRITICAL',
              `${dirZh[i]}護盾 ${face.toFixed(0)}%`, face, now);
            alert.titleZh = `${dirZh[i]}護盾危急`;
            alert.speechEnOverride = `${dirEn[i]} shields critical!`;
            alert.voiceClips = [dir, 'shields_critical'];
            out.push(alert);
          } else if (face >= t.shieldCriticalPercent
            && face < t.shieldLowPercent
            && now - (this.shieldFaceLowLastFired[i]
              ?? Number.NEGATIVE_INFINITY) >= 45000
            && now - (this.shieldFaceCritLastFired[i]
              ?? Number.NEGATIVE_INFINITY) >= 20000) {
            this.shieldFaceLowLastFired[i] = now;
            const alert = makeAlert('shield_face_down', 'CAUTION',
              `${dirZh[i]}護盾 ${face.toFixed(0)}%`, face, now);
            alert.titleZh = `${dirZh[i]}護盾偏低`;
            alert.speechEnOverride = `${dirEn[i]} shields.`;
            alert.voiceClips = [dir, 'shields'];
            out.push(alert);
          }
        }
      }
      // TASK-012A diagnostics: every shield alert that fires logs
      // the suppression context (non-PII) for real-machine review.
      for (const alert of out) {
        if (alert.key === 'shields_critical' || alert.key === 'shield_face_down') {
          recordDiag('shields-alert',
            `key=${alert.key} powerOff=${powerOff}`
            + ` shldOff=${isShieldPowerOff(s)} isLanded=${s.isLanded}`
            + ` masterMode=${s.masterMode ?? 'null'}`
            + ` shieldTransitionMuted=${this.shieldTransitionMuted}`
            + ` shields=${JSON.stringify(s.shields)}`
            + ` shieldLevelPercent=${s.shieldLevelPercent}`, now);
        }
      }
      if (multiFaceShields) {
        faces.forEach((face, i) => {
          if (face > 0) {
            this.shieldFaceSeenPositive[i] = true;
            this.shieldFaceZeroMuted[i] = false;
          }
        });
      }
      this.prevShieldFaces = faces.length ? [...faces] : null;

      // QT 狀態轉換 + 到達倒數（5.0 quantum_travel）。
      const qt = s.quantumTravel;
      const qtState = qt?.state ?? null;
      // QT travel start (incl. first observation already traveling)
      // clears the 3-minute post-hit collision suppression immediately.
      if (qtState === 'traveling' && this.prevQtState !== 'traveling') {
        this.lastHitAt = Number.NEGATIVE_INFINITY;
      }
      if (qtState !== null && this.prevQtState !== null && qtState !== this.prevQtState) {
        if (qtState === 'aligning') out.push(makeAlert('qt_aligning', 'INFO', qt?.destinationName ?? '', null, now));
        else if (qtState === 'traveling') {
          // Short jump (ETA < 15s): skip the redundant "ETA [Time]"
          // announcement; countdown thresholds still apply below.
          const eta = qt?.etaSeconds;
          if (eta === null || eta === undefined || eta >= 15) {
            const alert = makeAlert('qt_traveling', 'INFO',
              qt?.destinationName ?? '', qt?.etaSeconds ?? null, now);
            // 兩段式 ETA：語音層先播 "ETA" 再讀即時 etaSeconds；value 為
            // 轉換當幀 ETA（可為 null，語音層以 live provider 為準）。
            // 首幀 etaSeconds 為 null 也記錄播報時刻，30 秒跳過一致生效。
            this.qtEtaAnnouncedAt = now;
            if (eta !== null && eta !== undefined && eta > 0) {
              alert.speechEnOverride = formatEtaSpeech(eta);
            }
            out.push(alert);
          }
        } else if (qtState === 'cooldown') out.push(makeAlert('qt_cooldown', 'INFO', '', null, now));
      }
      if (qtState !== 'traveling') {
        this.qtTMinusFired.clear();
        this.qtDestination = qt?.destinationName ?? null;
        this.qtEtaAnnouncedAt = Number.NEGATIVE_INFINITY;
        this.qtJumpEtaInitialized = false;
      } else if (qt) {
        if (qt.destinationName !== this.qtDestination) {
          this.qtTMinusFired.clear();
          this.qtDestination = qt.destinationName;
          // 僅航行中途換目的地才重置 ETA 播報時刻；aligning(null) ->
          // traveling(目的地) 首幀不可抹掉剛播報的 ETA（30 秒跳過失效）。
          if (this.prevQtState === 'traveling') {
            this.qtEtaAnnouncedAt = Number.NEGATIVE_INFINITY;
            this.qtJumpEtaInitialized = false;
          }
        }
        if (qt.etaSeconds !== null) {
          // Jump-start ETA (first traveling frame with an ETA): very
          // short jumps skip redundant countdown thresholds entirely.
          if (!this.qtJumpEtaInitialized) {
            this.qtJumpEtaInitialized = true;
            if (qt.etaSeconds <= 5) {
              for (const thr of [30, 10, 5, 4, 3, 2, 1]) {
                this.qtTMinusFired.add(thr);
              }
            } else if (qt.etaSeconds <= 9) {
              this.qtTMinusFired.add(30);
              this.qtTMinusFired.add(10);
            } else if (qt.etaSeconds < 15) {
              // ETA announcement skipped (<15s), so no qtEtaAnnouncedAt
              // window protects the already-passed 30s threshold.
              this.qtTMinusFired.add(30);
            }
          }
          // ETA 剛播報（10 秒內）跳過 30 秒門檻，標記已過不補播；
          // 10 / 5..1 門檻不受影響。
          if (qt.etaSeconds <= 30 && now - this.qtEtaAnnouncedAt < 10_000) {
            this.qtTMinusFired.add(30);
          }
          // 門檻 30/10/5/4/3/2/1 各一次；同 tick 跨多門檻（短跳躍/掉幀）
          // 只播最小已跨門檻，其餘標記已過，避免倒數語音排隊遲播。
          const due = [30, 10, 5, 4, 3, 2, 1].filter(
            (thr) => qt.etaSeconds! <= thr && !this.qtTMinusFired.has(thr),
          );
          if (due.length) {
            for (const thr of due) this.qtTMinusFired.add(thr);
            const thr = due[due.length - 1];
            const alert = makeAlert('qt_t_minus', 'INFO',
              `QT 到達倒數 ${thr} 秒`, qt.etaSeconds, now);
            alert.speechEnOverride = thr === 30
              ? 'Quantum arrival 30 seconds.'
              : thr === 10 ? '10 seconds.' : String(thr);
            alert.voiceClips = thr === 30
              ? ['quantum', 'arrival', 'num_30', 'seconds']
              : thr === 10 ? ['num_10', 'seconds'] : [`num_${thr}`];
            // 5..1 倒數不加 chime/beep 前導音，避免每秒嗶聲蓋過數字。
            if (thr <= 5) alert.suppressChime = true;
            out.push(alert);
          }
        }
      }
      this.prevQtState = qtState;

      // qt_spool_ready：spool + calibration 雙 >=99.5 邊緣播一次，離開就緒重置。
      const spoolReady = isQtSpoolReady(s);
      if (spoolReady && this.qtSpoolReadyPrev === false) {
        const alert = makeAlert('qt_spool_ready', 'INFO', '', null, now);
        alert.speechEnOverride = 'Ready.';
        alert.voiceClips = ['ready'];
        out.push(alert);
      }
      this.qtSpoolReadyPrev = spoolReady;

      // 4.10.3 QT 燃料恆 0 = 無資料，gRPC live 不語音；Simulator 的 0 為真值照常警告。
      this.check(out, 'quantum_fuel_low', 'CAUTION',
        s.qtFuelPercent !== null && s.qtFuelPercent < t.qtFuelLowPercent
          && !(snapshot.source === 'grpc' && s.qtFuelPercent === 0),
        `QT 燃料 ${s.qtFuelPercent?.toFixed(0)}%`, s.qtFuelPercent, now, 2000, 120000, { gate: this.zeroMute.qtFuel });
      this.check(out, 'high_g', 'CAUTION',
        s.gForce !== null && Math.abs(s.gForce) > t.highG,
        `${s.gForce?.toFixed(1)} G`, s.gForce, now, 1500, 30000);
      this.check(out, 'missile_lock', 'CRITICAL', s.missileLock === true,
        '飛彈鎖定', null, now, 0, 15000);

      // GPWS：低雷達高度 + 高下墜率 → PULL UP；高速逼近 → TERRAIN；一般下墜率 → SINK RATE
      const ra = s.radarAltitudeM, vs = s.verticalSpeedMps, spd = s.speedMps;
      const gpwsData = ra !== null && vs !== null && snapshot.inShip === true;
      // 降落意圖抑制（v0.1.25 實機）：gear down = 降落意圖，retro proxy 不適用垂直降落，
      // braking/sink_rate 完全不觸發；pull_up/terrain 僅極端下墜（vs<-25 且 ra<300）保留。
      const landingIntent = s.gearDown === true;
      const extremeSink = gpwsData && vs < -25 && ra < 300;
      const gpwsSpeedOk = !(spd !== null && spd < 50); // 低速（<50 m/s）不觸發 pull_up/sink_rate
      const pullUp = gpwsSpeedOk && (landingIntent ? extremeSink
        : gpwsData && ra < t.gpwsRadarAltitudeM && vs < t.gpwsSinkRateMps);
      const terrain = landingIntent ? (extremeSink && !pullUp && spd !== null && spd > 150)
        : gpwsData && !pullUp && ra < t.gpwsRadarAltitudeM * 2 && vs < t.gpwsSinkRateMps / 2
          && spd !== null && spd > 150;
      const sink = gpwsSpeedOk && !landingIntent && gpwsData && !pullUp && !terrain
        && ra < t.gpwsRadarAltitudeM && vs < t.gpwsSinkRateMps / 2
        && ((spd !== null && spd > 30) || ra > 30); // v0.1.26 落地低速低空不觸發
      this.check(out, 'pull_up', 'CRITICAL', pullUp,
        `雷達高度 ${ra?.toFixed(0)} m · V/S ${vs?.toFixed(0)} m/s`, ra, now, 0, 30000);
      this.check(out, 'terrain', 'CRITICAL', terrain,
        `雷達高度 ${ra?.toFixed(0)} m · 速度 ${spd?.toFixed(0)} m/s`, ra, now, 0, 10000);
      this.check(out, 'sink_rate', 'CAUTION', sink,
        `V/S ${vs?.toFixed(0)} m/s`, vs, now, 500, 30000,
        { blockedByCooldownOf: ['pull_up', 'terrain'] });

      // 煞車餘裕：僅下降率明顯超過安全觸地剖面才警告，避免正常降落誤報。
      // 允許下降率 = 5 + ra/40（ra 0→5、200→10、1000→30 m/s）；
      // 最終進場（gear down、speed<40、ra<150）再放寬 x1.5。
      const margin = snapshot.estimates.brakingMarginSec;
      let allowedSinkMps = ra !== null ? 5 + ra / 40 : 0;
      if (s.gearDown === true && spd !== null && spd < 40 && ra !== null && ra < 150) {
        allowedSinkMps *= 1.5;
      }
      // v0.1.26 實機：已落地 ra=3m spd=0 仍 BRAKE NOW，低速/低空進場一律不警告。
      const brakingContext = !landingIntent && margin !== null && ra !== null && ra > 50 && ra < 1500
        && spd !== null && spd > 50
        && vs !== null && vs < -10 && vs < -allowedSinkMps;
      this.check(out, 'brake_now', 'CRITICAL',
        brakingContext && margin <= 5,
        `煞車餘裕 ${margin?.toFixed(0)} 秒 · 雷達高度 ${ra?.toFixed(0)} m`, null, now, 0, 8000);
      this.check(out, 'braking_margin_low', 'CAUTION',
        brakingContext && margin > 5 && margin <= 15,
        `煞車餘裕 ${margin?.toFixed(0)} 秒`, null, now, 0, 20000,
        { blockedByCooldownOf: ['brake_now'] });

      // ---- 4.10.3 新增警報 ----
      const notCrew = c.crewRole !== 'gunner' && c.crewRole !== 'crew';

      // deploy_landing_gear：低空 + 低速或下降 + 未放輪（收輪後 2 分鐘抑制、cooldown 5 分鐘）。
      // TASK-010S2: ground/gravlev/boat vehicles never get gear reminders.
      const nonSpaceship = s.vehicleType === 'ground'
        || s.vehicleType === 'gravlev' || s.vehicleType === 'boat';
      this.check(out, 'deploy_landing_gear', 'CAUTION',
        notCrew && !nonSpaceship && s.gearDown === false
          && ra !== null && ra < t.gearReminderAltitudeM
          && ((spd !== null && spd < 60) || (vs !== null && vs < -0.5))
          && now - this.gearRetractedAt >= 120000,
        `雷達高度 ${ra?.toFixed(0)} m · 起落架未放下`, ra, now, 1500, 300_000);

      // countermeasures_low：曾高於門檻後耗低才警告（開機已低不誤報）。
      const decoy = s.countermeasures.decoy;
      const noise = s.countermeasures.noise;
      if (decoy !== null && decoy > 3) this.sawDecoyAbove3 = true;
      if (noise !== null && noise > 1) this.sawNoiseAbove1 = true;
      const decoyLow = decoy !== null && decoy <= 3 && this.sawDecoyAbove3;
      const noiseLow = noise !== null && noise <= 1 && this.sawNoiseAbove1;
      this.check(out, 'countermeasures_low', 'CAUTION', decoyLow || noiseLow,
        [decoyLow ? `Decoy ${decoy}` : null, noiseLow ? `Noise ${noise}` : null]
          .filter(Boolean).join(' · '),
        decoyLow ? decoy : noise, now, 800, 30000);

      // doors_open：未落地且移動中/高空時船門開啟。
      this.check(out, 'doors_open', 'CAUTION',
        notCrew && s.doorsOpen === true && s.isLanded !== true
          && ((spd !== null && spd > 10) || (ra !== null && ra > 15)),
        '船門開啟', null, now, 2000, 30000);

      // proximity_warning（碰撞警告）：prox annunciator major 才警告；
      // 放輪/已落地一律抑制；平時低速（<=100 m/s，含機庫進出）抑制，
      // 但受擊後 3 分鐘內（戰鬥中）忽略速度下限、再慢也警告；
      // QT 出發/換船/reset 清除受擊紀錄。
      const prox = s.annunciators.prox;
      const recentlyHit = now - this.lastHitAt < 180_000;
      this.check(out, 'proximity_warning', 'CAUTION',
        s.gearDown !== true && s.isLanded !== true
          && (recentlyHit || s.speedMps === null || s.speedMps > 100)
          && (prox === 'major_on' || prox === 'major_flashing'),
        '碰撞警告（PROX）', null, now, 300, 10000, { titleEn: 'COLLISION ALERT' });

      // 座艙狀態變化 callout（欄位存在才觸發，首次觀測不播報）
      this.trackPowerToggles(s, now);
      const p = this.prev;
      if (s.gearDown !== null && p.gearDown !== null && s.gearDown !== p.gearDown) {
        out.push(makeAlert(s.gearDown ? 'landing_gear_deployed' : 'landing_gear_retracted', 'INFO', '', null, now));
      }
      if (!powerOff && s.vtol !== null && p.vtol !== null && s.vtol !== p.vtol
        && now - this.lastPowerActionAt > 500) {
        out.push(makeAlert(s.vtol ? 'vtol_engaged' : 'vtol_disengaged', 'INFO', '', null, now));
      }
      if (s.masterMode && p.masterMode && s.masterMode !== p.masterMode) {
        const m = s.masterMode.toUpperCase();
        if (m.includes('NAV')) out.push(makeAlert('mode_nav', 'INFO', s.masterMode, null, now));
        else if (m.includes('SCM')) out.push(makeAlert('mode_scm', 'INFO', s.masterMode, null, now));
      }
      if (s.quantumReady === true && p.quantumReady === false) {
        out.push(makeAlert('quantum_ready', 'INFO', '', null, now));
      }
      if (s.quantumActive === true && p.quantumActive === false) {
        out.push(makeAlert('quantum_active', 'INFO', '', null, now));
      }
      p.gearDown = s.gearDown ?? p.gearDown;
      // VTOL null 缺口不攜帶舊值：null -> true/false 永不觸發邊緣警報。
      // 電力關閉期間維持 null，開電首幀不觸發 vtol_* 邊緣。
      p.vtol = powerOff ? null : s.vtol;
      p.masterMode = s.masterMode ?? p.masterMode;
      p.quantumReady = s.quantumReady ?? p.quantumReady;
      p.quantumActive = s.quantumActive ?? p.quantumActive;
      p.missileLock = s.missileLock ?? p.missileLock;
    }

    // 徒步生存與環境（在船上也監測氧氣等，欄位存在才判斷）
    this.check(out, 'oxygen_critical', 'CRITICAL',
      c.oxygenPercent !== null && c.oxygenPercent < t.oxygenCriticalPercent,
      `氧氣 ${c.oxygenPercent?.toFixed(0)}%`, c.oxygenPercent, now, 1000, 30000, { gate: this.zeroMute.oxygen });
    this.check(out, 'oxygen_low', 'CAUTION',
      c.oxygenPercent !== null && c.oxygenPercent >= t.oxygenCriticalPercent && c.oxygenPercent < t.oxygenLowPercent,
      `氧氣 ${c.oxygenPercent?.toFixed(0)}%`, c.oxygenPercent, now, 2000, 90000,
      { gate: this.zeroMute.oxygen, blockedByCooldownOf: ['oxygen_critical'] });
    this.check(out, 'hydration_low', 'CAUTION',
      c.hydrationPercent !== null && c.hydrationPercent < t.hydrationLowPercent,
      `水分 ${c.hydrationPercent?.toFixed(0)}%`, c.hydrationPercent, now, 3000, 180000, { gate: this.zeroMute.hydration });
    this.check(out, 'nutrition_low', 'CAUTION',
      c.nutritionPercent !== null && c.nutritionPercent < t.nutritionLowPercent,
      `食物 ${c.nutritionPercent?.toFixed(0)}%`, c.nutritionPercent, now, 3000, 180000, { gate: this.zeroMute.nutrition });
    this.check(out, 'health_low', 'CRITICAL',
      c.healthPercent !== null && c.healthPercent > 0
        && c.healthPercent < t.healthLowPercent
        && snapshot.actorDead !== true
        && now - this.lastPlayerDeathAt >= 10_000,
      `血量 ${c.healthPercent?.toFixed(0)}%`, c.healthPercent, now, 1000, 30000, { gate: this.zeroMute.health });
    this.check(out, 'radiation_warning', 'CAUTION',
      e.radiation !== null && e.radiation > t.radiationHigh,
      `輻射 ${e.radiation?.toFixed(0)}`, e.radiation, now, 2000, 60000);
    // 體溫兩級監測（CAUTION/CRITICAL rule 狀態分開，升級不被 CAUTION cooldown 擋）。
    const bodyTemp = c.bodyTempC;
    const bodyTempValid = bodyTemp !== null && bodyTemp > 0;
    this.check(out, 'hypothermia_warning', 'CRITICAL',
      bodyTempValid && bodyTemp <= t.bodyTempCriticalLowC,
      `體溫 ${bodyTemp?.toFixed(1)} °C`, bodyTemp, now, 2000, 60000,
      { ruleKey: 'hypothermia_warning:critical', titleEn: 'HYPOTHERMIA CRITICAL', speechEnOverride: 'Hypothermia critical.' });
    this.check(out, 'hypothermia_warning', 'CAUTION',
      bodyTempValid && bodyTemp > t.bodyTempCriticalLowC && bodyTemp <= t.bodyTempLowC,
      `體溫 ${bodyTemp?.toFixed(1)} °C`, bodyTemp, now, 3000, 120000,
      { ruleKey: 'hypothermia_warning:caution', titleEn: 'HYPOTHERMIA WARNING', blockedByCooldownOf: ['hypothermia_warning:critical'] });
    this.check(out, 'overheat_warning', 'CRITICAL',
      bodyTempValid && bodyTemp >= t.bodyTempCriticalHighC,
      `體溫 ${bodyTemp?.toFixed(1)} °C`, bodyTemp, now, 2000, 60000,
      { ruleKey: 'overheat_warning:critical', titleEn: 'OVERHEAT CRITICAL', speechEnOverride: 'Overheat critical.' });
    this.check(out, 'overheat_warning', 'CAUTION',
      bodyTempValid && bodyTemp < t.bodyTempCriticalHighC && bodyTemp >= t.bodyTempHighC,
      `體溫 ${bodyTemp?.toFixed(1)} °C`, bodyTemp, now, 3000, 120000,
      { ruleKey: 'overheat_warning:caution', titleEn: 'OVERHEAT WARNING', blockedByCooldownOf: ['overheat_warning:critical'] });

    // intoxication_warning：醉酒等級 >= 80（船上/徒步皆監測）。
    this.check(out, 'intoxication_warning', 'CAUTION',
      c.intoxicationLevel !== null && c.intoxicationLevel >= 80,
      `醉酒等級 ${c.intoxicationLevel?.toFixed(0)}`, c.intoxicationLevel, now, 1500, 60000);

    // ship_boarding_status：僅 false -> true 邊緣（null -> true 開機/重連不觸發），
    // 等 H2 燃料欄位填入（非 null）才回報；等待中離船即取消；15 秒 cooldown。
    if (this.prevInShip === false && snapshot.inShip === true) {
      this.boardingWaiting = true;
    }
    if (snapshot.inShip === false) this.boardingWaiting = false;
    if (this.boardingWaiting && snapshot.inShip === true && s.h2FuelPercent !== null) {
      this.boardingWaiting = false;
      if (now - this.boardingLastFired >= 15000) {
        const parts: { clips: string[]; speech: string; detail: string; value: number }[] = [];
        if (s.h2FuelPercent !== null && s.h2FuelPercent < 90) {
          parts.push({ clips: ['hydrogen'], speech: 'Welcome aboard. Hydrogen fuel at', detail: `H2 ${Math.round(s.h2FuelPercent)}%`, value: s.h2FuelPercent });
        }
        if (s.qtFuelPercent !== null && s.qtFuelPercent < 90) {
          parts.push({ clips: ['quantum'], speech: 'Quantum fuel at', detail: `QT ${Math.round(s.qtFuelPercent)}%`, value: s.qtFuelPercent });
        }
        if (s.hullPercent !== null && s.hullPercent < 99) {
          parts.push({ clips: ['hull', 'damaged'], speech: 'Warning. Hull damaged, at', detail: `船體 ${Math.round(s.hullPercent)}%`, value: s.hullPercent });
        }
        if (parts.length) {
          this.boardingLastFired = now;
          const alert = makeAlert('ship_boarding_status', 'INFO',
            parts.map((x) => x.detail).join(' · '), null, now);
          alert.voiceClips = parts.flatMap((x) => [
            ...x.clips,
            ...percentClipKeys(x.value),
          ]);
          alert.speechEnOverride = parts
            .map((x) => `${x.speech} ${Math.round(x.value)} percent.`)
            .join(' ');
          out.push(alert);
        }
      }
    }
    // engines_still_on: evaluated BEFORE cache updates so a
    // leave-seat frame with defaulted fields cannot overwrite the
    // pre-exit cache. TASK-010S4B dual trigger: native
    // ACTOR_LEAVE_SEAT, or the inShip true->false edge as fallback
    // (SC 5.0 LIVE sometimes omits ACTOR_LEAVE_SEAT). Both share the
    // 15s cooldown and the cache is cleared after evaluation, so
    // leave-seat followed seconds later by inShip true->false never
    // double-fires. Turret (gunner) and copilot (crew) seats never
    // trigger; combatFocus filtering below is unchanged (INFO
    // filtered out in combat focus).
    if (snapshot.actorLeftSeat === true
      || (this.prevInShip === true && snapshot.inShip === false)) {
      const role = c.crewRole ?? this.lastCrewRoleInShip;
      const landed = this.lastLandedInShip === true
        || now - this.lastLandedTrueAt <= 5000;
      const enginesOn = this.lastEnginesOnInShip === true
        || now - this.lastEnginesOnTrueAt <= 5000;
      if (role !== 'gunner' && role !== 'crew' && landed && enginesOn
        && now - this.enginesStillOnLastFired >= 15_000) {
        this.enginesStillOnLastFired = now;
        const alert = makeAlert('engines_still_on', 'INFO', '引擎未關', null, now);
        alert.speechEnOverride = 'Engines.';
        alert.voiceClips = ['engines'];
        out.push(alert);
        // Review Round 1: combatFocus filters INFO at return, so the
        // user-visible outcome is a skip, not a fire. Behaviour is
        // unchanged (alert pushed, cooldown consumed, filtered below);
        // only the diagnostic outcome matches what the user hears.
        if (settings.combatFocus === true) {
          recordDiag('engines-still-on',
            `skipped:combat-focus role=${role ?? 'null'} landed=${landed}`
            + ` enginesOn=${enginesOn} inShip=${snapshot.inShip}`
            + ` combatFocus=true`, now);
        } else {
          recordDiag('engines-still-on',
            `fired role=${role ?? 'null'} landed=${landed}`
            + ` enginesOn=${enginesOn} inShip=${snapshot.inShip}`
            + ` combatFocus=false`, now);
        }
      } else {
        // TASK-010S4 diagnostics: exact skip reasons so one PTU
        // leave-seat test shows which gate suppressed the reminder.
        const reasons: string[] = [];
        if (role === 'gunner' || role === 'crew') reasons.push(`role-${role}`);
        if (!landed) reasons.push('not-landed');
        if (!enginesOn) reasons.push('engines-off-or-unknown');
        if (now - this.enginesStillOnLastFired < 15_000) reasons.push('cooldown');
        recordDiag('engines-still-on',
          `skipped reasons=${reasons.join(',') || 'none'}`
          + ` role=${role ?? 'null'} landed=${landed}`
          + ` lastLandedInShip=${this.lastLandedInShip}`
          + ` landedTrueAgeMs=${Number.isFinite(this.lastLandedTrueAt) ? now - this.lastLandedTrueAt : 'never'}`
          + ` enginesOn=${enginesOn}`
          + ` lastEnginesOnInShip=${this.lastEnginesOnInShip}`
          + ` enginesOnTrueAgeMs=${Number.isFinite(this.lastEnginesOnTrueAt) ? now - this.lastEnginesOnTrueAt : 'never'}`
          + ` inShip=${snapshot.inShip} isLanded=${s.isLanded}`
          + ` thr=${s.annunciators.thr ?? 'null'}`
          + ` combatFocus=${settings.combatFocus === true}`, now);
      }
      this.lastLandedInShip = null;
      this.lastEnginesOnInShip = null;
      this.lastLandedTrueAt = Number.NEGATIVE_INFINITY;
      this.lastEnginesOnTrueAt = Number.NEGATIVE_INFINITY;
      this.lastCrewRoleInShip = null;
    } else if (snapshot.inShip === true) {
      // 船上快取落地/引擎狀態供離座判定。
      // 離座過渡幀欄位常變 null：只以非 null 值更新快取，永不以 null
      // 覆寫（否則下船邊緣判定失效）。清除只發生在 reset/換船/gated/
      // 下船邊緣處理後。
      if (s.isLanded !== null) this.lastLandedInShip = s.isLanded;
      // TASK-010N: isLanded is unreliable on some ships; gear down +
      // near-zero speed also counts as landed for the latch.
      const effectivelyLanded = s.isLanded === true
        || (s.gearDown === true && s.speedMps !== null && s.speedMps <= 2);
      if (effectivelyLanded) this.lastLandedTrueAt = now;
      const engineSubs = s.subsystems.filter((sub) =>
        /引擎|engines?|thrusters?/i.test(sub.name ?? ''));
      const thr = s.annunciators.thr;
      // TASK-012A: explicit engines-OFF clears the 5s latch at once,
      // so shutting down and leaving within 5s never false-fires.
      // The latch only bridges missing/null telemetry frames during
      // the seat-exit animation — including protobuf-default frames
      // where isLanded and thr both flip false/off together
      // (TASK-010M2B); a genuine shutdown reports OFF while landed.
      const explicitEnginesOff = s.isLanded !== false && (thr === 'off'
        || (engineSubs.some((sub) => sub.on === false)
          && !engineSubs.some((sub) => sub.on === true)));
      const enginesOnSignal = (thr !== null && thr !== 'off')
        || engineSubs.some((sub) => sub.on === true);
      if (explicitEnginesOff) {
        this.lastEnginesOnInShip = false;
        this.lastEnginesOnTrueAt = Number.NEGATIVE_INFINITY;
      } else if (enginesOnSignal) {
        this.lastEnginesOnInShip = true;
        this.lastEnginesOnTrueAt = now;
      }
      if (c.crewRole !== null) this.lastCrewRoleInShip = c.crewRole;
    }
    if (snapshot.inShip !== null) this.prevInShip = snapshot.inShip;

    this.evaluateContextCues(out, snapshot, now);

    if (!settings.combatFocus) return out;
    // 戰鬥專注：過濾 INFO 與非戰鬥 CAUTION，保留 CRITICAL 與戰鬥相關。
    return out.filter((a) => a.level === 'CRITICAL' || COMBAT_KEYS.has(a.key));
  }
}
