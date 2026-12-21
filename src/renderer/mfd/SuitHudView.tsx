import React, { useEffect, useRef, useState } from 'react';
import { Activity, Thermometer } from 'lucide-react';
import {
  AppState, EMPTY_ACTIONS_STATE, fmtNum, Thresholds,
} from '../../shared/types';
import {
  isControlButtonEnabled, isEmoteAction, isGameMenuBlocked,
} from '../../shared/actionsCatalog';
import { CircleDial, EnvArcGauge, ThermometerGauge } from './components';
import { ActionButton } from './ActionButton';
import { beatsPerSecond, ecgBpmColor, ecgColumnPeak, ecgValuePhysio } from '../../shared/ecg';
import {
  SpotlightPanel, inferFlightState, resolveFlightPhase, spotlightClass,
} from '../../shared/flightInference';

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
    let phase = 0;
    let last = performance.now();
    const WINDOW_SEC = 4;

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

      // faint medical grid
      ctx.strokeStyle = 'rgba(56, 232, 255, 0.06)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = 0; gx <= w; gx += 16) { ctx.moveTo(gx + 0.5, 0); ctx.lineTo(gx + 0.5, h); }
      for (let gy = 0; gy <= h; gy += 16) { ctx.moveTo(0, gy + 0.5); ctx.lineTo(w, gy + 0.5); }
      ctx.stroke();

      const mid = h * 0.62, amp = h * 0.52;
      const color = ecgBpmColor(bpmRef.current);
      const gapPx = Math.max(8, Math.round(w * 0.11)); // cursor 前方 erase gap

      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      for (let x = 0; x < w; x++) {
        if (Number.isNaN(bufMin[x])) continue;
        const ahead = (x - prevCol + w) % w;
        if (ahead > 0 && ahead <= gapPx) continue; // erase gap：不畫
        const behind = (prevCol - x + w) % w;
        const alpha = 0.28 + 0.72 * (1 - behind / w);
        ctx.strokeStyle = hexAlpha(color, alpha);
        ctx.beginPath();
        ctx.moveTo(x + 0.5, mid - bufMax[x] * amp);
        ctx.lineTo(x + 0.5, mid - bufMin[x] * amp + 0.5);
        ctx.stroke();
      }

      // bright leading dot
      const dotY = mid - lastDotVal * amp;
      ctx.save();
      ctx.shadowColor = color; ctx.shadowBlur = 10;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(prevCol + 0.5, dotY, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div ref={wrapRef} className="ecg-wrap" aria-hidden="true">
      <canvas ref={ref} className="heart-wave" />
    </div>
  );
}

export function SuitHudView({ state }: { state: AppState }) {
  const snap = state.snapshot;
  const c = snap.character;
  const e = snap.environment;
  const est = snap.estimates;
  const t = state.settings.thresholds;
  const bodyTemp = bodyTempState(c.bodyTempC, t);
  const hrCrit = c.heartRateBpm !== null && c.heartRateBpm >= 160;
  const radCrit = e.radiation !== null && e.radiation > t.radiationHigh;
  const phase = resolveFlightPhase(
    snap, inferFlightState(snap, false), t,
  );
  const suitPanels: SpotlightPanel[] = ['vitals', 'env'];
  const spot = (panel: SpotlightPanel) => spotlightClass(
    state.settings.flightSpotlight, phase, panel, suitPanels,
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
  const estimateSub = (minutes: number | null) => (
    minutes === null ? undefined : `${Math.floor(minutes)}m`
  );
  return (
    <div className="grid-2 fit-page suit-fit">
      <section className={`panel vitals-panel${spot('vitals')}`}>
        <h2><Activity size={15} /> SUIT VITALS</h2>
        <div className="ecg-row">
          <EcgCanvas bpm={c.heartRateBpm} />
          <div className="ecg-bpm">
            <span className="label">HEART RATE</span>
            <span className={`big-num${hrCrit ? ' crit-glow' : ''}`}
              style={hrCrit ? undefined : { color: ecgBpmColor(c.heartRateBpm) }}>
              {fmtNum(c.heartRateBpm)} <small>bpm</small>
            </span>
          </div>
        </div>
        <div className="vitals-main">
          <div className="vitals-dials">
            <CircleDial label="HP" value={c.healthPercent}
              warnBelow={50} critBelow={t.healthLowPercent} />
            <CircleDial label="O2" value={c.oxygenPercent}
              warnBelow={t.oxygenLowPercent} critBelow={t.oxygenCriticalPercent}
              subtext={estimateSub(est.oxygenMinutes)} />
            <CircleDial label="H2O" value={c.hydrationPercent}
              warnBelow={t.hydrationLowPercent} critBelow={10}
              subtext={estimateSub(est.hydrationMinutes)} />
            <CircleDial label="FOOD" value={c.nutritionPercent}
              warnBelow={t.nutritionLowPercent} critBelow={10}
              subtext={estimateSub(est.nutritionMinutes)} />
          </div>
          <ThermometerGauge label="BODY" value={c.bodyTempC} min={30} max={42}
            color={bodyTemp.color} className={bodyTemp.className} />
        </div>
        {emotes.length > 0 && (
          <div className="emote-section">
            <div className="label">EMOTES</div>
            <div className="emote-grid">
              {emotes.map((a) => {
                const enabled = isControlButtonEnabled({
                  actionsEnabled: state.settings.actionsEnabled === true,
                  source: snap.source,
                  gameMenuBlocked: isGameMenuBlocked({
                    gameState: snap.gameState, source: snap.source,
                  }),
                  action: a,
                }) && !emoteBusy;
                return (
                  <ActionButton key={a.actionName} actionName={a.actionName}
                    className="emote-btn" disabled={!enabled}
                    onTrigger={(name, confirmedHoldMs) => void triggerEmote(name, confirmedHoldMs)} />
                );
              })}
            </div>
          </div>
        )}
      </section>

      <section className={`panel env-panel${spot('env')}`}>
        <h2><Thermometer size={15} /> ENVIRONMENT</h2>
        <div className="env-cluster">
          <ThermometerGauge label="AMBIENT" value={e.ambientTempC} min={-50} max={60} />
          <div className="env-arcs">
            <EnvArcGauge label="GRAVITY" value={e.gravityG} unit="G"
              min={0} max={3} decimals={2} />
            <EnvArcGauge label="PRESSURE" value={e.pressureKpa} unit="kPa"
              min={0} max={120} />
            <EnvArcGauge label={e.radiationLabel ? `RAD ${e.radiationLabel}` : 'RAD'}
              value={e.radiation} unit="RAD"
              min={0} max={Math.max(1, t.radiationHigh * 2)} crit={radCrit} />
          </div>
          <div className={`breathable-lamp${e.breathableAtmosphere === null
            ? ' lamp-null' : e.breathableAtmosphere ? ' lamp-ok' : ' lamp-toxic'}`}
            role="status" aria-label={e.breathableAtmosphere === null
              ? 'Breathable unknown' : e.breathableAtmosphere ? 'O2 OK' : 'TOXIC'}>
            <span className="lamp-dot" aria-hidden="true" />
            {e.breathableAtmosphere === null ? '--'
              : e.breathableAtmosphere ? 'O2 OK' : 'TOXIC'}
          </div>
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
    </div>
  );
}
