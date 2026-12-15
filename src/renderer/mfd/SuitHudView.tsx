import React, { useEffect, useRef } from 'react';
import { Activity, Thermometer } from 'lucide-react';
import { AppState, fmtNum, Thresholds } from '../../shared/types';
import { VitalBar } from './components';
import { beatsPerSecond, ecgValue } from '../../shared/ecg';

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

/** ECG 掃描：canvas 捲動波形，相位依 bpm 推進（60bpm=1拍/秒），無資料平線。 */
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
      const w = canvas.clientWidth, h = canvas.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const mid = h * 0.62, amp = h * 0.52;
      const steps = Math.max(60, Math.floor(w / 2));
      for (let i = 0; i < steps; i++) {
        const t0 = i / steps, t1 = (i + 1) / steps;
        const age0 = (1 - t0) * WINDOW_SEC, age1 = (1 - t1) * WINDOW_SEC;
        const v0 = bps > 0 ? ecgValue(phase - age0 * bps) : 0;
        const v1 = bps > 0 ? ecgValue(phase - age1 * bps) : 0;
        ctx.beginPath();
        ctx.strokeStyle = `rgba(56,232,255,${0.12 + 0.88 * t1})`;
        ctx.lineWidth = 2; ctx.lineJoin = 'round';
        ctx.moveTo(t0 * w, mid - v0 * amp);
        ctx.lineTo(t1 * w, mid - v1 * amp);
        ctx.stroke();
      }
      if (bps > 0) { // 掃描頭光點
        ctx.beginPath();
        ctx.fillStyle = '#EBF7FF';
        ctx.arc(w - 2, mid - ecgValue(phase) * amp, 3, 0, Math.PI * 2);
        ctx.fill();
      }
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
  const hrWarn = c.heartRateBpm !== null && c.heartRateBpm >= 90 && !hrCrit;
  const radCrit = e.radiation !== null && e.radiation > t.radiationHigh;
  return (
    <div className="grid-2 fit-page suit-fit">
      <section className="panel vitals-panel">
        <h2><Activity size={15} /> 太空衣生理 SUIT VITALS</h2>
        <div className="value-row heart-row"><span className="label">心率 HEART RATE</span>
          <span className={`big-num${hrCrit ? ' crit-glow' : ''}`} style={hrWarn ? { color: 'var(--amber)' } : undefined}>
            {fmtNum(c.heartRateBpm)} <small>bpm</small>
          </span></div>
        <EcgCanvas bpm={c.heartRateBpm} />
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
        <div className="value-row"><span className="label">所在狀態</span>
          <b>{state.snapshot.inShip === null ? '--' : state.snapshot.inShip ? '在船上' : '徒步'}</b></div>
        <p className="note">缺欄位顯示 -- / N/A。輻射單位依 Telemetry 來源而定，未確認前僅顯示數值與來源標籤。</p>
      </section>
    </div>
  );
}
