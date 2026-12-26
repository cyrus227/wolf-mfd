import React, { useRef, useState } from 'react';
import { Gauge, Shield, SlidersHorizontal } from 'lucide-react';
import {
  AppSettings, AppState, EMPTY_ACTIONS_STATE, OperatorMode, fmtNum,
  resolveThresholds, shouldShowQtPanel,
} from '../../shared/types';
import {
  GridItemLayout, LayoutPageId, OrientationKey, getGridSpec,
  resolvePageLayout, withLayoutPage,
} from '../../shared/gridLayout';
import { GridCanvas } from './GridCanvas';
import {
  SHIP_MFD_CONTROL_SLOTS, SUBSYSTEM_SLOT_IDS, controlDisabledReason,
  isControlButtonEnabled, isGameMenuBlocked, resolveControlSlots,
} from '../../shared/actionsCatalog';
import { Bar, CircleDial } from './components';
import { I18nKey, UiLanguage, t, uiLangFromState } from '../../shared/i18n';
import { shortenLocationName } from '../../shared/location';
import { ActionButton, toggleStateForSlot } from './ActionButton';
import {
  SpeedFreezeTracker, SpotlightPanel, inferFlightState, resolveFlightPhase, spotlightClass,
} from '../../shared/flightInference';
import {
  formatQtArrivalClock, formatQtDistance, formatQtEta,
} from '../../shared/qtFormat';
import {
  QtFuelEstimateState, stepQtFuelEstimator,
} from '../../shared/qtFuelEstimate';

// TASK-010R: formatters moved to shared/qtFormat; re-exported so
// existing imports/tests keep working untouched.
export { formatQtArrivalClock, formatQtDistance, formatQtEta };


/** 護盾面標籤（5.0 官方順序 Front/Back/Left/Right；異常面數 A/B/C...）。 */
export function shieldFaceLabels(count: number): { en: string; zh: string }[] {
  if (count === 4) {
    return [
      { en: 'FRONT', zh: '前' }, { en: 'REAR', zh: '後' },
      { en: 'LEFT', zh: '左' }, { en: 'RIGHT', zh: '右' },
    ];
  }
  if (count === 2) return [{ en: 'FRONT', zh: '前' }, { en: 'REAR', zh: '後' }];
  if (count === 1) return [{ en: 'BUBBLE', zh: '全向護盾' }];
  return Array.from({ length: count }, (_, i) => {
    const letter = String.fromCharCode(65 + i);
    return { en: letter, zh: letter };
  });
}

/**
 * Master-mode deck label (TASK-010J2A): only the active mode, never
 * "MASTER MODE". NAVIGATION normalizes to NAV; other non-empty modes
 * uppercase as-is; empty/null is --.
 */
/** MODE deck button label (TASK-010L): M.<state>, plain MODE when inactive. */
export function operatorModeLabel(
  mode: OperatorMode | null | undefined,
): string {
  switch (mode) {
    case 'combat': return 'M.GUN';
    case 'missile': return 'M.MSL';
    case 'scanning': return 'M.SCN';
    case 'mining': return 'M.MIN';
    case 'salvage': return 'M.SLV';
    case 'quantum_navigation': return 'M.QTM';
    case 'turret': return 'M.TUR';
    case 'flight': return 'M.FLT';
    case 'refuel': return 'M.RFL';
    default: return 'MODE';
  }
}

/** Cockpit header MODE button full label (TASK-010M2A, non-grid). */
export function operatorModeFullLabel(
  mode: OperatorMode | null | undefined,
): string {
  switch (mode) {
    case 'combat': return 'Combat';
    case 'missile': return 'Missile';
    case 'scanning': return 'Scanning';
    case 'mining': return 'Mining';
    case 'salvage': return 'Salvage';
    case 'quantum_navigation': return 'Quantum';
    case 'turret': return 'Turret';
    case 'flight': return 'Flight';
    case 'refuel': return 'Refuel';
    default: return 'Mode';
  }
}

export function masterModeLabel(mode: string | null | undefined): string {
  const normalized = mode?.trim().toUpperCase() ?? '';
  if (!normalized) return '--';
  return normalized === 'NAVIGATION' ? 'NAV' : normalized;
}

/** Clickable subsystem short labels (<=5 chars) + hover original names. */
export const SUBSYSTEM_SHORT_LABELS: Record<string, { label: string; original: string }> = {
  subCoolers: { label: 'COOL', original: '冷卻' },
  subLifeSupport: { label: 'LIFE', original: '維生' },
  subSensors: { label: 'SENS', original: '感測器' },
  subShieldEmitters: { label: 'EMIT', original: '護盾發射器' },
  subGravity: { label: 'GRAV', original: '重力產生器' },
};

const SUBSYSTEM_ORIGINAL_KEYS: Record<string, I18nKey> = {
  subCoolers: 'ship.subCoolers',
  subLifeSupport: 'ship.subLifeSupport',
  subSensors: 'ship.subSensors',
  subShieldEmitters: 'ship.subShieldEmitters',
  subGravity: 'ship.subGravity',
};

/** Canonical telemetry subsystem names -> i18n keys (en chrome). */
const SUBSYSTEM_NAME_KEYS: Record<string, I18nKey> = {
  '電力核心': 'ship.deckPowerCore',
  '電力': 'ship.deckPower',
  '護盾': 'ship.deckShields',
  '引擎': 'ship.deckEngines',
  '武器': 'ship.deckWeapons',
  '冷卻': 'ship.subCoolers',
  '維生': 'ship.subLifeSupport',
  '感測器': 'ship.subSensors',
  '護盾產生器': 'ship.subShieldGenerators',
  '護盾發射器': 'ship.subShieldEmitters',
  '重力產生器': 'ship.subGravity',
};

function subsystemDisplayName(lang: UiLanguage, name: string): string {
  const key = SUBSYSTEM_NAME_KEYS[name];
  return key ? t(lang, key) : name;
}

/**
 * controlDisabledReason (shared/actionsCatalog, TASK-019B) still
 * returns zh-TW strings; map its known reasons at this call site so
 * English chrome stays CJK-free without touching the catalog.
 */
const DISABLED_REASON_KEYS: Record<string, I18nKey> = {
  '未在 ListTriggerableActions 發現此動作': 'ship.disabledNotDiscovered',
  '控制未啟用（設定頁已關閉）': 'ship.disabledControlsOff',
  'Simulator 模式停用控制': 'ship.disabledSimulator',
  'Telemetry 未連線': 'ship.disabledTelemetryOffline',
  '主選單/載入中，控制停用': 'ship.disabledMenuBlocked',
};

function localizedDisabledReason(lang: UiLanguage, reason: string): string {
  const key = DISABLED_REASON_KEYS[reason];
  return key ? t(lang, key) : reason;
}

const ARC_CX = 90;
const ARC_CY = 90;
const ARC_R = 72;
const ARC_STROKE = 14;
const MIN_FACE_SPAN_DEG = 26;
const MAX_FACE_SPAN_DEG = 108;
const TOTAL_FOUR_FACE_SPAN_DEG = 264; // 留 4 個間隔共 96°，避免任何比例重疊

/** 依各面 max 權重分配弧長（含 clamp 防重疊；無權重則均分）。 */
export function computeFaceSpans(
  count: number,
  maxWeights?: number[],
): number[] {
  if (count === 4) {
    const valid = maxWeights && maxWeights.length === 4
      && maxWeights.every((w) => Number.isFinite(w) && w >= 0)
      && maxWeights.some((w) => w > 0);
    if (!valid) return [66, 66, 66, 66];
    const sum = maxWeights.reduce((a, b) => a + b, 0);
    const raw = maxWeights.map((w) => Math.max(
      MIN_FACE_SPAN_DEG,
      Math.min(MAX_FACE_SPAN_DEG, (w / sum) * TOTAL_FOUR_FACE_SPAN_DEG),
    ));
    const rawSum = raw.reduce((a, b) => a + b, 0);
    return rawSum > TOTAL_FOUR_FACE_SPAN_DEG
      ? raw.map((s) => (s / rawSum) * TOTAL_FOUR_FACE_SPAN_DEG)
      : raw;
  }
  if (count === 2) {
    const valid = maxWeights && maxWeights.length === 2
      && maxWeights.every((w) => Number.isFinite(w) && w >= 0)
      && maxWeights.some((w) => w > 0);
    if (!valid) return [130, 130];
    const sum = maxWeights.reduce((a, b) => a + b, 0);
    const total = 260;
    const raw = maxWeights.map((w) => Math.max(52, Math.min(200, (w / sum) * total)));
    const rawSum = raw.reduce((a, b) => a + b, 0);
    return rawSum > total ? raw.map((s) => (s / rawSum) * total) : raw;
  }
  return Array(count).fill(360 / Math.max(1, count));
}

function polarPoint(angleDeg: number, r = ARC_R): [number, number] {
  const rad = (angleDeg * Math.PI) / 180;
  return [ARC_CX + r * Math.cos(rad), ARC_CY + r * Math.sin(rad)];
}

function describeArc(midDeg: number, spanDeg: number): string {
  const clamped = Math.max(0.5, Math.min(359.5, spanDeg));
  const half = clamped / 2;
  const [x1, y1] = polarPoint(midDeg - half);
  const [x2, y2] = polarPoint(midDeg + half);
  const large = clamped > 180 ? 1 : 0;
  return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${ARC_R} ${ARC_R} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`;
}

function shieldColor(pct: number, warnBelow: number, critBelow: number): string {
  if (pct < critBelow) return 'var(--crit)';
  if (pct < warnBelow) return 'var(--warn)';
  return 'var(--cyan)';
}

interface ArcSegment {
  key: string;
  label: string;
  midDeg: number;
  spanDeg: number;
  value: number;
  weakest: boolean;
}

const SHIELD_FACE_KEYS: Record<string, I18nKey> = {
  FRONT: 'ship.shieldFront',
  REAR: 'ship.shieldRear',
  LEFT: 'ship.shieldLeft',
  RIGHT: 'ship.shieldRight',
  BUBBLE: 'ship.shieldOmni',
};

function shieldFaceDisplayLabel(
  lang: UiLanguage | undefined,
  label: { en: string; zh: string },
): string {
  const key = SHIELD_FACE_KEYS[label.en];
  return key ? t(lang, key) : label.en;
}

function ShieldArcGauge({
  shields, overallPercent, warnBelow, critBelow, maxWeights, lang,
}: {
  shields: number[];
  overallPercent: number | null;
  warnBelow: number;
  critBelow: number;
  maxWeights?: number[];
  lang?: UiLanguage;
}) {
  const displayPct = overallPercent !== null
    ? overallPercent
    : shields.length > 0
      ? shields.reduce((sum, v) => sum + v, 0) / shields.length
      : null;
  const centerColor = displayPct === null
    ? 'var(--text-dim)'
    : shieldColor(displayPct, warnBelow, critBelow);
  const centerCrit = displayPct !== null && displayPct < critBelow;

  const isMulti = shields.length > 1;
  const minVal = isMulti ? Math.min(...shields) : 0;
  const maxVal = isMulti ? Math.max(...shields) : 0;
  const labels = shieldFaceLabels(shields.length);
  const spans = computeFaceSpans(shields.length, maxWeights);

  let segments: ArcSegment[] = [];
  let showRing = false;
  let ringLabel = t(lang, 'ship.shieldOverall');
  let ringValue = 0;

  if (shields.length === 4) {
    // 5.0 官方順序：[0]FRONT(上), [1]REAR(下), [2]LEFT(左), [3]RIGHT(右)
    const layout: { i: number; midDeg: number }[] = [
      { i: 0, midDeg: -90 },
      { i: 3, midDeg: 0 },
      { i: 1, midDeg: 90 },
      { i: 2, midDeg: 180 },
    ];
    segments = layout.map(({ i, midDeg }) => {
      const v = shields[i];
      const lbl = labels[i];
      const text = shieldFaceDisplayLabel(lang, lbl);
      return {
        key: lbl.en,
        label: text,
        midDeg,
        spanDeg: spans[i],
        value: Math.max(0, Math.min(100, v)),
        weakest: isMulti && minVal < maxVal && v === minVal,
      };
    });
  } else if (shields.length === 2) {
    const layout: { i: number; midDeg: number }[] = [
      { i: 0, midDeg: -90 },
      { i: 1, midDeg: 90 },
    ];
    segments = layout.map(({ i, midDeg }) => {
      const v = shields[i];
      const lbl = labels[i];
      const text = shieldFaceDisplayLabel(lang, lbl);
      return {
        key: lbl.en,
        label: text,
        midDeg,
        spanDeg: spans[i],
        value: Math.max(0, Math.min(100, v)),
        weakest: isMulti && minVal < maxVal && v === minVal,
      };
    });
  } else {
    showRing = true;
    ringValue = Math.max(0, Math.min(100, shields.length === 1 ? shields[0] : (overallPercent ?? 0)));
    ringLabel = shields.length === 1
      ? shieldFaceDisplayLabel(lang, labels[0])
      : t(lang, 'ship.shieldOverall');
  }

  return (
    <div className="shield-arc-wrap">
      <svg className="shield-arc-svg" viewBox="6 6 168 168" role="img" aria-label={displayPct === null ? 'Shield N/A' : `Shield ${Math.round(displayPct)}%`}>
        <circle className="shield-bezel-outer" cx={ARC_CX} cy={ARC_CY} r={76} fill="none"
          stroke="var(--hairline)" strokeWidth="1" aria-hidden="true" />
        <circle className="shield-reticle-inner" cx={ARC_CX} cy={ARC_CY} r={48} fill="none"
          stroke="var(--hairline)" strokeWidth="1" aria-hidden="true" />
        <g className="shield-ticks" aria-hidden="true">
          {Array.from({ length: 8 }, (_, i) => {
            const rad = ((-90 + i * 45) * Math.PI) / 180;
            const major = i % 2 === 0;
            const r1 = major ? 71 : 73;
            const r2 = 77.5;
            return (
              <line key={i} className={major ? 'meter-tick-major' : 'meter-tick-minor'}
                x1={ARC_CX + r1 * Math.cos(rad)} y1={ARC_CY + r1 * Math.sin(rad)}
                x2={ARC_CX + r2 * Math.cos(rad)} y2={ARC_CY + r2 * Math.sin(rad)} />
            );
          })}
        </g>
        {showRing ? (
          <g className="shield-arc-face">
            <title>{`${ringLabel} ${Math.round(ringValue)}%`}</title>
            <circle cx={ARC_CX} cy={ARC_CY} r={ARC_R} fill="none"
              stroke={shieldColor(ringValue, warnBelow, critBelow)}
              strokeOpacity={0.22} strokeWidth={ARC_STROKE} />
            {ringValue >= 99.5 ? (
              <circle className="shield-arc-fill" cx={ARC_CX} cy={ARC_CY} r={ARC_R} fill="none"
                stroke={shieldColor(ringValue, warnBelow, critBelow)}
                strokeWidth={ARC_STROKE} />
            ) : ringValue > 0 ? (
              <path className="shield-arc-fill" d={describeArc(-90, (360 * ringValue) / 100)} fill="none"
                stroke={shieldColor(ringValue, warnBelow, critBelow)}
                strokeWidth={ARC_STROKE} strokeLinecap="round" />
            ) : null}
          </g>
        ) : (
          <>
            {segments.map((seg) => {
              const color = shieldColor(seg.value, warnBelow, critBelow);
              const fillSpan = (seg.spanDeg * seg.value) / 100;
              return (
                <g key={seg.key} className={`shield-arc-face${seg.weakest ? ' face-weakest' : ''}`}>
                  <title>{`${seg.label} ${Math.round(seg.value)}%`}</title>
                  <path className="shield-arc-track" d={describeArc(seg.midDeg, seg.spanDeg)} fill="none"
                    stroke={color} strokeOpacity={0.24}
                    strokeWidth={ARC_STROKE} strokeLinecap="round" />
                  {seg.value > 0 && (
                    <path className="shield-arc-fill" d={describeArc(seg.midDeg, fillSpan)} fill="none"
                      stroke={color} strokeWidth={ARC_STROKE} strokeLinecap="round" />
                  )}
                </g>
              );
            })}
            <polygon className="shield-arc-nose" points="90,34 84,43 96,43" aria-hidden="true" />
          </>
        )}
        <text x={ARC_CX} y={ARC_CY - 4}
          textAnchor="middle" dominantBaseline="central"
          className={`shield-arc-text${centerCrit ? ' crit-glow' : ''}`}
          fill="currentColor"
          style={centerCrit ? undefined : { color: centerColor }}>
          {displayPct === null ? '--' : `${Math.round(displayPct)}%`}
        </text>
        <text x={ARC_CX} y={ARC_CY + 24}
          textAnchor="middle" dominantBaseline="central"
          className="shield-arc-sub"
          fill="currentColor">
          SHLD
        </text>
      </svg>
    </div>
  );
}

const QT_ARC_R = 52;
// Each opposing half-arc spans 156 degrees (12-degree gap at top/bottom
// centre so the round caps never merge); fill runs bottom-to-top.
const QT_ARC_LEN = (QT_ARC_R * 156 * Math.PI) / 180;
const QT_CAL_PATH = 'M 99.19 114.86 A 52 52 0 0 1 99.19 13.14';
const QT_SPL_PATH = 'M 120.81 114.86 A 52 52 0 0 0 120.81 13.14';

function qtArcAria(label: string, value: number | null): string {
  if (value === null || !Number.isFinite(value)) return `${label} --`;
  return `${label} ${Math.round(value * 10) / 10}%`;
}

function qtArcDash(value: number | null): string {
  const pct = value === null || !Number.isFinite(value)
    ? 0 : Math.max(0, Math.min(100, value));
  return `${((QT_ARC_LEN * pct) / 100).toFixed(2)} ${QT_ARC_LEN.toFixed(2)}`;
}

/**
 * QT CAL/SPL opposing vertical half-circle arcs: CAL is the left
 * half-circle "(", SPL the right half-circle ")". No percent numbers
 * are rendered; exact values live in the aria-label only.
 */
export function QtHalfArcs({ calibrationPercent, spoolPercent }: {
  calibrationPercent: number | null;
  spoolPercent: number | null;
}) {
  const calReady = calibrationPercent !== null
    && Number.isFinite(calibrationPercent) && calibrationPercent >= 99.5;
  const splReady = spoolPercent !== null
    && Number.isFinite(spoolPercent) && spoolPercent >= 99.5;
  // White radial tip bars (TASK-010M2A): CAL fills bottom->top along
  // the left half (102deg -> 258deg), SPL along the right (78 -> -78).
  const ratioOf = (v: number | null) => (v === null || !Number.isFinite(v)
    ? 0 : Math.max(0, Math.min(1, v / 100)));
  const calRatio = ratioOf(calibrationPercent);
  const splRatio = ratioOf(spoolPercent);
  const tipLine = (angleDeg: number) => {
    const rad = (angleDeg * Math.PI) / 180;
    const ux = Math.cos(rad);
    const uy = Math.sin(rad);
    return (
      <>
        <line className="meter-tip-border"
          x1={110 + (QT_ARC_R - 5) * ux} y1={64 + (QT_ARC_R - 5) * uy}
          x2={110 + (QT_ARC_R + 5) * ux} y2={64 + (QT_ARC_R + 5) * uy}
          stroke="#000000" strokeWidth="4" strokeLinecap="round" />
        <line className="meter-tip"
          x1={110 + (QT_ARC_R - 5) * ux} y1={64 + (QT_ARC_R - 5) * uy}
          x2={110 + (QT_ARC_R + 5) * ux} y2={64 + (QT_ARC_R + 5) * uy}
          stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" />
      </>
    );
  };
  return (
    <div className="qt-arcs" role="img"
      aria-label={`${qtArcAria('CAL', calibrationPercent)}, ${qtArcAria('SPL', spoolPercent)}`}>
      <svg className="qt-arcs-svg" viewBox="0 0 220 128"
        preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        <path className="qt-arc-track" d={QT_CAL_PATH} />
        <path className="qt-arc-track" d={QT_SPL_PATH} />
        {calibrationPercent !== null && Number.isFinite(calibrationPercent)
          && calibrationPercent > 0 && (
          <path className={`qt-arc-value qt-arc-cal${calReady ? ' is-ready' : ''}`}
            d={QT_CAL_PATH} strokeDasharray={qtArcDash(calibrationPercent)} />
        )}
        {spoolPercent !== null && Number.isFinite(spoolPercent)
          && spoolPercent > 0 && (
          <path className={`qt-arc-value qt-arc-spl${splReady ? ' is-ready' : ''}`}
            d={QT_SPL_PATH} strokeDasharray={qtArcDash(spoolPercent)} />
        )}
        {calRatio > 0 && tipLine(102 + 156 * calRatio)}
        {splRatio > 0 && tipLine(78 - 156 * splRatio)}
        <text x="82" y="64" textAnchor="middle" dominantBaseline="central"
          className="qt-arc-label" fill="currentColor">CAL</text>
        <text x="138" y="64" textAnchor="middle" dominantBaseline="central"
          className="qt-arc-label" fill="currentColor">SPL</text>
      </svg>
    </div>
  );
}

export interface ShipMfdViewProps {
  state: AppState;
  editMode?: boolean;
  orientation?: OrientationKey;
  onUpdateSettings?: (partial: Partial<AppSettings>) => void;
  onExitEdit?: () => void;
}

export function ShipMfdView({
  state, editMode = false, orientation = 'portrait', onUpdateSettings,
}: ShipMfdViewProps) {
  const lang = uiLangFromState(state);
  const snap = state.snapshot;
  const s = snap.ship;
  const thr = resolveThresholds(state.settings, snap.shipName);
  const ra = s.radarAltitudeM;
  const vs = s.verticalSpeedMps;
  const gpws = ra !== null && vs !== null && ra < thr.gpwsRadarAltitudeM && vs < thr.gpwsSinkRateMps
    ? { cls: 'gpws critical', text: '⚠ SINK RATE' }
    : ra !== null && vs !== null && ra < thr.gpwsRadarAltitudeM && vs < thr.gpwsSinkRateMps / 2
      ? { cls: 'gpws caution', text: 'SINK RATE' }
      : { cls: 'gpws ok', text: ra === null ? 'GPWS N/A' : 'GPWS CLEAR' };
  const est = snap.estimates;
  // 5.0 schema 已提供護盾/船體/Master Mode/QT：不再標 4.10.3 不支援，缺值只顯示 --/N/A。
  const liveMissing = snap.source === 'grpc' && snap.schemaVersion !== 'sc-5.0.0';
  const liveNote = <span className="unsupported-badge">{t(lang, 'ship.unsupported4103')}</span>;
  const annunciatorLamps = ([
    ['PWR', s.annunciators.pwr], ['WPN', s.annunciators.wpn], ['THR', s.annunciators.thr],
    ['SHLD', s.annunciators.shld], ['COOL', s.annunciators.cool], ['QDRV', s.annunciators.qdrv],
    ['RADR', s.annunciators.radr], ['PROX', s.annunciators.prox], ['HIT', s.annunciators.hit],
    ['MISL', s.annunciators.misl],
  ] as const);
  const lampCls = (v: string | null) => (v === null || v === 'off' ? 'ann-dim'
    : v === 'nominal' ? 'ann-nominal'
      : v === 'minor_on' ? 'ann-minor'
        : v === 'minor_flashing' ? 'ann-minor ann-flash'
          : v === 'major_on' ? 'ann-major' : 'ann-major ann-flash');
  // 4.10.3 推斷（僅顯示，不寫回 snap.ship、不觸發語音）+ Spotlight 階段
  // TASK-010R QT fuel arrival estimate from observed burn this jump.
  const qtFuelEstRef = useRef<QtFuelEstimateState | null>(null);
  qtFuelEstRef.current = stepQtFuelEstimator(qtFuelEstRef.current, {
    qtState: s.quantumTravel?.state,
    destinationName: s.quantumTravel?.destinationName,
    qtFuelPercent: s.qtFuelPercent,
    remainingDistanceM: s.quantumTravel?.remainingDistanceM ?? null,
  });
  const freezeRef = useRef<SpeedFreezeTracker | null>(null);
  if (freezeRef.current === null) freezeRef.current = new SpeedFreezeTracker();
  const speedFrozen = freezeRef.current.update(s.speedMps, Date.now());
  const inferred = inferFlightState(snap, speedFrozen);
  const phase = resolveFlightPhase(snap, inferred, thr);
  const shipPanels: SpotlightPanel[] = ['flight', 'shield', 'cockpit'];
  // TASK-010N: highlight-only spotlight (no panel-spotlight-dim); panels stay 100% bright.
  const spot = (panel: SpotlightPanel) => (
    spotlightClass(state.settings.flightSpotlight, phase, panel, shipPanels) === ' panel-spotlight-active'
      ? ' panel-spotlight-active' : ''
  );
  const gearTransitional = s.gearState === 'deploying' || s.gearState === 'retracting';
  // 控制（TASK-010E）：預設開；僅已發現動作、live gRPC、非主選單/載入中
  // 時啟用（遊戲內暫停選單不阻擋）。1 press = 1 action，ActionGate 把關。
  const actionsState = state.actionsState ?? EMPTY_ACTIONS_STATE;
  const resolvedSlots = resolveControlSlots(SHIP_MFD_CONTROL_SLOTS, actionsState.actions);
  // TASK-010N unsupported ship functions: live gRPC in-ship only.
  // Optional proto field absent, or discovery loaded with no matching
  // trigger action -> grey hatch + disabled.
  const liveShip = snap.source === 'grpc' && snap.connected
    && snap.inShip === true;
  const actionMissing = (
    resolved: (typeof resolvedSlots)[number] | undefined,
  ) => liveShip && actionsState.available && !resolved?.action;
  const optionalUnsupported = (gridId: string): boolean => {
    if (!liveShip) return false;
    switch (gridId) {
      case 'vtol': return s.vtol === null && s.vtolState === null;
      case 'sys-transform': return s.transformation === null;
      case 'gear': return s.gearDown === null && s.gearState === null;
      case 'sys-doors':
        return s.doorsOpen === null && s.doorsLocked === null;
      case 'ifcs-lamp': return s.ifcs.lightAmplification == null;
      case 'master-mode': return s.masterMode === null;
      case 'qt':
        return s.quantumTravel === null && s.qtFuelPercent === null;
      default: return false;
    }
  };
  const UNSUPPORTED_TITLE = t(lang, 'ship.unsupportedTitle');
  const slotById = new Map(resolvedSlots.map((r) => [r.slot.id, r]));
  const [actionBusy, setActionBusy] = useState(false);
  const enableInput = (action: (typeof resolvedSlots)[number]['action']) => ({
    actionsEnabled: state.settings.actionsEnabled === true,
    source: snap.source,
    gameMenuBlocked: isGameMenuBlocked({ gameState: snap.gameState, source: snap.source }),
    action,
  });
  const triggerSlot = async (slotId: string, confirmedHoldMs?: number) => {
    const resolved = slotById.get(slotId);
    if (!resolved?.action || actionBusy) return;
    if (!isControlButtonEnabled(enableInput(resolved.action))) return;
    setActionBusy(true);
    try {
      await window.mfdApi?.triggerAction({
        actionName: resolved.action.actionName,
        ...(resolved.slot.holdMs && resolved.action.holdable
          ? { holdMs: resolved.slot.holdMs } : {}),
        ...(confirmedHoldMs !== undefined ? { confirmedHoldMs } : {}),
      });
    } finally {
      setActionBusy(false);
    }
  };
  const slotButton = (
    { slot, action }: (typeof resolvedSlots)[number],
    label: string,
    className: string,
    isActive: boolean | null,
    transitioning = false,
  ) => {
    const input = enableInput(action);
    // TASK-010S1: telemetry-null capability (VTOL/XFORM/LAMP/turret)
    // is unsupported even when a generic action was discovered.
    const hardUnsupported = liveShip && (
      (slot.id === 'vtol' && s.vtol === null && s.vtolState === null)
      || (slot.id === 'transform' && s.transformation === null)
      || (slot.id === 'nightVision' && s.ifcs.lightAmplification == null)
    );
    // TASK-010S4: turret buttons never get the unsupported-grey
    // hatch — SC 5.0 telemetry cannot detect turret count, so a
    // missing turret action is not proof the ship lacks turrets.
    // VTOL/XFORM/LAMP hard-unsupported hatch above is unchanged,
    // and actionsEnabled:false still disables via enableInput.
    const unsupported = slot.group === 'turrets'
      ? false
      : hardUnsupported || actionMissing({ slot, action });
    const enabled = isControlButtonEnabled(input) && !actionBusy
      && !unsupported;
    return (
      <ActionButton key={slot.id}
        actionName={action?.actionName ?? slot.id}
        label={label}
        isActive={isActive}
        transitioning={transitioning}
        className={`${className}${unsupported ? ' btn-unsupported' : ''}`}
        disabled={!enabled}
        title={unsupported
          ? UNSUPPORTED_TITLE
          : localizedDisabledReason(lang, controlDisabledReason(input)) || undefined}
        onTrigger={(_name, confirmedHoldMs) => void triggerSlot(slot.id, confirmedHoldMs)} />
    );
  };
  const powerDeckState = (slotId: string): boolean | null => {
    const sub = s.subsystems.find(
      (entry) => SUBSYSTEM_SLOT_IDS[entry.name] === slotId,
    );
    if (sub && sub.on !== null) return sub.on;
    return toggleStateForSlot(slotId, snap);
  };
  /** Hover title: original name, plus disabled reason when present. */
  const deckTitle = (original: string, reason: string) => (
    reason ? `${original} — ${reason}` : original
  );
  // 砲塔緊湊卡：TUR | 1 | 2 | 3，置於 DECOY 左邊同一列。
  const turretCard = (
    <span className="turret-card" aria-label="Remote turrets">
      <span className="label">TUR</span>
      {resolvedSlots.filter((r) => r.slot.group === 'turrets').map((r, i) => (
        slotButton(r, String(i + 1), 'control-strip-btn turret-btn', null)
      ))}
    </span>
  );

  // TASK-010J grid-snapping layout (outer panels + inner 4+4 deck).
  const profiles = state.settings.layoutProfiles;
  const shipItems = resolvePageLayout(profiles, orientation, 'ship');
  const deckItems = resolvePageLayout(profiles, orientation, 'shipDeck');
  const commitLayout = (page: LayoutPageId, items: GridItemLayout[]) => {
    onUpdateSettings?.({
      layoutProfiles: withLayoutPage(profiles, orientation, page, items),
    });
  };
  const shipLabels: Record<string, string> = {
    flight: t(lang, 'ship.panelFlight'),
    shield: t(lang, 'ship.panelShield'),
    cockpit: t(lang, 'ship.panelCockpit'),
  };
  // Unified 4x4 cockpit deck (TASK-010J2A): power 4 + core 4 + systems
  // 3 + ifcs 5, concise <=5-char English labels, original name on hover,
  // LED indicates state (no ON/OFF/DOWN/UP/READY text).
  const deckTiles = [
    { gridId: 'power-core', slotId: 'power', label: 'PWR', original: t(lang, 'ship.deckPowerCore'), isActive: powerDeckState('power'), on: false, na: false, transitioning: false },
    { gridId: 'power-weapons', slotId: 'subWeapons', label: 'WPN', original: t(lang, 'ship.deckWeapons'), isActive: powerDeckState('subWeapons'), on: false, na: false, transitioning: false },
    { gridId: 'power-thrusters', slotId: 'subEngines', label: 'THR', original: t(lang, 'ship.deckEngines'), isActive: powerDeckState('subEngines'), on: false, na: false, transitioning: false },
    { gridId: 'power-shields', slotId: 'subShieldGenerators', label: 'SHLD', original: t(lang, 'ship.deckShields'), isActive: powerDeckState('subShieldGenerators'), on: false, na: false, transitioning: false },
    {
      gridId: 'gear', slotId: 'gear', label: 'GEAR', original: t(lang, 'ship.deckGear'),
      isActive: s.gearDown, on: !gearTransitional && s.gearDown === true,
      na: false, transitioning: gearTransitional,
    },
    {
      gridId: 'vtol', slotId: 'vtol', label: 'VTOL', original: t(lang, 'ship.deckVtol'),
      isActive: s.vtol, on: s.vtol === true,
      na: liveMissing && s.vtol === null,
      transitioning: s.vtolState === 'deploying'
        || s.vtolState === 'retracting',
    },
    {
      // TASK-010S1 swap: deck tile (gridId unchanged for saved
      // layouts) is Operator Mode; Master Mode moved to the header.
      gridId: 'master-mode', slotId: 'operatorMode',
      label: operatorModeLabel(snap.character.operatorMode),
      original: t(lang, 'ship.deckOperatorMode'),
      isActive: snap.character.operatorMode !== null
        && snap.character.operatorMode !== 'inactive' ? true : null,
      on: snap.character.operatorMode !== null
        && snap.character.operatorMode !== 'inactive',
      na: false,
      transitioning: false,
    },
    {
      gridId: 'qt', slotId: 'qt', label: 'QT', original: t(lang, 'ship.deckQt'),
      isActive: s.quantumReady === true || s.quantumActive === true
        || s.quantumTravel?.state === 'traveling'
        ? true : s.quantumReady,
      on: s.quantumReady === true || s.quantumActive === true
        || s.quantumTravel?.state === 'traveling'
        || inferred.quantumActive === true,
      na: liveMissing && s.quantumReady === null && !s.quantumActive
        && inferred.quantumActive !== true,
      transitioning: s.quantumTravel?.state === 'aligning'
        || s.quantumTravel?.state === 'cooldown',
    },
    { gridId: 'sys-lights', slotId: 'lights', label: 'LGHT', original: t(lang, 'ship.deckLights'), isActive: toggleStateForSlot('lights', snap), on: false, na: false, transitioning: false },
    { gridId: 'sys-doors', slotId: 'doors', label: 'DOOR', original: t(lang, 'ship.deckDoors'), isActive: toggleStateForSlot('doors', snap, slotById.get('doors')?.action?.actionName), on: false, na: false, transitioning: false },
    {
      gridId: 'sys-transform', slotId: 'transform',
      label: 'XFORM', original: t(lang, 'ship.deckTransform'),
      isActive: s.transformation === 'deployed' ? true
        : s.transformation === 'retracted' ? false : null,
      on: false, na: false,
      transitioning: s.transformation === 'deploying'
        || s.transformation === 'retracting',
    },
    { gridId: 'ifcs-coupled', slotId: 'coupled', label: 'CPLD', original: t(lang, 'ship.deckCoupled'), isActive: toggleStateForSlot('coupled', snap), on: false, na: false, transitioning: false },
    { gridId: 'ifcs-gsafe', slotId: 'gSafe', label: 'GSAFE', original: t(lang, 'ship.deckGSafe'), isActive: toggleStateForSlot('gSafe', snap), on: false, na: false, transitioning: false },
    { gridId: 'ifcs-limiter', slotId: 'speedLimiter', label: 'SPED', original: t(lang, 'ship.deckSpeedLimiter'), isActive: toggleStateForSlot('speedLimiter', snap), on: false, na: false, transitioning: false },
    { gridId: 'ifcs-lamp', slotId: 'nightVision', label: 'LAMP', original: t(lang, 'ship.deckNightVision'), isActive: toggleStateForSlot('nightVision', snap), on: false, na: false, transitioning: false },
    { gridId: 'ifcs-atc', slotId: 'atc', label: 'ATC', original: t(lang, 'ship.deckAtc'), isActive: toggleStateForSlot('atc', snap), on: false, na: false, transitioning: false },
  ];
  const deckLabels: Record<string, string> = Object.fromEntries(
    deckTiles.map((d) => [d.gridId, d.original]),
  );
  const deckSlotIds = new Set(deckTiles.map((d) => d.slotId));
  const deckNode = (gridId: string): React.ReactNode => {
    const tile = deckTiles.find((d) => d.gridId === gridId);
    if (!tile) return null;
    const resolved = slotById.get(tile.slotId);
    const input = enableInput(resolved?.action ?? null);
    // TASK-010S1: VTOL/XFORM/LAMP telemetry-null capability is
    // unsupported even when a generic action was discovered; other
    // optional tiles (gear/doors/master/qt) only mark unsupported
    // while no matching action is discovered (brief null frames).
    const hardOptional = (tile.gridId === 'vtol'
      || tile.gridId === 'sys-transform'
      || tile.gridId === 'ifcs-lamp')
      && optionalUnsupported(tile.gridId);
    const unsupported = actionMissing(resolved)
      || hardOptional
      || (optionalUnsupported(tile.gridId) && !resolved?.action);
    const enabled = isControlButtonEnabled(input) && !actionBusy
      && !unsupported;
    return (
      <ActionButton
        actionName={resolved?.action?.actionName ?? tile.slotId}
        label={tile.label}
        isActive={tile.isActive}
        transitioning={tile.transitioning}
        className={`bb-btn${(tile.on || tile.isActive === true) && !tile.transitioning ? ' on' : ''}${tile.na ? ' unsupported-cell' : ''}${tile.transitioning ? ' transitioning' : ''}${unsupported ? ' btn-unsupported' : ''}`}
        disabled={!enabled}
        title={deckTitle(tile.original, unsupported
          ? UNSUPPORTED_TITLE : localizedDisabledReason(lang, controlDisabledReason(input)))}
        onTrigger={(_name, confirmedHoldMs) => void triggerSlot(tile.slotId, confirmedHoldMs)} />
    );
  };
  const panels: Record<string, React.ReactNode> = {
    flight: (
      <section className={`panel flight-panel${spot('flight')}`}>
        <h2><Gauge size={15} /> FLIGHT</h2>
        <div className="flight-grid">
          <div className="flight-cell flight-primary">
            <div className="label">RADAR ALTITUDE</div>
            <div className="big-num">{fmtNum(ra)} <small>m</small></div>
          </div>
          <div className="flight-cell">
            <div className="label">V/S</div>
            <b className={vs !== null && vs < thr.gpwsSinkRateMps ? 'crit-glow' : undefined}>
              {vs === null ? '--' : `${vs > 0 ? '+' : ''}${vs.toFixed(1)} m/s`}
            </b>
          </div>
          <div className="flight-cell">
            <div className="label">SPEED</div>
            <b>{fmtNum(s.speedMps)} m/s</b>
          </div>
          <div className="flight-cell">
            <div className="label">ALTITUDE</div>
            <b>{fmtNum(s.altitudeM)} m</b>
          </div>
        </div>
        <div className={`${gpws.cls} fit-mt`}
          role={gpws.cls.includes('critical') ? 'alert' : 'status'}
          aria-live={gpws.cls.includes('critical') ? 'assertive' : 'polite'}>
          {gpws.text}
        </div>
        <div className="estimate-grid fit-mt">
          <div className={`estimate-cell${liveMissing && est.shieldRegenEtaSec === null ? ' unsupported-cell' : ''}`}>
            <div className="label">SHIELD ETA {liveMissing && est.shieldRegenEtaSec === null && liveNote}</div>
            <b>{est.shieldRegenEtaSec === null ? '--' : est.shieldRegenEtaSec === 0 ? 'FULL' : `${est.shieldRegenEtaSec.toFixed(0)} s`}</b>
          </div>
          <div className="estimate-cell">
            <div className="label">TOUCHDOWN</div>
            <b
              className={est.brakingMarginSec !== null && est.brakingMarginSec <= 5 ? 'crit-glow' : undefined}
              style={est.brakingMarginSec !== null && est.brakingMarginSec > 5 && est.brakingMarginSec <= 15 ? { color: 'var(--warn)' } : undefined}>
              {est.touchdownSec === null ? '--' : `${est.touchdownSec.toFixed(0)} s`}
            </b>
            <small>
              {est.brakingMarginSec === null
                ? `${est.horizontalBrakingDistM === null ? '--' : `${est.horizontalBrakingDistM.toFixed(0)} m`}`
                : `${est.brakingMarginSec > 60 ? '>60' : est.brakingMarginSec.toFixed(0)} s · ${est.brakingRequiredAltitudeM?.toFixed(0) ?? '--'} m`}
            </small>
          </div>
        </div>
        <div className="annunciator-strip" aria-label="Annunciators">
          {annunciatorLamps.map(([label, v]) => (
            <span className={`ann-lamp ${lampCls(v)}`} key={label} title={`${label}: ${v ?? '--'}`}>{label}</span>
          ))}
        </div>
      </section>
    ),
    shield: (
      <section className={`panel shield-panel${spot('shield')}`}>
        <h2><Shield size={15} /> SHIP</h2>
        <div className={`shield-hull-row${shouldShowQtPanel(s) ? ' is-qt' : ''}`}>
          <div className={`hull-vbar${liveMissing && s.hullPercent === null ? ' unsupported-cell' : ''}`}
            aria-label={t(lang, 'ship.hullAria', { value: s.hullPercent === null ? '--' : `${fmtNum(s.hullPercent)}%` })}>
            <span className="label">HULL</span>
            <div className="hull-vbar-track">
              <div className="hull-vbar-fill" style={{
                height: s.hullPercent === null ? '0%' : `${Math.max(0, Math.min(100, s.hullPercent))}%`,
                background: s.hullPercent === null
                  ? 'transparent'
                  : s.hullPercent < thr.hullCriticalPercent
                    ? 'var(--crit)'
                    : s.hullPercent < 50 ? 'var(--warn)' : 'var(--cyan)',
              }}>
                {s.hullPercent !== null && s.hullPercent > 0 && (
                  <span className="hull-vbar-tip" aria-hidden="true" />
                )}
              </div>
            </div>
            <b className={s.hullPercent !== null && s.hullPercent < thr.hullCriticalPercent ? 'crit-glow' : undefined}>
              {s.hullPercent === null ? '--%' : `${fmtNum(s.hullPercent)}%`}
            </b>
          </div>
          {shouldShowQtPanel(s) ? (
            <div className="shield-qt-slot qt-slot" aria-label="Quantum travel">
              <div className="slot-head">
                <span className="label">{t(lang, 'ship.qtInfo')}</span>
                <span className="qt-state-badge">{(s.quantumTravel?.state ?? 'off').toUpperCase()}</span>
              </div>
              <div className="qt-destination"
                title={s.quantumTravel?.destinationName ?? undefined}>
                {shortenLocationName(s.quantumTravel?.destinationName ?? null)}
              </div>
              <QtHalfArcs
                calibrationPercent={s.quantumTravel?.calibrationPercent ?? null}
                spoolPercent={s.quantumTravel?.spoolPercent ?? null} />
              <div className="qt-meta-grid">
                <div><div className="label">ETA</div>
                  <b>{formatQtEta(s.quantumTravel?.etaSeconds ?? null)}</b></div>
                <div><div className="label">DIST</div>
                  <b>{formatQtDistance(s.quantumTravel?.remainingDistanceM ?? null)}</b></div>
              </div>
            </div>
          ) : (
            <div className="shield-qt-slot shield-slot" aria-label="SHIELD HEALTH">
              {s.shields.length === 0 && s.shieldLevelPercent === null ? (
                <p className="shield-na unsupported-cell">SHLD -- {liveMissing && liveNote}</p>
              ) : s.shields.length === 1 ? (
                <div className="shield-bubble-dial">
                  <CircleDial label="SHLD" value={s.shields[0]} hideTip
                    warnBelow={thr.shieldLowPercent} critBelow={thr.shieldCriticalPercent} />
                </div>
              ) : (s.shields.length <= 2 || s.shields.length === 4) ? (
                <ShieldArcGauge lang={lang}
                  shields={s.shields}
                  overallPercent={s.shieldLevelPercent}
                  warnBelow={thr.shieldLowPercent}
                  critBelow={thr.shieldCriticalPercent}
                />
              ) : (
                <div className="shield-grid">
                  {s.shields.slice(0, 8).map((v, i) => {
                    const label = shieldFaceLabels(s.shields.length)[i];
                    const weakest = s.shields.length > 1 && Math.min(...s.shields) < Math.max(...s.shields) && v === Math.min(...s.shields);
                    return (
                      <div className={`shield-face${weakest ? ' face-weakest' : ''}`} key={i}>
                        <div className="face-label">{shieldFaceDisplayLabel(lang, label)}</div>
                        <div className={`face-val${v < thr.shieldCriticalPercent ? ' crit-glow' : ''}`}
                          style={v < thr.shieldCriticalPercent ? undefined
                            : { color: v < thr.shieldLowPercent ? 'var(--warn)' : 'var(--cyan)' }}>
                          {Math.round(v)}%
                        </div>
                        <Bar value={v} hideTip warnBelow={thr.shieldLowPercent} critBelow={thr.shieldCriticalPercent} />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="fuel-dials">
          <CircleDial label="H2" value={s.h2FuelPercent}
            warnBelow={thr.fuelLowPercent} critBelow={8} />
          <CircleDial label="QT"
            value={liveMissing && s.qtFuelPercent === null ? null : s.qtFuelPercent}
            markerPercent={qtFuelEstRef.current?.estArrivalPct ?? null}
            warnBelow={thr.qtFuelLowPercent} critBelow={8}
            subtext={liveMissing && s.qtFuelPercent === null ? 'N/A' : undefined} />
          <CircleDial label="BST" value={s.boostPercent} warnBelow={25} critBelow={10} />
        </div>
      </section>
    ),
    cockpit: (
      <section className={`panel cockpit-panel${spot('cockpit')}`}>
        <div className="cockpit-header">
          <h2><SlidersHorizontal size={15} /> Cockpit</h2>
          {slotById.get('masterMode') && slotButton(
            slotById.get('masterMode')!,
            masterModeLabel(inferred.masterMode),
            'cockpit-mode-btn',
            s.masterMode !== null && s.masterModeSpooled !== false
              ? true : null,
            s.masterModeSpooled === false,
          )}
        </div>
        <GridCanvas compact className="power-core-deck power-4-row" ariaLabel="Ship power and core deck" lang={lang}
          spec={getGridSpec(orientation, 'shipDeck')} items={deckItems}
          editMode={editMode} labels={deckLabels}
          onChange={(items) => commitLayout('shipDeck', items)}
          renderItem={(item) => deckNode(item.id)} />
        <div className="cm-weapons-strip">
          {turretCard}
          <span className="cm-cell">
            <span className="label">DECOY</span>
            <b className={s.countermeasures.decoy !== null && s.countermeasures.decoy <= 3 ? 'cm-low' : undefined}>
              {s.countermeasures.decoy === null ? '--' : s.countermeasures.decoy}
            </b>
          </span>
          <span className="cm-cell">
            <span className="label">NOISE</span>
            <b className={s.countermeasures.noise !== null && s.countermeasures.noise <= 1 ? 'cm-low' : undefined}>
              {s.countermeasures.noise === null ? '--' : s.countermeasures.noise}
            </b>
          </span>
          <span className="cm-cell weapons-cell">
            <span className="label">WEAPONS</span>
            <b>{s.weapons.count === null ? '--' : `${s.weapons.readyCount ?? '--'}/${s.weapons.count}`}</b>
            {s.weapons.presetName && <span className="weapons-preset">{s.weapons.presetName}</span>}
            {s.weapons.gimbalsLocked === true && <span className="flag-badge flag-on">GIMBAL LOCK</span>}
          </span>
        </div>
        {s.doorsLocked === true && (
          <div className="cockpit-flags">
            <span className="flag-badge flag-on">LOCKED</span>
          </div>
        )}
        <div className="subsystem-list">
          <div className="label fit-mb">SUBSYSTEMS</div>
          {s.subsystems.filter(
            (sub) => !deckSlotIds.has(SUBSYSTEM_SLOT_IDS[sub.name] ?? ''),
          ).length === 0
            ? <p className="subsystem-na">--</p>
            : s.subsystems
              .filter((sub) => !deckSlotIds.has(SUBSYSTEM_SLOT_IDS[sub.name] ?? ''))
              .map((sub) => {
              const slotId = SUBSYSTEM_SLOT_IDS[sub.name];
              const resolved = slotId ? slotById.get(slotId) : undefined;
              const stateText = sub.on === null ? '--' : sub.on ? 'ON' : 'OFF';
              // 有對應已發現 trigger action -> 狀態按鈕（LED = telemetry on）；
              // 無 -> 無框資訊列。不編造未發現的動作。
              if (resolved?.action) {
                const input = enableInput(resolved.action);
                const enabled = isControlButtonEnabled(input) && !actionBusy;
                const short = slotId ? SUBSYSTEM_SHORT_LABELS[slotId] : undefined;
                return (
                  <ActionButton key={sub.name}
                    actionName={resolved.action.actionName}
                    label={short?.label ?? sub.name}
                    isActive={sub.on}
                    className="subsystem-btn"
                    disabled={!enabled}
                    title={deckTitle(
                      slotId && SUBSYSTEM_ORIGINAL_KEYS[slotId]
                        ? t(lang, SUBSYSTEM_ORIGINAL_KEYS[slotId])
                        : short?.original ?? subsystemDisplayName(lang, sub.name),
                      localizedDisabledReason(lang, controlDisabledReason(input)),
                    )}
                    onTrigger={(_name, confirmedHoldMs) => void triggerSlot(resolved.slot.id, confirmedHoldMs)} />
                );
              }
              return (
                <div className="value-row subsystem-row" key={sub.name}>
                  <span>{subsystemDisplayName(lang, sub.name)}</span>
                  <b style={{ color: sub.on ? 'var(--cyan)' : 'var(--muted)' }}>{stateText}</b>
                </div>
              );
            })}
        </div>
      </section>
    ),
  };
  return (
    <div className="grid-page">
      <GridCanvas className="grid-3 fit-page ship-fit" lang={lang}
        spec={getGridSpec(orientation, 'ship')} items={shipItems}
        editMode={editMode} labels={shipLabels}
        onChange={(items) => commitLayout('ship', items)}
        renderItem={(item) => panels[item.id]} />
    </div>
  );
}
