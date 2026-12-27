import type { Thresholds } from '../../../shared/types';
import type { I18nKey } from '../../../shared/i18n';

// TASK-021C: pure Settings form validation helpers. Draft inputs keep
// their raw string while editing; these helpers decide what commits
// on blur so clearing a field or typing a partial value ("-", "35.")
// can never snap a setting to 0.

export interface NumericBounds {
  min: number;
  max: number;
  step: number;
}

const PERCENT: NumericBounds = { min: 0, max: 100, step: 1 };
const BODY_TEMP: NumericBounds = { min: 20, max: 60, step: 0.1 };

export const THRESHOLD_BOUNDS: Record<keyof Thresholds, NumericBounds> = {
  shieldLowPercent: PERCENT,
  shieldCriticalPercent: PERCENT,
  hullCriticalPercent: PERCENT,
  fuelLowPercent: PERCENT,
  qtFuelLowPercent: PERCENT,
  highG: { min: 1, max: 30, step: 0.5 },
  gpwsRadarAltitudeM: { min: 10, max: 2000, step: 1 },
  gearReminderAltitudeM: { min: 5, max: 500, step: 1 },
  gpwsSinkRateMps: { min: -200, max: -1, step: 1 },
  oxygenLowPercent: PERCENT,
  oxygenCriticalPercent: PERCENT,
  hydrationLowPercent: PERCENT,
  nutritionLowPercent: PERCENT,
  radiationHigh: { min: 1, max: 1000, step: 1 },
  bodyTempLowC: BODY_TEMP,
  bodyTempCriticalLowC: BODY_TEMP,
  bodyTempHighC: BODY_TEMP,
  bodyTempCriticalHighC: BODY_TEMP,
  healthLowPercent: PERCENT,
};

/**
 * Parse a numeric draft for commit: empty / non-finite input keeps
 * `fallback`; otherwise clamp to [min, max] and round to the step
 * precision (step 1 -> integer, 0.1 -> 1 decimal, 0.5 -> nearest 0.5).
 */
export function clampNumericInput(
  raw: string,
  fallback: number,
  bounds: NumericBounds,
): number {
  const trimmed = raw.trim();
  if (trimmed === '') return fallback;
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return fallback;
  const clamped = Math.min(bounds.max, Math.max(bounds.min, value));
  const stepped = Math.round(clamped / bounds.step) * bounds.step;
  const decimals = (String(bounds.step).split('.')[1] ?? '').length;
  const rounded = Number(stepped.toFixed(decimals));
  return Math.min(bounds.max, Math.max(bounds.min, rounded));
}

/** Host draft commit: trimmed value, or the fallback when cleared. */
export function validateHost(raw: string, fallback?: string): string {
  const trimmed = raw.trim();
  return trimmed === '' ? (fallback ?? '127.0.0.1') : trimmed;
}

/** Optional URL field: empty is valid; otherwise http(s) URL only. */
export function isValidOptionalHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed === '') return true;
  if (!/^https?:\/\/.+/.test(trimmed)) return false;
  try {
    const url = new URL(trimmed);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

export interface ThresholdRelationWarning {
  id: string;
  fields: [keyof Thresholds, keyof Thresholds];
  messageKey: I18nKey;
}

/**
 * Relational cross-checks between paired thresholds. Warnings are
 * advisory only (the values still save); the UI marks both fields
 * aria-invalid and lists the messages so inverted pairs are visible.
 */
export function validateThresholdRelations(
  t: Thresholds,
): ThresholdRelationWarning[] {
  const warnings: ThresholdRelationWarning[] = [];
  if (t.shieldCriticalPercent >= t.shieldLowPercent) {
    warnings.push({
      id: 'shield',
      fields: ['shieldCriticalPercent', 'shieldLowPercent'],
      messageKey: 'settings.validation.shieldRelation',
    });
  }
  if (t.oxygenCriticalPercent >= t.oxygenLowPercent) {
    warnings.push({
      id: 'oxygen',
      fields: ['oxygenCriticalPercent', 'oxygenLowPercent'],
      messageKey: 'settings.validation.oxygenRelation',
    });
  }
  if (t.bodyTempCriticalLowC >= t.bodyTempLowC) {
    warnings.push({
      id: 'bodyTempCriticalLow',
      fields: ['bodyTempCriticalLowC', 'bodyTempLowC'],
      messageKey: 'settings.validation.bodyTempCriticalLowRelation',
    });
  }
  if (t.bodyTempHighC >= t.bodyTempCriticalHighC) {
    warnings.push({
      id: 'bodyTempCriticalHigh',
      fields: ['bodyTempHighC', 'bodyTempCriticalHighC'],
      messageKey: 'settings.validation.bodyTempCriticalHighRelation',
    });
  }
  if (t.bodyTempLowC >= t.bodyTempHighC) {
    warnings.push({
      id: 'bodyTempRange',
      fields: ['bodyTempLowC', 'bodyTempHighC'],
      messageKey: 'settings.validation.bodyTempRangeRelation',
    });
  }
  return warnings;
}
