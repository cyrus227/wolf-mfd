// 生理消耗趨勢估算：滑動時間視窗線性回歸。
// 邊界：無消耗（斜率 >= 0）回傳 null；數值回升（補給）時清空視窗重新累積。

export interface Sample {
  t: number; // ms
  v: number;
}

const EPSILON_PER_MIN = 1e-4;

/** 純函數：由樣本估算剩餘分鐘。樣本不足或無消耗時回傳 null。 */
export function estimateMinutesFromSamples(samples: Sample[]): number | null {
  if (samples.length < 3) return null;
  const spanMs = samples[samples.length - 1].t - samples[0].t;
  if (spanMs < 5000) return null;
  const n = samples.length;
  const t0 = samples[0].t;
  let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;
  for (const s of samples) {
    const x = (s.t - t0) / 60000; // 分鐘
    sumX += x; sumY += s.v; sumXY += x * s.v; sumXX += x * x;
  }
  const denom = n * sumXX - sumX * sumX;
  if (denom === 0) return null;
  const slopePerMin = (n * sumXY - sumX * sumY) / denom;
  if (slopePerMin >= -EPSILON_PER_MIN) return null; // 無消耗或回升中
  const current = samples[samples.length - 1].v;
  if (current <= 0) return 0;
  return current / -slopePerMin;
}

export class VitalsEstimator {
  private samples = new Map<string, Sample[]>();

  constructor(private windowMs = 5 * 60 * 1000) {}

  add(metric: string, timestamp: number, value: number | null | undefined): void {
    if (value === null || value === undefined || !Number.isFinite(value)) return;
    let arr = this.samples.get(metric);
    if (!arr) { arr = []; this.samples.set(metric, arr); }
    const last = arr[arr.length - 1];
    // 補給回升（明顯跳升）→ 清空視窗，避免舊斜率誤判。
    if (last && value > last.v + 1) arr.length = 0;
    if (last && timestamp <= last.t) return;
    arr.push({ t: timestamp, v: value });
    const cutoff = timestamp - this.windowMs;
    while (arr.length > 0 && arr[0].t < cutoff) arr.shift();
  }

  estimateMinutes(metric: string): number | null {
    return estimateMinutesFromSamples(this.samples.get(metric) ?? []);
  }

  reset(): void {
    this.samples.clear();
  }
}
