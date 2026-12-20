import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  BlackBoxEvent, BlackBoxRecord, BlackBoxSample, BlackBoxSummary,
  BlackBoxTrigger, BlackBoxTriggerKind, GameDebugTelemetry, Nullable,
  TelemetrySnapshot, isServerDegraded,
} from '../shared/types';
import { computeBlackBoxTrendSummary } from '../shared/blackboxReplay';

// 黑盒子（第三期）：環形緩衝保留觸發前 5 分鐘樣本/事件，觸發後續收 60 秒
// 寫入 userData/blackbox/<id>.json（原子寫入），供 web 回放明細。
// - 樣本 4Hz 降頻（>=250ms 才收）；只餵實機 gRPC 樣本（index.ts 把關，
//   模擬絕不入）。
// - 擷取期間新觸發延長/合併同一筆，不重複建檔。
// - 同類 CRITICAL（同 kind+title）冷卻 120 秒，避免 GPWS 連發洗版。
// - 檔案上限 50，刪最舊；id 白名單防路徑穿越。

export const BLACKBOX_SAMPLE_INTERVAL_MS = 250;
export const BLACKBOX_PRE_MS = 5 * 60 * 1000;
export const BLACKBOX_POST_MS = 60 * 1000;
export const BLACKBOX_CRITICAL_COOLDOWN_MS = 120 * 1000;
export const BLACKBOX_MAX_FILES = 50;
export const BLACKBOX_MAX_EVENTS = 500;
export const BLACKBOX_MANUAL_PRE_MS = 3 * 60 * 1000;
export const BLACKBOX_MANUAL_POST_MS = 3 * 60 * 1000;
export const BLACKBOX_MANUAL_COOLDOWN_MS = 5 * 1000;

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export function isValidBlackBoxId(id: string): boolean {
  return ID_PATTERN.test(id);
}

function finiteOrNull(v: Nullable<number> | undefined, maxAbs = 1e7): Nullable<number> {
  // FLT_MAX 哨兵（太空高度）等異常值視為無資料，不編造。
  return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= maxAbs ? v : null;
}

/** TelemetrySnapshot -> 黑盒子樣本（缺欄位保留 null）。 */
export function sampleFromSnapshot(snap: TelemetrySnapshot): BlackBoxSample {
  return {
    t: snap.timestamp,
    speedMps: finiteOrNull(snap.ship.speedMps),
    altitudeM: finiteOrNull(snap.ship.altitudeM),
    radarAltitudeM: finiteOrNull(snap.ship.radarAltitudeM),
    verticalSpeedMps: finiteOrNull(snap.ship.verticalSpeedMps),
    gForce: finiteOrNull(snap.ship.gForce, 1000),
    inShip: snap.inShip,
    healthPercent: finiteOrNull(snap.character.healthPercent, 1000),
  };
}

interface ServerHealthEntry {
  t: number;
  degraded: boolean;
  serverFps: Nullable<number>;
  packetLossPercent: Nullable<number>;
}

export function serverHealthSummaryFrom(entries: ServerHealthEntry[]): {
  degraded: boolean; minServerFps: Nullable<number>; maxPacketLossPercent: Nullable<number>;
} {
  let minServerFps: Nullable<number> = null;
  let maxPacketLossPercent: Nullable<number> = null;
  for (const e of entries) {
    if (e.serverFps !== null) {
      minServerFps = minServerFps === null ? e.serverFps : Math.min(minServerFps, e.serverFps);
    }
    if (e.packetLossPercent !== null) {
      maxPacketLossPercent = maxPacketLossPercent === null
        ? e.packetLossPercent : Math.max(maxPacketLossPercent, e.packetLossPercent);
    }
  }
  return { degraded: entries.some((e) => e.degraded), minServerFps, maxPacketLossPercent };
}

interface Capture {
  triggers: BlackBoxTrigger[];
  samples: BlackBoxSample[];
  events: BlackBoxEvent[];
  health: ServerHealthEntry[];
  captureUntil: number;
}

export type BlackBoxTriggerResult = 'started' | 'merged' | 'cooldown';

export class BlackBoxRecorder {
  private buffer: BlackBoxSample[] = [];
  private healthBuffer: ServerHealthEntry[] = [];
  private eventBuffer: BlackBoxEvent[] = [];
  private lastSampleAt: Nullable<number> = null;
  private capture: Capture | null = null;
  private summaries: BlackBoxSummary[] = [];
  private lastCriticalAt = new Map<string, number>();
  private lastManualAt: Nullable<number> = null;
  private seq = 0;

  constructor(
    private dir: string,
    private readGameLogExcerpt?: () => string[],
  ) {}

  /** 啟動載入既有清單（摘要）；損壞檔跳過，不刪使用者資料。 */
  loadExisting(): BlackBoxSummary[] {
    this.summaries = [];
    let files: string[] = [];
    try { files = fs.readdirSync(this.dir).filter((f) => f.endsWith('.json')); }
    catch { return this.summaries; }
    for (const file of files) {
      const id = file.slice(0, -'.json'.length);
      if (!isValidBlackBoxId(id)) continue;
      const record = this.readRecord(id);
      if (record) this.summaries.push(toSummary(record));
    }
    this.summaries.sort((a, b) => b.triggeredAt - a.triggeredAt);
    this.pruneFiles();
    return this.listSummaries();
  }

  listSummaries(): BlackBoxSummary[] {
    return [...this.summaries];
  }

  latestSummary(): Nullable<BlackBoxSummary> {
    return this.summaries[0] ?? null;
  }

  get count(): number {
    return this.summaries.length;
  }

  get capturing(): boolean {
    return this.capture !== null;
  }

  /** 完整紀錄（id 白名單防路徑穿越）；不存在/損壞回 null。 */
  getRecord(id: string): Nullable<BlackBoxRecord> {
    if (!isValidBlackBoxId(id)) return null;
    return this.readRecord(id);
  }

  /** 餵樣本（index.ts 僅在 source==='grpc' 時呼叫）。4Hz 降頻 + 5 分鐘環形緩衝。 */
  addSample(sample: BlackBoxSample, debugInfo?: Nullable<GameDebugTelemetry>): void {
    if (this.lastSampleAt !== null
      && sample.t - this.lastSampleAt < BLACKBOX_SAMPLE_INTERVAL_MS) {
      return;
    }
    this.lastSampleAt = sample.t;
    this.buffer.push(sample);
    // 伺服器健康只記在紀錄層（BlackBoxRecord），不進 BlackBoxSample 形狀。
    const health: ServerHealthEntry = {
      t: sample.t,
      degraded: isServerDegraded(debugInfo ?? null),
      serverFps: debugInfo?.serverFps ?? null,
      packetLossPercent: debugInfo?.networkPacketLossPercent ?? null,
    };
    this.healthBuffer.push(health);
    const cutoff = sample.t - BLACKBOX_PRE_MS;
    while (this.buffer.length && this.buffer[0].t < cutoff) this.buffer.shift();
    while (this.healthBuffer.length && this.healthBuffer[0].t < cutoff) this.healthBuffer.shift();
    while (this.eventBuffer.length && this.eventBuffer[0].t < cutoff) this.eventBuffer.shift();
    if (this.capture) {
      this.capture.samples.push(sample);
      this.capture.health.push(health);
      if (sample.t >= this.capture.captureUntil) this.finalize(sample.t);
    }
  }

  /** 警報/活動事件記入（模擬排除由 index.ts 把關）；擷取中即時併入。 */
  recordEvent(event: BlackBoxEvent): void {
    this.eventBuffer.push(event);
    if (this.eventBuffer.length > BLACKBOX_MAX_EVENTS) {
      this.eventBuffer = this.eventBuffer.slice(-BLACKBOX_MAX_EVENTS);
    }
    if (this.capture) {
      this.capture.events.push(event);
      if (this.capture.events.length > BLACKBOX_MAX_EVENTS) {
        this.capture.events = this.capture.events.slice(-BLACKBOX_MAX_EVENTS);
      }
    }
  }

  /**
   * 觸發擷取：保留前 5 分鐘緩衝 + 續收 60 秒。
   * 擷取期間新觸發延長/合併；同類 CRITICAL 冷卻 120 秒內不重複觸發、
   * 也不延長擷取（避免 GPWS 連發把擷取無限延長；警報事件本身仍由
   * recordEvent 記入）。
   */
  trigger(kind: BlackBoxTriggerKind, title: string, at: number): BlackBoxTriggerResult {
    if (kind === 'CRITICAL') {
      const key = `${kind}:${title}`;
      const last = this.lastCriticalAt.get(key);
      if (last !== undefined && at - last < BLACKBOX_CRITICAL_COOLDOWN_MS) {
        return 'cooldown';
      }
      this.lastCriticalAt.set(key, at);
    }
    const trig: BlackBoxTrigger = { kind, title, at };
    this.recordEvent({ t: at, kind: 'trigger', level: null, title, detail: kind });
    if (this.capture) {
      this.capture.triggers.push(trig);
      this.capture.captureUntil = Math.max(this.capture.captureUntil, at + BLACKBOX_POST_MS);
      return 'merged';
    }
    const cutoff = at - BLACKBOX_PRE_MS;
    this.capture = {
      triggers: [trig],
      samples: this.buffer.filter((s) => s.t >= cutoff && s.t <= at),
      events: this.eventBuffer.filter((e) => e.t >= cutoff && e.t <= at),
      health: this.healthBuffer.filter((h) => h.t >= cutoff && h.t <= at),
      captureUntil: at + BLACKBOX_POST_MS,
    };
    return 'started';
  }

  /**
   * 手動標記：擷取前 3 分鐘緩衝 + 後 3 分鐘續收；擷取中再標記合併並
   * 延長 captureUntil 至 at+3 分鐘。5 秒冷卻內不重複標記。
   */
  triggerManual(title = '手動標記', at = Date.now()): BlackBoxTriggerResult {
    if (this.lastManualAt !== null && at - this.lastManualAt < BLACKBOX_MANUAL_COOLDOWN_MS) {
      return 'cooldown';
    }
    this.lastManualAt = at;
    const trig: BlackBoxTrigger = { kind: 'MANUAL', title, at };
    this.recordEvent({ t: at, kind: 'trigger', level: null, title, detail: 'MANUAL' });
    if (this.capture) {
      this.capture.triggers.push(trig);
      this.capture.captureUntil = Math.max(
        this.capture.captureUntil, at + BLACKBOX_MANUAL_POST_MS,
      );
      return 'merged';
    }
    const cutoff = at - BLACKBOX_MANUAL_PRE_MS;
    this.capture = {
      triggers: [trig],
      samples: this.buffer.filter((s) => s.t >= cutoff && s.t <= at),
      events: this.eventBuffer.filter((e) => e.t >= cutoff && e.t <= at),
      health: this.healthBuffer.filter((h) => h.t >= cutoff && h.t <= at),
      captureUntil: at + BLACKBOX_MANUAL_POST_MS,
    };
    return 'started';
  }

  /** 定期檢查：擷取到期但無新樣本（如死亡後 Telemetry 中斷）也要寫檔。 */
  poll(now: number): void {
    if (this.capture && now >= this.capture.captureUntil) this.finalize(now);
  }

  /** 立即寫檔（程式結束時）；無擷取中回 null。 */
  finalizeNow(now = Date.now()): Nullable<BlackBoxRecord> {
    return this.capture ? this.finalize(now) : null;
  }

  private finalize(endedAt: number): BlackBoxRecord {
    const capture = this.capture!;
    this.capture = null;
    const first = capture.triggers[0];
    const id = `bb-${first.at}-${++this.seq}`;
    const samples = [...capture.samples].sort((a, b) => a.t - b.t);
    const serverHealthSummary = serverHealthSummaryFrom(capture.health);
    const events = [...capture.events].sort((a, b) => a.t - b.t);
    const record: BlackBoxRecord = {
      id,
      triggerKind: first.kind,
      title: first.title,
      triggeredAt: first.at,
      startedAt: samples[0]?.t ?? first.at,
      endedAt: samples[samples.length - 1]?.t ?? endedAt,
      sampleCount: samples.length,
      eventCount: events.length,
      triggers: capture.triggers,
      samples,
      events,
      trendSummary: computeBlackBoxTrendSummary(samples, first.at),
      serverHealthSummary,
      serverDegraded: serverHealthSummary.degraded,
    };
    if (capture.triggers.some((tr) => tr.kind === 'MANUAL')) {
      try {
        const excerpt = this.readGameLogExcerpt?.() ?? [];
        if (excerpt.length) record.gameLogExcerpt = excerpt;
      } catch { /* 摘錄失敗不影響紀錄寫入 */ }
    }
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const file = path.join(this.dir, `${id}.json`);
      const tmp = `${file}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(record), 'utf8');
      fs.renameSync(tmp, file); // 原子寫入
    } catch { /* 寫檔失敗不影響即時功能；摘要仍保留於記憶體清單 */ }
    this.summaries = [toSummary(record), ...this.summaries.filter((s) => s.id !== id)]
      .sort((a, b) => b.triggeredAt - a.triggeredAt);
    this.pruneFiles();
    return record;
  }

  /** 檔案上限 50：刪最舊（依 triggeredAt；摘要與檔案同步）。 */
  private pruneFiles(): void {
    if (this.summaries.length <= BLACKBOX_MAX_FILES) return;
    const excess = this.summaries.slice(BLACKBOX_MAX_FILES);
    this.summaries = this.summaries.slice(0, BLACKBOX_MAX_FILES);
    for (const s of excess) {
      if (!isValidBlackBoxId(s.id)) continue;
      try { fs.unlinkSync(path.join(this.dir, `${s.id}.json`)); } catch { /* 已不存在 */ }
    }
  }

  private readRecord(id: string): Nullable<BlackBoxRecord> {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(this.dir, `${id}.json`), 'utf8')) as BlackBoxRecord;
      if (!raw || typeof raw !== 'object' || raw.id !== id
        || typeof raw.triggeredAt !== 'number'
        || !Array.isArray(raw.samples) || !Array.isArray(raw.events)) return null;
      return {
        ...raw,
        triggers: Array.isArray(raw.triggers) ? raw.triggers : [],
        sampleCount: raw.samples.length,
        eventCount: raw.events.length,
      };
    } catch { return null; }
  }
}

function toSummary(record: BlackBoxRecord): BlackBoxSummary {
  return {
    id: record.id,
    triggerKind: record.triggerKind,
    title: record.title,
    triggeredAt: record.triggeredAt,
    startedAt: record.startedAt,
    endedAt: record.endedAt,
    sampleCount: record.sampleCount,
    eventCount: record.eventCount,
  };
}
