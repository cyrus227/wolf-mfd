import type {
  BlackBoxEvent, BlackBoxSample, BlackBoxTrendSummary,
} from './types/recorder';
import type { Nullable } from './types/common';

// 黑盒子回放純函數（RecorderView 回放面板 + finalize 趨勢摘要共用）。
// 趨勢摘要僅存在於黑盒子紀錄/回放/匯出，永不上主 MFD/HUD。

export const REPLAY_SPEEDS = [0.5, 1, 2, 4] as const;

type Pick = (s: BlackBoxSample) => Nullable<number>;

function stats(samples: BlackBoxSample[], pick: Pick): {
  min: Nullable<number>; max: Nullable<number>;
  avg: Nullable<number>; latest: Nullable<number>;
} {
  let min: Nullable<number> = null;
  let max: Nullable<number> = null;
  let latest: Nullable<number> = null;
  let sum = 0;
  let n = 0;
  for (const s of samples) {
    const v = pick(s);
    if (typeof v !== 'number' || !Number.isFinite(v)) continue;
    if (min === null || v < min) min = v;
    if (max === null || v > max) max = v;
    latest = v;
    sum += v;
    n += 1;
  }
  return { min, max, avg: n ? sum / n : null, latest };
}

/**
 * 觸發前 windowMs 趨勢摘要：取 [anchorAt-windowMs, anchorAt] 樣本，
 * 窗內無樣本時退回全部樣本；null/非有限值跳過，無有效點回 null。
 */
export function computeBlackBoxTrendSummary(
  samples: BlackBoxSample[],
  anchorAt: number,
  windowMs = 3 * 60 * 1000,
): BlackBoxTrendSummary {
  const inWindow = samples.filter((s) => s.t >= anchorAt - windowMs && s.t <= anchorAt);
  const used = inWindow.length ? inWindow : samples;
  const speed = stats(used, (s) => s.speedMps);
  const altitude = stats(used, (s) => s.altitudeM);
  const radar = stats(used, (s) => s.radarAltitudeM);
  const g = stats(used, (s) => s.gForce);
  return {
    windowMs,
    sampleCount: used.length,
    speedMps: speed,
    altitudeM: { min: altitude.min, max: altitude.max, latest: altitude.latest },
    radarAltitudeM: { min: radar.min, max: radar.max, latest: radar.latest },
    gForce: { max: g.max, avg: g.avg },
  };
}

/** 二分搜尋最新一筆 s.t <= t；t 早於首筆回首筆；空陣列 null。 */
export function sampleAtTime(
  samples: BlackBoxSample[],
  t: number,
): BlackBoxSample | null {
  if (!samples.length) return null;
  if (t < samples[0].t) return samples[0];
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (samples[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }
  return samples[lo];
}

/** t（含）之前的事件，最多 limit 筆（取最近的 limit 筆）。 */
export function eventsUpToTime(
  events: BlackBoxEvent[],
  t: number,
  limit = 80,
): BlackBoxEvent[] {
  const upTo = events.filter((e) => e.t <= t);
  return upTo.length > limit ? upTo.slice(-limit) : upTo;
}

/**
 * SVG polyline points 字串：x 依樣本時間均布、y 依值域反轉縮放；
 * 有限點 <2 回 ''。null 點跳過（不編造）。
 */
export function buildReplaySparklinePath(
  samples: BlackBoxSample[],
  pick: Pick,
  width: number,
  height: number,
): string {
  const points: { t: number; v: number }[] = [];
  for (const s of samples) {
    const v = pick(s);
    if (typeof v === 'number' && Number.isFinite(v)) points.push({ t: s.t, v });
  }
  if (points.length < 2) return '';
  const t0 = points[0].t;
  const t1 = points[points.length - 1].t;
  const values = points.map((p) => p.v);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const spanT = t1 - t0 || 1;
  const spanV = max - min || 1;
  return points.map((p) => {
    const x = ((p.t - t0) / spanT) * width;
    const y = height - ((p.v - min) / spanV) * height;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
}

/** 毫秒偏移 -> mm:ss（負值夾 0）。 */
export function formatReplayOffset(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mm = Math.floor(totalSec / 60);
  const ss = totalSec % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}
