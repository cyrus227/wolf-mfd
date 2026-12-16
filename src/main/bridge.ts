import * as crypto from 'node:crypto';
import * as http from 'node:http';
import {
  ActivityEvent, BlackBoxRecord, BlackBoxSummary, ContractBlueprintDrop,
  ContractStatsSummary, FlightSession, Nullable, PlaystyleStat, TelemetrySnapshot,
  WebsiteImportSummary,
  WOLFSC_SITE_ORIGIN,
} from '../shared/types';
import { parseShardDisplay } from '../shared/shard';
import { computeContractStats, isSimulatorEvent } from '../shared/contractStats';
import { groupPlaystyles } from '../shared/playstyle';
import { APP_VERSION } from '../shared/version';

// 網站橋接 API（WolfSCTool 雙向共享資料）。
// 安全邊界：
// - 預設關閉；開啟後僅監聽 127.0.0.1（loopback），不對外網開放。
// - CORS 只允許使用者網站 origin（https://cyrus227.github.io）。
// - 所有端點需 token（Authorization: Bearer <token> 或 X-Wolf-Token）。
// - 回應只含遊戲/紀錄摘要：不含 .proto 路徑、檔案路徑、個人資訊、token。
// - 不上傳任何資料到外部；網站主動 fetch 本機 API、POST 摘要回來。

export const BRIDGE_ALLOWED_ORIGIN = WOLFSC_SITE_ORIGIN;
const MAX_BODY_BYTES = 256 * 1024;
// 回應上限：避免 session/events 累積後 /api/state、/api/sessions 膨脹。
export const BRIDGE_MAX_SESSIONS = 100;
export const BRIDGE_MAX_EVENTS_PER_SESSION = 500;
export const BRIDGE_MAX_RUNS_PER_SESSION = 200;
export const BRIDGE_MAX_HOURLY_PER_SESSION = 168;
/** 黑盒子單筆回放樣本上限（正常 6 分鐘 × 4Hz = 1440，夾限防異常檔膨脹）。 */
export const BRIDGE_MAX_BLACKBOX_SAMPLES = 2000;

export function generateBridgeToken(): string {
  return crypto.randomBytes(24).toString('base64url');
}

export function isAllowedOrigin(origin: string | undefined | null): boolean {
  return origin === BRIDGE_ALLOWED_ORIGIN;
}

export function tokenMatches(provided: string | undefined | null, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function numOrNull(v: unknown, max = 1e12, integer = true): Nullable<number> {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < 0) return null;
  const clamped = Math.min(n, max);
  return integer ? Math.floor(clamped) : clamped;
}

function nameList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const item of v) {
    const name = typeof item === 'string'
      ? item
      : item && typeof item === 'object'
        ? String((item as Record<string, unknown>).name ?? '')
        : '';
    const clean = name.trim().slice(0, 120);
    if (clean) out.push(clean);
    if (out.length >= 200) break;
  }
  return out;
}

function contractBlueprintDrops(v: unknown): ContractBlueprintDrop[] {
  if (!Array.isArray(v)) return [];
  const out: ContractBlueprintDrop[] = [];
  for (const item of v) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const contract = String(o.contract ?? '').trim().slice(0, 160);
    if (!contract || !Array.isArray(o.blueprints)) continue;
    const blueprints: { name: string; found: boolean }[] = [];
    for (const bp of o.blueprints) {
      if (!bp || typeof bp !== 'object') continue;
      const b = bp as Record<string, unknown>;
      const name = String(b.name ?? '').trim().slice(0, 120);
      if (name) blueprints.push({ name, found: b.found === true });
      if (blueprints.length >= 50) break;
    }
    if (blueprints.length) out.push({ contract, blueprints });
    if (out.length >= 200) break;
  }
  return out;
}

/** 網站 POST /api/import 淨化：只留白名單欄位，型別/長度全夾限，未知欄位丟棄。 */
export function sanitizeWebsiteImport(input: unknown, now = Date.now()): WebsiteImportSummary | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const o = input as Record<string, unknown>;
  // 允許 { summary: {...} } 包裝或直接傳摘要物件。
  const src = (o.summary && typeof o.summary === 'object' && !Array.isArray(o.summary))
    ? o.summary as Record<string, unknown> : o;
  return {
    blueprintsObtained: numOrNull(src.blueprintsObtained),
    blueprintsTotal: numOrNull(src.blueprintsTotal),
    trackedItems: numOrNull(src.trackedItems),
    contractsAccepted: numOrNull(src.contractsAccepted),
    contractsCompleted: numOrNull(src.contractsCompleted),
    contractsFailed: numOrNull(src.contractsFailed),
    estimatedIncomeAuec: numOrNull(src.estimatedIncomeAuec),
    playtimeHours: numOrNull(src.playtimeHours, 1e6, false),
    blueprintNames: nameList(src.blueprintNames ?? src.blueprints),
    trackedItemNames: nameList(src.trackedItemNames ?? src.trackedItemsList),
    contractBlueprintDrops: contractBlueprintDrops(src.contractBlueprintDrops),
    updatedAt: now,
  };
}

const CONTRACT_TYPES = new Set(['MISSION_ACCEPTED', 'MISSION_COMPLETED', 'MISSION_FAILED', 'MISSION_REWARD']);

function sanitizeEvent(e: ActivityEvent): Record<string, unknown> {
  // 不外送 detail（可能含本機路徑等雜訊）；只留網站需要的欄位。
  return {
    id: e.id, timestamp: e.timestamp, type: e.type, title: e.title,
    auecDelta: e.auecDelta ?? null, auecBalance: e.auecBalance ?? null,
    label: e.label ?? null, missionName: e.missionName ?? null,
    missionId: e.missionId ?? null, rewardAuec: e.rewardAuec ?? null,
  };
}

export function sanitizeSession(s: FlightSession): Record<string, unknown> {
  return {
    id: s.id, startedAt: s.startedAt, endedAt: s.endedAt, shipName: s.shipName,
    startAuec: s.startAuec, endAuec: s.endAuec, netAuec: s.netAuec,
    auecPerHour: s.auecPerHour,
    hourlyEarnings: s.hourlyEarnings.slice(-BRIDGE_MAX_HOURLY_PER_SESSION),
    maxSpeedMps: s.maxSpeedMps, maxG: s.maxG, alertCount: s.alertCount,
    // 模擬事件絕不外送。
    events: s.events.filter((e) => !isSimulatorEvent(e))
      .slice(-BRIDGE_MAX_EVENTS_PER_SESSION).map(sanitizeEvent),
    runs: s.runs.slice(-BRIDGE_MAX_RUNS_PER_SESSION),
  };
}

export interface BridgeDataSource {
  snapshot: () => TelemetrySnapshot;
  currentSession: () => Nullable<FlightSession>;
  history: () => FlightSession[];
  websiteImport: () => Nullable<WebsiteImportSummary>;
  onImport: (summary: WebsiteImportSummary) => void;
  /** 黑盒子清單摘要（可選，既有 mock 不需提供）。 */
  blackboxList?: () => BlackBoxSummary[];
  /** 黑盒子完整紀錄（可選；id 白名單由 blackbox 模組把關）。 */
  blackboxRecord?: (id: string) => Nullable<BlackBoxRecord>;
}

interface PlaystyleWindow {
  contractStats: ContractStatsSummary;
  categories: PlaystyleStat[];
}

function playstyleWindow(
  sessions: Pick<FlightSession, 'events'>[], now: number, windowDays: null | 30 | 7,
): PlaystyleWindow {
  const contractStats = computeContractStats(sessions, now, windowDays);
  return { contractStats, categories: groupPlaystyles(contractStats.contracts) };
}

/** 玩法時薪三窗（all / 近 30 天 / 近 7 天）；contractStats 為該窗明細
 *  （含 category 與 totals），供 web 改分類/排除後重算。 */
function buildPlaystyleStats(
  sessions: Pick<FlightSession, 'events'>[], now: number,
): { windows: { all: PlaystyleWindow; d30: PlaystyleWindow; d7: PlaystyleWindow } } {
  return {
    windows: {
      all: playstyleWindow(sessions, now, null),
      d30: playstyleWindow(sessions, now, 30),
      d7: playstyleWindow(sessions, now, 7),
    },
  };
}

/** GET /api/state 內容：shard/region、session、hourly、aUEC、合約事件、飛行摘要。 */
export function buildBridgeState(src: BridgeDataSource, now = Date.now()): Record<string, unknown> {
  const snap = src.snapshot();
  if (snap.source === 'simulator') {
    // 模擬資料絕不外送：只回標記與空值，合約統計為空。
    return {
      app: 'Wolf MFD',
      version: APP_VERSION,
      generatedAt: now,
      simulated: true,
      shard: { shardId: null, shardName: null, source: null, region: null, label: 'Shard --' },
      telemetry: {
        connected: false, source: 'simulator', simulated: true, hz: 0,
        inShip: false, shipName: null, walletAuec: null,
      },
      session: null,
      hourlyEarnings: [],
      auec: { balance: null, sessionNet: null, lastFullHourPerHour: null },
      contractEvents: [],
      contractStats: computeContractStats([], now),
      playstyleStats: buildPlaystyleStats([], now),
      // 黑盒子本身無模擬資料，但模擬中保守回空（模擬資料不送 web 原則）。
      blackbox: { count: 0, latest: null },
      flightSummary: { sessionCount: 0, totalPlayMs: 0, totalNetAuec: 0 },
      websiteImport: src.websiteImport(),
    };
  }
  const current = src.currentSession();
  const history = src.history();
  const shard = parseShardDisplay(snap.shardName, snap.shardId);
  const allSessions = current ? [current, ...history] : history;
  const contractEvents = allSessions
    .flatMap((s) => s.events)
    .filter((e) => CONTRACT_TYPES.has(e.type) && !isSimulatorEvent(e))
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 200)
    .map(sanitizeEvent);
  const totalPlayMs = allSessions.reduce(
    (sum, s) => sum + Math.max(0, (s.endedAt ?? now) - s.startedAt), 0);
  const playstyleStats = buildPlaystyleStats(allSessions, now);
  const blackboxList = src.blackboxList?.() ?? [];
  return {
    app: 'Wolf MFD',
    version: APP_VERSION,
    generatedAt: now,
    simulated: false,
    shard: {
      shardId: snap.shardId, shardName: snap.shardName, source: snap.shardSource,
      region: shard.regionLabel, label: shard.shardLabel,
    },
    telemetry: {
      connected: snap.connected, source: snap.source, hz: snap.hz,
      inShip: snap.inShip, shipName: snap.shipName, walletAuec: snap.walletAuec,
    },
    session: current ? sanitizeSession(current) : null,
    hourlyEarnings: current?.hourlyEarnings.slice(-BRIDGE_MAX_HOURLY_PER_SESSION) ?? [],
    auec: {
      balance: snap.walletAuec,
      sessionNet: current?.netAuec ?? null,
      lastFullHourPerHour: current?.auecPerHour ?? null,
    },
    contractEvents,
    // 合約實測時薪明細（web 排行用；mfd 只顯示最高一行摘要，避免重複）。
    // 全部正收入計入：已標記歸該合約，未標記依完成次數比例平攤
    // （allocatedUntaggedAuec）；web 標記排除後自行重算。
    // contractStats = playstyleStats.windows.all.contractStats（既有欄位保留）。
    contractStats: playstyleStats.windows.all.contractStats,
    // 玩法時薪三窗明細（web 分類排行/改分類/排除重算用；mfd 只顯示最高玩法一行）。
    playstyleStats,
    // 黑盒子摘要（完整回放走 GET /api/blackbox/<id>）。
    blackbox: {
      count: blackboxList.length,
      latest: blackboxList[0] ?? null,
    },
    flightSummary: {
      sessionCount: allSessions.length,
      totalPlayMs,
      totalNetAuec: allSessions.reduce((sum, s) => sum + (s.netAuec ?? 0), 0),
    },
    websiteImport: src.websiteImport(),
  };
}

export interface BridgeRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body?: string;
}

export interface BridgeResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

function header(req: BridgeRequest, name: string): string | undefined {
  const v = req.headers[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
}

function json(status: number, data: unknown, cors: Record<string, string>): BridgeResponse {
  return {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors },
    body: JSON.stringify(data),
  };
}

/** 純函式 handler（可單元測試）：CORS → token → 路由。 */
export function handleBridgeRequest(
  req: BridgeRequest,
  ctx: { token: string; data: BridgeDataSource; now?: number },
): BridgeResponse {
  const origin = header(req, 'origin');
  if (origin !== undefined && !isAllowedOrigin(origin)) {
    return json(403, { ok: false, error: 'origin not allowed' }, {});
  }
  const cors: Record<string, string> = origin
    ? {
        'Access-Control-Allow-Origin': BRIDGE_ALLOWED_ORIGIN,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-Wolf-Token',
        'Access-Control-Max-Age': '600',
        Vary: 'Origin, Access-Control-Request-Private-Network',
        // Chrome Private Network Access：https 公開站 fetch 127.0.0.1 的
        // preflight 帶 Access-Control-Request-Private-Network: true，
        // 必須回 true 才放行（僅已通過 origin 白名單者）。
        ...(header(req, 'access-control-request-private-network') === 'true'
          ? { 'Access-Control-Allow-Private-Network': 'true' }
          : {}),
      }
    : {};
  if (req.method === 'OPTIONS') return { status: 204, headers: cors, body: '' };

  const auth = header(req, 'authorization') ?? '';
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const provided = bearer || header(req, 'x-wolf-token') || '';
  if (!tokenMatches(provided, ctx.token)) {
    return json(401, { ok: false, error: 'invalid token' }, cors);
  }

  const pathName = (req.url || '/').split('?')[0];
  const now = ctx.now ?? Date.now();
  if (req.method === 'GET' && pathName === '/api/health') {
    return json(200, { ok: true, app: 'Wolf MFD', version: APP_VERSION }, cors);
  }
  if (req.method === 'GET' && pathName === '/api/state') {
    return json(200, { ok: true, state: buildBridgeState(ctx.data, now) }, cors);
  }
  if (req.method === 'GET' && pathName === '/api/sessions') {
    if (ctx.data.snapshot().source === 'simulator') {
      // 模擬中絕不外送 sessions（避免模擬資料混入 web 明細）。
      return json(200, { ok: true, simulated: true, sessions: [] }, cors);
    }
    const current = ctx.data.currentSession();
    const sessions = (current ? [current, ...ctx.data.history()] : ctx.data.history())
      .slice(0, BRIDGE_MAX_SESSIONS)
      .map(sanitizeSession);
    return json(200, { ok: true, simulated: false, sessions }, cors);
  }
  if (req.method === 'GET' && pathName === '/api/blackbox') {
    if (ctx.data.snapshot().source === 'simulator') {
      // 模擬中保守回空（黑盒子本身無模擬資料，但維持模擬不送 web 原則）。
      return json(200, { ok: true, simulated: true, blackbox: [], records: [] }, cors);
    }
    return json(200, {
      ok: true, simulated: false,
      blackbox: ctx.data.blackboxList?.() ?? [],
      records: ctx.data.blackboxList?.() ?? [],
    }, cors);
  }
  if (req.method === 'GET' && pathName.startsWith('/api/blackbox/')) {
    if (ctx.data.snapshot().source === 'simulator') {
      return json(200, { ok: true, simulated: true, record: null }, cors);
    }
    let id = '';
    try { id = decodeURIComponent(pathName.slice('/api/blackbox/'.length)); }
    catch { return json(400, { ok: false, error: 'invalid id' }, cors); }
    const record = ctx.data.blackboxRecord?.(id) ?? null;
    if (!record) return json(404, { ok: false, error: 'not found' }, cors);
    const truncated = record.samples.length > BRIDGE_MAX_BLACKBOX_SAMPLES;
    // gameLogExcerpt 本機限定（MFD UI / 使用者匯出），bridge 永不外送。
    const { gameLogExcerpt: _stripped, ...safeRecord } = record;
    return json(200, {
      ok: true,
      simulated: false,
      record: truncated
        ? { ...safeRecord, samples: record.samples.slice(0, BRIDGE_MAX_BLACKBOX_SAMPLES) }
        : safeRecord,
      truncated,
    }, cors);
  }
  if (req.method === 'POST' && pathName === '/api/import') {
    let parsed: unknown;
    try { parsed = JSON.parse(req.body ?? ''); } catch {
      return json(400, { ok: false, error: 'invalid json' }, cors);
    }
    const summary = sanitizeWebsiteImport(parsed, now);
    if (!summary) return json(400, { ok: false, error: 'invalid summary' }, cors);
    ctx.data.onImport(summary);
    return json(200, { ok: true, imported: summary }, cors);
  }
  return json(404, { ok: false, error: 'not found' }, cors);
}

export class BridgeServer {
  private server: http.Server | null = null;
  running = false;
  port = 0;
  message = '橋接未啟用（網站分頁開啟）';
  lastRequestAt: Nullable<number> = null;
  lastImportAt: Nullable<number> = null;

  constructor(
    private getToken: () => string,
    private data: BridgeDataSource,
    private onActivity: () => void,
  ) {}

  start(port: number): void {
    this.stop();
    this.port = port;
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      let tooBig = false;
      req.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) { tooBig = true; return; }
        chunks.push(chunk);
      });
      req.on('end', () => {
        if (tooBig) {
          res.writeHead(413, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'body too large' }));
          this.onActivity();
          return;
        }
        const wasImport = req.method === 'POST' && (req.url ?? '').startsWith('/api/import');
        const out = handleBridgeRequest(
          { method: req.method ?? 'GET', url: req.url ?? '/', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') },
          { token: this.getToken(), data: this.data },
        );
        // 最近「成功」請求：僅 2xx 且非 OPTIONS preflight 才算連線成功
        // （失敗/未授權請求不更新，避免網站分頁誤判已連線而摺疊橋接面板）。
        if (req.method !== 'OPTIONS' && out.status >= 200 && out.status < 300) {
          this.lastRequestAt = Date.now();
        }
        if (wasImport && out.status === 200) this.lastImportAt = Date.now();
        res.writeHead(out.status, out.headers);
        res.end(out.body);
        this.onActivity();
      });
    });
    server.on('error', (err: NodeJS.ErrnoException) => {
      this.running = false;
      this.message = err.code === 'EADDRINUSE'
        ? `埠 ${port} 已被占用，請在設定頁換埠`
        : `橋接啟動失敗：${err.message}`;
      this.onActivity();
    });
    // 僅 loopback：不綁 0.0.0.0，區網/外網連不到。
    server.listen(port, '127.0.0.1', () => {
      this.running = true;
      this.message = `橋接執行中 http://127.0.0.1:${port}（僅本機，CORS 限網站 origin）`;
      this.onActivity();
    });
    this.server = server;
  }

  stop(): void {
    if (this.server) {
      this.server.close();
      this.server = null;
    }
    this.running = false;
  }
}
