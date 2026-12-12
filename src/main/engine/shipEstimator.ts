// 第一期即時估算：燃料續航、護盾回復 ETA、受損速率、觸地倒數、煞車餘裕。
// 全部為滑動視窗線性回歸 / 物理模型估算，非遊戲保證值；缺資料回傳 null。
import { CONSERVATIVE_DECEL_MPS2, ShipDataEntry } from '../../shared/shipData';

export interface TrendSample { t: number; v: number }

/** 純函數：樣本線性回歸斜率（單位/分鐘）。樣本不足回傳 null。 */
export function slopePerMin(samples: TrendSample[]): number | null {
  if (samples.length < 3) return null;
  const spanMs = samples[samples.length - 1].t - samples[0].t;
  if (spanMs < 3000) return null;
  const n = samples.length;
  const t0 = samples[0].t;
  let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
  for (const s of samples) {
    const x = (s.t - t0) / 60000;
    sumX += x; sumY += s.v; sumXY += x * s.v; sumXX += x * x;
  }
  const denom = n * sumXX - sumX * sumX;
  if (denom === 0) return null;
  return (n * sumXY - sumX * sumY) / denom;
}

export class MetricTrend {
  private samples = new Map<string, TrendSample[]>();
  constructor(private windowMs = 3 * 60 * 1000) {}

  add(metric: string, timestamp: number, value: number | null | undefined): void {
    if (value === null || value === undefined || !Number.isFinite(value)) return;
    let arr = this.samples.get(metric);
    if (!arr) { arr = []; this.samples.set(metric, arr); }
    const last = arr[arr.length - 1];
    if (last && timestamp <= last.t) return;
    // 大幅跳變（補給/修理/換船/情境切換）→ 清空視窗重新累積，避免舊斜率誤判。
    if (last && Math.abs(value - last.v) > 15) arr.length = 0;
    arr.push({ t: timestamp, v: value });
    const cutoff = timestamp - this.windowMs;
    while (arr.length > 0 && arr[0].t < cutoff) arr.shift();
  }

  slope(metric: string): number | null {
    return slopePerMin(this.samples.get(metric) ?? []);
  }

  reset(): void { this.samples.clear(); }
}

const EPS = 1e-3;

/** H2 燃料剩餘分鐘（消耗率回歸）。無消耗/資料不足回傳 null。 */
export function fuelMinutesRemaining(currentPercent: number | null, slopePctPerMin: number | null): number | null {
  if (currentPercent === null || slopePctPerMin === null || slopePctPerMin >= -EPS) return null;
  if (currentPercent <= 0) return 0;
  return currentPercent / -slopePctPerMin;
}

/** 最弱護盾面回復至 100% 的 ETA 秒數。未回復中回傳 null，已滿回傳 0。 */
export function shieldRegenEtaSec(minShieldPercent: number | null, slopePctPerMin: number | null): number | null {
  if (minShieldPercent === null) return null;
  if (minShieldPercent >= 100) return 0;
  if (slopePctPerMin === null || slopePctPerMin <= EPS) return null;
  return ((100 - minShieldPercent) / slopePctPerMin) * 60;
}

/** 船體受損速率 %/min（正值）。未受損回傳 0，資料不足回傳 null。 */
export function hullDamagePerMin(slopePctPerMin: number | null): number | null {
  if (slopePctPerMin === null) return null;
  const rate = Math.max(0, -slopePctPerMin);
  // 微小正值（顯示四捨五入為 0.0）視為未受損，避免 0.0 %/min 卻亮警告色。
  return rate < 0.05 ? 0 : rate;
}

/** 觸地倒數秒（等速估算）。未下降回傳 null。 */
export function touchdownSec(radarAltitudeM: number | null, verticalSpeedMps: number | null): number | null {
  if (radarAltitudeM === null || verticalSpeedMps === null || verticalSpeedMps >= -0.5) return null;
  return Math.max(0, radarAltitudeM / -verticalSpeedMps);
}

export interface BrakingInput {
  radarAltitudeM: number | null;
  verticalSpeedMps: number | null;
  speedMps: number | null;
  /** 環境重力（G）；有垂直推力資料時扣除。 */
  gravityG: number | null;
  ship: ShipDataEntry | null;
}

export interface BrakingEstimate {
  /** 剩餘反應秒數：以目前下降率，距離「全力煞車剛好停住」臨界點還有多久。null=不適用。 */
  marginSec: number | null;
  /** 全力煞車至下降速度歸零所需高度 m。 */
  requiredAltitudeM: number | null;
  /** 水平速度以 retro 減速煞停所需距離 m。 */
  horizontalBrakingDistM: number | null;
  retroDecelMps2: number;
  verticalDecelMps2: number;
  /** vertical 是否以 retro 保守估算（來源未提供垂直值）。 */
  verticalIsProxy: boolean;
  /** 船型未偵測/資料缺失，使用保守預設減速度。 */
  usedDefaultDecel: boolean;
}

export const BRAKING_SAFETY_FACTOR = 0.7;
const G0 = 9.80665;

/**
 * 煞車模型（假設見 AI_HANDOFF）：
 * - 有效減速度 = 資料集加速度 × 70% 安全係數（涵蓋貨物質量、資料誤差、反應延遲）。
 * - 有 verticalAccel 資料時，淨垂直減速度再扣環境重力（gravityG × 9.80665）。
 * - 無 vertical 資料時以 retro 加速度保守估算（多數船 up 加速度高於 retro，
 *   且已套 70% 係數，不再扣重力避免雙重保守導致常駐誤報）。
 * - 船型未知時用保守預設 10 m/s² 並標示。
 */
export function computeBraking(input: BrakingInput): BrakingEstimate {
  const retro = input.ship?.retroAccelMps2 ?? null;
  const vertical = input.ship?.verticalAccelMps2 ?? null;
  const usedDefaultDecel = retro === null && vertical === null;
  const retroDecel = retro ?? CONSERVATIVE_DECEL_MPS2;
  const verticalIsProxy = vertical === null;
  const verticalDecel = vertical ?? retroDecel;

  const horizontalBrakingDistM = input.speedMps !== null && input.speedMps > 0
    ? (input.speedMps ** 2) / (2 * BRAKING_SAFETY_FACTOR * retroDecel)
    : null;

  let marginSec: number | null = null;
  let requiredAltitudeM: number | null = null;
  const ra = input.radarAltitudeM;
  const vs = input.verticalSpeedMps;
  if (ra !== null && vs !== null && vs < -0.5) {
    const descent = -vs;
    let netDecel = BRAKING_SAFETY_FACTOR * verticalDecel;
    if (!verticalIsProxy && input.gravityG !== null) netDecel -= input.gravityG * G0;
    if (netDecel <= 0.1) {
      // 推力不足以對抗重力（或資料異常）：視為已無餘裕。
      requiredAltitudeM = Number.POSITIVE_INFINITY;
      marginSec = 0;
    } else {
      requiredAltitudeM = (descent ** 2) / (2 * netDecel);
      marginSec = (ra - requiredAltitudeM) / descent;
    }
  }
  return {
    marginSec, requiredAltitudeM, horizontalBrakingDistM,
    retroDecelMps2: retroDecel, verticalDecelMps2: verticalDecel,
    verticalIsProxy, usedDefaultDecel,
  };
}
