import React, { useEffect, useRef, useState } from 'react';
import {
  Activity, Angry, Armchair, Beer, Crosshair, Dumbbell, Flag, Frown, Hand,
  HandHeart, Heart, Laugh, Meh, MessageCircle, MoonStar, Music, PartyPopper,
  Pencil, PersonStanding, Plus, Smile, Sparkles, Thermometer, ThumbsDown,
  ThumbsUp, Trash2, Utensils,
} from 'lucide-react';
import {
  AppSettings, AppState, EMPTY_ACTIONS_STATE, fmtNum, Thresholds,
} from '../../shared/types';
import {
  GridItemLayout, LayoutPageId, OrientationKey, getGridSpec,
  resolvePageLayout, withLayoutPage,
} from '../../shared/gridLayout';
import { GridCanvas } from './GridCanvas';
import {
  formatEmoteLabel, isControlButtonEnabled, isEmoteAction, isGameMenuBlocked,
} from '../../shared/actionsCatalog';
import type { TriggerableActionInfo } from '../../shared/types/actions';
import { CircleDial, EnvArcGauge, ThermometerGauge } from './components';
import { t, uiLangFromState } from '../../shared/i18n';
import {
  beatsPerSecond, ecgBpmColor, ecgColumnPeak, ecgValuePhysio, shouldRunEcgSweep,
} from '../../shared/ecg';
import {
  SpotlightPanel, inferFlightState, resolveFlightPhase, spotlightClass,
} from '../../shared/flightInference';

/** Compact aUEC (TASK-010L): toward-zero 2-decimal truncation. */
export function formatCompactAuec(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '--';
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) {
    return `${(Math.trunc((value / 1e9) * 100) / 100).toFixed(2)}B`;
  }
  if (abs >= 1_000_000) {
    return `${(Math.trunc((value / 1e6) * 100) / 100).toFixed(2)}M`;
  }
  if (abs >= 1_000) {
    return `${(Math.trunc((value / 1e3) * 100) / 100).toFixed(2)}K`;
  }
  return String(Math.trunc(value));
}

export function bodyTempState(
  tempC: number | null,
  t: Pick<Thresholds, 'bodyTempCriticalLowC' | 'bodyTempLowC' | 'bodyTempHighC' | 'bodyTempCriticalHighC'>,
): { color?: string; className?: string } {
  if (tempC === null || tempC <= 0) return {};
  if (tempC <= t.bodyTempCriticalLowC) return { className: 'crit-cold-glow' };
  if (tempC <= t.bodyTempLowC) return { color: 'var(--cold)' };
  if (tempC >= t.bodyTempCriticalHighC) return { className: 'crit-glow' };
  if (tempC >= t.bodyTempHighC) return { color: 'var(--warn)' };
  return {};
}

/** hex 顏色 + alpha → rgba 字串（ECG phosphor 衰減用）。 */
function hexAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/**
 * 醫院病人監視器 ECG：左→右持久緩衝 phosphor sweep（~4 秒一圈）、亮 leading dot、
 * cursor 前方 11% dark erase gap、後方 phosphor decay、faint medical grid。
 * 已畫出的欄位凍結在緩衝區，BPM 變動時舊波絕不滑動或縮放，只由掃描頭逐欄覆寫新心率。
 */
function EcgCanvas({ bpm }: { bpm: number | null }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLCanvasElement>(null);
  const bpmRef = useRef(bpm);
  bpmRef.current = bpm;
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = ref.current;
    if (!wrap || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let running = false;
    let phase = 0;
    let last = performance.now();
    let lastReducedDraw = -Infinity;
    const WINDOW_SEC = 4;
    const motionQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
    let reducedMotion = motionQuery?.matches ?? false;
    const onMotionChange = (e: MediaQueryListEvent) => {
      reducedMotion = e.matches;
      lastReducedDraw = -Infinity;
    };
    motionQuery?.addEventListener?.('change', onMotionChange);

    let bufW = 0;
    let bufMin = new Float32Array(0);
    let bufMax = new Float32Array(0);
    let sweepFloat = 0;
    let prevCol = 0;
    let lastDotVal = 0;

    const resetBuffer = (w: number) => {
      bufW = w;
      bufMin = new Float32Array(w).fill(Number.NaN);
      bufMax = new Float32Array(w).fill(Number.NaN);
      sweepFloat = 0;
      prevCol = 0;
      lastDotVal = 0;
    };

    const draw = (now: number) => {
      if (reducedMotion && now - lastReducedDraw < 1000) {
        if (!shouldRunEcgSweep(document.hidden)) {
          running = false;
          return;
        }
        raf = requestAnimationFrame((t) => draw(t));
        return;
      }
      if (reducedMotion) lastReducedDraw = now;
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      const w = Math.max(1, Math.round(wrap.clientWidth));
      const h = Math.max(1, Math.round(wrap.clientHeight));
      const dpr = window.devicePixelRatio || 1;
      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      if (bufW !== w) resetBuffer(w);

      // TASK-016: bps === 0 (bpm null/0/out of range) still sweeps:
      // advancing columns write flatline 0, buffer is never reset on
      // bpm transitions, so beats and flatline blend column by column.
      const bps = beatsPerSecond(bpmRef.current);
      const nextSweep = sweepFloat + (dt / WINDOW_SEC) * w;
      const colsCrossed = Math.min(w, Math.floor(nextSweep) - Math.floor(sweepFloat));
      const phaseSpan = bps > 0 ? (WINDOW_SEC * bps) / w : 0;

      if (colsCrossed > 0) {
        const startPhase = phase;
        const totalPhaseDelta = bps * dt;
        for (let i = 1; i <= colsCrossed; i++) {
          const col = (prevCol + i) % w;
          const frac = i / colsCrossed;
          const colPhase = startPhase + totalPhaseDelta * frac;
          if (bps > 0) {
            const peak = ecgColumnPeak(colPhase, phaseSpan, bps);
            bufMin[col] = peak.min;
            bufMax[col] = peak.max;
            lastDotVal = ecgValuePhysio(colPhase, bps);
          } else {
            bufMin[col] = 0;
            bufMax[col] = 0;
            lastDotVal = 0;
          }
        }
        prevCol = (prevCol + colsCrossed) % w;
      }
      phase += bps * dt;
      sweepFloat = nextSweep % w;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const cs = getComputedStyle(canvas);
      const gridColor = cs.getPropertyValue('--ecg-grid').trim() || 'rgba(255, 255, 255, 0.06)';
      const nominalColor = cs.getPropertyValue('--ecg-nominal').trim() || ecgBpmColor(bpmRef.current);
      const warnColor = cs.getPropertyValue('--warn').trim() || '#f5a524';
      const critColor = cs.getPropertyValue('--crit').trim() || '#e5484d';
      const dotCoreColor = cs.getPropertyValue('--ecg-dot').trim() || '#ffffff';

      // faint medical grid
      ctx.strokeStyle = gridColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = 0; gx <= w; gx += 16) { ctx.moveTo(gx + 0.5, 0); ctx.lineTo(gx + 0.5, h); }
      for (let gy = 0; gy <= h; gy += 16) { ctx.moveTo(0, gy + 0.5); ctx.lineTo(w, gy + 0.5); }
      ctx.stroke();

      const mid = h * 0.62, amp = h * 0.52;
      const bpmNow = bpmRef.current;
      const color = bpmNow !== null && bpmNow >= 160
        ? critColor
        : bpmNow !== null && bpmNow >= 90
          ? warnColor
          : nominalColor;
      const gapPx = Math.max(8, Math.round(w * 0.11)); // cursor 前方 erase gap

      const trailLen = Math.max(1, w - gapPx);
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      for (let x = 0; x < w; x++) {
        if (Number.isNaN(bufMin[x])) continue;
        const ahead = (x - prevCol + w) % w;
        if (ahead > 0 && ahead <= gapPx) continue; // erase gap：不畫
        const behind = (prevCol - x + w) % w;
        const age = Math.min(1, behind / trailLen);
        const alpha = Math.pow(1 - age, 1.8);
        if (alpha <= 0.01) continue;
        ctx.strokeStyle = color.startsWith('#') && color.length === 7 ? hexAlpha(color, alpha) : color;
        ctx.beginPath();
        ctx.moveTo(x + 0.5, mid - bufMax[x] * amp);
        ctx.lineTo(x + 0.5, mid - bufMin[x] * amp + 0.5);
        ctx.stroke();
      }

      // bright leading dot
      const dotY = mid - lastDotVal * amp;
      ctx.save();
      ctx.shadowColor = color; ctx.shadowBlur = 8;
      ctx.fillStyle = dotCoreColor;
      ctx.beginPath();
      ctx.arc(prevCol + 0.5, dotY, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      // TASK-016: pause only while the document is hidden (e.g.
      // minimized to tray); a null/0 bpm keeps sweeping the flatline.
      if (!shouldRunEcgSweep(document.hidden)) {
        running = false;
        return;
      }
      raf = requestAnimationFrame((t) => draw(t));
    };

    const syncLoop = () => {
      if (shouldRunEcgSweep(document.hidden)) {
        if (!running) {
          running = true;
          // Reset the clock on resume so the hidden interval does
          // not become one large dt jump.
          last = performance.now();
          raf = requestAnimationFrame((t) => draw(t));
        }
      } else if (running) {
        cancelAnimationFrame(raf);
        running = false;
      }
    };
    document.addEventListener('visibilitychange', syncLoop);
    syncLoop();
    return () => {
      document.removeEventListener('visibilitychange', syncLoop);
      motionQuery?.removeEventListener?.('change', onMotionChange);
      cancelAnimationFrame(raf);
      running = false;
    };
  }, []);
  return (
    <div ref={wrapRef} className="ecg-wrap" aria-hidden="true">
      <canvas ref={ref} className="heart-wave" />
    </div>
  );
}

/** Emote 標籤 -> 圖示鍵（純函式，單元測試用）。 */
export function emoteIconKey(label: string): string {
  const n = (label ?? '').trim().toLowerCase();
  if (/salute/.test(n)) return 'salute';
  if (/wave|hello|greet/.test(n)) return 'wave';
  if (/dance/.test(n)) return 'dance';
  if (/cheer|celebrat/.test(n)) return 'cheer';
  if (/clap|applaud/.test(n)) return 'clap';
  if (/point/.test(n)) return 'point';
  if (/sit|seat/.test(n)) return 'sit';
  if (/laugh|lol/.test(n)) return 'laugh';
  if (/agree|yes|nod|approve|good/.test(n)) return 'agree';
  if (/disagree|no\b|shake|refuse/.test(n)) return 'disagree';
  if (/angry|mad|rage/.test(n)) return 'angry';
  if (/sleep|tired|yawn/.test(n)) return 'sleep';
  if (/bow/.test(n)) return 'bow';
  if (/cry|sad|sob/.test(n)) return 'sad';
  if (/heart|love|kiss/.test(n)) return 'heart';
  if (/drink|beer|toast/.test(n)) return 'drink';
  if (/eat|food/.test(n)) return 'eat';
  if (/flex|muscle|strong/.test(n)) return 'flex';
  if (/pray|thank|please/.test(n)) return 'pray';
  if (/shrug|dunno|confus/.test(n)) return 'shrug';
  if (/think|talk|chat/.test(n)) return 'talk';
  return 'smile';
}

const EMOTE_ICONS: Record<string, typeof Smile> = {
  salute: Flag, wave: Hand, dance: Music, cheer: PartyPopper,
  clap: Sparkles, point: Crosshair, sit: Armchair, laugh: Laugh,
  agree: ThumbsUp, disagree: ThumbsDown, angry: Angry, sleep: MoonStar,
  bow: PersonStanding, sad: Frown, heart: Heart, drink: Beer,
  eat: Utensils, flex: Dumbbell, pray: HandHeart, shrug: Meh,
  talk: MessageCircle, smile: Smile,
};

function EmoteIcon({ label, size = 18 }: { label: string; size?: number }) {
  const Icon = EMOTE_ICONS[emoteIconKey(label)] ?? Smile;
  return <Icon size={size} aria-hidden="true" />;
}

/**
 * 槽位值解析到已發現 emote：actionName 精確比對，或標籤比對
 * （預設槽 'Salute' 對應 emote_salute / v_emote_salute 等）。
 */
export function resolveEmoteSlot(
  slotValue: string | null,
  emotes: TriggerableActionInfo[],
): TriggerableActionInfo | null {
  if (!slotValue) return null;
  return emotes.find((a) => a.actionName === slotValue)
    ?? emotes.find(
      (a) => formatEmoteLabel(a.actionName).toLowerCase() === slotValue.toLowerCase(),
    )
    ?? null;
}

/**
 * Emote popup candidates: exclude any emote already assigned to one of
 * the 12 slot cards, matched by resolved actionName or by
 * case-insensitive emote label.
 */
export function availablePopupEmotes(
  emotes: TriggerableActionInfo[],
  emoteSlots: (string | null)[],
): TriggerableActionInfo[] {
  const slots = emoteSlots.slice(0, 12);
  const assignedNames = new Set<string>();
  const assignedLabels = new Set<string>();
  for (const slotValue of slots) {
    if (!slotValue) continue;
    const resolved = resolveEmoteSlot(slotValue, emotes);
    if (resolved) assignedNames.add(resolved.actionName);
    assignedLabels.add(formatEmoteLabel(slotValue).toLowerCase());
  }
  return emotes.filter((a) => !assignedNames.has(a.actionName)
    && !assignedLabels.has(formatEmoteLabel(a.actionName).toLowerCase()));
}

export interface SuitHudViewProps {
  state: AppState;
  editMode?: boolean;
  orientation?: OrientationKey;
  onUpdateSettings?: (partial: Partial<AppSettings>) => void;
  onExitEdit?: () => void;
}

export function SuitHudView({
  state, editMode = false, orientation = 'portrait', onUpdateSettings,
}: SuitHudViewProps) {
  const lang = uiLangFromState(state);
  const snap = state.snapshot;
  const c = snap.character;
  const e = snap.environment;
  const est = snap.estimates;
  const thr = state.settings.thresholds;
  const bodyTemp = bodyTempState(c.bodyTempC, thr);
  const hrCrit = c.heartRateBpm !== null && c.heartRateBpm >= 160;
  const radCrit = e.radiation !== null && e.radiation > thr.radiationHigh;
  const phase = resolveFlightPhase(
    snap, inferFlightState(snap, false), thr,
  );
  const suitPanels: SpotlightPanel[] = ['vitals', 'env'];
  const spot = (panel: SpotlightPanel) => (
    spotlightClass(state.settings.flightSpotlight, phase, panel, suitPanels) === ' panel-spotlight-active'
      ? ' panel-spotlight-active' : ''
  );
  const actionsState = state.actionsState ?? EMPTY_ACTIONS_STATE;
  const emotes = actionsState.actions.filter((a) => isEmoteAction(a));
  const [emoteBusy, setEmoteBusy] = useState(false);
  const triggerEmote = async (actionName: string, confirmedHoldMs?: number) => {
    if (emoteBusy) return;
    setEmoteBusy(true);
    try {
      await window.mfdApi?.triggerAction({
        actionName,
        ...(confirmedHoldMs !== undefined ? { confirmedHoldMs } : {}),
      });
    } finally {
      setEmoteBusy(false);
    }
  };
  const emoteSlots: (string | null)[] = Array.isArray(state.settings.emoteSlots)
    ? state.settings.emoteSlots : [];
  const [popupSlot, setPopupSlot] = useState<number | null>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (popupSlot === null) return;
    const prevFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement : null;
    popupRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPopupSlot(null);
        return;
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const items = Array.from(
        popupRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
      );
      if (items.length === 0) return;
      e.preventDefault();
      const idx = items.indexOf(document.activeElement as HTMLElement);
      const next = e.key === 'ArrowDown'
        ? (idx + 1) % items.length
        : (idx <= 0 ? items.length - 1 : idx - 1);
      items[next]?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('.emote-popup, .emote-slot-cell')) setPopupSlot(null);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
      prevFocused?.focus();
    };
  }, [popupSlot]);
  const popupEmotes = availablePopupEmotes(emotes, emoteSlots);
  const assignEmoteSlot = (slotIndex: number, value: string | null) => {
    const next = Array.from({ length: 12 }, (_, i) => emoteSlots[i] ?? null);
    next[slotIndex] = value;
    void window.mfdApi?.updateSettings({ emoteSlots: next });
    setPopupSlot(null);
  };
  const estimateSub = (minutes: number | null) => (
    minutes === null ? undefined : `${Math.floor(minutes)}m`
  );

  // TASK-010J grid-snapping layout (outer panels + inner 12-slot emotes).
  const profiles = state.settings.layoutProfiles;
  const suitItems = resolvePageLayout(profiles, orientation, 'suit');
  const emoteItems = resolvePageLayout(profiles, orientation, 'suitEmotes');
  const commitLayout = (page: LayoutPageId, items: GridItemLayout[]) => {
    onUpdateSettings?.({
      layoutProfiles: withLayoutPage(profiles, orientation, page, items),
    });
  };
  const suitLabels: Record<string, string> = {
    vitals: t(lang, 'suit.panelVitals'), env: t(lang, 'suit.panelEnv'),
  };
  const emoteLabels: Record<string, string> = Object.fromEntries(
    Array.from({ length: 12 }, (_, i) => {
      const slotValue = emoteSlots[i] ?? null;
      const action = resolveEmoteSlot(slotValue, emotes);
      const label = action
        ? formatEmoteLabel(action.actionName)
        : slotValue ? formatEmoteLabel(slotValue) : t(lang, 'suit.slot', { n: i + 1 });
      return [`slot-${i}`, label];
    }),
  );
  const emoteNode = (i: number): React.ReactNode => {
    const slotValue = emoteSlots[i] ?? null;
    const action = resolveEmoteSlot(slotValue, emotes);
    const label = action
      ? formatEmoteLabel(action.actionName)
      : slotValue ? formatEmoteLabel(slotValue) : null;
    const enabled = action !== null && isControlButtonEnabled({
      actionsEnabled: state.settings.actionsEnabled === true,
      source: snap.source,
      gameMenuBlocked: isGameMenuBlocked({
        gameState: snap.gameState, source: snap.source,
      }),
      action,
    }) && !emoteBusy;
    return (
      <div className="emote-slot-cell">
        <button type="button"
          className={`emote-slot-card${label ? '' : ' emote-slot-empty'}`
            + `${slotValue && !action ? ' emote-slot-unresolved' : ''}`
            + `${action !== null && !enabled ? ' emote-slot-disabled' : ''}`}
          aria-disabled={action !== null && !enabled}
          title={label ?? t(lang, 'suit.assignEmote')}
          aria-label={label ?? t(lang, 'suit.emptySlot', { n: i + 1 })}
          onClick={() => {
            if (action) {
              setPopupSlot(null);
              if (enabled) void triggerEmote(action.actionName);
            } else {
              setPopupSlot(popupSlot === i ? null : i);
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setPopupSlot(i);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
              e.preventDefault();
              setPopupSlot(i);
            }
          }}>
          {label ? <EmoteIcon label={label} /> : <Plus size={18} aria-hidden="true" />}
          <span className="emote-slot-label">{label ?? '--'}</span>
        </button>
        {label && !editMode && (
          <button type="button" className="emote-slot-edit-btn"
            aria-label={t(lang, 'suit.editEmoteSlot', { n: i + 1 })}
            title={t(lang, 'suit.editEmoteSlot', { n: i + 1 })}
            aria-haspopup="menu" aria-expanded={popupSlot === i}
            onClick={() => setPopupSlot(popupSlot === i ? null : i)}>
            <Pencil size={11} aria-hidden="true" />
          </button>
        )}
      </div>
    );
  };
  const panels: Record<string, React.ReactNode> = {
    vitals: (
      <section className={`panel vitals-panel${spot('vitals')}`}>
        <h2 className="vitals-header">
          <span><Activity size={15} /> SUIT VITALS</span>
        </h2>
        <div className="ecg-row">
          <EcgCanvas bpm={c.heartRateBpm} />
          <div className="ecg-bpm">
            <span className="label">HEART RATE</span>
            <span className={`big-num${hrCrit ? ' crit-glow' : c.heartRateBpm !== null && c.heartRateBpm >= 90 ? ' ecg-bpm-warn' : ' ecg-bpm-nominal'}`}>
              {fmtNum(c.heartRateBpm)} <small>bpm</small>
            </span>
          </div>
        </div>
        <div className="vitals-main">
          <div className="vitals-dials">
            <CircleDial label="HP" value={c.healthPercent}
              warnBelow={50} critBelow={thr.healthLowPercent} />
            <CircleDial label="O2" value={c.oxygenPercent}
              warnBelow={thr.oxygenLowPercent} critBelow={thr.oxygenCriticalPercent}
              subtext={estimateSub(est.oxygenMinutes)} />
            <CircleDial label="H2O" value={c.hydrationPercent}
              warnBelow={thr.hydrationLowPercent} critBelow={10}
              subtext={estimateSub(est.hydrationMinutes)} />
            <CircleDial label="FOOD" value={c.nutritionPercent}
              warnBelow={thr.nutritionLowPercent} critBelow={10}
              subtext={estimateSub(est.nutritionMinutes)} />
          </div>
          <ThermometerGauge label="BODY" value={c.bodyTempC} min={30} max={42}
            color={bodyTemp.color} className={bodyTemp.className} />
        </div>
        {(emotes.length > 0 || editMode
          || (snap.source === 'grpc' && actionsState.available)) && (
          <div className="emote-section">
            <div className="label">EMOTES</div>
            <GridCanvas compact className="emote-grid" ariaLabel="Emote slots" lang={lang}
              spec={getGridSpec(orientation, 'suitEmotes')} items={emoteItems}
              editMode={editMode} labels={emoteLabels}
              onChange={(items) => commitLayout('suitEmotes', items)}
              renderItem={(item) => emoteNode(Number(item.id.replace('slot-', '')))} />
            {popupSlot !== null && (
              <div ref={popupRef} className="emote-popup" role="menu"
                aria-label={t(lang, 'suit.emoteMenu', { n: popupSlot + 1 })}>
                {popupEmotes.map((a) => {
                  const label = formatEmoteLabel(a.actionName);
                  const enabled = isControlButtonEnabled({
                    actionsEnabled: state.settings.actionsEnabled === true,
                    source: snap.source,
                    gameMenuBlocked: isGameMenuBlocked({
                      gameState: snap.gameState, source: snap.source,
                    }),
                    action: a,
                  }) && !emoteBusy;
                  return (
                    <button key={a.actionName} type="button" role="menuitem"
                      className="emote-popup-item"
                      title={t(lang, 'suit.emoteItemTitle', { label })}
                      onClick={() => assignEmoteSlot(popupSlot, a.actionName)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        if (enabled) void triggerEmote(a.actionName);
                      }}>
                      <EmoteIcon label={label} size={15} />
                      <span>{label}</span>
                    </button>
                  );
                })}
                {popupEmotes.length === 0 && (
                  <div className="emote-popup-empty">--</div>
                )}
                {(emoteSlots[popupSlot] ?? null) !== null && (
                  <button type="button" role="menuitem"
                    className="emote-popup-item emote-popup-clear"
                    onClick={() => assignEmoteSlot(popupSlot, null)}>
                    <Trash2 size={15} aria-hidden="true" />
                    <span>{t(lang, 'suit.clearSlot')}</span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </section>
    ),
    env: (
      <section className={`panel env-panel${spot('env')}`}>
        <h2><Thermometer size={15} /> ENVIRONMENT</h2>
        <div className="env-cluster">
          <div className={`breathable-lamp${e.breathableAtmosphere === null
            ? ' lamp-null' : e.breathableAtmosphere ? ' lamp-ok' : ' lamp-toxic'}`}
            role="status" aria-label={e.breathableAtmosphere === null
              ? 'Breathable unknown' : e.breathableAtmosphere ? 'O2 OK' : 'TOXIC'}>
            <span className="lamp-dot" aria-hidden="true" />
            {e.breathableAtmosphere === null ? '--'
              : e.breathableAtmosphere ? 'O2 OK' : 'TOXIC'}
          </div>
          <div className="env-arcs">
            <EnvArcGauge label="GRAVITY" value={e.gravityG} unit="G"
              min={0} max={3} decimals={2} />
            <EnvArcGauge label="PRESSURE" value={e.pressureKpa} unit="kPa"
              min={0} max={120} />
            <EnvArcGauge label={e.radiationLabel ? `RAD ${e.radiationLabel}` : 'RAD'}
              value={e.radiation} unit="RAD"
              min={0} max={Math.max(1, thr.radiationHigh * 2)} crit={radCrit} />
          </div>
          <ThermometerGauge label="AMBIENT" value={e.ambientTempC} min={-50} max={60} />
        </div>
        <div className="suit-status-strip">
          <span className={c.locomotion === 'eva' ? 'flag-badge flag-on' : c.locomotion ? 'flag-badge' : 'flag-badge flag-null'}>
            {c.locomotion === 'on_foot' ? 'ON FOOT' : c.locomotion === 'eva' ? 'EVA' : c.locomotion === 'seated' ? 'SEATED' : '--'}
          </span>
          <span className="flag-badge">
            BDL{' '}
            <b className={c.intoxicationLevel !== null && c.intoxicationLevel >= 80 ? 'crit-glow' : undefined}
              style={c.intoxicationLevel !== null && c.intoxicationLevel >= 40 && c.intoxicationLevel < 80
                ? { color: 'var(--warn)' } : undefined}>
              {c.intoxicationLevel === null ? '--' : `${Math.round(c.intoxicationLevel)}%`}
            </b>
          </span>
        </div>
      </section>
    ),
  };
  return (
    <div className="grid-page">
      <GridCanvas className="grid-2 fit-page suit-fit" lang={lang}
        spec={getGridSpec(orientation, 'suit')} items={suitItems}
        editMode={editMode} labels={suitLabels}
        onChange={(items) => commitLayout('suit', items)}
        renderItem={(item) => panels[item.id]} />
    </div>
  );
}
