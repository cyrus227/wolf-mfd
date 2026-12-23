import type { AlertEvent } from './types/alerts';

// TASK-010S5: pure helpers for the customizable Overlay QT HUD
// (position / ETA-box opacity / resolution scale) and for keeping
// PULL UP / BRAKE NOW off the main-screen Overlay. The underlying
// alert/voice cues stay intact; only the Overlay banner/vignette
// selection filters them out (synthetic test alerts exempt).

export const OVERLAY_QT_DEFAULTS = {
  x: 50, y: 2, etaOpacity: 0.72, scale: 1,
} as const;

/** Alert keys never shown on the Overlay (test alerts exempt). */
export const OVERLAY_SUPPRESSED_ALERT_KEYS: ReadonlySet<string> = new Set([
  'pull_up', 'brake_now',
]);

export function isOverlayAlertVisible(
  alert: Pick<AlertEvent, 'id' | 'level' | 'key'>,
): boolean {
  if (alert.level !== 'CRITICAL') return false;
  if (alert.id.startsWith('test-')) return true;
  return !OVERLAY_SUPPRESSED_ALERT_KEYS.has(alert.key);
}

export interface OverlayQtSettings {
  overlayQtX: number;
  overlayQtY: number;
  overlayQtEtaOpacity: number;
  overlayQtScale: number;
}

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));

/** Finite number in [lo, hi]; anything else (incl. NaN) -> fallback.
 *  Explicit 0 is a real value (etaOpacity 0 must persist). */
function clampOr(value: unknown, lo: number, hi: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? clamp(value, lo, hi)
    : fallback;
}

export function clampOverlayQtSettings(
  partial: Partial<Record<keyof OverlayQtSettings, unknown>>
    | null | undefined,
): OverlayQtSettings {
  const p = partial ?? {};
  return {
    overlayQtX: clampOr(p.overlayQtX, 5, 95, OVERLAY_QT_DEFAULTS.x),
    overlayQtY: clampOr(p.overlayQtY, 0, 90, OVERLAY_QT_DEFAULTS.y),
    overlayQtEtaOpacity: clampOr(
      p.overlayQtEtaOpacity, 0, 1, OVERLAY_QT_DEFAULTS.etaOpacity,
    ),
    overlayQtScale: clampOr(p.overlayQtScale, 0.5, 2, OVERLAY_QT_DEFAULTS.scale),
  };
}

/**
 * Effective QT scale: resolution factor against a 1080p baseline
 * (clamped 0.6-2.25, so 4K -> 2, 1440p -> 1.333) times the user
 * scale (clamped 0.5-2), rounded to 3 decimals. A non-finite or
 * <= 0 viewport/user scale contributes a neutral factor of 1, so
 * computeOverlayQtScale(0, NaN) === 1 instead of the 0.6 floor.
 */
export function computeOverlayQtScale(
  viewportHeight: number, userScale: number,
): number {
  const resFactor = Number.isFinite(viewportHeight) && viewportHeight > 0
    ? clamp(viewportHeight / 1080, 0.6, 2.25)
    : 1;
  const user = Number.isFinite(userScale) && userScale > 0
    ? clamp(userScale, 0.5, 2)
    : 1;
  return Math.round(resFactor * user * 1000) / 1000;
}

/**
 * Pointer position -> QT anchor percentages. grabOffset is the
 * pointer's offset from the anchor point (block top-center) at
 * drag start, so the block does not jump to the cursor. Result is
 * clamped to the settings ranges and rounded to 1 decimal;
 * degenerate viewport / non-finite input returns the defaults.
 */
export function pointerToOverlayQtPct(
  clientX: number, clientY: number,
  viewportW: number, viewportH: number,
  grabOffsetX: number, grabOffsetY: number,
): { x: number; y: number } {
  const inputs = [clientX, clientY, viewportW, viewportH, grabOffsetX, grabOffsetY];
  if (!inputs.every(Number.isFinite) || viewportW <= 0 || viewportH <= 0) {
    return { x: OVERLAY_QT_DEFAULTS.x, y: OVERLAY_QT_DEFAULTS.y };
  }
  const round1 = (v: number) => Math.round(v * 10) / 10;
  return {
    x: round1(clamp(((clientX - grabOffsetX) / viewportW) * 100, 5, 95)),
    y: round1(clamp(((clientY - grabOffsetY) / viewportH) * 100, 0, 90)),
  };
}
