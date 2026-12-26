import React from 'react';
import { fmtNum } from '../../shared/types';

export function Bar({ value, warnBelow = 25, critBelow = 10, hideTip = false }: {
  value: number | null; warnBelow?: number; critBelow?: number;
  /** Shield bars pass hideTip: no white tip indicator (TASK-010M2A). */
  hideTip?: boolean;
}) {
  const pct = value === null ? 0 : Math.max(0, Math.min(100, value));
  const cls = value !== null && value < critBelow ? 'bar crit' : value !== null && value < warnBelow ? 'bar warn' : 'bar';
  return (
    <div className={cls}>
      <div style={{ width: `${pct}%` }}>
        {!hideTip && pct > 0 && <span className="bar-tip" aria-hidden="true" />}
      </div>
    </div>
  );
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

const finiteOrNull = (v: number | null | undefined): number | null => (
  typeof v === 'number' && Number.isFinite(v) ? v : null
);

/** 圓形百分比 dial：短標籤 + 數值在圈內；null/NaN 顯示 -- 且軌道不亮。 */
export function CircleDial({
  label, value, warnBelow, critBelow, subtext, className, hideTip = false,
  markerPercent = null,
}: {
  label: string;
  value: number | null;
  warnBelow?: number;
  critBelow?: number;
  subtext?: string;
  className?: string;
  /** Shield dial passes hideTip: no white tip indicator (TASK-010M2A). */
  hideTip?: boolean;
  /**
   * Estimated arrival marker (TASK-010R, QT dial): fuel above this
   * percent renders as a dimmer-blue burn segment with a radial tick.
   * Null/undefined/>= value renders exactly as before.
   */
  markerPercent?: number | null;
}) {
  const v = finiteOrNull(value);
  const pct = v === null ? 0 : Math.max(0, Math.min(100, v));
  const crit = v !== null && critBelow !== undefined && v < critBelow;
  const warn = !crit && v !== null && warnBelow !== undefined && v < warnBelow;
  const color = v === null ? 'var(--text-dim)'
    : crit ? 'var(--crit)' : warn ? 'var(--warn)' : 'var(--cyan)';
  const r = 34;
  const circumference = 2 * Math.PI * r;
  const marker = finiteOrNull(markerPercent);
  const showMarker = v !== null && pct > 0 && marker !== null
    && marker >= 0 && marker < pct;
  const arcDash = (p: number) => `${(circumference * p) / 100} ${circumference}`;
  return (
    <div className={`circle-dial${className ? ` ${className}` : ''}`}
      role="img" aria-label={`${label} ${v === null ? '--' : `${Math.round(v)}%`}`}>
      <svg className="circle-dial-svg" viewBox="0 0 80 80" aria-hidden="true">
        <circle className="meter-outer-ring" cx="40" cy="40" r="38.6" fill="none"
          stroke="var(--hairline)" strokeWidth="0.75" />
        <circle className="meter-inner-ring" cx="40" cy="40" r="26.5" fill="none"
          stroke="var(--hairline)" strokeWidth="0.75" />
        <g className="meter-ticks">
          {Array.from({ length: 12 }, (_, i) => {
            const rad = ((-90 + i * 30) * Math.PI) / 180;
            const major = i % 3 === 0;
            const r1 = major ? 24.4 : 25.4;
            const r2 = 28.4;
            return (
              <line key={i} className={major ? 'meter-tick-major' : 'meter-tick-minor'}
                x1={40 + r1 * Math.cos(rad)} y1={40 + r1 * Math.sin(rad)}
                x2={40 + r2 * Math.cos(rad)} y2={40 + r2 * Math.sin(rad)} />
            );
          })}
        </g>
        <circle className="circle-dial-track" cx="40" cy="40" r={r} fill="none"
          stroke="var(--surface-recessed)" strokeWidth="7" />
        <circle cx="40" cy="40" r={r} fill="none" stroke="var(--hairline)"
          strokeWidth="1" />
        {v !== null && pct > 0 && (showMarker ? (
          <>
            {/* Burn segment: whole 0..pct arc dimmer blue first, then
                0..marker in the normal color on top (zero gap). */}
            <circle className="circle-dial-burn-arc circle-dial-fill" cx="40" cy="40" r={r}
              fill="none" stroke="#235f78" strokeWidth="7"
              strokeLinecap="round" strokeDasharray={arcDash(pct)}
              transform="rotate(-90 40 40)" />
            {marker !== null && marker > 0 && (
              <circle className="circle-dial-fill" cx="40" cy="40" r={r} fill="none" stroke={color}
                strokeWidth="7" strokeLinecap="round"
                strokeDasharray={arcDash(marker)}
                transform="rotate(-90 40 40)" />
            )}
          </>
        ) : (
          <circle className="circle-dial-fill" cx="40" cy="40" r={r} fill="none" stroke={color}
            strokeWidth="7" strokeLinecap="round" strokeDasharray={arcDash(pct)}
            transform="rotate(-90 40 40)" />
        ))}
        <circle className="meter-seg-mask" cx="40" cy="40" r={r} fill="none"
          strokeWidth="8.2" transform="rotate(-90 40 40)" />
        {showMarker && marker !== null && (() => {
          // Crisp radial arrival tick, distinct from the leading tip.
          const rad = ((-90 + 3.6 * marker) * Math.PI) / 180;
          const ux = Math.cos(rad);
          const uy = Math.sin(rad);
          return (
            <>
              <line className="circle-dial-marker-border"
                x1={40 + (r - 4.5) * ux} y1={40 + (r - 4.5) * uy}
                x2={40 + (r + 4.5) * ux} y2={40 + (r + 4.5) * uy}
                stroke="#000000" strokeWidth="4" strokeLinecap="round" />
              <line className="circle-dial-marker"
                x1={40 + (r - 4.5) * ux} y1={40 + (r - 4.5) * uy}
                x2={40 + (r + 4.5) * ux} y2={40 + (r + 4.5) * uy}
                stroke="#d8f6ff" strokeWidth="2.4" strokeLinecap="round" />
            </>
          );
        })()}
        {!hideTip && v !== null && pct > 0 && (() => {
          // White radial tip bar across the arc's leading edge.
          const rad = ((-90 + 3.6 * pct) * Math.PI) / 180;
          const ux = Math.cos(rad);
          const uy = Math.sin(rad);
          return (
            <>
              <line className="meter-tip-border"
                x1={40 + (r - 4.5) * ux} y1={40 + (r - 4.5) * uy}
                x2={40 + (r + 4.5) * ux} y2={40 + (r + 4.5) * uy}
                stroke="#000000" strokeWidth="4" strokeLinecap="round" />
              <line className="meter-tip"
                x1={40 + (r - 4.5) * ux} y1={40 + (r - 4.5) * uy}
                x2={40 + (r + 4.5) * ux} y2={40 + (r + 4.5) * uy}
                stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" />
            </>
          );
        })()}
        <text x="40" y={subtext ? 34 : 38} textAnchor="middle" dominantBaseline="central"
          className={`circle-dial-value${crit ? ' crit-glow' : ''}`}
          fill="currentColor" style={crit ? undefined : { color }}>
          {v === null ? '--' : `${Math.round(v)}%`}
        </text>
        <text x="40" y={subtext ? 49 : 54} textAnchor="middle" dominantBaseline="central"
          className="circle-dial-label" fill="currentColor">
          {label}
        </text>
        {subtext && (
          <text x="40" y="61" textAnchor="middle" dominantBaseline="central"
            className="circle-dial-sub" fill="currentColor">
            {subtext}
          </text>
        )}
      </svg>
    </div>
  );
}

/** 直立溫度計：bulb + 刻度；顏色/ glow 由呼叫端依門檻決定。 */
export function ThermometerGauge({ label, value, min, max, color, className }: {
  label: string;
  value: number | null;
  min: number;
  max: number;
  color?: string;
  className?: string;
}) {
  const v = finiteOrNull(value);
  const ratio = v === null ? 0
    : Math.max(0, Math.min(1, (v - min) / Math.max(1, max - min)));
  const tubeTop = 8;
  const tubeBottom = 92;
  const fillHeight = (tubeBottom - tubeTop) * ratio;
  const fillColor = color
    ?? (className?.includes('crit-cold-glow') ? 'var(--cold-crit)'
      : className?.includes('crit-glow') ? 'var(--crit)' : 'var(--cyan)');
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  return (
    <div className="thermo-gauge" role="img"
      aria-label={`${label} ${v === null ? '--' : `${v.toFixed(1)}°C`}`}>
      <svg className="thermo-svg" viewBox="0 0 48 118" aria-hidden="true">
        {ticks.map((t) => {
          const y = tubeBottom - (tubeBottom - tubeTop) * t;
          return (
            <line key={t} x1="31" x2={t === 0 || t === 1 ? 40 : 37} y1={y} y2={y}
              stroke="var(--hairline-strong)" strokeWidth="1" />
          );
        })}
        <rect x="19" y={tubeTop} width="9" height={tubeBottom - tubeTop} rx="4.5"
          fill="var(--surface-recessed)" stroke="var(--hairline-strong)" />
        {v !== null && fillHeight > 0 && (
          <rect x="21" y={tubeBottom - fillHeight} width="5" height={fillHeight} rx="2.5"
            fill={fillColor} />
        )}
        {ratio > 0 && (
          <>
            <line className="meter-tip-border" x1="19.5" x2="27.5"
              y1={tubeBottom - fillHeight} y2={tubeBottom - fillHeight}
              stroke="#000000" strokeWidth="3.8" strokeLinecap="round" />
            <line className="meter-tip" x1="19.5" x2="27.5"
              y1={tubeBottom - fillHeight} y2={tubeBottom - fillHeight}
              stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" />
          </>
        )}
        <circle cx="23.5" cy="103" r="11" fill="var(--surface-recessed)"
          stroke="var(--hairline-strong)" />
        <circle cx="23.5" cy="103" r="7.5"
          fill={v === null ? 'var(--text-dim)' : fillColor} fillOpacity={v === null ? 0.35 : 1} />
      </svg>
      <div className={`thermo-value${className ? ` ${className}` : ''}`}
        style={color && !className ? { color } : undefined}>
        {v === null ? '--' : `${v.toFixed(1)}°C`}
      </div>
      <div className="thermo-label">{label}</div>
    </div>
  );
}

/** 半圓弧環境儀表：數值 + 單位在弧內；null 顯示 --。 */
export function EnvArcGauge({ label, value, unit, min, max, decimals = 0, crit = false }: {
  label: string;
  value: number | null;
  unit: string;
  min: number;
  max: number;
  decimals?: number;
  crit?: boolean;
}) {
  const v = finiteOrNull(value);
  const ratio = v === null ? 0
    : Math.max(0, Math.min(1, (v - min) / Math.max(1e-9, max - min)));
  const r = 34;
  const arcLength = Math.PI * r;
  const color = v === null ? 'var(--text-dim)' : crit ? 'var(--crit)' : 'var(--cyan)';
  return (
    <div className="env-arc-gauge" role="img"
      aria-label={`${label} ${v === null ? '--' : `${v.toFixed(decimals)} ${unit}`}`}>
      <svg className="env-arc-svg" viewBox="0 0 84 58" aria-hidden="true">
        <path className="meter-outer-ring" d="M 3.5 46 A 38.5 38.5 0 0 1 80.5 46" fill="none"
          stroke="var(--hairline)" strokeWidth="0.75" />
        <path className="meter-inner-ring" d="M 15 46 A 27 27 0 0 1 69 46" fill="none"
          stroke="var(--hairline)" strokeWidth="0.75" />
        <g className="meter-ticks">
          {Array.from({ length: 9 }, (_, i) => {
            const rad = (Math.PI * i) / 8;
            const major = i % 4 === 0;
            const r1 = major ? 24.5 : 25.8;
            const r2 = 28.5;
            const ux = -Math.cos(rad);
            const uy = -Math.sin(rad);
            return (
              <line key={i} className={major ? 'meter-tick-major' : 'meter-tick-minor'}
                x1={42 + r1 * ux} y1={46 + r1 * uy}
                x2={42 + r2 * ux} y2={46 + r2 * uy} />
            );
          })}
        </g>
        <path className="env-arc-track" d={`M ${42 - r} 46 A ${r} ${r} 0 0 1 ${42 + r} 46`} fill="none"
          stroke="var(--surface-recessed)" strokeWidth="7" strokeLinecap="round" />
        {v !== null && ratio > 0 && (
          <path className="env-arc-fill" d={`M ${42 - r} 46 A ${r} ${r} 0 0 1 ${42 + r} 46`} fill="none"
            stroke={color} strokeWidth="7" strokeLinecap="round"
            strokeDasharray={`${arcLength * ratio} ${arcLength}`} />
        )}
        <path className="meter-seg-mask" d={`M ${42 - r} 46 A ${r} ${r} 0 0 1 ${42 + r} 46`}
          fill="none" strokeWidth="8.2" />
        {ratio > 0 && (() => {
          // White radial tip bar across the semicircle's leading edge.
          const rad = Math.PI * ratio;
          const ux = -Math.cos(rad);
          const uy = -Math.sin(rad);
          return (
            <>
              <line className="meter-tip-border"
                x1={42 + (r - 4.5) * ux} y1={46 + (r - 4.5) * uy}
                x2={42 + (r + 4.5) * ux} y2={46 + (r + 4.5) * uy}
                stroke="#000000" strokeWidth="4" strokeLinecap="round" />
              <line className="meter-tip"
                x1={42 + (r - 4.5) * ux} y1={46 + (r - 4.5) * uy}
                x2={42 + (r + 4.5) * ux} y2={46 + (r + 4.5) * uy}
                stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" />
            </>
          );
        })()}
        <text x="42" y="36" textAnchor="middle" dominantBaseline="central"
          className={`env-arc-value${crit && v !== null ? ' crit-glow' : ''}`}
          fill="currentColor" style={crit && v !== null ? undefined : { color }}>
          {v === null ? '--' : v.toFixed(decimals)}
        </text>
        <text x="42" y="50" textAnchor="middle" dominantBaseline="central"
          className="env-arc-unit" fill="currentColor">
          {unit}
        </text>
      </svg>
      <div className="env-arc-label">{label}</div>
    </div>
  );
}
