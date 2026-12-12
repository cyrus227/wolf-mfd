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
