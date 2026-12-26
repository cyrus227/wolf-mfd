import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, ChevronDown, Download, Pause, Play, RefreshCw, Save } from 'lucide-react';
import {
  AppState, BlackBoxRecord, BlackBoxSummary, Nullable,
} from '../../shared/types';
import {
  REPLAY_SPEEDS, buildReplaySparklinePath, eventsUpToTime,
  formatReplayOffset, sampleAtTime,
} from '../../shared/blackboxReplay';
import { t, uiLangFromState } from '../../shared/i18n';

// 黑盒子回放與手動標記（RecorderView 內）：趨勢摘要僅在此面板與匯出檔，
// 不上主 MFD/HUD。Game.log 摘錄已遮蔽且僅本機顯示。

const fmt = (v: Nullable<number>, unit: string, digits = 0): string => (
  v === null || !Number.isFinite(v) ? '--' : `${v.toFixed(digits)} ${unit}`
);

export function BlackBoxReplayPanel({ state }: { state: AppState }) {
  const lang = uiLangFromState(state);
  const dateLocale = lang === 'en' ? 'en-US' : 'zh-TW';
  const [summaries, setSummaries] = useState<BlackBoxSummary[]>([]);
  const [record, setRecord] = useState<BlackBoxRecord | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [offsetMs, setOffsetMs] = useState(0);
  const [msg, setMsg] = useState('');
  const [open, setOpen] = useState(false);
  const capturing = state.blackboxSummary.capturing === true;
  const count = state.blackboxSummary.count;

  const refresh = useCallback(async () => {
    const list = await window.mfdApi?.listBlackBox();
    if (list) setSummaries(list);
  }, []);

  useEffect(() => { void refresh(); }, [refresh, count, capturing]);

  const loadRecord = useCallback(async (id: string) => {
    const rec = await window.mfdApi?.getBlackBoxRecord(id);
    if (!rec) { setMsg(t(lang, 'blackbox.loadFailed')); return; }
    setRecord(rec);
    setPlaying(false);
    setOffsetMs(Math.max(0, rec.triggeredAt - rec.startedAt));
  }, []);

  const durationMs = record ? Math.max(1, record.endedAt - record.startedAt) : 1;
  const offsetRef = useRef(offsetMs);
  offsetRef.current = offsetMs;

  useEffect(() => {
    if (!playing || !record) return undefined;
    const id = setInterval(() => {
      const next = offsetRef.current + 100 * speed;
      if (next >= durationMs) {
        setOffsetMs(durationMs);
        setPlaying(false);
      } else {
        setOffsetMs(next);
      }
    }, 100);
    return () => clearInterval(id);
  }, [playing, record, speed, durationMs]);

  const sample = useMemo(
    () => (record ? sampleAtTime(record.samples, record.startedAt + offsetMs) : null),
    [record, offsetMs],
  );
  const visibleEvents = useMemo(
    () => (record ? eventsUpToTime(record.events, record.startedAt + offsetMs) : []),
    [record, offsetMs],
  );
  const speedPath = useMemo(
    () => (record ? buildReplaySparklinePath(record.samples, (s) => s.speedMps, 600, 90) : ''),
    [record],
  );
  const altPath = useMemo(
    () => (record ? buildReplaySparklinePath(record.samples, (s) => s.altitudeM, 600, 90) : ''),
    [record],
  );

  const doMark = async () => {
    const result = await window.mfdApi?.markMoment();
    setMsg(result ? result.message : t(lang, 'blackbox.markUnavailable'));
    void refresh();
  };
  const doFinalize = async () => {
    const rec = await window.mfdApi?.finalizeBlackBox();
    if (rec) {
      setMsg(t(lang, 'blackbox.written'));
      await refresh();
      await loadRecord(rec.id);
    } else {
      setMsg(t(lang, 'blackbox.noCapturing'));
    }
  };
  const doExport = async () => {
    if (!record) return;
    const file = await window.mfdApi?.exportBlackBox(record.id);
    setMsg(file
      ? t(lang, 'blackbox.exportedDebug', { file })
      : t(lang, 'blackbox.exportFailed'));
  };

  const trend = record?.trendSummary;
  const playheadX = (offsetMs / durationMs) * 600;
  const triggerX = record
    ? ((record.triggeredAt - record.startedAt) / durationMs) * 600 : 0;

  return (
    <section className={`panel blackbox-replay-panel recorder-collapsible${open ? ' is-open' : ''}`}>
      <button type="button" className="panel-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}>
        <h2><Bookmark size={15} /> {t(lang, 'blackbox.title')}</h2>
        <ChevronDown size={16} aria-hidden="true"
          className={`panel-chevron${open ? ' open' : ''}`} />
      </button>
      <div className="panel-collapsible-body" hidden={!open}>
      <div className="replay-toolbar">
        <button type="button" className="btn primary" onClick={() => void doMark()}>
          <Bookmark size={14} /> {t(lang, 'blackbox.markNow')}
        </button>
        {capturing && (
          <>
            <span className="status-chip warn">
              <b>{t(lang, 'blackbox.capturing')}</b>
            </span>
            <button type="button" className="btn" onClick={() => void doFinalize()}>
              <Save size={14} /> {t(lang, 'blackbox.writeNow')}
            </button>
          </>
        )}
        <button type="button" className="btn" onClick={() => void refresh()}>
          <RefreshCw size={14} /> {t(lang, 'blackbox.refresh')}
        </button>
        {msg && <span className="note">{msg}</span>}
      </div>

      {summaries.length === 0
        ? <p className="note">{t(lang, 'blackbox.empty')}</p>
        : (
          <div className="replay-list">
            {summaries.map((s) => (
              <button
                type="button"
                key={s.id}
                className={`replay-item${record?.id === s.id ? ' selected' : ''}`}
                onClick={() => void loadRecord(s.id)}>
                <span className={`replay-badge replay-badge-${s.triggerKind.toLowerCase()}`}>
                  {s.triggerKind}
                </span>
                <span>{new Date(s.triggeredAt)
                  .toLocaleString(dateLocale, { hour12: false })}</span>
                <span className="replay-item-title">{s.title}</span>
                <span className="note">
                  {t(lang, 'blackbox.samples', { count: s.sampleCount })}
                </span>
              </button>
            ))}
          </div>
        )}

      {record && (
        <div className="replay-player">
          <div className="replay-controls">
            <button
              type="button" className="btn"
              aria-label={playing
                ? t(lang, 'blackbox.pause') : t(lang, 'blackbox.play')}
              onClick={() => {
                if (!playing && offsetMs >= durationMs) setOffsetMs(0);
                setPlaying(!playing);
              }}>
              {playing ? <Pause size={14} /> : <Play size={14} />}
              {` ${playing ? t(lang, 'blackbox.pause') : t(lang, 'blackbox.play')}`}
            </button>
            {REPLAY_SPEEDS.map((v) => (
              <button
                type="button" key={v}
                className={`btn replay-speed${speed === v ? ' selected' : ''}`}
                onClick={() => setSpeed(v)}>
                {v}×
              </button>
            ))}
            <span className="replay-time">
              {formatReplayOffset(offsetMs)} / {formatReplayOffset(durationMs)}
            </span>
            <button type="button" className="btn" onClick={() => void doExport()}>
              <Download size={14} /> {t(lang, 'blackbox.exportDebug')}
            </button>
          </div>
          <input
            type="range" className="replay-scrubber"
            aria-label={t(lang, 'blackbox.scrubberAria')}
            min={0} max={durationMs} step={250} value={Math.min(offsetMs, durationMs)}
            onChange={(e) => setOffsetMs(Number(e.target.value))} />

          <div className="replay-readout">
            {([
              [t(lang, 'blackbox.speedLabel'), fmt(sample?.speedMps ?? null, 'm/s')],
              [t(lang, 'blackbox.altLabel'), fmt(sample?.altitudeM ?? null, 'm')],
              [t(lang, 'blackbox.radarAltLabel'),
                fmt(sample?.radarAltitudeM ?? null, 'm')],
              [t(lang, 'blackbox.vspeedLabel'),
                fmt(sample?.verticalSpeedMps ?? null, 'm/s', 1)],
              [t(lang, 'blackbox.gforceLabel'), fmt(sample?.gForce ?? null, 'g', 2)],
              [t(lang, 'blackbox.healthLabel'),
                fmt(sample?.healthPercent ?? null, '%')],
              [t(lang, 'blackbox.modeLabel'), sample === null || sample.inShip === null
                ? '--' : sample.inShip ? 'SHIP' : 'ON FOOT'],
            ] as [string, string][]).map(([label, value]) => (
              <div className="replay-tile" key={label}>
                <div className="label">{label}</div>
                <b>{value}</b>
              </div>
            ))}
          </div>

          <svg
            className="replay-sparkline" viewBox="0 0 600 90"
            preserveAspectRatio="none" aria-label={t(lang, 'blackbox.trendAria')}>
            {altPath && (
              <polyline points={altPath} fill="none" stroke="var(--warn)" strokeWidth="1.5" />
            )}
            {speedPath && (
              <polyline points={speedPath} fill="none" stroke="var(--cyan)" strokeWidth="1.5" />
            )}
            <line
              x1={triggerX} y1={0} x2={triggerX} y2={90}
              stroke="var(--red)" strokeWidth="1" strokeDasharray="4 3" />
            <line
              x1={playheadX} y1={0} x2={playheadX} y2={90}
              stroke="var(--cyan)" strokeWidth="1.5" />
          </svg>
          <p className="note">{t(lang, 'blackbox.legend')}</p>

          {record.serverDegraded && (
            <div className="replay-server-degraded">
              <span className="server-degraded-badge">
                {t(lang, 'blackbox.serverDegraded')}
              </span>
              {record.serverHealthSummary && (
                <span className="note">
                  {t(lang, 'blackbox.minServerFps', {
                    value: fmt(record.serverHealthSummary.minServerFps, ''),
                  })}
                  {' · '}{t(lang, 'blackbox.maxPacketLoss', {
                    value: fmt(
                      record.serverHealthSummary.maxPacketLossPercent, '%', 1,
                    ),
                  })}
                </span>
              )}
            </div>
          )}

          {trend && (
            <div className="replay-trend">
              <span className="label">
                {t(lang, 'blackbox.trendTitle', { count: trend.sampleCount })}
              </span>
              <span>{t(lang, 'blackbox.trendSpeed', {
                min: fmt(trend.speedMps.min, ''),
                max: fmt(trend.speedMps.max, 'm/s'),
                avg: fmt(trend.speedMps.avg, 'm/s'),
              })}</span>
              <span>{t(lang, 'blackbox.trendAlt', {
                min: fmt(trend.altitudeM.min, ''),
                max: fmt(trend.altitudeM.max, 'm'),
              })}</span>
              <span>{t(lang, 'blackbox.trendRadarAlt', {
                min: fmt(trend.radarAltitudeM.min, ''),
                max: fmt(trend.radarAltitudeM.max, 'm'),
              })}</span>
              <span>{t(lang, 'blackbox.trendG', {
                max: fmt(trend.gForce.max, 'g', 2),
                avg: fmt(trend.gForce.avg, 'g', 2),
              })}</span>
            </div>
          )}

          {visibleEvents.length > 0 && (
            <div className="replay-events">
              {visibleEvents.map((e, i) => (
                <button
                  type="button" key={`${e.t}-${i}`} className="replay-event"
                  onClick={() => setOffsetMs(Math.max(0, e.t - record.startedAt))}>
                  <span className="replay-time">
                    {formatReplayOffset(e.t - record.startedAt)}
                  </span>
                  <span>{e.title}</span>
                  {e.detail && <span className="note">{e.detail}</span>}
                </button>
              ))}
            </div>
          )}

          {record.gameLogExcerpt && record.gameLogExcerpt.length > 0 && (
            <details className="replay-excerpt">
              <summary>{t(lang, 'blackbox.excerptSummary')}</summary>
              <pre>{record.gameLogExcerpt.join('\n')}</pre>
            </details>
          )}
        </div>
      )}
      </div>
    </section>
  );
}
