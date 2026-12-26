import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Download, Play, Square, Trash2, X } from 'lucide-react';
import {
  ActivityEvent, AppSettings, AppState, fmtAuec, fmtDuration,
} from '../../shared/types';
import {
  OrientationKey, getGridSpec, resolvePageLayout, withLayoutPage,
} from '../../shared/gridLayout';
import { BlackBoxReplayPanel } from './BlackBoxReplayPanel';
import { useConfirmGuard } from './useConfirmGuard';
import { GridCanvas } from './GridCanvas';
import {
  I18nKey, UiLanguage, t, uiLangFromState,
} from '../../shared/i18n';

export const RECORDER_GRID_LABELS: Record<string, string> = {
  'run-timer': 'RUN TIMER 計時器',
  'current-session': 'CURRENT SESSION 航段',
  'hourly-earnings': 'HOURLY EARNINGS 結算',
  ledger: '收支明細 LEDGER',
  timeline: 'TIMELINE 時間軸',
  history: 'HISTORY 歷史航段',
  blackbox: 'BLACKBOX 黑盒子',
};

/** Localized grid labels; zh-TW returns the legacy constant as-is. */
export function recorderGridLabels(lang: UiLanguage): Record<string, string> {
  if (lang === 'zh-TW') return RECORDER_GRID_LABELS;
  return {
    'run-timer': t(lang, 'recorder.gridRunTimer'),
    'current-session': t(lang, 'recorder.gridCurrentSession'),
    'hourly-earnings': t(lang, 'recorder.gridHourlyEarnings'),
    ledger: t(lang, 'recorder.gridLedger'),
    timeline: t(lang, 'recorder.gridTimeline'),
    history: t(lang, 'recorder.gridHistory'),
    blackbox: t(lang, 'recorder.gridBlackbox'),
  };
}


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

/** Rendered preset label keys; saved value stays the zh-TW preset. */
const PRESET_LABEL_KEYS: Record<string, I18nKey> = {
  '合約獎勵': 'recorder.presetContractReward',
  '購物': 'recorder.presetShopping',
  '販售': 'recorder.presetSelling',
  '船艦維護': 'recorder.presetShipMaintenance',
  '跑商採礦': 'recorder.presetTradingMining',
  '罰單費用': 'recorder.presetFinesFees',
  '其他': 'recorder.presetOther',
};

function EventLabelEditor({ sessionId, event, lang }: {
  sessionId: string; event: ActivityEvent; lang: UiLanguage;
}) {
  const [value, setValue] = useState(event.label ?? '未分類');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number; width: number } | null>(null);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { setValue(event.label ?? '未分類'); }, [event.label]);
  useEffect(() => { if (!open) setActiveIndex(-1); }, [open]);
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
    const positionMenu = () => {
      const wrap = wrapRef.current;
      if (!wrap || typeof window === 'undefined') return;
      const rect = wrap.getBoundingClientRect();
      const menuW = Math.max(rect.width, 148);
      const estH = AUEC_LABEL_PRESETS.length * 30 + 12;
      const margin = 8;
      let left = rect.left;
      if (left + menuW > window.innerWidth - margin) {
        left = window.innerWidth - menuW - margin;
      }
      if (left < margin) left = margin;
      let top = rect.bottom + 3;
      if (top + estH > window.innerHeight - margin && rect.top - estH - 3 >= margin) {
        top = rect.top - estH - 3;
      } else if (top + estH > window.innerHeight - margin) {
        top = Math.max(margin, window.innerHeight - estH - margin);
      }
      setMenuPos({ left: Math.round(left), top: Math.round(top), width: Math.round(menuW) });
    };
    positionMenu();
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
    window.addEventListener('resize', positionMenu);
    window.addEventListener('scroll', positionMenu, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', positionMenu);
      window.removeEventListener('scroll', positionMenu, true);
    };
  }, [open]);
  // Stored label data stays zh-TW; only the rendered default
  // '未分類' placeholder localizes, so blur-save never rewrites it.
  const displayValue = value === '未分類'
    ? t(lang, 'recorder.uncategorized') : value;
  const selectPreset = (preset: string) => {
    setValue(preset);
    setOpen(false);
    setActiveIndex(-1);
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
        <input ref={inputRef} type="text" value={displayValue}
          aria-label={t(lang, 'recorder.labelAria')}
          role="combobox" aria-haspopup="listbox" aria-expanded={open}
          aria-controls={menuId}
          aria-activedescendant={open && activeIndex >= 0
            ? `${menuId}-opt-${activeIndex}` : undefined}
          autoComplete="off"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              if (open && activeIndex >= 0
                && activeIndex < AUEC_LABEL_PRESETS.length) {
                e.preventDefault();
                selectPreset(AUEC_LABEL_PRESETS[activeIndex]);
              } else {
                (e.target as HTMLInputElement).blur();
              }
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setOpen(false);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              if (!open) {
                setOpen(true);
                setActiveIndex(0);
              } else {
                setActiveIndex((idx) => (idx + 1) % AUEC_LABEL_PRESETS.length);
              }
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              if (!open) {
                setOpen(true);
                setActiveIndex(AUEC_LABEL_PRESETS.length - 1);
              } else {
                setActiveIndex((idx) => (
                  idx <= 0 ? AUEC_LABEL_PRESETS.length - 1 : idx - 1
                ));
              }
            } else if (open && e.key === 'Home') {
              e.preventDefault();
              setActiveIndex(0);
            } else if (open && e.key === 'End') {
              e.preventDefault();
              setActiveIndex(AUEC_LABEL_PRESETS.length - 1);
            }
          }}
          className="label-editor-input label-combobox" />
        <button type="button" className="label-combobox-toggle"
          aria-label={t(lang, 'recorder.expandLabelsAria')}
          aria-haspopup="listbox"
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
            aria-label={t(lang, 'recorder.labelListAria')}
            style={menuPos ? { position: 'fixed', left: menuPos.left, top: menuPos.top, minWidth: menuPos.width, right: 'auto' } : undefined}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setOpen(false);
                inputRef.current?.focus();
              }
            }}>
            {AUEC_LABEL_PRESETS.map((preset, idx) => (
              <button key={preset} id={`${menuId}-opt-${idx}`}
                type="button" role="option"
                aria-selected={preset === value}
                className={`label-combobox-option${idx === activeIndex ? ' is-active' : ''}`}
                // preventDefault stops input blur-save of the old
                // value racing the preset commit on click.
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => selectPreset(preset)}>
                {t(lang, PRESET_LABEL_KEYS[preset])}
              </button>
            ))}
          </span>
        )}
      </span>
      {event.missionName && !event.labelEdited && (
        <span className="note">{t(lang, 'recorder.autoLinked')}</span>
      )}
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
  const lang = uiLangFromState(state);
  const dateLocale = lang === 'en' ? 'en-US' : 'zh-TW';
  const [runName, setRunName] = useState('');
  const [exportMsg, setExportMsg] = useState('');
  // TASK-010S4 HISTORY expansion (one session + its ×N groups).
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<string[]>([]);
  const deleteGuard = useConfirmGuard<string>({ timeoutMs: 6000, attrName: 'data-delete-confirm' });
  const [timelineOpen, setTimelineOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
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
    setExportMsg(path
      ? t(lang, 'recorder.exportedTo', { path })
      : t(lang, 'recorder.exportFailed'));
  };

  const panels: Record<string, React.ReactNode> = {
    'run-timer': (
      <section className="panel">
        <h2>{t(lang, 'recorder.runTimerTitle')}</h2>
        {run ? (
          <div className="run-timer-row">
            <div className="stat-tile stat-tile-run"><div className="label">
                {t(lang, 'recorder.runActive', { name: run.name })}
              </div>
              <div className="big-num">{fmtDuration(now - run.startedAt)}</div></div>
            <div className="stat-tile stat-tile-run"><div className="label">{t(lang, 'recorder.runNet')}</div>
              <div className={`big-num stat-num-md ${cls(run.netAuec)}`}>{signed(run.netAuec)} <small>aUEC</small></div></div>
            <div className="stat-tile stat-tile-run"><div className="label">{t(lang, 'recorder.runPerHour')}</div>
              <div className="big-num stat-num-md">
                {(() => {
                  const elapsedMs = Math.max(0, now - run.startedAt);
                  if (elapsedMs < 60_000) {
                    return <small>{t(lang, 'recorder.runPerHourUnderMin')}</small>;
                  }
                  if (run.netAuec === null) {
                    return <>-- <small>aUEC/hr</small></>;
                  }
                  const estRate = Math.round(run.netAuec / (elapsedMs / 3_600_000));
                  return <>{fmtAuec(estRate)} <small>{t(lang, 'recorder.runPerHourEstSuffix')}</small></>;
                })()}
              </div></div>
            <button type="button" className="btn danger" onClick={() => void window.mfdApi?.endRun()}>
              <Square size={14} /> {t(lang, 'recorder.endRun')}
            </button>
          </div>
        ) : (
          <div className="action-row action-row-flush">
            <input type="text" value={runName}
              placeholder={t(lang, 'recorder.runNamePlaceholder')}
              onChange={(e) => setRunName(e.target.value)} className="text-input-md" />
            <button type="button" className="btn primary" onClick={() => void window.mfdApi?.startRun(runName)}>
              <Play size={14} /> {t(lang, 'recorder.startRun')}
            </button>
            <span className="note">{t(lang, 'recorder.runHint')}</span>
          </div>
        )}
      </section>
    ),
    'current-session': (
      <section className="panel">
        <h2>{t(lang, 'recorder.currentSessionTitle')} {cur?.recovered
          ? t(lang, 'recorder.recoveredSuffix') : ''}</h2>
        {cur ? (
          <div className="kpi-grid">
            {[
              [t(lang, 'recorder.durationInGame'),
                `${fmtDuration(cur.activeDurationMs ?? 0)}${cur.paused ? t(lang, 'recorder.pausedSuffix') : ''}`],
              [t(lang, 'recorder.ship'), cur.shipName ?? '--'],
              [t(lang, 'recorder.sessionNet'), signed(cur.netAuec)],
              [t(lang, 'recorder.perHourSettled'), cur.auecPerHour === null
                ? t(lang, 'recorder.perHourUnderHour')
                : t(lang, 'recorder.perHourValue', {
                  value: fmtAuec(cur.auecPerHour),
                  hour: cur.hourlyEarnings?.length ?? 0,
                })],
              [t(lang, 'recorder.maxSpeed'), `${cur.maxSpeedMps.toFixed(0)} m/s`],
              [t(lang, 'recorder.maxG'), `${cur.maxG.toFixed(1)} G`],
              [t(lang, 'recorder.alertCount'), String(cur.alertCount)],
              [t(lang, 'recorder.eventCount'), String(cur.events.length)],
              [t(lang, 'recorder.lastLocation'), cur.lastLocation ?? '--'],
              [t(lang, 'recorder.trackedContract'), cur.lastContractTitle ?? '--'],
              [t(lang, 'recorder.minServerFps'),
                cur.minServerFps !== null && cur.minServerFps !== undefined
                  ? cur.minServerFps.toFixed(1) : '--'],
            ].map(([label, value]) => (
              <div key={label} className="stat-tile"><div className="label">{label}</div>
                <div className="stat-value">{value}</div></div>
            ))}
          </div>
        ) : <p className="note">{t(lang, 'recorder.noCurrentSession')}</p>}
        <div className="action-row">
          <button type="button" className="btn" onClick={() => void window.mfdApi?.newSession()}>
            {t(lang, 'recorder.newSession')}
          </button>
          <button type="button" className="btn" onClick={() => void doExport('json')}><Download size={14} /> {t(lang, 'recorder.exportJson')}</button>
          <button type="button" className="btn" onClick={() => void doExport('csv')}><Download size={14} /> {t(lang, 'recorder.exportCsv')}</button>
          <span className="note">
            {t(lang, 'recorder.autoSaveNote', {
              seconds: state.settings.autoFlushSeconds,
            })}
          </span>
          {exportMsg && <span className="note" role="status" aria-live="polite">{exportMsg}</span>}
        </div>
        {state.settings.simulatorScenario !== null && (
        <div className="action-row action-row-tight">
          <span className="label action-label">{t(lang, 'recorder.simEvents')}</span>
          <button type="button" className="btn" onClick={() => void window.mfdApi?.simulatorEvent('mission-complete')}>{t(lang, 'recorder.simMissionComplete')}</button>
          <button type="button" className="btn" onClick={() => void window.mfdApi?.simulatorEvent('auec-gain')}>{t(lang, 'recorder.simMissionReward')}</button>
          <button type="button" className="btn" onClick={() => void window.mfdApi?.simulatorEvent('auec-spend')}>{t(lang, 'recorder.simSpend')}</button>
          <button type="button" className="btn" onClick={() => void window.mfdApi?.simulatorEvent('kill')}>{t(lang, 'recorder.simKill')}</button>
          <button type="button" className="btn" onClick={() => void window.mfdApi?.simulatorEvent('vehicle-destroy')}>{t(lang, 'recorder.simSoftDeath')}</button>
        </div>
        )}
      </section>
    ),
    'hourly-earnings': (
      <section className="panel">
        <h2>{t(lang, 'recorder.hourlyTitle')}</h2>
        {cur && (
          <p className="note">
            {t(lang, 'recorder.hourlyProgress', {
              value: fmtDuration((cur.activeDurationMs ?? 0) % 3_600_000),
            })} / 60:00
            {cur.paused ? t(lang, 'recorder.pausedParen') : ''}
          </p>
        )}
        {cur && cur.hourlyEarnings && cur.hourlyEarnings.length > 0 ? (
          <table className="data-table">
            <thead><tr>
                <th>{t(lang, 'recorder.hourCol')}</th>
                <th>{t(lang, 'recorder.periodCol')}</th>
                <th>{t(lang, 'recorder.netPerHourCol')}</th>
              </tr></thead>
            <tbody>
              {[...cur.hourlyEarnings].reverse().map((h) => (
                <tr key={h.index}>
                  <td>{t(lang, 'recorder.hourIndex', { index: h.index })}</td>
                  <td>{new Date(h.startedAt).toLocaleTimeString(dateLocale, { hour12: false })}
                    {' – '}{new Date(h.endedAt).toLocaleTimeString(dateLocale, { hour12: false })}</td>
                  <td className={cls(h.netAuec)}>{signed(h.netAuec)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="note">{t(lang, 'recorder.hourlyEmpty')}</p>}
      </section>
    ),
    ledger: (
      <section className="panel">
        <h2>{t(lang, 'recorder.ledgerTitle')}</h2>
        {cur && cur.events.some((e) => e.type === 'AUEC_CHANGE') ? (
          <table className="data-table ledger-table">
            <thead><tr>
                <th>{t(lang, 'recorder.timeCol')}</th>
                <th>{t(lang, 'recorder.amountCol')}</th>
                <th>{t(lang, 'recorder.labelMissionCol')}</th>
              </tr></thead>
            <tbody>
              {[...cur.events].reverse().filter((e) => e.type === 'AUEC_CHANGE').slice(0, 60).map((e) => (
                <tr key={e.id}>
                  <td className="ledger-time">{new Date(e.timestamp).toLocaleTimeString(dateLocale, { hour12: false })}</td>
                  <td className={`ledger-amount ${cls(e.auecDelta ?? null)}`}>{signed(e.auecDelta ?? null)}</td>
                  <td><EventLabelEditor sessionId={cur.id} event={e} lang={lang} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="note">{t(lang, 'recorder.ledgerEmpty')}</p>}
      </section>
    ),
    timeline: (
      <section className={`panel recorder-collapsible${timelineOpen ? ' is-open' : ''}`}>
        <button type="button" className="panel-toggle"
          aria-expanded={timelineOpen}
          onClick={() => setTimelineOpen((v) => !v)}>
          <h2>{t(lang, 'recorder.timelineTitle')}</h2>
          <ChevronDown size={16} aria-hidden="true"
            className={`panel-chevron${timelineOpen ? ' open' : ''}`} />
        </button>
        <div className="panel-collapsible-body" hidden={!timelineOpen}>
          <div className="timeline">
            {cur && cur.events.length > 0 ? [...cur.events].reverse().slice(0, 120).map((e) => (
              <div className="ev" key={e.id}>
                <time>{new Date(e.timestamp).toLocaleTimeString(dateLocale, { hour12: false })}</time>
                <span className="ev-type">{e.type}</span>
                <span>{e.title}
                  {e.label ? <span className="note"> · [{e.label}]</span> : null}
                  {e.detail ? <span className="note"> · {e.detail}</span> : null}</span>
              </div>
            )) : <p className="note">{state.settings.simulatorScenario !== null
                ? t(lang, 'recorder.timelineEmptySim')
                : t(lang, 'recorder.timelineEmpty')}</p>}
          </div>
        </div>
      </section>
    ),
    history: (
      <section className={`panel recorder-collapsible${historyOpen ? ' is-open' : ''}`}>
        <button type="button" className="panel-toggle"
          aria-expanded={historyOpen}
          onClick={() => setHistoryOpen((v) => !v)}>
          <h2>{t(lang, 'recorder.historyTitle')}</h2>
          <ChevronDown size={16} aria-hidden="true"
            className={`panel-chevron${historyOpen ? ' open' : ''}`} />
        </button>
        <div className="panel-collapsible-body" hidden={!historyOpen}>
          {state.sessions.length === 0
            ? <p className="note">{t(lang, 'recorder.historyEmpty')}</p> : (
          <div className="history-scroll">
            <table className="data-table history-table">
              <thead><tr>
                  <th>{t(lang, 'recorder.startCol')}</th>
                  <th>{t(lang, 'recorder.ship')}</th>
                  <th>{t(lang, 'recorder.netCol')}</th>
                  <th>aUEC/hr</th>
                  <th>{t(lang, 'recorder.eventsCol')}</th>
                  <th />
                </tr></thead>
              <tbody>
                {state.sessions.map((s) => {
                  const expanded = expandedSessionId === s.id;
                  const groups = expanded
                    ? collapseSimilarEvents([...s.events].reverse()) : [];
                  return (
                    <React.Fragment key={s.id}>
                      <tr>
                        <td className="history-time-cell">{new Date(s.startedAt).toLocaleString(dateLocale, { hour12: false })}</td>
                        <td className="history-ship-cell" title={s.shipName ?? undefined}>{s.shipName ?? '--'}</td>
                        <td className={`history-num-cell ${cls(s.netAuec)}`}>{signed(s.netAuec)}</td>
                        <td className="history-num-cell">{fmtAuec(s.auecPerHour)}</td>
                        <td className="history-events-cell">
                          <button type="button" className="btn history-expand-btn"
                            aria-expanded={expanded}
                            title={expanded
                              ? t(lang, 'recorder.collapseEvents')
                              : t(lang, 'recorder.expandEvents')}
                            onClick={() => setExpandedSessionId(
                              expanded ? null : s.id,
                            )}>
                            {s.events.length} {expanded ? '▾' : '▸'}
                          </button>
                        </td>
                        <td>
                          {deleteGuard.isPending(s.id) ? (
                            <button type="button"
                              data-delete-confirm={s.id}
                              aria-disabled={deleteGuard.isArming(s.id) || undefined}
                              className={`btn danger history-delete-btn is-confirming${deleteGuard.isArming(s.id) ? ' is-arming' : ''}`}
                              title={deleteGuard.isArming(s.id)
                                ? t(lang, 'app.confirmArmingTitle')
                                : t(lang, 'recorder.confirmDelete')}
                              aria-label={t(lang, 'recorder.confirmDelete')}
                              onClick={() => deleteGuard.handleClick(s.id, () => {
                                void window.mfdApi?.deleteSession(s.id);
                              })}>
                              <span className="trash-confirm-icon" aria-hidden="true">
                                <Trash2 size={13} />
                                <X size={15} className="trash-confirm-cross" strokeWidth={2.4} />
                              </span>
                            </button>
                          ) : (
                            <button type="button" className="btn history-delete-btn"
                              title={t(lang, 'recorder.deleteSession')}
                              aria-label={t(lang, 'recorder.deleteSession')}
                              onClick={() => deleteGuard.handleClick(s.id, () => {
                                void window.mfdApi?.deleteSession(s.id);
                              })}>
                              <Trash2 size={13} aria-hidden="true" />
                            </button>
                          )}
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="history-events-row">
                          <td colSpan={6}>
                            <div className="history-events">
                              {groups.length === 0
                                ? <span className="note">
                                      {t(lang, 'recorder.noEventsInSession')}
                                    </span>
                                : groups.map((g, gi) => {
                                  const groupKey = `${s.id}:${gi}:${g.key}`;
                                  const groupOpen = expandedGroups.includes(groupKey);
                                  const head = g.event;
                                  return (
                                    <div className="history-event-group" key={groupKey}>
                                      <div className="ev">
                                        <time>{new Date(head.timestamp).toLocaleTimeString(dateLocale, { hour12: false })}</time>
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
                                            title={groupOpen
                                              ? t(lang, 'recorder.collapseSameEvents')
                                              : t(lang, 'recorder.expandSameEvents')}
                                            onClick={() => toggleGroup(groupKey)}>
                                            ×{g.count} {groupOpen ? '▾' : '▸'}
                                          </button>
                                        )}
                                      </div>
                                      {g.count > 1 && groupOpen && g.events.map((e) => (
                                        <div className="ev history-event-child" key={e.id}>
                                          <time>{new Date(e.timestamp).toLocaleTimeString(dateLocale, { hour12: false })}</time>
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
            <h2 className="panel-subhead">{t(lang, 'recorder.runsTitle')}</h2>
            <table className="data-table">
              <thead><tr>
                <th>{t(lang, 'recorder.nameCol')}</th>
                <th>{t(lang, 'recorder.durationCol')}</th>
                <th>{t(lang, 'recorder.netCol')}</th>
                <th>aUEC/hr</th>
              </tr></thead>
              <tbody>
                {cur.runs.map((r) => (
                  <tr key={r.id}>
                    <td>{r.name}{r.endedAt === null
                      ? t(lang, 'recorder.runInProgressSuffix') : ''}</td>
                    <td>{fmtDuration((r.endedAt ?? now) - r.startedAt)}</td>
                    <td className={cls(r.netAuec)}>{signed(r.netAuec)}</td>
                    <td>{fmtAuec(r.auecPerHour)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        </div>
      </section>
    ),
    blackbox: <BlackBoxReplayPanel state={state} />,
  };
  const profiles = state.settings.layoutProfiles;
  return (
    <div className="recorder-page grid-page-scroll">
      <GridCanvas ariaLabel="Recorder layout" lang={lang}
        spec={getGridSpec(orientation, 'recorder')}
        items={resolvePageLayout(profiles, orientation, 'recorder')}
        editMode={editMode} labels={recorderGridLabels(lang)}
        onChange={(items) => onUpdateSettings({
          layoutProfiles: withLayoutPage(profiles, orientation, 'recorder', items),
        })}
        renderItem={(item) => panels[item.id]} />
    </div>
  );
}
