import React from 'react';
import { fmtNum } from '../../shared/types';

export function Bar({ value, warnBelow = 25, critBelow = 10 }: { value: number | null; warnBelow?: number; critBelow?: number }) {
  const pct = value === null ? 0 : Math.max(0, Math.min(100, value));
  const cls = value !== null && value < critBelow ? 'bar crit' : value !== null && value < warnBelow ? 'bar warn' : 'bar';
  return <div className={cls}><div style={{ width: `${pct}%` }} /></div>;
}

export function VitalBar({ label, value, unit = '%', estimateMinutes, warnBelow = 25, critBelow = 10 }: {
  label: string; value: number | null; unit?: string; estimateMinutes?: number | null;
  warnBelow?: number; critBelow?: number;
}) {
  const isCrit = value !== null && value < critBelow;
  return (
    <div>
      <div className="value-row">
        <span className="label">{label}</span>
        <span>
          <b className={isCrit ? 'crit-glow' : undefined}>{fmtNum(value)}</b> {unit}
          {estimateMinutes !== undefined && (
            <span style={{ color: 'var(--muted)', marginLeft: 10 }}>
              預估剩餘 {estimateMinutes === null ? '--' : `${Math.floor(estimateMinutes)} 分鐘`}
            </span>
          )}
        </span>
      </div>
      <Bar value={value} warnBelow={warnBelow} critBelow={critBelow} />
    </div>
  );
}

export function HeadingTape({ heading }: { heading: number | null }) {
  const labels: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
  const ticks = [];
  for (let deg = -180; deg <= 540; deg += 15) {
    const norm = ((deg % 360) + 360) % 360;
    ticks.push(
      <span className="tick" key={deg}>
        <b>{labels[norm] ?? ''}</b>{String(norm).padStart(3, '0')}°
      </span>,
    );
  }
  // 每 15° = 60px；置中目前 heading
  const offset = heading === null ? 0 : -((heading + 180) / 15) * 60;
  return (
    <div>
      <div className="heading-tape">
        <div className="ticks" style={{ transform: `translateX(${offset - 30}px)` }}>{ticks}</div>
        <div className="caret">▼</div>
      </div>
      <div className="value-row"><span className="label">航向 HEADING</span><b>{heading === null ? '--' : `${Math.round(heading)}°`}</b></div>
    </div>
  );
}

export function SimAttitude({ pitch, roll }: { pitch: number; roll: number }) {
  // 僅 Simulator 姿態示意；live 沒有 pitch/roll，絕不宣稱真實人工地平線。
  return (
    <div style={{ textAlign: 'center' }}>
      <svg width="190" height="130" viewBox="0 0 190 130" role="img" aria-label="模擬姿態示意">
        <defs>
          <clipPath id="att-clip"><rect x="10" y="10" width="170" height="110" /></clipPath>
        </defs>
        <g clipPath="url(#att-clip)">
          <g transform={`translate(95 65) rotate(${-roll}) translate(0 ${pitch * 2.2})`}>
            <rect x="-160" y="-160" width="320" height="160" fill="rgba(56,232,255,0.20)" />
            <rect x="-160" y="0" width="320" height="160" fill="rgba(255,159,28,0.20)" />
            <line x1="-160" y1="0" x2="160" y2="0" stroke="#38e8ff" strokeWidth="2" />
            {[-20, -10, 10, 20].map((p) => (
              <line key={p} x1="-28" y1={-p * 2.2} x2="28" y2={-p * 2.2} stroke="#7fa3bd" strokeWidth="1" />
            ))}
          </g>
          <path d="M55 65 H85 L95 74 L105 65 H135" fill="none" stroke="#ff9f1c" strokeWidth="3" />
        </g>
        <rect x="10" y="10" width="170" height="110" fill="none" stroke="rgba(56,232,255,0.4)" />
      </svg>
      <div>
        <span className="sim-tag">SIM ONLY</span>{' '}
        <span className="note">模擬姿態示意（live 無 pitch/roll，非真實人工地平線）</span>
      </div>
      <div className="note">Pitch {pitch.toFixed(1)}° · Roll {roll.toFixed(1)}°</div>
    </div>
  );
}
