import React, { useEffect, useState } from 'react';
import { Download, Play, Square, Trash2 } from 'lucide-react';
import {
  ActivityEvent, AppSettings, AppState, fmtAuec, fmtDuration,
} from '../../shared/types';
import {
  OrientationKey, getGridSpec, resolvePageLayout, withLayoutPage,
} from '../../shared/gridLayout';
import { BlackBoxReplayPanel } from './BlackBoxReplayPanel';
import { GridCanvas } from './GridCanvas';

export const RECORDER_GRID_LABELS: Record<string, string> = {
  'run-timer': 'RUN TIMER 計時器',
  'current-session': 'CURRENT SESSION 航段',
  'hourly-earnings': 'HOURLY EARNINGS 結算',
  ledger: '收支明細 LEDGER',
  timeline: 'TIMELINE 時間軸',
  history: 'HISTORY 歷史航段',
  blackbox: 'BLACKBOX 黑盒子',
};


function EventLabelEditor({ sessionId, event }: { sessionId: string; event: ActivityEvent }) {
  const [value, setValue] = useState(event.label ?? '未分類');
  useEffect(() => { setValue(event.label ?? '未分類'); }, [event.label]);
  const save = () => { void window.mfdApi?.updateEventLabel(sessionId, event.id, value); };
  return (
    <span className="label-editor">
      <input type="text" value={value} aria-label="收支標籤"
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        className="label-editor-input" />
      {event.missionName && !event.labelEdited && <span className="note">自動關聯</span>}
    </span>
  );
}

export function RecorderView({
  state, editMode = false, orientation = 'portrait',
  onUpdateSettings = () => undefined,
}: {
  state: AppState;
  editMode?: boolean;
  orientation?: OrientationKey;
  onUpdateSettings?: (partial: Partial<AppSettings>) => void;
}) {
  const [runName, setRunName] = useState('');
  const [exportMsg, setExportMsg] = useState('');
  const [, setNowTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setNowTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const cur = state.currentSession;
  const run = state.activeRun;
  const now = Date.now();
  const signed = (v: number | null) => (v === null ? '--' : `${v > 0 ? '+' : ''}${fmtAuec(v)}`);
  const cls = (v: number | null) => (v === null ? '' : v >= 0 ? 'pos' : 'neg');

  const doExport = async (format: 'json' | 'csv') => {
    const path = await window.mfdApi?.exportSessions(format);
    setExportMsg(path ? `已匯出：${path}` : '匯出失敗（非 Electron 環境）');
  };

  const panels: Record<string, React.ReactNode> = {
    'run-timer': (
      <section className="panel">
        <h2>單趟任務／跑商計時器 RUN TIMER</h2>
        {run ? (
          <div className="run-timer-row">
            <div className="stat-tile stat-tile-run"><div className="label">{run.name} · 進行中</div>
              <div className="big-num">{fmtDuration(now - run.startedAt)}</div></div>
            <div className="stat-tile stat-tile-run"><div className="label">單趟淨收支</div>
              <div className={`big-num stat-num-md ${cls(run.netAuec)}`}>{signed(run.netAuec)} <small>aUEC</small></div></div>
            <div className="stat-tile stat-tile-run"><div className="label">單趟時薪（結束結算）</div>
              <div className="big-num stat-num-md">-- <small>aUEC/hr</small></div></div>
            <button className="btn danger" onClick={() => void window.mfdApi?.endRun()}>
              <Square size={14} /> 結束計時
            </button>
          </div>
        ) : (
          <div className="action-row action-row-flush">
            <input type="text" placeholder="名稱（例：賞金、運貨）" value={runName}
              onChange={(e) => setRunName(e.target.value)} className="text-input-md" />
            <button className="btn primary" onClick={() => void window.mfdApi?.startRun(runName)}>
              <Play size={14} /> 開始計時
            </button>
            <span className="note">開始/結束時自動記錄 aUEC 餘額；淨收支即時顯示，時薪於結束時結算。</span>
          </div>
        )}
      </section>
    ),
    'current-session': (
      <section className="panel">
        <h2>進行中航段 CURRENT SESSION {cur?.recovered ? '（已從未正常結束紀錄恢復）' : ''}</h2>
        {cur ? (
          <div className="kpi-grid">
            {[
              ['時長（遊戲中）', `${fmtDuration(cur.activeDurationMs ?? 0)}${cur.paused ? ' 已暫停' : ''}`],
              ['飛船', cur.shipName ?? '--'],
              ['目前 aUEC 餘額', fmtAuec(state.snapshot.walletAuec)],
              ['本航段淨收支', signed(cur.netAuec)],
              ['每小時收益（整點結算）', cur.auecPerHour === null
                ? '--（未滿 1 小時）'
                : `${fmtAuec(cur.auecPerHour)} aUEC/hr（第 ${cur.hourlyEarnings?.length ?? 0} 小時）`],
              ['極速', `${cur.maxSpeedMps.toFixed(0)} m/s`],
              ['最大 G 力', `${cur.maxG.toFixed(1)} G`],
              ['警告次數', String(cur.alertCount)],
              ['事件數', String(cur.events.length)],
              ['最後位置', cur.lastLocation ?? '--'],
              ['追蹤合約', cur.lastContractTitle ?? '--'],
              ['Shard', cur.shardLabel ?? '--'],
              ['最低 Server FPS', cur.minServerFps !== null && cur.minServerFps !== undefined
                ? cur.minServerFps.toFixed(1) : '--'],
            ].map(([label, value]) => (
              <div key={label} className="stat-tile"><div className="label">{label}</div>
                <div className="stat-value">{value}</div></div>
            ))}
          </div>
        ) : <p className="note">尚無進行中航段。</p>}
        {cur && cur.locationsVisited && cur.locationsVisited.length > 0 && (
          <p className="note session-locations">
            到訪位置：{cur.locationsVisited.join(' › ')}
          </p>
        )}
        <div className="action-row">
          <button className="btn" onClick={() => void window.mfdApi?.newSession()}>結束並開新場次</button>
          <button className="btn" onClick={() => void doExport('json')}><Download size={14} /> 匯出 JSON</button>
          <button className="btn" onClick={() => void doExport('csv')}><Download size={14} /> 匯出 CSV</button>
          <span className="note">每 {state.settings.autoFlushSeconds} 秒自動存檔（atomic write），30K／當機後啟動自動恢復。</span>
          {exportMsg && <span className="note">{exportMsg}</span>}
        </div>
        {state.settings.simulatorScenario !== null && (
        <div className="action-row action-row-tight">
          <span className="label action-label">模擬事件：</span>
          <button className="btn" onClick={() => void window.mfdApi?.simulatorEvent('mission-complete')}>模擬任務完成</button>
          <button className="btn" onClick={() => void window.mfdApi?.simulatorEvent('auec-gain')}>任務獎金 +45,000</button>
          <button className="btn" onClick={() => void window.mfdApi?.simulatorEvent('auec-spend')}>支出 −12,000</button>
          <button className="btn" onClick={() => void window.mfdApi?.simulatorEvent('kill')}>模擬擊殺</button>
          <button className="btn" onClick={() => void window.mfdApi?.simulatorEvent('vehicle-destroy')}>模擬軟死</button>
        </div>
        )}
      </section>
    ),
    'hourly-earnings': (
      <section className="panel">
        <h2>每小時結算 HOURLY EARNINGS</h2>
        {cur && (
          <p className="note">
            本小時累計：{fmtDuration((cur.activeDurationMs ?? 0) % 3_600_000)} / 60:00
            {cur.paused ? '（已暫停）' : ''}
          </p>
        )}
        {cur && cur.hourlyEarnings && cur.hourlyEarnings.length > 0 ? (
          <table className="data-table">
            <thead><tr><th>小時</th><th>時段</th><th>淨收支 aUEC/hr</th></tr></thead>
            <tbody>
              {[...cur.hourlyEarnings].reverse().map((h) => (
                <tr key={h.index}>
                  <td>第 {h.index} 小時</td>
                  <td>{new Date(h.startedAt).toLocaleTimeString('zh-TW', { hour12: false })}
                    {' – '}{new Date(h.endedAt).toLocaleTimeString('zh-TW', { hour12: false })}</td>
                  <td className={cls(h.netAuec)}>{signed(h.netAuec)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="note">未滿 1 小時，尚無結算；每滿 1 小時自動結算一筆，不即時估算。</p>}
      </section>
    ),
    ledger: (
      <section className="panel">
        <h2>收支明細（標籤可編輯）</h2>
        {cur && cur.events.some((e) => e.type === 'AUEC_CHANGE') ? (
          <table className="data-table">
            <thead><tr><th>時間</th><th>金額</th><th>標籤／任務</th></tr></thead>
            <tbody>
              {[...cur.events].reverse().filter((e) => e.type === 'AUEC_CHANGE').slice(0, 60).map((e) => (
                <tr key={e.id}>
                  <td>{new Date(e.timestamp).toLocaleTimeString('zh-TW', { hour12: false })}</td>
                  <td className={cls(e.auecDelta ?? null)}>{signed(e.auecDelta ?? null)}</td>
                  <td><EventLabelEditor sessionId={cur.id} event={e} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="note">尚無收支。任務完成後入帳會自動標記任務名，解析不到標「未分類」，可直接改。</p>}
      </section>
    ),
    timeline: (
      <section className="panel">
        <h2>事件時間軸 TIMELINE</h2>
        <div className="timeline">
          {cur && cur.events.length > 0 ? [...cur.events].reverse().slice(0, 120).map((e) => (
            <div className="ev" key={e.id}>
              <time>{new Date(e.timestamp).toLocaleTimeString('zh-TW', { hour12: false })}</time>
              <span className="ev-type">{e.type}</span>
              <span>{e.title}
                {e.label ? <span className="note"> · [{e.label}]</span> : null}
                {e.detail ? <span className="note"> · {e.detail}</span> : null}</span>
            </div>
          )) : <p className="note">{state.settings.simulatorScenario !== null ? '尚無事件。觸發上方模擬事件即可驗收。' : '尚無事件。'}</p>}
        </div>
      </section>
    ),
    history: (
      <section className="panel">
        <h2>歷史航段 HISTORY</h2>
        {state.sessions.length === 0 ? <p className="note">尚無歷史航段（「結束並開新場次」封存目前航段；關閉程式只暫停、重開續計）。</p> : (
          <table className="data-table">
            <thead><tr><th>開始</th><th>飛船</th><th>淨收支</th><th>aUEC/hr</th><th>事件</th><th /></tr></thead>
            <tbody>
              {state.sessions.map((s) => (
                <tr key={s.id}>
                  <td>{new Date(s.startedAt).toLocaleString('zh-TW', { hour12: false })}</td>
                  <td>{s.shipName ?? '--'}</td>
                  <td className={cls(s.netAuec)}>{signed(s.netAuec)}</td>
                  <td>{fmtAuec(s.auecPerHour)}</td>
                  <td>{s.events.length}</td>
                  <td>
                    <button className="btn" title="刪除此航段"
                      onClick={() => void window.mfdApi?.deleteSession(s.id)}>
                      <Trash2 size={13} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {cur && cur.runs.length > 0 && (
          <>
            <h2 className="panel-subhead">本航段 Run 紀錄</h2>
            <table className="data-table">
              <thead><tr><th>名稱</th><th>耗時</th><th>淨收支</th><th>aUEC/hr</th></tr></thead>
              <tbody>
                {cur.runs.map((r) => (
                  <tr key={r.id}>
                    <td>{r.name}{r.endedAt === null ? '（進行中）' : ''}</td>
                    <td>{fmtDuration((r.endedAt ?? now) - r.startedAt)}</td>
                    <td className={cls(r.netAuec)}>{signed(r.netAuec)}</td>
                    <td>{fmtAuec(r.auecPerHour)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
    ),
    blackbox: <BlackBoxReplayPanel state={state} />,
  };
  const profiles = state.settings.layoutProfiles;
  return (
    <div className="recorder-page grid-page-scroll">
      <GridCanvas ariaLabel="Recorder layout"
        spec={getGridSpec(orientation, 'recorder')}
        items={resolvePageLayout(profiles, orientation, 'recorder')}
        editMode={editMode} labels={RECORDER_GRID_LABELS}
        onChange={(items) => onUpdateSettings({
          layoutProfiles: withLayoutPage(profiles, orientation, 'recorder', items),
        })}
        renderItem={(item) => panels[item.id]} />
    </div>
  );
}
