import React, { useRef, useState } from 'react';
import { Gauge, Shield, SlidersHorizontal } from 'lucide-react';
import {
  AppSettings, AppState, EMPTY_ACTIONS_STATE, fmtNum,
  resolveThresholds, shouldShowQtPanel,
} from '../../shared/types';
import {
  GridItemLayout, LayoutPageId, OrientationKey, getGridSpec,
  resetLayoutPages, resolvePageLayout, restoreGridItem, withLayoutPage,
} from '../../shared/gridLayout';
import { GridCanvas, GridEditBar } from './GridCanvas';
import {
  SHIP_MFD_CONTROL_SLOTS, SUBSYSTEM_SLOT_IDS, controlDisabledReason,
  isControlButtonEnabled, isGameMenuBlocked, resolveControlSlots,
} from '../../shared/actionsCatalog';
import { Bar, CircleDial } from './components';
import { ActionButton, toggleStateForSlot } from './ActionButton';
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

/** QT 預估到達牆鐘時間 HH:MM:SS；eta 無效/<=0 回 null。 */
export function formatQtArrivalClock(
  etaSec: number | null, nowMs: number = Date.now(),
): string | null {
  if (etaSec === null || !Number.isFinite(etaSec) || etaSec <= 0) return null;
  const d = new Date(nowMs + etaSec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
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
  state, editMode = false, orientation = 'portrait', onUpdateSettings, onExitEdit,
}: ShipMfdViewProps) {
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
  // 子系統去重：telemetry subsystems 已對應到的 slot 改在 SUBSYSTEMS
  // 區渲染為按鈕，systems/ifcs strip 不再重複顯示同一控制（如電力）。
  // 僅當對應 trigger action 已發現時才去重：未發現時子系統是資訊列，
  // strip 按鈕（如電力）必須保留顯示，不可兩邊都消失。
  const subsystemSlotIds = new Set(
    s.subsystems
      .map((sub) => SUBSYSTEM_SLOT_IDS[sub.name])
      .filter((id): id is string => !!id && Boolean(slotById.get(id)?.action)),
  );
  const slotButton = (
    { slot, action }: (typeof resolvedSlots)[number],
    label: string,
    className: string,
    isActive: boolean | null,
  ) => {
    const input = enableInput(action);
    const enabled = isControlButtonEnabled(input) && !actionBusy;
    return (
      <ActionButton key={slot.id}
        actionName={action?.actionName ?? slot.id}
        label={label}
        isActive={isActive}
        className={className}
        disabled={!enabled}
        title={controlDisabledReason(input) || undefined}
        onTrigger={(_name, confirmedHoldMs) => void triggerSlot(slot.id, confirmedHoldMs)} />
    );
  };
  // 4+4 電力/Core deck：電力四鍵固定在 Core 4 上方，systems strip 與
  // SUBSYSTEMS 清單嚴格去重（永不重複顯示）。
  const powerDeck = [
    { slotId: 'power', label: '電力核心' },
    { slotId: 'subWeapons', label: '武器' },
    { slotId: 'subEngines', label: '引擎' },
    { slotId: 'subShieldGenerators', label: '護盾' },
  ];
  const powerDeckIds = new Set(powerDeck.map((d) => d.slotId));
  const powerDeckState = (slotId: string): boolean | null => {
    const sub = s.subsystems.find(
      (entry) => SUBSYSTEM_SLOT_IDS[entry.name] === slotId,
    );
    if (sub && sub.on !== null) return sub.on;
    return toggleStateForSlot(slotId, snap);
  };
  const controlStrip = (group: string, ariaLabel: string) => (
    <div className="control-strip" aria-label={ariaLabel}>
      {resolvedSlots
        .filter((r) => r.slot.group === group
          && !subsystemSlotIds.has(r.slot.id) && !powerDeckIds.has(r.slot.id))
        .map((r) => slotButton(
          r, r.slot.labelZh, 'control-strip-btn', toggleStateForSlot(r.slot.id, snap),
        ))}
    </div>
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
    flight: 'FLIGHT 飛行', shield: 'SHIP 護盾', cockpit: '座艙狀態',
  };
  const deckLabels: Record<string, string> = {
    'power-core': '電力核心', 'power-weapons': '武器',
    'power-thrusters': '引擎', 'power-shields': '護盾',
    gear: '起落架 GEAR', vtol: 'VTOL', 'master-mode': 'MASTER MODE', qt: '量子 QT',
  };
  const powerGrid = [
    { gridId: 'power-core', slotId: 'power', label: '電力核心' },
    { gridId: 'power-weapons', slotId: 'subWeapons', label: '武器' },
    { gridId: 'power-thrusters', slotId: 'subEngines', label: '引擎' },
    { gridId: 'power-shields', slotId: 'subShieldGenerators', label: '護盾' },
  ];
  const coreTiles = [
    {
      gridId: 'gear', slotId: 'gear', label: '起落架 GEAR',
      value: gearTransitional
        ? (s.gearState === 'deploying' ? 'DEPLOYING' : 'RETRACTING')
        : boolText(s.gearDown, 'DOWN', 'UP'),
      on: !gearTransitional && s.gearDown === true,
      isActive: s.gearDown, na: false, transitioning: gearTransitional, inferred: false,
    },
    {
      gridId: 'vtol', slotId: 'vtol', label: 'VTOL',
      value: boolText(s.vtol, 'ENGAGED', 'OFF'),
      on: s.vtol === true, isActive: s.vtol,
      na: liveMissing && s.vtol === null,
      transitioning: false, inferred: false,
    },
    {
      gridId: 'master-mode', slotId: 'masterMode', label: 'MASTER MODE',
      value: inferred.masterMode ?? '--',
      on: !!inferred.masterMode, isActive: null,
      na: liveMissing && inferred.masterMode === null,
      transitioning: false, inferred: inferred.masterModeInferred,
    },
    {
      gridId: 'qt', slotId: 'qt', label: '量子 QT',
      value: s.quantumTravel && s.quantumTravel.state !== 'idle' && s.quantumTravel.state !== 'off'
        ? s.quantumTravel.state.toUpperCase()
        : inferred.quantumActive === true ? 'ACTIVE'
          : s.quantumActive ? 'ACTIVE' : boolText(s.quantumReady, 'READY', 'NOT READY'),
      on: s.quantumReady === true || s.quantumActive === true
        || inferred.quantumActive === true,
      isActive: s.quantumReady,
      na: liveMissing && s.quantumReady === null && !s.quantumActive
        && inferred.quantumActive !== true,
      transitioning: false, inferred: inferred.quantumInferred,
    },
  ];
  const deckNode = (gridId: string): React.ReactNode => {
    const power = powerGrid.find((d) => d.gridId === gridId);
    if (power) {
      const resolved = slotById.get(power.slotId);
      const input = enableInput(resolved?.action ?? null);
      const enabled = isControlButtonEnabled(input) && !actionBusy;
      const on = powerDeckState(power.slotId);
      return (
        <ActionButton
          actionName={resolved?.action?.actionName ?? power.slotId}
          label={power.label}
          isActive={on}
          className={`bb-btn${on === true ? ' on' : ''}`}
          disabled={!enabled}
          title={controlDisabledReason(input) || undefined}
          onTrigger={(_name, confirmedHoldMs) => void triggerSlot(power.slotId, confirmedHoldMs)}>
          <span className="bb-state">{on === null ? '--' : on ? 'ON' : 'OFF'}</span>
        </ActionButton>
      );
    }
    const tile = coreTiles.find((d) => d.gridId === gridId);
    if (!tile) return null;
    const resolved = slotById.get(tile.slotId);
    const input = enableInput(resolved?.action ?? null);
    const enabled = isControlButtonEnabled(input) && !actionBusy;
    return (
      <ActionButton
        actionName={resolved?.action?.actionName ?? tile.slotId}
        label={tile.label}
        isActive={tile.isActive}
        className={`bb-btn ${tile.on ? 'on' : ''}${tile.na ? ' unsupported-cell' : ''}${tile.transitioning ? ' transitioning' : ''}`}
        disabled={!enabled}
        title={controlDisabledReason(input) || undefined}
        onTrigger={(_name, confirmedHoldMs) => void triggerSlot(tile.slotId, confirmedHoldMs)}>
        <span className="bb-state">{tile.value}</span>
        {tile.inferred ? inferredBadge : tile.na && liveNote}
      </ActionButton>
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
            <b className={vs !== null && vs < t.gpwsSinkRateMps ? 'crit-glow' : undefined}>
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
        <div className={`${gpws.cls} fit-mt`}>{gpws.text}</div>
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
                  <CircleDial label="SHLD" value={s.shields[0]}
                    warnBelow={t.shieldLowPercent} critBelow={t.shieldCriticalPercent} />
                </div>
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
        <div className="fuel-dials">
          <CircleDial label="H2" value={s.h2FuelPercent}
            warnBelow={t.fuelLowPercent} critBelow={8} />
          <CircleDial label="QT"
            value={liveMissing && s.qtFuelPercent === null ? null : s.qtFuelPercent}
            warnBelow={t.qtFuelLowPercent} critBelow={8}
            subtext={liveMissing && s.qtFuelPercent === null ? 'N/A' : undefined} />
          <CircleDial label="BST" value={s.boostPercent} warnBelow={25} critBelow={10} />
        </div>
        {s.missileLock !== null && (
          <div className="value-row"><span className="label">MISSILE LOCK</span>
            <b className={s.missileLock ? 'crit-glow' : undefined} style={s.missileLock ? undefined : { color: 'var(--muted)' }}>
              {s.missileLock ? 'LOCK' : 'CLEAR'}
            </b></div>
        )}
      </section>
    ),
    cockpit: (
      <section className={`panel cockpit-panel${spot('cockpit')}`}>
        <h2><SlidersHorizontal size={15} /> 座艙狀態</h2>
        <GridCanvas compact className="power-core-deck power-4-row" ariaLabel="Ship power and core deck"
          spec={getGridSpec(orientation, 'shipDeck')} items={deckItems}
          editMode={editMode} labels={deckLabels}
          onChange={(items) => commitLayout('shipDeck', items)}
          renderItem={(item) => deckNode(item.id)} />
        <div className="ship-control-strips">
          {controlStrip('systems', 'Ship systems')}
          {controlStrip('ifcs', 'Flight assist')}
        </div>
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
        {(snap.character.operatorMode !== null || s.doorsLocked === true) && (
          <div className="cockpit-flags">
            {snap.character.operatorMode !== null && (
              <span className="flag-badge flag-on operator-badge">
                OPERATOR {snap.character.operatorMode.replace(/_/g, ' ').toUpperCase()}
              </span>
            )}
            {s.doorsLocked === true && <span className="flag-badge flag-on">LOCKED</span>}
          </div>
        )}
        <div className="subsystem-list">
          <div className="label fit-mb">SUBSYSTEMS</div>
          {s.subsystems.filter(
            (sub) => !powerDeckIds.has(SUBSYSTEM_SLOT_IDS[sub.name] ?? ''),
          ).length === 0
            ? <p className="subsystem-na">--</p>
            : s.subsystems
              .filter((sub) => !powerDeckIds.has(SUBSYSTEM_SLOT_IDS[sub.name] ?? ''))
              .map((sub) => {
              const slotId = SUBSYSTEM_SLOT_IDS[sub.name];
              const resolved = slotId ? slotById.get(slotId) : undefined;
              const stateText = sub.on === null ? '--' : sub.on ? 'ON' : 'OFF';
              // 有對應已發現 trigger action -> 狀態按鈕（LED = telemetry on）；
              // 無 -> 無框資訊列。不編造未發現的動作。
              if (resolved?.action) {
                const input = enableInput(resolved.action);
                const enabled = isControlButtonEnabled(input) && !actionBusy;
                return (
                  <ActionButton key={sub.name}
                    actionName={resolved.action.actionName}
                    label={sub.name}
                    isActive={sub.on}
                    className="subsystem-btn"
                    disabled={!enabled}
                    title={controlDisabledReason(input) || undefined}
                    onTrigger={(_name, confirmedHoldMs) => void triggerSlot(resolved.slot.id, confirmedHoldMs)}>
                    <span className="subsystem-state">{stateText}</span>
                  </ActionButton>
                );
              }
              return (
                <div className="value-row subsystem-row" key={sub.name}>
                  <span>{sub.name}</span>
                  <b style={{ color: sub.on ? 'var(--cyan)' : 'var(--muted)' }}>{stateText}</b>
                </div>
              );
            })}
        </div>
        <div className="value-row auec-row"><span className="label">aUEC</span>
          <b>{snap.walletAuec === null ? '--' : Math.round(snap.walletAuec).toLocaleString('en-US')}</b></div>
      </section>
    ),
  };
  return (
    <div className="grid-page">
      {editMode && (
        <GridEditBar orientation={orientation}
          hidden={shipItems.filter((i) => i.hidden).map((i) => ({
            id: i.id, label: shipLabels[i.id] ?? i.id,
            canRestore: restoreGridItem(
              shipItems, i.id, getGridSpec(orientation, 'ship'),
            ).ok,
          }))}
          onRestore={(id) => {
            const result = restoreGridItem(
              shipItems, id, getGridSpec(orientation, 'ship'),
            );
            if (result.ok) commitLayout('ship', result.items);
          }}
          onReset={() => onUpdateSettings?.({
            layoutProfiles: resetLayoutPages(
              profiles, orientation, ['ship', 'shipDeck'],
            ),
          })}
          onExit={() => onExitEdit?.()} />
      )}
      <GridCanvas className="grid-3 fit-page ship-fit"
        spec={getGridSpec(orientation, 'ship')} items={shipItems}
        editMode={editMode} labels={shipLabels}
        onChange={(items) => commitLayout('ship', items)}
        renderItem={(item) => panels[item.id]} />
    </div>
  );
}
