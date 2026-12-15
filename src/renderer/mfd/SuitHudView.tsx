import React, { useEffect, useRef } from 'react';
import { Activity, Thermometer } from 'lucide-react';
import { AppState, fmtNum, Thresholds } from '../../shared/types';
import { VitalBar } from './components';
import { beatsPerSecond, ecgBpmColor, ecgColumnPeak, ecgValue } from '../../shared/ecg';

export function bodyTempState(
  tempC: number | null,
  t: Pick<Thresholds, 'bodyTempCriticalLowC' | 'bodyTempLowC' | 'bodyTempHighC' | 'bodyTempCriticalHighC'>,
): { color?: string; className?: string } {
  if (tempC === null || tempC <= 0) return {};
  if (tempC <= t.bodyTempCriticalLowC) return { className: 'crit-cold-glow' };
  if (tempC <= t.bodyTempLowC) return { color: 'var(--cold)' };
  if (tempC >= t.bodyTempCriticalHighC) return { className: 'crit-glow' };
  if (tempC >= t.bodyTempHighC) return { color: 'var(--amber)' };
  return {};
}

/** hex 顏色 + alpha → rgba 字串（ECG phosphor 衰減用）。 */
function hexAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/**
 * 醫院病人監視器 ECG：左→右 phosphor sweep（~4 秒一圈）、亮 leading dot、
 * cursor 前方 11% dark erase gap、後方 phosphor decay、faint medical grid。
 * 每像素欄 peak-preserving oversample，高 BPM R 波不縮水。
 */
function EcgCanvas({ bpm }: { bpm: number | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const bpmRef = useRef(bpm);
  bpmRef.current = bpm;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let raf = 0; let phase = 0; let last = performance.now();
    const WINDOW_SEC = 4;
    const draw = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      const bps = beatsPerSecond(bpmRef.current);
      phase += bps * dt;
      const w = Math.floor(canvas.clientWidth), h = canvas.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      }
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
      const sweepX = ((now / (WINDOW_SEC * 1000)) % 1) * w;
      const gapPx = w * 0.11; // cursor 前方 erase gap
      const phaseSpan = bps > 0 ? (WINDOW_SEC * bps) / Math.max(1, w) : 0;
      ctx.lineWidth = 2; ctx.lineCap = 'round';
      for (let x = 0; x < w; x++) {
        const ahead = (x - sweepX + w) % w;
        if (ahead < gapPx) continue; // erase gap：不畫
        const behind = (sweepX - x + w) % w;
        const ageSec = (behind / w) * WINDOW_SEC;
        const alpha = 0.28 + 0.72 * (1 - ageSec / WINDOW_SEC);
        const peak = bps > 0
          ? ecgColumnPeak(phase - ageSec * bps, phaseSpan)
          : { min: 0, max: 0 };
        ctx.strokeStyle = hexAlpha(color, alpha);
        ctx.beginPath();
        ctx.moveTo(x + 0.5, mid - peak.max * amp);
        ctx.lineTo(x + 0.5, mid - peak.min * amp + 0.5);
        ctx.stroke();
      }
      // bright leading dot
      const dotY = mid - (bps > 0 ? ecgValue(phase) : 0) * amp;
      ctx.save();
      ctx.shadowColor = color; ctx.shadowBlur = 10;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(sweepX, dotY, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} className="heart-wave" aria-hidden="true" />;
}

export function SuitHudView({ state }: { state: AppState }) {
  const c = state.snapshot.character;
  const e = state.snapshot.environment;
  const est = state.snapshot.estimates;
  const t = state.settings.thresholds;
  const bodyTemp = bodyTempState(c.bodyTempC, t);
  const hrCrit = c.heartRateBpm !== null && c.heartRateBpm >= 160;
  const radCrit = e.radiation !== null && e.radiation > t.radiationHigh;
  return (
    <div className="grid-2 fit-page suit-fit">
      <section className="panel vitals-panel">
        <h2><Activity size={15} /> 太空衣生理 SUIT VITALS</h2>
        <div className="ecg-row">
          <EcgCanvas bpm={c.heartRateBpm} />
          <div className="ecg-bpm">
            <span className="label">心率 HEART RATE</span>
            <span className={`big-num${hrCrit ? ' crit-glow' : ''}`}
              style={hrCrit ? undefined : { color: ecgBpmColor(c.heartRateBpm) }}>
              {fmtNum(c.heartRateBpm)} <small>bpm</small>
            </span>
          </div>
        </div>
        <VitalBar label="血量 HEALTH" value={c.healthPercent} warnBelow={50} critBelow={t.healthLowPercent} />
        <VitalBar label="氧氣 OXYGEN" value={c.oxygenPercent} estimateMinutes={est.oxygenMinutes} warnBelow={t.oxygenLowPercent} critBelow={t.oxygenCriticalPercent} />
        <VitalBar label="水分 HYDRATION" value={c.hydrationPercent} estimateMinutes={est.hydrationMinutes} warnBelow={t.hydrationLowPercent} critBelow={10} />
        <VitalBar label="食物 NUTRITION" value={c.nutritionPercent} estimateMinutes={est.nutritionMinutes} warnBelow={t.nutritionLowPercent} critBelow={10} />
        <div className="value-row"><span className="label">體溫 BODY TEMP</span>
          <b className={bodyTemp.className} style={bodyTemp.color ? { color: bodyTemp.color } : undefined}>
            {c.bodyTempC === null ? '--' : `${c.bodyTempC.toFixed(1)} °C`}
          </b></div>
        <p className="note">剩餘時間以滑動視窗線性回歸估算消耗速率；補給回升或無消耗時顯示 --，不做假精確預測。</p>
      </section>

      <section className="panel env-panel">
        <h2><Thermometer size={15} /> 環境感測 ENVIRONMENT</h2>
        <div className="value-row"><span className="label">重力 GRAVITY</span>
          <b>{e.gravityG === null ? '--' : `${e.gravityG.toFixed(2)} G`}</b></div>
        <div className="value-row"><span className="label">大氣壓 PRESSURE</span>
          <b>{e.pressureKpa === null ? '--' : `${e.pressureKpa.toFixed(0)} kPa`}</b></div>
        <div className="value-row"><span className="label">環境溫度 AMBIENT TEMP</span>
          <b>
            {e.ambientTempC === null ? '--' : `${e.ambientTempC.toFixed(0)} °C`}
          </b></div>
        <div className="value-row"><span className="label">輻射 RADIATION</span>
          <b className={radCrit ? 'crit-glow' : undefined}>
            {e.radiation === null ? '--' : e.radiation.toFixed(0)}{e.radiationLabel ? ` (${e.radiationLabel})` : ''}
          </b></div>
        <div className="suit-status-strip">
          <span className={c.locomotion === 'eva' ? 'flag-badge flag-on' : c.locomotion ? 'flag-badge' : 'flag-badge flag-null'}>
            {c.locomotion === 'on_foot' ? 'ON FOOT' : c.locomotion === 'eva' ? 'EVA' : c.locomotion === 'seated' ? 'SEATED' : '--'}
          </span>
          <span className={e.breathableAtmosphere === null ? 'flag-badge flag-null'
            : e.breathableAtmosphere ? 'flag-badge flag-ok' : 'flag-badge flag-warn'}>
            {e.breathableAtmosphere === null ? '--' : e.breathableAtmosphere ? 'BREATHABLE' : 'NON-BREATHABLE'}
          </span>
          <span className="flag-badge">
            BDL{' '}
            <b className={c.intoxicationLevel !== null && c.intoxicationLevel >= 80 ? 'crit-glow' : undefined}
              style={c.intoxicationLevel !== null && c.intoxicationLevel >= 40 && c.intoxicationLevel < 80
                ? { color: 'var(--amber)' } : undefined}>
              {c.intoxicationLevel === null ? '--' : `${Math.round(c.intoxicationLevel)}%`}
            </b>
          </span>
        </div>
        <p className="note">缺欄位顯示 -- / N/A。輻射單位依 Telemetry 來源而定，未確認前僅顯示數值與來源標籤。</p>
      </section>
    </div>
  );
}
