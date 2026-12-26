// ECG 波形（單一心搏，phase 0..1）：P 波 → QRS 複合波 → T 波。
// 值域約 -0.25..1（R 波峰=1）。純函式，可測；渲染在 SuitHudView canvas。
const gauss = (x: number, center: number, width: number, amp: number): number =>
  amp * Math.exp(-((x - center) ** 2) / (2 * width * width));

export function ecgValue(phase: number): number {
  const p = ((phase % 1) + 1) % 1;
  return (
    gauss(p, 0.14, 0.022, 0.14) +   // P 波
    gauss(p, 0.255, 0.007, -0.12) + // Q
    gauss(p, 0.275, 0.008, 1.0) +   // R
    gauss(p, 0.298, 0.009, -0.24) + // S
    gauss(p, 0.46, 0.035, 0.26)     // T 波
  );
}

/** bpm → 每秒心搏數；無效/無資料回 0（平線）。 */
export function beatsPerSecond(bpm: number | null | undefined): number {
  if (bpm === null || bpm === undefined || !Number.isFinite(bpm) || bpm < 20 || bpm > 240) return 0;
  return bpm / 60;
}

/**
 * ECG sweep 是否應運行：只看文件可見性，與 BPM 無關。
 * 可見時即使 BPM 為 null/0/超出範圍也持續掃描平線；隱藏時暫停 RAF 省資源。
 */
export function shouldRunEcgSweep(documentHidden: boolean): boolean {
  return !documentHidden;
}

/** BPM 顏色：<90 cyan、>=90 amber、>=160 red；null/無效 cyan。 */
export function ecgBpmColor(bpm: number | null | undefined): string {
  if (bpm === null || bpm === undefined || !Number.isFinite(bpm) || bpm < 90) return '#38e8ff';
  if (bpm < 160) return '#ffb020';
  return '#ff4242';
}

export interface EcgColumnPeak { min: number; max: number }

/**
 * 生理時間軸 ECG（以實際秒數定義 P-QRS-T 寬度）：
 * 在 ~130 BPM 以下波群寬度維持固定秒數（只縮短心跳間平線休止期，不把波群壓扁），
 * 極高心率（>130 BPM）才等比微調避免 T 波撞到下一拍 P 波。
 */
export function ecgValuePhysio(phase: number, bps: number): number {
  if (bps <= 0) return 0;
  const periodSec = 1 / bps;
  const t = (((phase % 1) + 1) % 1) * periodSec;
  const scale = Math.min(1, periodSec / 0.46);
  const ts = t / scale;
  return (
    gauss(ts, 0.10, 0.017, 0.14) +   // P 波
    gauss(ts, 0.195, 0.006, -0.12) + // Q
    gauss(ts, 0.212, 0.0065, 1.0) +  // R
    gauss(ts, 0.230, 0.007, -0.24) + // S
    gauss(ts, 0.355, 0.027, 0.26)    // T 波
  );
}

/**
 * 單一像素欄的 peak-preserving 取樣：在欄位 phase 範圍內 oversample，
 * 保留 min/max 包絡，窄 R 波在高 BPM 不縮水。
 * phaseSpan 為該欄涵蓋的 phase 寬度（心搏數）；傳入 bps 時使用生理固定秒數波群。
 */
export function ecgColumnPeak(centerPhase: number, phaseSpan: number, bps?: number): EcgColumnPeak {
  const span = Math.abs(phaseSpan);
  const subSteps = Math.min(64, Math.max(8, Math.ceil(span / 0.002)));
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i <= subSteps; i++) {
    const p = centerPhase - span / 2 + (span * i) / subSteps;
    const v = bps && bps > 0 ? ecgValuePhysio(p, bps) : ecgValue(p);
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return { min, max };
}

/**
 * 整條波形的 peak-preserving 欄位包絡：columns 欄涵蓋 windowSec 秒，
 * 最右欄中心 phase = endPhase。無效 BPM 回傳平線（min=max=0）。
 */
export function ecgPeakColumns(
  bpm: number | null | undefined,
  endPhase: number,
  columns: number,
  windowSec = 4,
): EcgColumnPeak[] {
  const bps = beatsPerSecond(bpm);
  const out: EcgColumnPeak[] = [];
  if (columns <= 0) return out;
  if (bps === 0) return Array.from({ length: columns }, () => ({ min: 0, max: 0 }));
  const phaseSpan = (windowSec * bps) / columns;
  for (let x = 0; x < columns; x++) {
    const center = endPhase - ((columns - 1 - x) + 0.5) * phaseSpan;
    out.push(ecgColumnPeak(center, phaseSpan, bps));
  }
  return out;
}
