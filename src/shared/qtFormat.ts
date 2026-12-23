// Shared QT formatters + overlay foreground gate (TASK-010R).
// ShipMfdView re-exports the formatters so existing imports keep working.

/** QT ETA 格式：null -> --；>=60 秒 MM:SS；否則 Xs。 */
export function formatQtEta(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '--';
  const total = Math.max(0, Math.round(sec));
  if (total < 60) return `${total}s`;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** QT 預估到達牆鐘時間 HH:MM:SS；eta 無效/<=0 回 null。 */
export function formatQtArrivalClock(
  etaSec: number | null, nowMs: number = Date.now(),
): string | null {
  if (etaSec === null || !Number.isFinite(etaSec) || etaSec <= 0) return null;
  const d = new Date(nowMs + etaSec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** QT 剩餘距離格式：null -> --；m / km / Mm（<=999）/ Gm。 */
export function formatQtDistance(m: number | null): string {
  if (m === null || !Number.isFinite(m)) return '--';
  const abs = Math.abs(m);
  if (abs < 1_000) return `${Math.round(m)} m`;
  if (abs < 1_000_000) return `${(m / 1_000).toFixed(1)} km`;
  if (abs <= 999_000_000) return `${(m / 1_000_000).toFixed(2)} Mm`;
  return `${(m / 1_000_000_000).toFixed(2)} Gm`;
}

/**
 * Overlay visibility gate: live overlay only while StarCitizen.exe is
 * the foreground window; Simulator and the Ctrl+Shift+T test alert
 * always bypass. Unknown foreground (undefined) fails closed.
 */
export function shouldShowOverlay(input: {
  isSimulator: boolean;
  hasTestAlert: boolean;
  gameForeground: boolean | undefined;
  /** TASK-010S5: live QT position editing bypasses the gate. */
  overlayEditMode?: boolean;
}): boolean {
  return input.overlayEditMode === true || input.isSimulator
    || input.hasTestAlert || input.gameForeground === true;
}
