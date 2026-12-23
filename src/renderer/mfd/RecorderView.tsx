import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Download, Play, Square, Trash2 } from 'lucide-react';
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


/**
 * TASK-010S4 收支明細 label presets (exact 7). The editor is a
 * combobox: pick a preset from the dropdown or type any custom
 * label manually; free text is always accepted. TASK-010S4B: the
 * dropdown is a custom MFD-themed dark combobox (no native
 * datalist element, whose Chromium autofill turned the input white).
 */
export const AUEC_LABEL_PRESETS = [
  '合約獎勵', '購物', '販售', '船艦維護', '跑商採礦', '罰單費用', '其他',
] as const;

/** Spec export name (TASK-010S4 review); same presets as above. */
export const LEDGER_LABEL_PRESETS = AUEC_LABEL_PRESETS;

function EventLabelEditor({ sessionId, event }: { sessionId: string; event: ActivityEvent }) {
  const [value, setValue] = useState(event.label ?? '未分類');
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { setValue(event.label ?? '未分類'); }, [event.label]);
  const save = (next: string) => {
    void window.mfdApi?.updateEventLabel(sessionId, event.id, next);
  };
  const menuId = `label-presets-${event.id}`;
  // Outside click closes the menu; listener exists only while open
  // and is always removed on close/unmount. Escape is handled at
  // document level too: opening via the toggle while the input is
  // unfocused leaves focus outside the wrap, so the wrap's own
  // key handlers would never see Escape.
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current
        && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);
  const selectPreset = (preset: string) => {
    setValue(preset);
    setOpen(false);
    save(preset);
    inputRef.current?.focus();
  };
  return (
    <span className="label-editor">
      <span className="label-combobox-wrap" ref={wrapRef}
        onBlur={(e) => {
          // Focus moving inside the combobox (input/toggle/option)
          // is not a commit; leaving it entirely commits free text
          // once and closes the menu.
          if (wrapRef.current?.contains(e.relatedTarget as Node)) return;
          setOpen(false);
          save(value);
        }}>
        <input ref={inputRef} type="text" value={value} aria-label="收支標籤"
          role="combobox" aria-haspopup="listbox" aria-expanded={open}
          aria-controls={menuId} autoComplete="off"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setOpen(false);
            if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); }
          }}
          className="label-editor-input label-combobox" />
        <button type="button" className="label-combobox-toggle"
          aria-label="展開標籤清單" aria-haspopup="listbox"
          aria-expanded={open} aria-controls={menuId}
          // Keep focus (and the uncommitted free text) in the input
          // so blur-save cannot race the toggle click.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => setOpen((prev) => !prev)}
          onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
        {open && (
          <span className="label-combobox-menu" id={menuId} role="listbox"
            aria-label="標籤清單"
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setOpen(false);
                inputRef.current?.focus();
              }
            }}>
            {AUEC_LABEL_PRESETS.map((preset) => (
              <button key={preset} type="button" role="option"
                aria-selected={preset === value}
                className="label-combobox-option"
                // preventDefault stops input blur-save of the old
                // value racing the preset commit on click.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => selectPreset(preset)}>
                {preset}
              </button>
            ))}
          </span>
        )}
      </span>
      {event.missionName && !event.labelEdited && <span className="note">自動關聯</span>}
    </span>
  );
}

export interface CollapsedEventGroup {
  key: string;
  /** First event of the run (representative row). */
  event: ActivityEvent;
  events: ActivityEvent[];
  count: number;
  /** Summed aUEC delta when every event in the run carries one. */
  totalDelta: number | null;
}

/**
 * TASK-010S4 HISTORY: collapse consecutive similar events (same
 * type and same label-or-title) into one ×N group. Non-consecutive
 * repeats stay separate so the timeline order is never rewritten.
 */
export function collapseSimilarEvents(
  events: ActivityEvent[],
): CollapsedEventGroup[] {
  const groups: CollapsedEventGroup[] = [];
  for (const event of events) {
    const signature = `${event.type}|${event.label ?? event.title}`;
    const last = groups[groups.length - 1];
    if (last && last.key === signature) {
      last.events.push(event);
      last.count += 1;
      last.totalDelta = last.totalDelta !== null
        && typeof event.auecDelta === 'number'
        ? last.totalDelta + event.auecDelta : null;
    } else {
      groups.push({
        key: signature,
        event,
        events: [event],
        count: 1,
        totalDelta: typeof event.auecDelta === 'number'
          ? event.auecDelta : null,
      });
    }
  }
  return groups;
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
  // TASK-010S4 HISTORY expansion (one session + its ×N groups).
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<string[]>([]);
  const toggleGroup = (key: string) => setExpandedGroups((prev) => (
    prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
  ));
  const [, setNowTick] = useState(0);
  // TASK-013: the 1 Hz tick only drives the active-run duration;
  // run it only while a run is active, clear immediately otherwise.
  const hasActiveRun = Boolean(state.activeRun);
  useEffect(() => {
    if (!hasActiveRun) return undefined;
    const id = setInterval(() => setNowTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [hasActiveRun]);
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
              ['最低 Server FPS', cur.minServerFps !== null && cur.minServerFps !== undefined
                ? cur.minServerFps.toFixed(1) : '--'],
            ].map(([label, value]) => (
              <div key={label} className="stat-tile"><div className="label">{label}</div>
                <div className="stat-value">{value}</div></div>
            ))}
          </div>
        ) : <p className="note">尚無進行中航段。</p>}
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
          <table className="data-table ledger-table">
            <thead><tr><th>時間</th><th>金額</th><th>標籤／任務</th></tr></thead>
            <tbody>
              {[...cur.events].reverse().filter((e) => e.type === 'AUEC_CHANGE').slice(0, 60).map((e) => (
                <tr key={e.id}>
                  <td className="ledger-time">{new Date(e.timestamp).toLocaleTimeString('zh-TW', { hour12: false })}</td>
                  <td className={`ledger-amount ${cls(e.auecDelta ?? null)}`}>{signed(e.auecDelta ?? null)}</td>
                  <td><EventLabelEditor sessionId={cur.id} event={e} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="note">尚無收支。任務完成後入帳會自動標記任務名；無合約時依情境自動標籤，標籤可下拉選或直接輸入。</p>}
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
          <div className="history-scroll">
            <table className="data-table history-table">
              <thead><tr><th>開始</th><th>飛船</th><th>淨收支</th><th>aUEC/hr</th><th>事件</th><th /></tr></thead>
              <tbody>
                {state.sessions.map((s) => {
                  const expanded = expandedSessionId === s.id;
                  const groups = expanded
                    ? collapseSimilarEvents([...s.events].reverse()) : [];
                  return (
                    <React.Fragment key={s.id}>
                      <tr>
                        <td>{new Date(s.startedAt).toLocaleString('zh-TW', { hour12: false })}</td>
                        <td>{s.shipName ?? '--'}</td>
                        <td className={cls(s.netAuec)}>{signed(s.netAuec)}</td>
                        <td>{fmtAuec(s.auecPerHour)}</td>
                        <td>
                          <button type="button" className="btn history-expand-btn"
                            aria-expanded={expanded}
                            title={expanded ? '收起事件' : '展開事件'}
                            onClick={() => setExpandedSessionId(
                              expanded ? null : s.id,
                            )}>
                            {s.events.length} {expanded ? '▾' : '▸'}
                          </button>
                        </td>
                        <td>
                          <button className="btn" title="刪除此航段"
                            onClick={() => void window.mfdApi?.deleteSession(s.id)}>
                            <Trash2 size={13} />
                          </button>
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="history-events-row">
                          <td colSpan={6}>
                            <div className="history-events">
                              {groups.length === 0
                                ? <span className="note">此航段無事件。</span>
                                : groups.map((g, gi) => {
                                  const groupKey = `${s.id}:${gi}:${g.key}`;
                                  const groupOpen = expandedGroups.includes(groupKey);
                                  const head = g.event;
                                  return (
                                    <div className="history-event-group" key={groupKey}>
                                      <div className="ev">
                                        <time>{new Date(head.timestamp).toLocaleTimeString('zh-TW', { hour12: false })}</time>
                                        <span className="ev-type">{head.type}</span>
                                        <span>{head.title}
                                          {head.label ? <span className="note"> · [{head.label}]</span> : null}
                                          {g.count > 1 && g.totalDelta !== null
                                            ? <span className={cls(g.totalDelta)}> {signed(g.totalDelta)}</span>
                                            : null}
                                        </span>
                                        {g.count > 1 && (
                                          <button type="button"
                                            className="btn history-group-btn"
                                            aria-expanded={groupOpen}
                                            title={groupOpen ? '收起相同事件' : '展開相同事件'}
                                            onClick={() => toggleGroup(groupKey)}>
                                            ×{g.count} {groupOpen ? '▾' : '▸'}
                                          </button>
                                        )}
                                      </div>
                                      {g.count > 1 && groupOpen && g.events.map((e) => (
                                        <div className="ev history-event-child" key={e.id}>
                                          <time>{new Date(e.timestamp).toLocaleTimeString('zh-TW', { hour12: false })}</time>
                                          <span className="ev-type">{e.type}</span>
                                          <span>{e.title}
                                            {e.label ? <span className="note"> · [{e.label}]</span> : null}
                                            {e.detail ? <span className="note"> · {e.detail}</span> : null}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  );
                                })}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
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
