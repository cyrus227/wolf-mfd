import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, Download, Pause, Play, RefreshCw, Save } from 'lucide-react';
import {
  AppState, BlackBoxRecord, BlackBoxSummary, Nullable,
} from '../../shared/types';
import {
  REPLAY_SPEEDS, buildReplaySparklinePath, eventsUpToTime,
  formatReplayOffset, sampleAtTime,
} from '../../shared/blackboxReplay';

// 黑盒子回放與手動標記（RecorderView 內）：趨勢摘要僅在此面板與匯出檔，
// 不上主 MFD/HUD。Game.log 摘錄已遮蔽且僅本機顯示。

const fmt = (v: Nullable<number>, unit: string, digits = 0): string => (
  v === null || !Number.isFinite(v) ? '--' : `${v.toFixed(digits)} ${unit}`
);

export function BlackBoxReplayPanel({ state }: { state: AppState }) {
  const [summaries, setSummaries] = useState<BlackBoxSummary[]>([]);
  const [record, setRecord] = useState<BlackBoxRecord | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [offsetMs, setOffsetMs] = useState(0);
  const [msg, setMsg] = useState('');
  const capturing = state.blackboxSummary.capturing === true;
  const count = state.blackboxSummary.count;

  const refresh = useCallback(async () => {
    const list = await window.mfdApi?.listBlackBox();
    if (list) setSummaries(list);
  }, []);

  useEffect(() => { void refresh(); }, [refresh, count, capturing]);

  const loadRecord = useCallback(async (id: string) => {
    const rec = await window.mfdApi?.getBlackBoxRecord(id);
    if (!rec) { setMsg('讀取紀錄失敗'); return; }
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
    setMsg(result ? result.message : '非 Electron 環境，無法標記');
    void refresh();
  };
  const doFinalize = async () => {
    const rec = await window.mfdApi?.finalizeBlackBox();
    if (rec) {
      setMsg('已寫檔');
      await refresh();
      await loadRecord(rec.id);
    } else {
      setMsg('目前無擷取中紀錄');
    }
  };
  const doExport = async () => {
    if (!record) return;
    const file = await window.mfdApi?.exportBlackBox(record.id);
    setMsg(file ? `已匯出除錯檔：${file}` : '匯出失敗');
  };

  const trend = record?.trendSummary;
  const playheadX = (offsetMs / durationMs) * 600;
  const triggerX = record
    ? ((record.triggeredAt - record.startedAt) / durationMs) * 600 : 0;

  return (
    <section className="panel blackbox-replay-panel">
      <h2><Bookmark size={15} /> 黑盒子回放與標記 BLACK BOX REPLAY</h2>
      <div className="replay-toolbar">
        <button type="button" className="btn primary" onClick={() => void doMark()}>
          <Bookmark size={14} /> 標記此刻
        </button>
        {capturing && (
          <>
            <span className="status-chip warn"><b>擷取中</b></span>
            <button type="button" className="btn" onClick={() => void doFinalize()}>
              <Save size={14} /> 立即寫檔
            </button>
          </>
        )}
        <button type="button" className="btn" onClick={() => void refresh()}>
          <RefreshCw size={14} /> 重新整理
        </button>
        {msg && <span className="note">{msg}</span>}
      </div>

      {summaries.length === 0
        ? <p className="note">尚無黑盒子紀錄。手動標記或自動觸發（死亡/載具摧毀/CRITICAL）後在此回放。</p>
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
                <span>{new Date(s.triggeredAt).toLocaleString('zh-TW', { hour12: false })}</span>
                <span className="replay-item-title">{s.title}</span>
                <span className="note">{s.sampleCount} 樣本</span>
              </button>
            ))}
          </div>
        )}

      {record && (
        <div className="replay-player">
          <div className="replay-controls">
            <button
              type="button" className="btn"
              aria-label={playing ? '暫停' : '播放'}
              onClick={() => {
                if (!playing && offsetMs >= durationMs) setOffsetMs(0);
                setPlaying(!playing);
              }}>
              {playing ? <Pause size={14} /> : <Play size={14} />}
              {playing ? ' 暫停' : ' 播放'}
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
              <Download size={14} /> 匯出除錯檔
            </button>
          </div>
          <input
            type="range" className="replay-scrubber" aria-label="回放時間軸"
            min={0} max={durationMs} step={250} value={Math.min(offsetMs, durationMs)}
            onChange={(e) => setOffsetMs(Number(e.target.value))} />

          <div className="replay-readout">
            {([
              ['速度 SPEED', fmt(sample?.speedMps ?? null, 'm/s')],
              ['高度 ALT', fmt(sample?.altitudeM ?? null, 'm')],
              ['雷達高度 RADAR ALT', fmt(sample?.radarAltitudeM ?? null, 'm')],
              ['垂直速度 V/S', fmt(sample?.verticalSpeedMps ?? null, 'm/s', 1)],
              ['G 力 G', fmt(sample?.gForce ?? null, 'g', 2)],
              ['血量 HEALTH', fmt(sample?.healthPercent ?? null, '%')],
              ['模式 MODE', sample === null || sample.inShip === null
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
            preserveAspectRatio="none" aria-label="速度與高度趨勢">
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
          <p className="note">青線速度 · 琥珀線高度 · 紅虛線觸發點</p>

          {record.serverDegraded && (
            <div className="replay-server-degraded">
              <span className="server-degraded-badge">伺服器降級</span>
              {record.serverHealthSummary && (
                <span className="note">
                  最低 Server FPS {fmt(record.serverHealthSummary.minServerFps, '')}
                  {' · '}最高封包遺失 {fmt(record.serverHealthSummary.maxPacketLossPercent, '%', 1)}
                </span>
              )}
            </div>
          )}

          {trend && (
            <div className="replay-trend">
              <span className="label">觸發前 3 分鐘趨勢（{trend.sampleCount} 樣本）</span>
              <span>速度 {fmt(trend.speedMps.min, '')}–{fmt(trend.speedMps.max, 'm/s')}
                （均 {fmt(trend.speedMps.avg, 'm/s')}）</span>
              <span>高度 {fmt(trend.altitudeM.min, '')}–{fmt(trend.altitudeM.max, 'm')}</span>
              <span>雷達高度 {fmt(trend.radarAltitudeM.min, '')}–{fmt(trend.radarAltitudeM.max, 'm')}</span>
              <span>G 最大 {fmt(trend.gForce.max, 'g', 2)}（均 {fmt(trend.gForce.avg, 'g', 2)}）</span>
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
              <summary>Game.log 摘錄（已遮蔽，僅本機）</summary>
              <pre>{record.gameLogExcerpt.join('\n')}</pre>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
