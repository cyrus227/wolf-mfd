import * as fs from 'node:fs';
// 除錯 log 格式化（純函式）：遮蔽 token、passphrase 與個人路徑後輸出文字。

let activePassphrase = '';

/** 登記目前使用的 telemetry passphrase，之後所有 debug 輸出一律遮蔽其值。 */
export function setActivePassphraseForRedaction(passphrase: string): void {
  activePassphrase = typeof passphrase === 'string' ? passphrase : '';
}

export function redactDebugText(text: string, extraSecrets: string[] = []): string {
  let out = String(text ?? '');
  // 先遮完整 secret（含空格的 passphrase），再跑 Bearer \S+ regex，
  // 否則 regex 只吃第一段、空格後殘段會外洩。
  for (const secret of [activePassphrase, ...extraSecrets]) {
    if (secret) out = out.split(secret).join('[REDACTED]');
  }
  return out
    // P0：player_name / passphrase 即使被誤塞進 debug 輸入也一律遮蔽。
    .replace(/("(?:player_name|playerName|telemetryPassphrase)"\s*:\s*")[^"]*(")/gi, '$1[REDACTED]$2')
    .replace(/\b(player_name|playerName|telemetryPassphrase)\s*[=:]\s*\S+/gi, '$1=[REDACTED]')
    .replace(/(token\s*[=:]\s*)\S+/gi, '$1[REDACTED]')
    .replace(/(authorization\s*[=:]\s*Bearer\s+)\S+/gi, '$1[REDACTED]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/([A-Za-z]:\\Users\\)[^\\\s]+/g, '$1<user>')
    .replace(/(\/(?:home|Users)\/)[^\/\s]+/g, '$1<user>');
}

/**
 * TASK-010S4 diagnostic ring buffer (non-PII): bounded in-memory
 * capture of raw gRPC game events, seat/ship transitions with
 * engines_still_on skip reasons, death-trigger source, and redacted
 * Death/Kill/Suicide/Respawn Game.log lines. One PTU session plus a
 * debug-log export settles what SC 5.0 actually emits before any
 * player_death / engines_still_on heuristic is rewritten.
 */
export interface DiagEntry {
  t: number;
  kind: string;
  detail: string;
}

export const DIAG_RING_CAPACITY = 200;
/** TASK-010S4B: diagnostic entries older than 10 minutes are pruned. */
export const DIAG_TTL_MS = 10 * 60 * 1000;
const DIAG_DETAIL_MAX = 600;
const DIAG_DEDUPE_MS = 1000;

/** Reduce a local path to `<path>/<parent>/<basename>` (no drive/user). */
export function redactDiagPath(p: string): string {
  const raw = String(p ?? '').trim();
  if (!raw) return '';
  const parts = raw.split(/[\\/]+/).filter((x) => x.length > 0);
  if (!parts.length) return '<path>';
  const tail = parts.slice(-2).join('/');
  return `<path>/${tail}`;
}

/**
 * Redact one Game.log line for diagnostics: token/Bearer/user-path,
 * IP, email, nickname/account/player/handle values, any remaining
 * Windows/Unix absolute path, and quoted names (player/ship names
 * in death lines are PII; the line structure is what matters).
 */
export function redactDiagLine(line: string): string {
  return redactGameLogLine(String(line ?? ''))
    .replace(/[A-Za-z]:\\(?:[^\s\\]+\\)*[^\s\\]*/g, (m) => redactDiagPath(m))
    .replace(/\/(?:[^\s/]+\/)+[^\s/]*/g, (m) => redactDiagPath(m))
    .replace(/'[^']*'/g, "'<redacted>'")
    .replace(/"[^"]*"/g, '"<redacted>"')
    .slice(0, DIAG_DETAIL_MAX);
}

const DIAG_SENSITIVE_KEY = /player|nickname|handle|account|passphrase|token|authorization|email|password|secret|(^|_)(name|actor|killer|victim|target|entity)(_|$)/i;
const DIAG_ID_KEY = /(^|_)(id|guid|uuid)$|Id$/;

/**
 * Whitelist-sanitize an arbitrary raw value (e.g. gRPC events.events)
 * for diagnostics: bounded depth/width, sensitive keys and id-like
 * values redacted, strings redacted and capped. Event type codes and
 * names (the diagnostic payload) survive intact.
 */
export function sanitizeDiagValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    return redactDebugText(value).slice(0, 120);
  }
  if (Array.isArray(value)) {
    if (depth >= 4) return '[truncated]';
    return value.slice(0, 16).map((v) => sanitizeDiagValue(v, depth + 1));
  }
  if (typeof value === 'object') {
    if (depth >= 4) return '[truncated]';
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>).slice(0, 24)) {
      if (DIAG_SENSITIVE_KEY.test(key)) {
        // Enum-like values (ACTOR_DEAD) are the diagnostic payload,
        // not PII; anything else under a name-like key is redacted.
        out[key] = typeof v === 'string' && /^[A-Z][A-Z0-9_]+$/.test(v)
          ? v : '[REDACTED]';
      } else if (key !== 'type' && DIAG_ID_KEY.test(key)
        && (typeof v === 'string' || typeof v === 'number')) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = sanitizeDiagValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value).slice(0, 64);
}

/** Bounded ring buffer; identical kind+detail within 1s is deduped. */
export class DiagRingBuffer {
  private buf: DiagEntry[] = [];

  constructor(private readonly capacity: number = DIAG_RING_CAPACITY) {}

  private pruneExpired(now: number): void {
    if (!Number.isFinite(now)) return;
    this.buf = this.buf.filter((entry) => now - entry.t <= DIAG_TTL_MS);
  }

  push(kind: string, detail: string, now = Date.now()): void {
    const cleanKind = String(kind ?? 'diag').slice(0, 48);
    const cleanDetail = redactDebugText(String(detail ?? ''))
      .slice(0, DIAG_DETAIL_MAX);
    this.pruneExpired(now);
    const last = this.buf[this.buf.length - 1];
    if (last && last.kind === cleanKind && last.detail === cleanDetail
      && now - last.t < DIAG_DEDUPE_MS) return;
    this.buf.push({ t: now, kind: cleanKind, detail: cleanDetail });
    if (this.buf.length > this.capacity) {
      this.buf.splice(0, this.buf.length - this.capacity);
    }
  }

  entries(now?: number): DiagEntry[] {
    // Only prune when the caller supplies `now`: omitting it returns
    // stored entries untouched (unit tests use synthetic timestamps
    // far from wall-clock time).
    if (typeof now === 'number' && Number.isFinite(now)) {
      this.pruneExpired(now);
    }
    return [...this.buf];
  }

  clear(): void {
    this.buf = [];
  }

  get size(): number {
    return this.buf.length;
  }
}

const diagRing = new DiagRingBuffer();

/** Record one diagnostic entry into the shared bounded ring buffer. */
export function recordDiag(kind: string, detail: string, now = Date.now()): void {
  diagRing.push(kind, detail, now);
}

export function getDiagEntries(now?: number): DiagEntry[] {
  return diagRing.entries(now);
}

export function clearDiagRingBuffer(): void {
  diagRing.clear();
}

export interface DebugLogInput {
  version: string;
  generatedAt: string;
  platform: string;
  windowBounds: unknown;
  contentBounds: unknown;
  website: unknown;
  consoleMessages: string[];
  bridge: unknown;
  grpc: unknown;
  /** 控制狀態摘要（僅開關與已發現數量；永不含 passphrase/authorization）。 */
  actions?: { actionsEnabled: boolean; discoveredActionsCount: number };
  /**
   * 即時遙測狀態（安全非 PII 欄位；永不含 player name/passphrase/token/路徑）。
   * 輸出前經 normalizeLiveState 白名單挑選，多餘欄位一律丟棄。
   */
  liveState?: {
    gameState: string | null;
    menuOpen: boolean | null;
    masterMode: string | null;
    vtol: boolean | null;
    powerOff: boolean | null;
    isLanded: boolean | null;
    combatFocus: boolean | null;
    qt: {
      state: string | null;
      spoolPercent: number | null;
      calibrationPercent: number | null;
      etaSeconds: number | null;
    } | null;
    subsystems: { name: string; on: boolean | null }[];
  } | null;
  devServerUrl: string | null;
  port5173Note: string;
  /**
   * TASK-010S4 diagnostics: redacted active Game.log path plus the
   * bounded non-PII ring buffer (entries re-redacted on output).
   */
  diagnostics?: {
    gameLogPath?: string | null;
    entries?: DiagEntry[];
  } | null;
}

/** Diagnostics whitelist: redacted path + bounded, re-redacted entries. */
export function normalizeDiagnostics(
  diagnostics: DebugLogInput['diagnostics'],
): { gameLogPath: string; entries: DiagEntry[] } {
  const entries = Array.isArray(diagnostics?.entries)
    ? diagnostics.entries.slice(-DIAG_RING_CAPACITY).map((e) => ({
      t: typeof e?.t === 'number' && Number.isFinite(e.t) ? e.t : 0,
      kind: String(e?.kind ?? 'diag').slice(0, 48),
      detail: redactDebugText(String(e?.detail ?? '')).slice(0, DIAG_DETAIL_MAX),
    }))
    : [];
  return {
    gameLogPath: diagnostics?.gameLogPath
      ? redactDiagPath(diagnostics.gameLogPath) : '',
    entries,
  };
}

/** liveState 白名單正規化：只保留安全欄位並強制型別，防 PII 誤入輸出。 */
export function normalizeLiveState(
  liveState: DebugLogInput['liveState'],
): NonNullable<DebugLogInput['liveState']> {
  const str = (v: unknown) => (typeof v === 'string' && v ? v.slice(0, 64) : null);
  const bool = (v: unknown) => (typeof v === 'boolean' ? v : null);
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const s = (liveState ?? {}) as Record<string, unknown>;
  const qtRaw = (s.qt && typeof s.qt === 'object')
    ? s.qt as Record<string, unknown> : null;
  const subsystems = Array.isArray(s.subsystems)
    ? s.subsystems.slice(0, 16).map((entry) => {
      const e = (entry && typeof entry === 'object')
        ? entry as Record<string, unknown> : {};
      return {
        name: typeof e.name === 'string' ? e.name.slice(0, 32) : '',
        on: bool(e.on),
      };
    })
    : [];
  return {
    gameState: str(s.gameState),
    menuOpen: bool(s.menuOpen),
    masterMode: str(s.masterMode),
    vtol: bool(s.vtol),
    powerOff: bool(s.powerOff),
    isLanded: bool(s.isLanded),
    combatFocus: bool(s.combatFocus),
    qt: qtRaw ? {
      state: str(qtRaw.state),
      spoolPercent: num(qtRaw.spoolPercent),
      calibrationPercent: num(qtRaw.calibrationPercent),
      etaSeconds: num(qtRaw.etaSeconds),
    } : null,
    subsystems,
  };
}

export function formatDebugLog(input: DebugLogInput): string {
  const section = (title: string, value: unknown) =>
    `\n[${title}]\n${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}\n`;
  return redactDebugText([
    'Wolf MFD debug log',
    `version: ${input.version}`,
    `generatedAt: ${input.generatedAt}`,
    `platform: ${input.platform}`,
    section('window', { bounds: input.windowBounds, contentBounds: input.contentBounds }),
    section('website', input.website),
    section('website console', input.consoleMessages.length ? input.consoleMessages.join('\n') : '(none)'),
    section('bridge', input.bridge),
    section('grpc', input.grpc),
    section('actions', {
      actionsEnabled: input.actions?.actionsEnabled === true,
      discoveredActionsCount: input.actions?.discoveredActionsCount ?? 0,
    }),
    section('live state', normalizeLiveState(input.liveState)),
    section('diagnostics', normalizeDiagnostics(input.diagnostics)),
    section('dev server', {
      viteDevServerUrl: input.devServerUrl,
      port5173: input.port5173Note,
    }),
  ].join('\n'));
}

export function debugSummary(input: DebugLogInput): string {
  return redactDebugText(
    `Wolf MFD v${input.version} | liveState=${JSON.stringify(normalizeLiveState(input.liveState))} | website=${JSON.stringify(input.website)} | grpc=${JSON.stringify(input.grpc)} | bridge=${JSON.stringify(input.bridge)} | actionsEnabled=${input.actions?.actionsEnabled === true} discoveredActionsCount=${input.actions?.discoveredActionsCount ?? 0} diagEntries=${normalizeDiagnostics(input.diagnostics).entries.length}`,
  ).slice(0, 1000);
}

/**
 * Game.log 單行遮蔽：沿用 redactDebugText（token/Bearer/使用者路徑），
 * 再遮 IPv4、email 與 nickname=/account=/player=/handle= 值。
 */
export function redactGameLogLine(line: string): string {
  return redactDebugText(String(line ?? ''))
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '<ip>')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '<email>')
    .replace(/\b(nickname|account|player|handle)\s*=\s*\S+/gi, '$1=<redacted>');
}

/**
 * 唯讀讀取 Game.log 尾段並逐行遮蔽：最多 maxLines 行 / maxBytes bytes，
 * 去空行、每行上限 300 字。檔案不存在/不可讀回 []，不 throw。
 */
export function readRedactedGameLogTail(
  logPath: string,
  maxLines = 80,
  maxBytes = 32 * 1024,
): string[] {
  if (!logPath) return [];
  try {
    const size = fs.statSync(logPath).size;
    if (size === 0) return [];
    const len = Math.min(size, maxBytes);
    const fd = fs.openSync(logPath, 'r');
    let text: string;
    try {
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      text = buf.toString('utf8');
    } finally { fs.closeSync(fd); }
    const lines = text.split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0)
      .slice(-maxLines);
    return lines.map((l) => redactGameLogLine(l.slice(0, 300)));
  } catch {
    return [];
  }
}
