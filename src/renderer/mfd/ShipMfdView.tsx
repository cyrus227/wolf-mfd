import React, { useEffect, useRef, useState } from 'react';
import { Gauge, Shield, SlidersHorizontal } from 'lucide-react';
import { AppState, CockpitButtonId, fmtNum, resolveThresholds } from '../../shared/types';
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
  const [pressBusy, setPressBusy] = useState<CockpitButtonId | null>(null);
  const [pressFeedback, setPressFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (feedbackTimer.current) clearTimeout(feedbackTimer.current); }, []);
  const keySendEnabled = state.settings.keySendEnabled;
  const press = async (button: CockpitButtonId) => {
    if (pressBusy) return;
    setPressBusy(button);
    try {
      const r = await window.mfdApi?.cockpitPress(button);
      setPressFeedback(r
        ? { ok: r.ok, message: r.message }
        : { ok: false, message: '非 Electron 環境，無法送鍵' });
    } catch {
      setPressFeedback({ ok: false, message: '送鍵失敗（IPC 錯誤）' });
    } finally {
      setPressBusy(null);
      if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
      feedbackTimer.current = setTimeout(() => setPressFeedback(null), 3000);
    }
  };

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
          <b style={{ color: vs !== null && vs < t.gpwsSinkRateMps ? 'var(--red)' : undefined }}>
            {vs === null ? '--' : `${vs > 0 ? '+' : ''}${vs.toFixed(1)} m/s`}
          </b></div>
        <div className="value-row"><span className="label">速度 SPEED</span><b>{fmtNum(s.speedMps)} m/s</b></div>
        <div className="value-row"><span className="label">高度 ALTITUDE</span><b>{fmtNum(s.altitudeM)} m</b></div>
        <div className={`${gpws.cls} fit-mt`}>{gpws.text}</div>
        <div className="estimate-grid fit-mt">
          <div className="estimate-cell">
            <div className="label">燃料續航 H2 ENDURANCE</div>
            <b>{est.fuelMinutes === null ? '--' : est.fuelMinutes >= 90 ? `${(est.fuelMinutes / 60).toFixed(1)} h` : `${est.fuelMinutes.toFixed(0)} min`}</b>
          </div>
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
            <b style={{ color: est.brakingMarginSec !== null && est.brakingMarginSec <= 5 ? 'var(--red)' : est.brakingMarginSec !== null && est.brakingMarginSec <= 15 ? 'var(--amber)' : undefined }}>
              {est.touchdownSec === null ? '--' : `${est.touchdownSec.toFixed(0)} s`}
            </b>
            <small>
              {est.brakingMarginSec === null
                ? `煞車距離 ${est.horizontalBrakingDistM === null ? '--' : `${est.horizontalBrakingDistM.toFixed(0)} m`}`
                : `煞車餘裕 ${est.brakingMarginSec > 60 ? '>60' : est.brakingMarginSec.toFixed(0)} s · 需高 ${est.brakingRequiredAltitudeM?.toFixed(0) ?? '--'} m`}
            </small>
          </div>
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
                  <div className="face-val" style={{ color: v < t.shieldCriticalPercent ? 'var(--red)' : v < t.shieldLowPercent ? 'var(--amber)' : 'var(--cyan)' }}>
                    {Math.round(v)}%
                  </div>
                  <Bar value={v} warnBelow={t.shieldLowPercent} critBelow={t.shieldCriticalPercent} />
                </div>
              ))}
            </div>
          )}
        <div className="fit-mt">
          <div className={`value-row${liveMissing && s.hullPercent === null ? ' unsupported-cell' : ''}`}><span className="label">船體 HULL</span>
            <b>{s.hullPercent === null && liveMissing ? <>--% {liveNote}</> : `${fmtNum(s.hullPercent)}%`}</b></div>
          <Bar value={s.hullPercent} warnBelow={50} critBelow={t.hullCriticalPercent} />
          <div className="value-row"><span className="label">H2 燃料</span><b>{s.h2FuelPercent === null ? '--' : `${fmtNum(s.h2FuelPercent)}%`}</b></div>
          <Bar value={s.h2FuelPercent} warnBelow={t.fuelLowPercent} critBelow={8} />
          <div className={`value-row${liveMissing && s.qtFuelPercent === null ? ' unsupported-cell' : ''}`}><span className="label">QT 燃料</span><b>{s.qtFuelPercent === null && liveMissing ? <>N/A {liveNote}</> : `${fmtNum(s.qtFuelPercent)}%`}</b></div>
          <Bar value={s.qtFuelPercent} warnBelow={t.qtFuelLowPercent} critBelow={8} />
          <div className="value-row"><span className="label">Boost</span><b>{s.boostPercent === null ? '--' : `${fmtNum(s.boostPercent)}%`}</b></div>
          <Bar value={s.boostPercent} />
        </div>
        {s.missileLock !== null && (
          <div className="value-row"><span className="label">飛彈鎖定 MISSILE LOCK</span>
            <b style={{ color: s.missileLock ? 'var(--red)' : 'var(--muted)' }}>{s.missileLock ? 'LOCK' : 'CLEAR'}</b></div>
        )}
      </section>

      <section className="panel cockpit-panel">
        <h2><SlidersHorizontal size={15} /> 座艙狀態{keySendEnabled ? '（一按一鍵）' : '（唯讀模式）'}</h2>
        <p className="note cockpit-note" title={pressFeedback?.message ?? undefined}
          style={pressFeedback ? { color: pressFeedback.ok ? '#3ddc84' : '#ff3b30' } : undefined}>
          {pressFeedback
            ? pressFeedback.message
            : keySendEnabled
              ? '一按一鍵已啟用：點擊送出對應鍵盤綁定（無序列/自動觸發）；Simulator 中禁用。'
              : '唯讀模式：僅顯示狀態與綁定鍵，不可點擊控制飛船（設定頁可 opt-in 一按一鍵）。'}
        </p>
        <div className="button-box">
          {([
            ['gear', '起落架 GEAR', boolText(s.gearDown, 'DOWN', 'UP'), s.gearDown === true, false],
            ['vtol', 'VTOL', boolText(s.vtol, 'ENGAGED', 'OFF'), s.vtol === true, liveMissing && s.vtol === null],
            ['masterMode', 'MASTER MODE', s.masterMode ?? '--', !!s.masterMode, liveMissing && s.masterMode === null],
            ['qt', '量子 QT', s.quantumActive ? 'ACTIVE' : boolText(s.quantumReady, 'READY', 'NOT READY'), s.quantumReady === true || s.quantumActive === true, liveMissing && s.quantumReady === null && !s.quantumActive],
          ] as [CockpitButtonId, string, string, boolean, boolean][]).map(([id, label, value, on, na]) => {
            const binding = state.keyBindings.buttons[id];
            const disabled = !keySendEnabled || !binding.available
              || snap.source === 'simulator' || pressBusy !== null;
            const title = !keySendEnabled
              ? `唯讀模式（綁定 ${binding.label}）；設定頁 opt-in 後可點擊`
              : snap.source === 'simulator'
                ? 'Simulator 啟用中，不送鍵'
                : binding.available
                  ? `送出 ${binding.label}（${binding.action}）`
                  : (binding.reason ?? '無可用綁定');
            return (
              <button type="button"
                className={`bb-btn ${on ? 'on' : ''}${na ? ' unsupported-cell' : ''}${pressBusy === id ? ' pressing' : ''}`}
                key={id} disabled={disabled} title={title}
                onClick={() => void press(id)}>
                {label}<span className="bb-state">{value}</span>
                <span className="bb-bind">[{binding.label}]</span>
                {na && liveNote}
              </button>
            );
          })}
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
