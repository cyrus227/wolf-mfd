// 共用型別：main / preload / renderer 三方共用。
// 原則：live Telemetry 沒有的欄位一律 nullable，UI 顯示 -- / N/A，不假裝有資料。
// 沒有 pitch/roll（人工地平線不可宣稱）；護盾方向未確認，只標 A-D。

export type Nullable<T> = T | null;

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
