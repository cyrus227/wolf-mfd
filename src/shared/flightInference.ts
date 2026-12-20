import { isNavMasterMode, type TelemetrySnapshot } from './types/telemetry';

export { isNavMasterMode };
import type { Thresholds } from './types/settings';

// Flight 推斷（純函數、僅供 UI 顯示與 Spotlight）：
// 5.0 native masterMode / quantumTravel / operatorMode 存在時直接使用（inferred=false）；
// 缺欄位時才以 annunciators + 護盾子系統 + 速度凍結等可觀測訊號保守推斷。
// 推斷值絕不寫回 TelemetrySnapshot.ship.*，因此不觸發任何語音警報（AlertEngine 只看快照）。

export interface InferredFlightState {
  /** 直接值或推斷值（'NAV' / 'SCM'）；無法判定 null。 */
  masterMode: string | null;
  masterModeInferred: boolean;
  /** 直接值或推斷值；無法判定 null。 */
  quantumActive: boolean | null;
  quantumInferred: boolean;
}

const SHIELD_SUBSYSTEMS = ['護盾產生器', '護盾發射器'];

/** 護盾子系統存在且全部 off（NAV / QT 推斷條件之一）。 */
function shieldsAllOff(snap: TelemetrySnapshot): boolean {
  const shields = snap.ship.subsystems.filter((x) => SHIELD_SUBSYSTEMS.includes(x.name));
  return shields.length > 0 && shields.every((x) => x.on === false);
}

function shieldsAnyOn(snap: TelemetrySnapshot): boolean {
  return snap.ship.subsystems.some((x) => SHIELD_SUBSYSTEMS.includes(x.name) && x.on === true);
}

const annunciatorActive = (v: string | null): boolean => v !== null && v !== 'off';

/**
 * 純函數：由快照推斷 MASTER MODE 與 Quantum Travel 狀態。
 * 有直接欄位時一律用直接值（inferred=false）；推斷條件全部成立才推斷，
 * 否則維持 null（未知不編造）。
 */
export function inferFlightState(
  snap: TelemetrySnapshot,
  speedFrozen: boolean,
): InferredFlightState {
  const s = snap.ship;
  const qdrvActive = annunciatorActive(s.annunciators.qdrv);
  const thrActive = annunciatorActive(s.annunciators.thr);
  const allOff = shieldsAllOff(snap);

  let masterMode: string | null;
  let masterModeInferred = false;
  if (s.masterMode !== null) {
    masterMode = s.masterMode;
  } else if (qdrvActive && allOff) {
    masterMode = 'NAV';
    masterModeInferred = true;
  } else if (shieldsAnyOn(snap) && s.annunciators.qdrv === 'off') {
    masterMode = 'SCM';
    masterModeInferred = true;
  } else {
    masterMode = null;
  }

  let quantumActive: boolean | null;
  let quantumInferred = false;
  if (s.quantumTravel !== null) {
    // 5.0 native：traveling 才算 active，退役速度凍結推斷。
    quantumActive = s.quantumTravel.state === 'traveling';
  } else if (s.quantumActive !== null || s.quantumReady !== null) {
    quantumActive = s.quantumActive;
  } else if (
    qdrvActive && thrActive && allOff && speedFrozen
    && s.isLanded !== true && s.ifcs.cruise !== true && s.radarAltitudeM === null
  ) {
    quantumActive = true;
    quantumInferred = true;
  } else {
    quantumActive = null;
  }

  return { masterMode, masterModeInferred, quantumActive, quantumInferred };
}

/**
 * 速度凍結追蹤：speedMps > 1 且與錨點差 |delta| < 0.05 持續 >= 1500 ms
 * 回傳 true（QT 中速度恆定）。null / <= 1 / delta >= 0.05 時重置錨點。
 */
export class SpeedFreezeTracker {
  private anchor: number | null = null;
  private since = 0;

  update(speedMps: number | null, now: number): boolean {
    if (speedMps === null || speedMps <= 1) {
      this.anchor = null;
      return false;
    }
    if (this.anchor === null || Math.abs(speedMps - this.anchor) >= 0.05) {
      this.anchor = speedMps;
      this.since = now;
      return false;
    }
    return now - this.since >= 1500;
  }
}

// ---------- Follow the Flight（Spotlight 飛行階段） ----------

export type FlightPhase =
  | 'idle' | 'on_foot' | 'combat' | 'takeoff_landing' | 'quantum' | 'cruise';

export type SpotlightPanel = 'flight' | 'shield' | 'cockpit' | 'vitals' | 'env';

export interface FlightPhaseResult {
  phase: FlightPhase;
  activePanels: SpotlightPanel[];
}

const ALERT_LAMPS = ['minor_on', 'minor_flashing', 'major_on', 'major_flashing'];

/**
 * 純函數：依優先序判定飛行階段與應強調的面板（版面永不移動，
 * UI 只套 .panel-spotlight-active / .panel-spotlight-dim 樣式）。
 */
export function resolveFlightPhase(
  snap: TelemetrySnapshot,
  inferred: InferredFlightState,
  thresholds: Thresholds,
): FlightPhaseResult {
  if (snap.source === 'none' || !snap.connected) {
    return { phase: 'idle', activePanels: [] };
  }

  if (snap.inShip === false) {
    const c = snap.character;
    const e = snap.environment;
    const envHazard = (e.radiation !== null && e.radiation > thresholds.radiationHigh)
      || e.breathableAtmosphere === false
      || (e.ambientTempC !== null && (e.ambientTempC < -30 || e.ambientTempC > 60));
    const vitalsAlert = (c.healthPercent !== null && c.healthPercent < 50)
      || (c.oxygenPercent !== null && c.oxygenPercent < thresholds.oxygenLowPercent)
      || (c.hydrationPercent !== null && c.hydrationPercent < thresholds.hydrationLowPercent)
      || (c.nutritionPercent !== null && c.nutritionPercent < thresholds.nutritionLowPercent)
      || (c.heartRateBpm !== null && c.heartRateBpm >= 140)
      || (c.bodyTempC !== null
        && (c.bodyTempC < thresholds.bodyTempLowC || c.bodyTempC > thresholds.bodyTempHighC));
    if (envHazard && !vitalsAlert) return { phase: 'on_foot', activePanels: ['env'] };
    if (vitalsAlert && !envHazard) return { phase: 'on_foot', activePanels: ['vitals'] };
    return { phase: 'on_foot', activePanels: ['vitals', 'env'] };
  }

  const s = snap.ship;
  // 5.0 native operator_mode 直接驅動 Spotlight（inShip 時）；inactive/缺席走既有解析。
  const op = snap.inShip === true ? snap.character.operatorMode : null;
  if (op === 'combat' || op === 'missile' || op === 'turret') {
    return { phase: 'combat', activePanels: ['shield', 'cockpit'] };
  }
  if (op === 'quantum_navigation') {
    return { phase: 'quantum', activePanels: ['cockpit', 'shield'] };
  }
  if (op === 'mining' || op === 'salvage' || op === 'scanning' || op === 'refuel') {
    return { phase: 'cruise', activePanels: ['cockpit', 'flight'] };
  }
  const combat = s.missileLock === true
    || (s.annunciators.misl !== null && ALERT_LAMPS.includes(s.annunciators.misl))
    || (s.annunciators.hit !== null && ALERT_LAMPS.includes(s.annunciators.hit))
    || s.shields.some((v) => v < thresholds.shieldLowPercent)
    || (s.hullPercent !== null && s.hullPercent < 50);
  if (combat) return { phase: 'combat', activePanels: ['shield', 'cockpit'] };

  const takeoffLanding = s.isLanded === true
    || s.gearDown === true
    || s.gearState === 'deploying' || s.gearState === 'retracting'
    || s.vtol === true
    || (s.radarAltitudeM !== null && s.radarAltitudeM < 300);
  if (takeoffLanding) return { phase: 'takeoff_landing', activePanels: ['flight', 'cockpit'] };

  const quantum = s.quantumActive === true
    || inferred.quantumActive === true
    || isNavMasterMode(s.masterMode)
    || isNavMasterMode(inferred.masterMode);
  if (quantum) return { phase: 'quantum', activePanels: ['cockpit', 'shield'] };

  return { phase: 'cruise', activePanels: ['flight', 'shield'] };
}

/**
 * Spotlight 樣式判定：僅在開關開啟、非 idle、且該 view 同時有
 * active 與 inactive 面板時才套用（全亮或全暗都不套，避免無意義變暗）。
 */
export function spotlightClass(
  enabled: boolean,
  result: FlightPhaseResult,
  panel: SpotlightPanel,
  viewPanels: SpotlightPanel[],
): string {
  if (!enabled || result.phase === 'idle') return '';
  const activeInView = viewPanels.filter((p) => result.activePanels.includes(p));
  if (activeInView.length === 0 || activeInView.length === viewPanels.length) return '';
  return result.activePanels.includes(panel)
    ? ' panel-spotlight-active' : ' panel-spotlight-dim';
}
