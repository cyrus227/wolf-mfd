import React, { useEffect, useRef, useState } from 'react';
import { Gauge, Shield, SlidersHorizontal } from 'lucide-react';
import {
  AppState, EMPTY_ACTIONS_STATE, TriggerActionResult, fmtNum,
  resolveThresholds, shouldShowQtPanel,
} from '../../shared/types';
import {
  SHIP_MFD_CONTROL_SLOTS, controlDisabledReason, isControlButtonEnabled,
  isGameMenuBlocked, resolveControlSlots,
} from '../../shared/actionsCatalog';
import { formatActionFeedback } from './ControlsView';
import { Bar } from './components';
import {
  SpeedFreezeTracker, SpotlightPanel, inferFlightState, resolveFlightPhase, spotlightClass,
} from '../../shared/flightInference';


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

/** QT ETA 格式：null -> --；>=60 秒 MM:SS；否則 Xs。 */
export function formatQtEta(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '--';
  const total = Math.max(0, Math.round(sec));
  if (total < 60) return `${total}s`;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** QT 剩餘距離格式：null -> --；Mkm / km / m。 */
export function formatQtDistance(m: number | null): string {
  if (m === null || !Number.isFinite(m)) return '--';
  const abs = Math.abs(m);
  if (abs >= 1_000_000) return `${(m / 1_000_000).toFixed(2)} Mkm`;
  if (abs >= 1000) return `${(m / 1000).toFixed(1)} km`;
  return `${Math.round(m)} m`;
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

function ShieldArcGauge({
  shields, overallPercent, warnBelow, critBelow, maxWeights,
}: {
  shields: number[];
  overallPercent: number | null;
  warnBelow: number;
  critBelow: number;
  maxWeights?: number[];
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
  let ringLabel = 'OVERALL 整體';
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
      const text = lbl.zh === lbl.en ? lbl.en : `${lbl.zh} ${lbl.en}`;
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
      const text = lbl.zh === lbl.en ? lbl.en : `${lbl.zh} ${lbl.en}`;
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
    ringLabel = shields.length === 1 ? `${labels[0].zh} ${labels[0].en}` : 'OVERALL 整體';
  }

  return (
    <div className="shield-arc-wrap">
      <svg className="shield-arc-svg" viewBox="6 6 168 168" role="img" aria-label={displayPct === null ? 'Shield N/A' : `Shield ${Math.round(displayPct)}%`}>
        {showRing ? (
          <g className="shield-arc-face">
            <title>{`${ringLabel} ${Math.round(ringValue)}%`}</title>
            <circle cx={ARC_CX} cy={ARC_CY} r={ARC_R} fill="none"
              stroke={shieldColor(ringValue, warnBelow, critBelow)}
              strokeOpacity={0.22} strokeWidth={ARC_STROKE} />
            {ringValue >= 99.5 ? (
              <circle cx={ARC_CX} cy={ARC_CY} r={ARC_R} fill="none"
                stroke={shieldColor(ringValue, warnBelow, critBelow)}
                strokeWidth={ARC_STROKE} />
            ) : ringValue > 0 ? (
              <path d={describeArc(-90, (360 * ringValue) / 100)} fill="none"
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
                  <path d={describeArc(seg.midDeg, seg.spanDeg)} fill="none"
                    stroke={color} strokeOpacity={0.24}
                    strokeWidth={ARC_STROKE} strokeLinecap="round" />
                  {seg.value > 0 && (
                    <path d={describeArc(seg.midDeg, fillSpan)} fill="none"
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

export function ShipMfdView({ state }: { state: AppState }) {
  const snap = state.snapshot;
  const s = snap.ship;
  const t = resolveThresholds(state.settings, snap.shipName);
  const ra = s.radarAltitudeM;
  const vs = s.verticalSpeedMps;
  const gpws = ra !== null && vs !== null && ra < t.gpwsRadarAltitudeM && vs < t.gpwsSinkRateMps
    ? { cls: 'gpws critical', text: '⚠ PULL UP' }
    : ra !== null && vs !== null && ra < t.gpwsRadarAltitudeM && vs < t.gpwsSinkRateMps / 2
      ? { cls: 'gpws caution', text: 'SINK RATE' }
      : { cls: 'gpws ok', text: ra === null ? 'GPWS N/A' : 'GPWS CLEAR' };
  const est = snap.estimates;
  const boolText = (v: boolean | null, on: string, off: string) => (v === null ? '--' : v ? on : off);
  // 5.0 schema 已提供護盾/船體/Master Mode/QT：不再標 4.10.3 不支援，缺值只顯示 --/N/A。
  const liveMissing = snap.source === 'grpc' && snap.schemaVersion !== 'sc-5.0.0';
  const liveNote = <span className="unsupported-badge">4.10.3 不支援</span>;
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
  const ifcsFlags = ([
    ['CPLD', s.ifcs.coupled], ['ESP', s.ifcs.esp], ['G-SAFE', s.ifcs.gSafe],
    ['CRUISE', s.ifcs.cruise], ['LIM', s.ifcs.speedLimiter],
    ['PROX-A', s.ifcs.proximityAssist], ['NVG', s.ifcs.lightAmplification],
  ] as const);
  const flagCls = (v: boolean | null) => (v === null ? 'flag-badge flag-null' : v ? 'flag-badge flag-on' : 'flag-badge');
  // 4.10.3 推斷（僅顯示，不寫回 snap.ship、不觸發語音）+ Spotlight 階段
  const freezeRef = useRef<SpeedFreezeTracker | null>(null);
  if (freezeRef.current === null) freezeRef.current = new SpeedFreezeTracker();
  const speedFrozen = freezeRef.current.update(s.speedMps, Date.now());
  const inferred = inferFlightState(snap, speedFrozen);
  const phase = resolveFlightPhase(snap, inferred, t);
  const shipPanels: SpotlightPanel[] = ['flight', 'shield', 'cockpit'];
  const spot = (panel: SpotlightPanel) => spotlightClass(
    state.settings.flightSpotlight, phase, panel, shipPanels,
  );
  const gearTransitional = s.gearState === 'deploying' || s.gearState === 'retracting';
  const inferredBadge = <span className="inferred-badge">推斷</span>;
  // 控制（TASK-010E）：預設開；僅已發現動作、live gRPC、非主選單/載入中
  // 時啟用（遊戲內暫停選單不阻擋）。1 press = 1 action，ActionGate 把關。
  const actionsState = state.actionsState ?? EMPTY_ACTIONS_STATE;
  const resolvedSlots = resolveControlSlots(SHIP_MFD_CONTROL_SLOTS, actionsState.actions);
  const slotById = new Map(resolvedSlots.map((r) => [r.slot.id, r]));
  const [actionBusy, setActionBusy] = useState(false);
  const [localResult, setLocalResult] = useState<TriggerActionResult | null>(null);
  // 斷線（discovery 不可用）即清本機 feedback，不殘留舊結果。
  useEffect(() => {
    if (!actionsState.available) setLocalResult(null);
  }, [actionsState.available]);
  const actionResult = localResult ?? actionsState.lastResult;
  const enableInput = (action: (typeof resolvedSlots)[number]['action']) => ({
    actionsEnabled: state.settings.actionsEnabled === true,
    source: snap.source,
    gameMenuBlocked: isGameMenuBlocked({ gameState: snap.gameState, source: snap.source }),
    action,
  });
  const triggerSlot = async (slotId: string) => {
    const resolved = slotById.get(slotId);
    if (!resolved?.action || actionBusy) return;
    if (!isControlButtonEnabled(enableInput(resolved.action))) return;
    setActionBusy(true);
    try {
      const r = await window.mfdApi?.triggerAction({
        actionName: resolved.action.actionName,
        ...(resolved.slot.holdMs && resolved.action.holdable
          ? { holdMs: resolved.slot.holdMs } : {}),
      });
      if (r) setLocalResult(r);
    } finally {
      setActionBusy(false);
    }
  };
  const controlStrip = (group: string, label: string) => (
    <div className="control-strip" aria-label={label}>
      <span className="control-strip-label">{label}</span>
      {resolvedSlots.filter((r) => r.slot.group === group).map(({ slot, action }) => {
        const input = enableInput(action);
        const enabled = isControlButtonEnabled(input) && !actionBusy;
        return (
          <button key={slot.id} type="button"
            className={`control-strip-btn${group === 'turrets' ? ' turret-btn' : ''}`}
            disabled={!enabled}
            title={action
              ? `${action.actionName}${controlDisabledReason(input) ? ` · ${controlDisabledReason(input)}` : ''}`
              : controlDisabledReason(input)}
            onClick={() => void triggerSlot(slot.id)}>
            {slot.labelZh}
          </button>
        );
      })}
    </div>
  );
  return (
    <div className="grid-3 fit-page ship-fit">
      <section className={`panel flight-panel${spot('flight')}`}>
        <h2><Gauge size={15} /> 飛行狀態 FLIGHT</h2>
        {/* 航向已移除：遊戲 HUD 已有（v0.1.27） */}
        <div className="fit-mt">
          <div className="label">雷達高度 RADAR ALTITUDE</div>
          <div className="big-num">{fmtNum(ra)} <small>m</small></div>
        </div>
        <div className="value-row"><span className="label">垂直速度 V/S</span>
          <b className={vs !== null && vs < t.gpwsSinkRateMps ? 'crit-glow' : undefined}>
            {vs === null ? '--' : `${vs > 0 ? '+' : ''}${vs.toFixed(1)} m/s`}
          </b></div>
        <div className="value-row"><span className="label">速度 SPEED</span><b>{fmtNum(s.speedMps)} m/s</b></div>
        <div className="value-row"><span className="label">高度 ALTITUDE</span><b>{fmtNum(s.altitudeM)} m</b></div>
        <div className={`${gpws.cls} fit-mt`}>{gpws.text}</div>
        <div className="estimate-grid fit-mt">
          <div className={`estimate-cell${liveMissing && est.shieldRegenEtaSec === null ? ' unsupported-cell' : ''}`}>
            <div className="label">護盾回復 ETA {liveMissing && est.shieldRegenEtaSec === null && liveNote}</div>
            <b>{est.shieldRegenEtaSec === null ? '--' : est.shieldRegenEtaSec === 0 ? 'FULL' : `${est.shieldRegenEtaSec.toFixed(0)} s`}</b>
          </div>
          <div className={`estimate-cell${liveMissing && est.hullDamagePerMin === null ? ' unsupported-cell' : ''}`}>
            <div className="label">受損速率 HULL DMG {liveMissing && est.hullDamagePerMin === null && liveNote}</div>
            <b style={{ color: est.hullDamagePerMin !== null && est.hullDamagePerMin > 0 ? 'var(--amber)' : undefined }}>
              {est.hullDamagePerMin === null ? '--' : `${est.hullDamagePerMin.toFixed(1)} %/min`}
            </b>
          </div>
          <div className="estimate-cell">
            <div className="label">觸地倒數 TOUCHDOWN</div>
            <b
              className={est.brakingMarginSec !== null && est.brakingMarginSec <= 5 ? 'crit-glow' : undefined}
              style={est.brakingMarginSec !== null && est.brakingMarginSec > 5 && est.brakingMarginSec <= 15 ? { color: 'var(--amber)' } : undefined}>
              {est.touchdownSec === null ? '--' : `${est.touchdownSec.toFixed(0)} s`}
            </b>
            <small>
              {est.brakingMarginSec === null
                ? `煞車距離 ${est.horizontalBrakingDistM === null ? '--' : `${est.horizontalBrakingDistM.toFixed(0)} m`}`
                : `煞車餘裕 ${est.brakingMarginSec > 60 ? '>60' : est.brakingMarginSec.toFixed(0)} s · 需高 ${est.brakingRequiredAltitudeM?.toFixed(0) ?? '--'} m`}
            </small>
          </div>
        </div>
        <div className="annunciator-strip" aria-label="Annunciators">
          {annunciatorLamps.map(([label, v]) => (
            <span className={`ann-lamp ${lampCls(v)}`} key={label} title={`${label}: ${v ?? '--'}`}>{label}</span>
          ))}
        </div>
        <p className="note fit-mt">
          估算列：{est.brakingShipName ?? '未知船型'}
          {est.brakingShipSource === 'override' ? '（手動覆寫）' : est.brakingShipSource === 'default' ? '（保守預設減速）' : ''}
          {est.brakingVerticalIsProxy ? ' · 垂直減速以 retro 保守估算' : ''}
          {snap.simAttitude ? ' · SIM' : ''}
        </p>
      </section>

      <section className={`panel shield-panel${spot('shield')}`}>
        <h2><Shield size={15} /> 護盾 / 船體 / 燃料</h2>
        <div className={`shield-hull-row${shouldShowQtPanel(s) ? ' is-qt' : ''}`}>
          <div className={`hull-vbar${liveMissing && s.hullPercent === null ? ' unsupported-cell' : ''}`}
            aria-label={`船體 HULL ${s.hullPercent === null ? '--' : `${fmtNum(s.hullPercent)}%`}`}>
            <span className="label">HULL</span>
            <div className="hull-vbar-track">
              <div className="hull-vbar-fill" style={{
                height: s.hullPercent === null ? '0%' : `${Math.max(0, Math.min(100, s.hullPercent))}%`,
                background: s.hullPercent === null
                  ? 'transparent'
                  : s.hullPercent < t.hullCriticalPercent
                    ? 'var(--crit)'
                    : s.hullPercent < 50 ? 'var(--warn)' : 'var(--cyan)',
              }} />
            </div>
            <b className={s.hullPercent !== null && s.hullPercent < t.hullCriticalPercent ? 'crit-glow' : undefined}>
              {s.hullPercent === null ? '--%' : `${fmtNum(s.hullPercent)}%`}
            </b>
          </div>
          {shouldShowQtPanel(s) ? (
            <div className="shield-qt-slot qt-slot" aria-label="Quantum travel">
              <div className="slot-head">
                <span className="label">量子航行 QT INFO</span>
                <span className="qt-state-badge">{(s.quantumTravel?.state ?? 'off').toUpperCase()}</span>
              </div>
              <div className="qt-destination">{s.quantumTravel?.destinationName ?? '--'}</div>
              <div className="value-row"><span className="label">Spool</span>
                <b>{s.quantumTravel ? `${Math.round(s.quantumTravel.spoolPercent)}%` : '--'}</b></div>
              <Bar value={s.quantumTravel?.spoolPercent ?? null} warnBelow={0} critBelow={0} />
              <div className="value-row"><span className="label">Calibration</span>
                <b>{s.quantumTravel ? `${Math.round(s.quantumTravel.calibrationPercent)}%` : '--'}</b></div>
              <Bar value={s.quantumTravel?.calibrationPercent ?? null} warnBelow={0} critBelow={0} />
              <div className="qt-meta-grid">
                <div><div className="label">ETA</div>
                  <b>{formatQtEta(s.quantumTravel?.etaSeconds ?? null)}</b></div>
                <div><div className="label">剩餘距離</div>
                  <b>{formatQtDistance(s.quantumTravel?.remainingDistanceM ?? null)}</b></div>
              </div>
            </div>
          ) : (
            <div className="shield-qt-slot shield-slot" aria-label="SHIELD HEALTH">
              {s.shields.length === 0 && s.shieldLevelPercent === null ? (
                <p className="note unsupported-cell">護盾資料 N/A {liveMissing && liveNote}</p>
              ) : (s.shields.length <= 2 || s.shields.length === 4) ? (
                <ShieldArcGauge
                  shields={s.shields}
                  overallPercent={s.shieldLevelPercent}
                  warnBelow={t.shieldLowPercent}
                  critBelow={t.shieldCriticalPercent}
                />
              ) : (
                <div className="shield-grid">
                  {s.shields.slice(0, 8).map((v, i) => {
                    const label = shieldFaceLabels(s.shields.length)[i];
                    const weakest = s.shields.length > 1 && Math.min(...s.shields) < Math.max(...s.shields) && v === Math.min(...s.shields);
                    return (
                      <div className={`shield-face${weakest ? ' face-weakest' : ''}`} key={i}>
                        <div className="face-label">{label.zh === label.en ? label.en : `${label.zh} ${label.en}`}</div>
                        <div className={`face-val${v < t.shieldCriticalPercent ? ' crit-glow' : ''}`}
                          style={v < t.shieldCriticalPercent ? undefined
                            : { color: v < t.shieldLowPercent ? 'var(--warn)' : 'var(--cyan)' }}>
                          {Math.round(v)}%
                        </div>
                        <Bar value={v} warnBelow={t.shieldLowPercent} critBelow={t.shieldCriticalPercent} />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
        <div className="fuel-stack">
          <div className="value-row"><span className="label">H2</span>
            <b className={s.h2FuelPercent !== null && s.h2FuelPercent < 8 ? 'crit-glow' : undefined}>
              {s.h2FuelPercent === null ? '--' : `${fmtNum(s.h2FuelPercent)}%`}
            </b></div>
          <Bar value={s.h2FuelPercent} warnBelow={t.fuelLowPercent} critBelow={8} />
          <div className={`value-row${liveMissing && s.qtFuelPercent === null ? ' unsupported-cell' : ''}`}><span className="label">QT</span>
            <b className={s.qtFuelPercent !== null && s.qtFuelPercent < 8 && !(liveMissing && s.qtFuelPercent === 0) ? 'crit-glow' : undefined}>
              {s.qtFuelPercent === null && liveMissing ? <>N/A {liveNote}</> : `${fmtNum(s.qtFuelPercent)}%`}
            </b></div>
          <Bar value={s.qtFuelPercent} warnBelow={t.qtFuelLowPercent} critBelow={8} />
          <div className="value-row"><span className="label">Boost</span><b>{s.boostPercent === null ? '--' : `${fmtNum(s.boostPercent)}%`}</b></div>
          <Bar value={s.boostPercent} />
        </div>
        {s.missileLock !== null && (
          <div className="value-row"><span className="label">飛彈鎖定 MISSILE LOCK</span>
            <b className={s.missileLock ? 'crit-glow' : undefined} style={s.missileLock ? undefined : { color: 'var(--muted)' }}>
              {s.missileLock ? 'LOCK' : 'CLEAR'}
            </b></div>
        )}
      </section>

      <section className={`panel cockpit-panel${spot('cockpit')}`}>
        <h2><SlidersHorizontal size={15} /> 座艙狀態</h2>
        <div className="button-box">
          {([
            {
              slotId: 'gear',
              label: '起落架 GEAR',
              value: gearTransitional
                ? (s.gearState === 'deploying' ? 'DEPLOYING' : 'RETRACTING')
                : boolText(s.gearDown, 'DOWN', 'UP'),
              on: !gearTransitional && s.gearDown === true,
              na: false, transitioning: gearTransitional, inferred: false,
            },
            {
              slotId: 'vtol',
              label: 'VTOL', value: boolText(s.vtol, 'ENGAGED', 'OFF'),
              on: s.vtol === true, na: liveMissing && s.vtol === null,
              transitioning: false, inferred: false,
            },
            {
              slotId: 'masterMode',
              label: 'MASTER MODE', value: inferred.masterMode ?? '--',
              on: !!inferred.masterMode,
              na: liveMissing && inferred.masterMode === null,
              transitioning: false, inferred: inferred.masterModeInferred,
            },
            {
              slotId: 'qt',
              label: '量子 QT',
              value: s.quantumTravel && s.quantumTravel.state !== 'idle' && s.quantumTravel.state !== 'off'
                ? s.quantumTravel.state.toUpperCase()
                : inferred.quantumActive === true ? 'ACTIVE'
                  : s.quantumActive ? 'ACTIVE' : boolText(s.quantumReady, 'READY', 'NOT READY'),
              on: s.quantumReady === true || s.quantumActive === true
                || inferred.quantumActive === true,
              na: liveMissing && s.quantumReady === null && !s.quantumActive
                && inferred.quantumActive !== true,
              transitioning: false, inferred: inferred.quantumInferred,
            },
          ]).map((tile) => {
            const resolved = slotById.get(tile.slotId);
            const input = enableInput(resolved?.action ?? null);
            const enabled = isControlButtonEnabled(input) && !actionBusy;
            return (
              <button type="button"
                className={`bb-btn ${tile.on ? 'on' : ''}${tile.na ? ' unsupported-cell' : ''}${tile.transitioning ? ' transitioning' : ''}`}
                key={tile.label}
                disabled={!enabled}
                title={resolved?.action
                  ? `${resolved.action.actionName}${controlDisabledReason(input) ? ` · ${controlDisabledReason(input)}` : ''}`
                  : controlDisabledReason(input)}
                onClick={() => void triggerSlot(tile.slotId)}>
                {tile.label}<span className="bb-state">{tile.value}</span>
                {tile.inferred ? inferredBadge : tile.na && liveNote}
              </button>
            );
          })}
        </div>
        <div className="ship-control-strips">
          {controlStrip('systems', '系統')}
          {controlStrip('ifcs', 'IFCS')}
          {controlStrip('turrets', '砲塔')}
          <div className={`action-feedback${actionResult ? (actionResult.ok ? ' ok' : ' warn') : ''}`}
            role="status" aria-live="polite" title={formatActionFeedback(actionResult)}>
            {actionResult ? formatActionFeedback(actionResult)
              : state.settings.actionsEnabled
                ? `已發現 ${actionsState.actions.length} 個動作`
                : '控制未啟用（設定頁已關閉）'}
          </div>
        </div>
        <div className="cm-weapons-strip">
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
        <div className="cockpit-flags">
          {snap.character.operatorMode !== null && (
            <span className="flag-badge flag-on operator-badge">
              OPERATOR {snap.character.operatorMode.replace(/_/g, ' ').toUpperCase()}
            </span>
          )}
          <span className={s.doorsOpen === null ? 'flag-badge flag-null' : s.doorsOpen ? 'flag-badge flag-warn' : 'flag-badge'}>
            DOORS {s.doorsOpen === null ? '--' : s.doorsOpen ? 'OPEN' : 'CLOSED'}
          </span>
          {s.doorsLocked === true && <span className="flag-badge flag-on">LOCKED</span>}
          <span className={flagCls(s.lightsEnabled)}>
            LIGHTS {s.lightsEnabled === null ? '--' : s.lightsEnabled ? 'ON' : 'OFF'}
          </span>
          {ifcsFlags.map(([label, v]) => (
            <span className={flagCls(v)} key={label} title={`${label}: ${v === null ? '--' : v ? 'ON' : 'OFF'}`}>{label}</span>
          ))}
        </div>
        <div className="subsystem-list">
          <div className="label fit-mb">子系統 SUBSYSTEMS（唯讀狀態）</div>
          {s.subsystems.length === 0
            ? <p className="note">子系統資料 N/A（不假裝電力 pips）</p>
            : s.subsystems.map((sub) => (
              <div className="value-row subsystem-row" key={sub.name}>
                <span>{sub.name}</span>
                <b style={{ color: sub.on ? 'var(--cyan)' : 'var(--muted)' }}>{sub.on === null ? '--' : sub.on ? 'ON' : 'OFF'}</b>
              </div>
            ))}
        </div>
        <div className="value-row"><span className="label">aUEC 餘額</span>
          <b>{snap.walletAuec === null ? '--' : Math.round(snap.walletAuec).toLocaleString('en-US')}</b></div>
      </section>
    </div>
  );
}
