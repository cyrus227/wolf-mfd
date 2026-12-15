import React from 'react';
import { Gauge, Shield, SlidersHorizontal } from 'lucide-react';
import { AppState, fmtNum, resolveThresholds } from '../../shared/types';
import { Bar } from './components';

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
  // 4.10 LIVE 無護盾/船體/Master Mode 等 5.0 欄位；live 缺值時註明，避免誤認故障
  const liveMissing = snap.source === 'grpc';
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
  return (
    <div className="grid-3 fit-page ship-fit">
      <section className="panel flight-panel">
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

      <section className="panel shield-panel">
        <h2><Shield size={15} /> 護盾 / 船體 / 燃料</h2>
        <div className="label fit-mb">護盾面 SHIELD FACES（方向未確認，標示 A–D）</div>
        {s.shields.length === 0
          ? <p className="note unsupported-cell">護盾資料 N/A {liveMissing && liveNote}</p>
          : (
            <div className="shield-grid">
              {s.shields.slice(0, 8).map((v, i) => (
                <div className="shield-face" key={i}>
                  <div className="face-label">FACE {String.fromCharCode(65 + i)}</div>
                  <div
                    className={`face-val${v < t.shieldCriticalPercent ? ' crit-glow' : ''}`}
                    style={v < t.shieldCriticalPercent ? undefined : { color: v < t.shieldLowPercent ? 'var(--amber)' : 'var(--cyan)' }}>
                    {Math.round(v)}%
                  </div>
                  <Bar value={v} warnBelow={t.shieldLowPercent} critBelow={t.shieldCriticalPercent} />
                </div>
              ))}
            </div>
          )}
        <div className="fit-mt">
          <div className={`value-row${liveMissing && s.hullPercent === null ? ' unsupported-cell' : ''}`}><span className="label">船體 HULL</span>
            <b className={s.hullPercent !== null && s.hullPercent < t.hullCriticalPercent ? 'crit-glow' : undefined}>
              {s.hullPercent === null && liveMissing ? <>--% {liveNote}</> : `${fmtNum(s.hullPercent)}%`}
            </b></div>
          <Bar value={s.hullPercent} warnBelow={50} critBelow={t.hullCriticalPercent} />
          <div className="value-row"><span className="label">H2 燃料</span>
            <b className={s.h2FuelPercent !== null && s.h2FuelPercent < 8 ? 'crit-glow' : undefined}>
              {s.h2FuelPercent === null ? '--' : `${fmtNum(s.h2FuelPercent)}%`}
            </b></div>
          <Bar value={s.h2FuelPercent} warnBelow={t.fuelLowPercent} critBelow={8} />
          <div className={`value-row${liveMissing && s.qtFuelPercent === null ? ' unsupported-cell' : ''}`}><span className="label">QT 燃料</span>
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

      <section className="panel cockpit-panel">
        <h2><SlidersHorizontal size={15} /> 座艙狀態</h2>
        <div className="button-box">
          {([
            ['起落架 GEAR', boolText(s.gearDown, 'DOWN', 'UP'), s.gearDown === true, false],
            ['VTOL', boolText(s.vtol, 'ENGAGED', 'OFF'), s.vtol === true, liveMissing && s.vtol === null],
            ['MASTER MODE', s.masterMode ?? '--', !!s.masterMode, liveMissing && s.masterMode === null],
            ['量子 QT', s.quantumActive ? 'ACTIVE' : boolText(s.quantumReady, 'READY', 'NOT READY'), s.quantumReady === true || s.quantumActive === true, liveMissing && s.quantumReady === null && !s.quantumActive],
          ] as [string, string, boolean, boolean][]).map(([label, value, on, na]) => (
            <div
              className={`bb-btn ${on ? 'on' : ''}${na ? ' unsupported-cell' : ''}`}
              key={label}>
              {label}<span className="bb-state">{value}</span>
              {na && liveNote}
            </div>
          ))}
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
