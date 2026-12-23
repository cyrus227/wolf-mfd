import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  ActivityEvent, FlightSession, HourlyEarning, RunSegment, TelemetrySnapshot,
} from '../../shared/types';
import { shardChipLabel } from '../../shared/shard';
import { isTelemetryGated } from '../../shared/types';

// 飛行與活動紀錄器：aUEC 淨收支 / 每小時收益（每滿 1 小時結算一次，不即時跳動）、
// 任務關聯與收支標籤、Run Timer、事件時間軸、30 秒 auto-flush（atomic write）、
// 啟動恢復未結束 session、JSON/CSV 匯出。

let seq = 0;
const uid = (now: number) => `${now}-${seq++}`;

export function computeNet(start: number | null, end: number | null): number | null {
  if (start === null || end === null) return null;
  return end - start;
}

export function computePerHour(net: number | null, startedAt: number, endedAt: number): number | null {
  if (net === null) return null;
  const hours = (endedAt - startedAt) / 3600000;
  if (hours <= 0) return null;
  return net / hours;
}

/**
 * TASK-010S4 smart no-contract default label for an AUEC_CHANGE
 * (mission match, when present, always wins over this):
 * - on foot, spending -> 購物
 * - on foot or in ship, income -> 販售
 * - in ship and landed, spending -> 船艦維護
 * - otherwise (inShip unknown, or airborne spending) -> 未分類
 */
export function defaultAuecLabel(
  delta: number, inShip: boolean | null, isLanded: boolean | null,
): string {
  if (delta < 0 && inShip === false) return '購物';
  if (delta > 0 && (inShip === false || inShip === true)) return '販售';
  if (delta < 0 && inShip === true && isLanded === true) return '船艦維護';
  return '未分類';
}

/** Auto-assigned labels a later mission match may still overwrite. */
export const AUTO_AUEC_LABELS = new Set([
  '未分類', '購物', '販售', '船艦維護',
]);

export const HOUR_MS = 3600000;
/** TASK-010S3: same-direction AUEC_CHANGE merge sliding window. */
export const AUEC_MERGE_WINDOW_MS = 60_000;

/** 依收支事件推算某時刻餘額（startAuec + 該時刻前所有 AUEC_CHANGE）。 */
export function balanceAt(session: Pick<FlightSession, 'startAuec' | 'events'>, at: number): number | null {
  if (session.startAuec === null) return null;
  let bal = session.startAuec;
  for (const e of session.events) {
    if (e.type === 'AUEC_CHANGE' && e.auecDelta !== undefined && e.timestamp <= at) bal += e.auecDelta;
  }
  return bal;
}

/** Balance at an active-time mark; unstamped legacy events use wall time. */
export function balanceAtActive(
  session: Pick<FlightSession, 'startedAt' | 'startAuec' | 'events'>,
  activeMs: number,
  wallAt: number,
): number | null {
  if (session.startAuec === null) return null;
  let bal = session.startAuec;
  for (const e of session.events) {
    if (e.type !== 'AUEC_CHANGE' || e.auecDelta === undefined) continue;
    const at = typeof e.activeDurationMs === 'number'
      ? e.activeDurationMs <= activeMs : e.timestamp <= wallAt;
    if (at) bal += e.auecDelta;
  }
  return bal;
}

/**
 * 每小時結算：自 session 開始起算，每滿 1 小時一筆（該小時淨收支 = aUEC/hr）。
 * 未滿 1 小時回傳空陣列；顯示端以最後一筆為「每小時收益」，不即時估算。
 */
export function computeHourlyEarnings(
  session: Pick<FlightSession, 'startedAt' | 'startAuec' | 'events'>
    & Partial<Pick<FlightSession, 'activeDurationMs'>>,
  now: number,
): HourlyEarning[] {
  // TASK-010S3: hourly settlement counts active in-game time only;
  // paused (disconnect/FRONT_END/LOADING/MFD closed) time never
  // completes an hour. Legacy sessions without the field use wall time.
  const elapsed = typeof session.activeDurationMs === 'number'
    ? session.activeDurationMs : now - session.startedAt;
  const fullHours = Math.floor(elapsed / HOUR_MS);
  const out: HourlyEarning[] = [];
  for (let i = 1; i <= fullHours; i++) {
    const startedAt = session.startedAt + (i - 1) * HOUR_MS;
    const endedAt = session.startedAt + i * HOUR_MS;
    // Hour 1 starts at startAuec directly: income at active 0 counts.
    const startAuec = i === 1 ? session.startAuec
      : balanceAtActive(session, (i - 1) * HOUR_MS, startedAt);
    const endAuec = balanceAtActive(session, i * HOUR_MS, endedAt);
    out.push({
      index: i, startedAt, endedAt, startAuec, endAuec,
      netAuec: computeNet(startAuec, endAuec),
    });
  }
  return out;
}

export function finalizeRun(run: RunSegment, endedAt: number, endAuec: number | null): RunSegment {
  const net = computeNet(run.startAuec, endAuec);
  return { ...run, endedAt, endAuec, netAuec: net, auecPerHour: computePerHour(net, run.startedAt, endedAt) };
}

export function finalizeSession(session: FlightSession, endedAt: number): FlightSession {
  const net = computeNet(session.startAuec, session.endAuec);
  const hourlyEarnings = computeHourlyEarnings(session, endedAt);
  return {
    ...session, endedAt, netAuec: net, hourlyEarnings,
    // 只顯示最後一個完整小時的結算；未滿 1 小時為 null，不以短時間外推。
    auecPerHour: hourlyEarnings.length ? hourlyEarnings[hourlyEarnings.length - 1].netAuec : null,
  };
}

/** 舊版 session JSON 相容：補上新欄位預設值。 */
export function normalizeSession(session: FlightSession): FlightSession {
  return {
    ...session,
    hourlyEarnings: Array.isArray(session.hourlyEarnings) ? session.hourlyEarnings : [],
    paused: session.paused !== false,
    activeDurationMs: typeof session.activeDurationMs === 'number'
      && Number.isFinite(session.activeDurationMs) && session.activeDurationMs >= 0
      ? session.activeDurationMs
      : (session.endedAt ? Math.max(0, session.endedAt - session.startedAt) : 0),
    events: Array.isArray(session.events) ? session.events : [],
    runs: Array.isArray(session.runs) ? session.runs : [],
    locationsVisited: Array.isArray(session.locationsVisited)
      ? session.locationsVisited.filter((x) => typeof x === 'string').slice(-50) : [],
  };
}

/** 模擬事件標記（Simulator 按鈕產生）：歷史清理與統計一律排除。 */
export function isSimulatedEvent(e: ActivityEvent): boolean {
  return e.id.startsWith('sim-') || e.missionId === 'sim-mission'
    || /[（(]SIM[）)]/.test(e.title ?? '') || /[（(]SIM[）)]/.test(e.missionName ?? '')
    || /[（(]SIM[）)]/.test(e.label ?? '') || e.detail === 'SIM'
    || /模擬/.test(e.title ?? '');
}

/**
 * 歷史模擬資料清理：移除模擬事件；事件全為模擬（或無實機 aUEC 依據）的
 * session 整筆移除。實機 session 只剝除模擬事件並重算 alertCount。
 */
export function cleanSimulatedSessions(
  sessions: FlightSession[],
): { sessions: FlightSession[]; removedSessions: number; removedEvents: number } {
  let removedSessions = 0; let removedEvents = 0;
  const out: FlightSession[] = [];
  for (const s of sessions) {
    const simEvents = s.events.filter(isSimulatedEvent);
    if (!simEvents.length) { out.push(s); continue; }
    removedEvents += simEvents.length;
    const kept = s.events.filter((e) => !isSimulatedEvent(e));
    const hasRealBasis = s.startAuec !== null || kept.some((e) => e.type === 'AUEC_CHANGE');
    if (!kept.length && !hasRealBasis) { removedSessions += 1; continue; }
    out.push({ ...s, events: kept, alertCount: kept.filter((e) => e.type === 'ALERT').length });
  }
  return { sessions: out, removedSessions, removedEvents };
}

export class SessionRecorder {
  current: FlightSession | null = null;
  activeRun: RunSegment | null = null;
  private lastAuec: number | null = null;
  private lastActiveSnapshotAt: number | null = null;
  /** 最近完成/獎勵的任務，供正收入自動關聯（解析不到不填，不編造）。 */
  private lastMission: { name: string | null; missionId: string | null; at: number; rewardAuec: number | null } | null = null;

  start(now = Date.now(), shipName: string | null = null, auec: number | null = null): FlightSession {
    this.current = {
      id: uid(now), startedAt: now, endedAt: null, shipName,
      startAuec: auec, endAuec: auec, netAuec: null, auecPerHour: null, hourlyEarnings: [],
      activeDurationMs: 0, paused: true,
      maxSpeedMps: 0, maxG: 0, alertCount: 0, events: [], runs: [],
      lastLocation: null, locationsVisited: [], lastContractTitle: null,
      shardLabel: null, minServerFps: null,
    };
    this.lastAuec = auec;
    this.lastMission = null;
    this.lastActiveSnapshotAt = null;
    return this.current;
  }

  restore(session: FlightSession): void {
    this.current = {
      ...normalizeSession(session), recovered: true, endedAt: null, paused: true,
    };
    this.lastAuec = session.endAuec;
    this.lastActiveSnapshotAt = null; // restored paused
    const openRun = session.runs.find((r) => r.endedAt === null);
    this.activeRun = openRun ?? null;
  }

  /** TASK-010S3: accumulate active in-game time (runtime-gated). */
  addActiveTime(ms: number): void {
    if (!this.current || !Number.isFinite(ms) || ms <= 0) return;
    this.current.activeDurationMs = (this.current.activeDurationMs ?? 0) + ms;
  }

  /** Pause marker: next active snapshot starts a fresh interval. */
  pauseActive(): void {
    this.lastActiveSnapshotAt = null;
    if (this.current) this.current.paused = true;
  }

  /** 每個 snapshot 更新統計；aUEC 變動時自動寫入收支時間軸。 */
  update(snapshot: TelemetrySnapshot): void {
    if (!this.current) this.start(snapshot.timestamp, snapshot.shipName, snapshot.walletAuec);
    const s = this.current!;
    // TASK-010S3: active time only while live gRPC connected+ungated.
    const active = snapshot.source === 'grpc' && snapshot.connected
      && !isTelemetryGated(snapshot);
    if (active) {
      s.paused = false;
      if (this.lastActiveSnapshotAt !== null) {
        this.addActiveTime(snapshot.timestamp - this.lastActiveSnapshotAt);
      }
      this.lastActiveSnapshotAt = snapshot.timestamp;
    } else {
      this.pauseActive();
    }
    if (snapshot.shipName) s.shipName = snapshot.shipName;
    // 5.0 context 本機紀錄：location / tracked contract / shard / server FPS。
    // 永不記錄 player_name / telemetryPassphrase（snapshot 本身亦不含）。
    if (snapshot.location) {
      s.lastLocation = snapshot.location;
      const visited = Array.isArray(s.locationsVisited) ? s.locationsVisited : [];
      if (!visited.includes(snapshot.location)) {
        visited.push(snapshot.location);
        s.locationsVisited = visited.slice(-50);
      } else {
        s.locationsVisited = visited;
      }
    }
    if (snapshot.trackedContract?.title) s.lastContractTitle = snapshot.trackedContract.title;
    if (snapshot.shardName || snapshot.shardId) {
      s.shardLabel = shardChipLabel(snapshot.shardName, snapshot.shardId);
    }
    const serverFps = snapshot.debugInfo?.serverFps;
    if (serverFps !== null && serverFps !== undefined && Number.isFinite(serverFps)) {
      s.minServerFps = s.minServerFps === null || s.minServerFps === undefined
        ? serverFps : Math.min(s.minServerFps, serverFps);
    }
    if (snapshot.ship.speedMps !== null) s.maxSpeedMps = Math.max(s.maxSpeedMps, snapshot.ship.speedMps);
    if (snapshot.ship.gForce !== null) s.maxG = Math.max(s.maxG, Math.abs(snapshot.ship.gForce));
    if (snapshot.walletAuec !== null) {
      if (s.startAuec === null) s.startAuec = snapshot.walletAuec;
      if (this.lastAuec !== null && snapshot.walletAuec !== this.lastAuec) {
        const delta = snapshot.walletAuec - this.lastAuec;
        const mission = delta > 0 ? this.matchMission(snapshot.timestamp, delta) : null;
        this.addEvent({
          id: uid(snapshot.timestamp), timestamp: snapshot.timestamp, type: 'AUEC_CHANGE',
          title: delta > 0 ? `aUEC 收入 +${Math.round(delta).toLocaleString('en-US')}` : `aUEC 支出 ${Math.round(delta).toLocaleString('en-US')}`,
          auecDelta: delta, auecBalance: snapshot.walletAuec,
          activeDurationMs: s.activeDurationMs ?? 0,
          label: mission?.name ?? defaultAuecLabel(
            delta, snapshot.inShip, snapshot.ship.isLanded,
          ),
          missionName: mission?.name ?? undefined,
          missionId: mission?.missionId ?? undefined,
        });
      }
      this.lastAuec = snapshot.walletAuec;
      s.endAuec = snapshot.walletAuec;
    }
    // 淨收支即時更新；每小時收益只在每滿 1 小時結算，不即時跳動。
    s.netAuec = computeNet(s.startAuec, s.endAuec);
    s.hourlyEarnings = computeHourlyEarnings(s, snapshot.timestamp);
    s.auecPerHour = s.hourlyEarnings.length
      ? s.hourlyEarnings[s.hourlyEarnings.length - 1].netAuec : null;
    if (this.activeRun) {
      // Run 時薪於結束時結算，進行中不即時估算。
      this.activeRun = {
        ...this.activeRun, endAuec: s.endAuec,
        netAuec: computeNet(this.activeRun.startAuec, s.endAuec),
      };
    }
  }

  addEvent(event: ActivityEvent): void {
    if (!this.current) this.start(event.timestamp);
    // TASK-010S3: 1-min sliding-window merge for consecutive
    // same-direction AUEC_CHANGE; window resets on every merge.
    if (event.type === 'AUEC_CHANGE' && event.auecDelta) {
      const prev = [...this.current!.events].reverse()
        .find((e) => e.type === 'AUEC_CHANGE' && e.auecDelta);
      const prevAt = prev ? (prev.updatedAt ?? prev.timestamp) : null;
      if (prev && prevAt !== null && !prev.labelEdited
        && Math.sign(prev.auecDelta!) === Math.sign(event.auecDelta)
        && event.timestamp - prevAt >= 0
        && event.timestamp - prevAt <= AUEC_MERGE_WINDOW_MS) {
        prev.auecDelta = prev.auecDelta! + event.auecDelta;
        prev.auecBalance = event.auecBalance ?? prev.auecBalance;
        prev.updatedAt = event.timestamp;
        prev.timestamp = event.timestamp;
        prev.activeDurationMs = event.activeDurationMs ?? prev.activeDurationMs;
        prev.title = prev.auecDelta > 0
          ? `aUEC 收入 +${Math.round(prev.auecDelta).toLocaleString('en-US')}`
          : `aUEC 支出 ${Math.round(prev.auecDelta).toLocaleString('en-US')}`;
        // TASK-010S4: smart auto labels (購物/販售/船艦維護/未分類)
        // still yield to a mission match; manual labels never do
        // (labelEdited already excluded this merge branch).
        if ((!prev.label || AUTO_AUEC_LABELS.has(prev.label))
          && event.label && !AUTO_AUEC_LABELS.has(event.label)) {
          prev.label = event.label;
          prev.missionName = event.missionName ?? prev.missionName;
          prev.missionId = event.missionId ?? prev.missionId;
        }
        if ((!prev.label || AUTO_AUEC_LABELS.has(prev.label))
          && prev.auecDelta > 0) {
          const mission = this.matchMission(event.timestamp, prev.auecDelta);
          if (mission) {
            prev.label = mission.name;
            prev.missionName = mission.name;
            prev.missionId = mission.missionId ?? prev.missionId;
          }
        }
        return;
      }
    }
    // 同一任務的完成/獎勵通知可能重複出現（通知佇列）：15 秒內同 missionId+type 去重。
    if ((event.type === 'MISSION_COMPLETED' || event.type === 'MISSION_REWARD') && event.missionId) {
      const dup = this.current!.events.some((e) =>
        e.type === event.type && e.missionId === event.missionId &&
        Math.abs(e.timestamp - event.timestamp) < 15000);
      if (dup) return;
    }
    this.current!.events.push(event);
    if (event.type === 'MISSION_COMPLETED' || event.type === 'MISSION_REWARD') {
      this.lastMission = {
        name: event.missionName ?? this.lastMission?.name ?? null,
        missionId: event.missionId ?? this.lastMission?.missionId ?? null,
        at: event.timestamp,
        rewardAuec: event.rewardAuec ?? this.lastMission?.rewardAuec ?? null,
      };
      this.retroLabelMission(event.timestamp);
    }
    if (event.type === 'ALERT') this.current!.alertCount += 1;
    if (this.current!.events.length > 2000) this.current!.events.splice(0, this.current!.events.length - 2000);
  }

  /** 正收入關聯：10 分鐘內完成的任務（獎勵金額相符優先，否則最近完成者）。 */
  private matchMission(at: number, delta: number): { name: string; missionId: string | null } | null {
    const m = this.lastMission;
    if (!m || !m.name) return null;
    if (at - m.at > 10 * 60000 || at < m.at - 120000) return null;
    if (m.rewardAuec !== null && Math.abs(m.rewardAuec - delta) > 1 && at - m.at > 120000) return null;
    return { name: m.name, missionId: m.missionId };
  }

  /** 任務完成/獎勵事件可能晚於入帳：回頭標記最近一筆自動標籤正收入（不覆寫手動標籤）。 */
  private retroLabelMission(at: number): void {
    const m = this.lastMission;
    if (!m || !m.name || !this.current) return;
    // 只回頭標記緊鄰完成時刻的入帳（30 秒內），或金額與獎勵通知相符者，
    // 避免把稍早的無關收入誤標到此任務。
    const candidates = this.current.events.filter((e) =>
      e.type === 'AUEC_CHANGE' && (e.auecDelta ?? 0) > 0 && !e.labelEdited &&
      (!e.label || AUTO_AUEC_LABELS.has(e.label)) &&
      (Math.abs(e.timestamp - at) <= 30000 ||
        (m.rewardAuec !== null && Math.abs((e.auecDelta ?? 0) - m.rewardAuec) <= 1 &&
          Math.abs(e.timestamp - at) <= 10 * 60000)));
    if (!candidates.length) return;
    const exact = m.rewardAuec !== null
      ? candidates.find((e) => Math.abs((e.auecDelta ?? 0) - m.rewardAuec!) <= 1)
      : undefined;
    const target = exact ?? candidates[candidates.length - 1];
    target.label = m.name;
    target.missionName = m.name;
    if (m.missionId) target.missionId = m.missionId;
  }

  /** 編輯某筆收支標籤（current session）；回傳是否找到。 */
  updateEventLabel(eventId: string, label: string): boolean {
    const ev = this.current?.events.find((e) => e.id === eventId);
    if (!ev) return false;
    ev.label = label.trim() || '未分類';
    ev.labelEdited = true;
    return true;
  }

  startRun(name: string, now = Date.now()): RunSegment {
    if (!this.current) this.start(now);
    if (this.activeRun) this.endRun(now);
    const run: RunSegment = {
      id: uid(now), name: name || '未命名跑商', startedAt: now, endedAt: null,
      startAuec: this.lastAuec, endAuec: this.lastAuec, netAuec: null, auecPerHour: null,
    };
    this.activeRun = run;
    this.current!.runs.push(run);
    this.addEvent({ id: uid(now), timestamp: now, type: 'RUN_START', title: `開始計時：${run.name}` });
    return run;
  }

  endRun(now = Date.now()): RunSegment | null {
    if (!this.activeRun || !this.current) return null;
    const done = finalizeRun(this.activeRun, now, this.lastAuec);
    const idx = this.current.runs.findIndex((r) => r.id === done.id);
    if (idx >= 0) this.current.runs[idx] = done;
    this.activeRun = null;
    this.addEvent({
      id: uid(now), timestamp: now, type: 'RUN_END',
      title: `結束計時：${done.name}`,
      detail: done.netAuec !== null ? `淨收支 ${Math.round(done.netAuec).toLocaleString('en-US')} aUEC` : undefined,
    });
    return done;
  }

  finish(now = Date.now()): FlightSession | null {
    if (!this.current) return null;
    if (this.activeRun) this.endRun(now);
    this.current.paused = true;
    const done = finalizeSession(this.current, now);
    this.current = null;
    this.lastActiveSnapshotAt = null;
    this.lastAuec = null;
    this.lastMission = null;
    return done;
  }
}

// ---------- 匯出格式（純函數，可測試） ----------

const csvCell = (v: unknown): string => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function sessionsToCsv(sessions: FlightSession[]): string {
  const header = [
    'session_id', 'started_at', 'ended_at', 'ship', 'start_auec', 'end_auec',
    'net_auec', 'auec_per_hour', 'max_speed_mps', 'max_g', 'alert_count', 'event_count',
    'last_location', 'locations_visited', 'last_contract_title', 'shard_label', 'min_server_fps',
  ].join(',');
  const rows = sessions.map((s) => [
    s.id, new Date(s.startedAt).toISOString(),
    s.endedAt ? new Date(s.endedAt).toISOString() : '',
    s.shipName ?? '', s.startAuec, s.endAuec, s.netAuec,
    s.auecPerHour !== null ? Math.round(s.auecPerHour) : '',
    s.maxSpeedMps.toFixed(1), s.maxG.toFixed(2), s.alertCount, s.events.length,
    s.lastLocation ?? '', (s.locationsVisited ?? []).join(' > '),
    s.lastContractTitle ?? '', s.shardLabel ?? '',
    s.minServerFps !== null && s.minServerFps !== undefined ? s.minServerFps : '',
  ].map(csvCell).join(','));
  const eventHeader = 'session_id,timestamp,type,title,detail,auec_delta,auec_balance,label,mission_name,mission_id,reward_auec';
  const eventRows: string[] = [];
  for (const s of sessions) {
    for (const e of s.events) {
      eventRows.push([
        s.id, new Date(e.timestamp).toISOString(), e.type, e.title, e.detail ?? '',
        e.auecDelta ?? '', e.auecBalance ?? '', e.label ?? '', e.missionName ?? '',
        e.missionId ?? '', e.rewardAuec ?? '',
      ].map(csvCell).join(','));
    }
  }
  const hourlyHeader = 'session_id,hour_index,started_at,ended_at,start_auec,end_auec,net_auec_per_hour';
  const hourlyRows: string[] = [];
  for (const s of sessions) {
    for (const h of s.hourlyEarnings ?? []) {
      hourlyRows.push([
        s.id, h.index, new Date(h.startedAt).toISOString(), new Date(h.endedAt).toISOString(),
        h.startAuec ?? '', h.endAuec ?? '', h.netAuec ?? '',
      ].map(csvCell).join(','));
    }
  }
  return [header, ...rows, '', eventHeader, ...eventRows, '', hourlyHeader, ...hourlyRows].join('\n') + '\n';
}

export function sessionsToJson(sessions: FlightSession[]): string {
  return JSON.stringify({ exportedAt: new Date().toISOString(), sessions }, null, 2);
}

// ---------- 檔案持久化 ----------

/** TASK-013: history kept in memory / IPC state is capped at 200. */
export const MAX_HISTORY_SESSIONS = 200;

export class SessionFileStore {
  constructor(private dir: string) {}

  private get currentPath() { return path.join(this.dir, 'current-session.json'); }
  private get historyPath() { return path.join(this.dir, 'sessions.json'); }

  private atomicWrite(file: string, content: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, file);
  }

  /** auto-flush：進行中 session 增量寫入（atomic，避免當機損毀）。 */
  flushCurrent(session: FlightSession | null): void {
    if (!session) return;
    this.atomicWrite(this.currentPath, JSON.stringify(session));
  }

  clearCurrent(): void {
    try { fs.unlinkSync(this.currentPath); } catch { /* 不存在即可 */ }
  }

  /** 啟動恢復：若有未正常結束的 current-session，回傳它。 */
  loadUnfinished(): FlightSession | null {
    try {
      const raw = fs.readFileSync(this.currentPath, 'utf8');
      const parsed = JSON.parse(raw) as FlightSession;
      if (parsed && typeof parsed.startedAt === 'number' && !parsed.endedAt) return normalizeSession(parsed);
    } catch { /* 無檔案或損毀 → 視為無恢復 */ }
    return null;
  }

  loadHistory(): FlightSession[] {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.historyPath, 'utf8')) as FlightSession[];
      return Array.isArray(parsed)
        ? parsed.slice(0, MAX_HISTORY_SESSIONS).map(normalizeSession)
        : [];
    } catch { return []; }
  }

  /** 清理歷史模擬資料：有變更時先備份原檔，再寫回清理後內容。 */
  cleanSimulatedHistory(): { sessions: FlightSession[]; removedSessions: number; removedEvents: number; backupPath: string | null } {
    const before = this.loadHistory();
    const result = cleanSimulatedSessions(before);
    let backupPath: string | null = null;
    if (result.removedSessions || result.removedEvents) {
      backupPath = path.join(this.dir, `sessions.backup-${Date.now()}.json`);
      try { fs.copyFileSync(this.historyPath, backupPath); } catch { backupPath = null; }
      this.saveHistory(result.sessions);
    }
    return { ...result, backupPath };
  }

  saveHistory(sessions: FlightSession[]): void {
    this.atomicWrite(this.historyPath, JSON.stringify(sessions, null, 2));
  }
}
