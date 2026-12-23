import * as fs from 'node:fs';
import { ActivityEvent } from '../../shared/types';
import { ZoneStatusPatch, parseLocationLogLine, parseZoneStatusLogLine } from '../../shared/location';
import { ContractLocalization, MissionStatusKind } from '../localization';
import { recordDiag, redactDiagLine, redactDiagPath } from '../debugLog';

// Game.log 增量解析：byte offset 讀新行、保守 regex。
// 注意：Game.log 格式未文件化、隨版本變動；解析不到就忽略，不猜測。
// 只讀本機日誌檔，不注入、不 scraping。
//
// 任務行依據（公開社群資料，2026-12-12 查證）：
// - HUD 通知行：<SHUDEvent_OnNotification> Added notification "Contract Accepted:  TITLE: "
//   [6] to queue. New queue size: 1, MissionId: [...], ObjectiveId: [...]
//   （GameGlass Star Citizen data reference 的 Game log 段落）
// - 任務獎勵通知文字為 "Awarded N aUEC"（Hauling Manager FAQ）。
// - 任務開始/結束行含 `missionId [`（含空格，StarStats log coverage 說明）。
// 完成/失敗通知的確切措辭（Contract Complete 等）未在公開來源逐字確認，
// 故以多模式保守 regex 涵蓋常見寫法，實機命中率未驗證；解析不到任務名不編造。

let seq = 0;
const uid = (now: number) => `log-${now}-${seq++}`;

function quoted(line: string): string[] {
  return [...line.matchAll(/'([^']+)'|"([^"]+)"/g)].map((m) => m[1] ?? m[2]);
}


// ---------- 任務 / 合約解析（保守多模式，解析不到不編造） ----------

function extractMissionId(line: string): string | undefined {
  const m = line.match(/MissionId\s*:\s*\[([^\]]+)\]/i)
    ?? line.match(/missionId\s*\[([^\]]+)\]/)
    ?? line.match(/contractId\s*[:=]\s*\[?([A-Za-z0-9-]{8,})\]?/i);
  const id = m?.[1]?.trim();
  return id && id !== '...' ? id : undefined;
}

function cleanMissionTitle(raw: string): string | undefined {
  const title = raw
    .replace(/^TITLE\s*:\s*/i, '')
    .replace(/\s+/g, ' ')
    .replace(/[\s.。:：]+$/, '')
    .trim();
  // 通知範例中標題可能為空（"Contract Accepted:  TITLE: "），空值不編造。
  return title.length >= 2 ? title.slice(0, 160) : undefined;
}

const MISSION_PATTERNS: { type: ActivityEvent['type']; labelZh: string; re: RegExp }[] = [
  { type: 'MISSION_ACCEPTED', labelZh: '接取任務', re: /(?:^|[\s>\]])(?:Contract|Mission)\s+(?:Accepted|Started)\s*:\s*(.+)$/i },
  { type: 'MISSION_COMPLETED', labelZh: '任務完成', re: /(?:^|[\s>\]])(?:Contract|Mission)\s+(?:Complete|Completed|Finished)\s*[.:]\s*(.+)$/i },
  { type: 'MISSION_FAILED', labelZh: '任務失敗', re: /(?:^|[\s>\]])(?:Contract|Mission)\s+(?:Failed|Abandoned|Expired)\s*[.:]\s*(.+)$/i },
];

const STATUS_EVENT: Record<MissionStatusKind, { type: ActivityEvent['type']; labelZh: string }> = {
  ACCEPTED: { type: 'MISSION_ACCEPTED', labelZh: '接取任務' },
  COMPLETED: { type: 'MISSION_COMPLETED', labelZh: '任務完成' },
  FAILED: { type: 'MISSION_FAILED', labelZh: '任務失敗' },
};

/** 純函數：任務相關行 → ActivityEvent（無法辨識回傳 null）。
 *  loc 有值時：翻譯 HUD 前綴亦可辨識，合約名先正規化為英文 canonical 再比對/標記。 */
export function parseMissionLogLine(
  line: string,
  now = Date.now(),
  loc?: ContractLocalization | null,
): ActivityEvent | null {
  if (!line) return null;
  const missionId = extractMissionId(line);

  // HUD 通知：Added notification "<文字>" [n] to queue. ... MissionId: [...]
  const notif = line.match(/Added notification\s+"([^"]*)"/i);
  const text = (notif?.[1] ?? line).trim();

  // 獎勵通知：Awarded 45,000 aUEC
  const awarded = text.match(/Awarded\s+([\d,]+)\s*aUEC/i);
  if (awarded) {
    const rewardAuec = Number(awarded[1].replace(/,/g, ''));
    if (Number.isFinite(rewardAuec) && rewardAuec > 0) {
      return {
        id: uid(now), timestamp: now, type: 'MISSION_REWARD',
        title: `任務獎勵 +${rewardAuec.toLocaleString('en-US')} aUEC`,
        missionId, rewardAuec,
      };
    }
  }

  // 合約名正規化：翻譯名 → 英文 canonical（對不到保留原文，不編造）。
  const canonical = (raw: string | undefined): string | undefined => {
    if (!raw) return undefined;
    return loc?.resolveTitle(raw) ?? raw;
  };

  for (const pat of MISSION_PATTERNS) {
    const m = text.match(pat.re);
    if (m) {
      const missionName = canonical(cleanMissionTitle(m[1]));
      return {
        id: uid(now), timestamp: now, type: pat.type,
        title: missionName ? `${pat.labelZh}：${missionName}` : pat.labelZh,
        detail: missionId ? `MissionId: ${missionId}` : undefined,
        missionName, missionId,
      };
    }
  }

  // 翻譯 HUD 前綴：「<翻譯前綴>[:：] <翻譯合約名>」
  if (loc && loc.statusPrefixes.size) {
    const sep = text.match(/^(.{1,48}?)\s*[:：]\s*(.+)$/);
    const kind = sep ? loc.statusPrefixes.get(sep[1].trim().toLowerCase()) : undefined;
    if (sep && kind) {
      const { type, labelZh } = STATUS_EVENT[kind];
      const missionName = canonical(cleanMissionTitle(sep[2]));
      return {
        id: uid(now), timestamp: now, type,
        title: missionName ? `${labelZh}：${missionName}` : labelZh,
        detail: missionId ? `MissionId: ${missionId}` : undefined,
        missionName, missionId,
      };
    }
  }

  // 無通知文字但含 missionId 的任務開始/結束行：只記 ID 與狀態，不猜任務名。
  if (missionId && /mission/i.test(line)) {
    if (/(mission\s*(?:started|accepted)|(?:started|accepted)\s*mission)/i.test(line)) {
      return { id: uid(now), timestamp: now, type: 'MISSION_ACCEPTED', title: '接取任務', detail: `MissionId: ${missionId}`, missionId };
    }
    if (/(mission\s*(?:ended|complete|completed|finished)|(?:ended|completed)\s*mission)/i.test(line)) {
      const failed = /(fail|abandon|expired)/i.test(line);
      return {
        id: uid(now), timestamp: now,
        type: failed ? 'MISSION_FAILED' : 'MISSION_COMPLETED',
        title: failed ? '任務失敗' : '任務完成',
        detail: `MissionId: ${missionId}`, missionId,
      };
    }
  }
  return null;
}

/** 純函數：單行 Game.log → ActivityEvent（無法辨識回傳 null）。 */
export function parseGameLogLine(
  line: string,
  now = Date.now(),
  loc?: ContractLocalization | null,
): ActivityEvent | null {
  if (!line) return null;

  const mission = parseMissionLogLine(line, now, loc);
  if (mission) return mission;

  // 玩家死亡：<Actor Death> 優先於泛用 CActor::Kill 分支（同行可能
  // 同時含兩者，死亡不得被擊殺事件吞掉）。
  if (/<Actor Death>/i.test(line)) {
    return { id: uid(now), timestamp: now, type: 'DEATH', title: '死亡事件（Game.log）', detail: line.slice(0, 160) };
  }
  // TASK-012A: Backspace suicide — SC 5.0 may omit ACTOR_DEAD /
  // ACTOR_DOWNED in hangar/station; explicit Suicide lines are death.
  // Bare "Suicide" needs actor/player context (chat/config excluded).
  if (/<Actor\s+Suicide>|CActor::\w*Suicide\w*/i.test(line)
    || (/\bSuicide\b/i.test(line) && !/chat/i.test(line)
      && /(<|CActor|Kill|Actor|player)/i.test(line))) {
    return { id: uid(now), timestamp: now, type: 'DEATH', title: '死亡事件（Game.log）', detail: line.slice(0, 160) };
  }
  // 擊殺 / 被擊殺：CActor::Kill（欄位格式隨版本不同，保守擷取引號內名稱）
  if (/CActor::Kill/.test(line)) {
    const names = quoted(line);
    const detail = names.length >= 2 ? `${names[0]} → ${names[1]}` : line.slice(0, 160);
    return { id: uid(now), timestamp: now, type: 'KILL', title: '擊殺事件（Game.log）', detail };
  }
  if (/CActor::.*(?:Death|Die|OnDeath)/i.test(line) || /<Death>/.test(line)) {
    return { id: uid(now), timestamp: now, type: 'DEATH', title: '死亡事件（Game.log）', detail: line.slice(0, 160) };
  }

  // 載具軟死 / 毀損
  if (/CVehicle::OnAdvanceDestroyLevel/.test(line)) {
    const names = quoted(line);
    return {
      id: uid(now), timestamp: now, type: 'VEHICLE_DESTROY',
      title: '載具毀損等級變化（軟死）', detail: names[0] ?? line.slice(0, 160),
    };
  }

  // 載具進出（保守 pattern）
  if (/(EnterVehicle|entered vehicle|Entering vehicle)/i.test(line)) {
    return { id: uid(now), timestamp: now, type: 'VEHICLE_ENTER', title: '進入載具', detail: line.slice(0, 160) };
  }
  if (/(ExitVehicle|exited vehicle|Exiting vehicle|LeaveVehicle)/i.test(line)) {
    return { id: uid(now), timestamp: now, type: 'VEHICLE_EXIT', title: '離開載具', detail: line.slice(0, 160) };
  }

  // 區域切換（保守 pattern）
  if (/(Entering zone|entered zone|Zone entered|<Zone>|quantum.*(?:arrived|complete))/i.test(line)) {
    const names = quoted(line);
    return { id: uid(now), timestamp: now, type: 'ZONE', title: '區域切換', detail: names[0] ?? line.slice(0, 160) };
  }

  return null;
}

/**
 * TASK-010S4 diagnostics: Death/Kill/Suicide/Respawn lines are
 * captured (redacted, non-PII) into the debug ring buffer whether
 * or not the conservative parser above recognises them, so a PTU
 * test shows the exact 5.0 line shapes. Capture only; the death
 * heuristic itself is unchanged.
 */
export function isDiagDeathLogLine(line: string): boolean {
  return /(Death|Kill|Suicide|Respawn)/i.test(String(line ?? ''));
}

export function captureDiagDeathLogLine(
  line: string, now = Date.now(),
): boolean {
  if (!isDiagDeathLogLine(line)) return false;
  recordDiag('gamelog-death-line', redactDiagLine(line), now);
  return true;
}

/** 保守擷取載具名稱（進出載具行中的引號名稱）；無法辨識回傳 null，不猜測。 */
export function extractShipNameFromLogLine(line: string): string | null {
  if (!/(EnterVehicle|entered vehicle|Entering vehicle|CVehicle)/i.test(line)) return null;
  const names = quoted(line).filter((n) => /[A-Za-z]{3,}/.test(n) && !/^(true|false|null)$/i.test(n));
  return names[0] ?? null;
}


export interface ShardInfo { shardId: string | null; shardName: string | null; }

/** 保守解析 shard 行；解析不到回傳 null，不編造。server transition 行同樣命中以更新目前 shard。 */
export function parseShardLogLine(line: string): ShardInfo | null {
  if (!/shard/i.test(line)) return null;
  // 4.10.3 實機：<Join PU> address[...] port[...] shard[pub_ape1a_13165946_090] locationId[...]
  const bracketed = line.match(/\bshard\[([^\]]+)\]/i);
  // 4.10.3 實機：<Update Shard Id> New Shard Id: pub_ape1a_13165946_090. Old Shard Id ...
  const updated = line.match(/New Shard Id\s*:\s*([A-Za-z0-9][A-Za-z0-9_-]*)/i);
  const name = bracketed ?? updated
    ?? line.match(/shard\s*name\s*[:=]\s*'?([A-Za-z]{2,4}[-_][A-Za-z0-9_-]+)'?/i)
    ?? line.match(/(?:joined|joining|entered|transition(?:ing)? to|connected to)\s+(?:the\s+)?shard\s+'?([A-Za-z]{2,4}[-_][A-Za-z0-9_-]+)'?/i);
  const id = line.match(/shard\s*id\s*[:=]\s*'?([A-Za-z0-9][A-Za-z0-9_-]{2,})'?/i);
  const clean = (v: string | undefined): string | null => {
    const t = v?.trim().replace(/\.+$/, '');
    return t && !/^local_shard$/i.test(t) ? t : null;
  };
  const shardName = clean(name?.[1]);
  const shardId = clean(id?.[1]);
  if (!shardName && !shardId) return null;
  return { shardId, shardName };
}

export function commonGameLogPaths(): string[] {
  const base = 'C:\\Program Files\\Roberts Space Industries\\StarCitizen';
  return [
    `${base}\\LIVE\\Game.log`,
    `${base}\\PTU\\Game.log`,
    `${base}\\EPTU\\Game.log`,
    'D:\\Roberts Space Industries\\StarCitizen\\LIVE\\Game.log',
    'C:\\Games\\StarCitizen\\LIVE\\Game.log',
  ];
}

export function detectGameLogPath(manual: string): string {
  if (manual && fs.existsSync(manual)) return manual;
  for (const p of commonGameLogPaths()) {
    try { if (fs.existsSync(p)) return p; } catch { /* ignore */ }
  }
  return manual || '';
}

/** TASK-013: one poll() never allocates a read buffer over 1 MB. */
export const MAX_POLL_CHUNK_BYTES = 1024 * 1024;
/** TASK-013: a newline-free partial line kept between polls is capped. */
export const MAX_REMAINDER_BYTES = 64 * 1024;

export class GameLogWatcher {
  private offset = 0;
  private timer: NodeJS.Timeout | null = null;
  private remainder = '';
  private localization: ContractLocalization | null = null;
  path = '';

  constructor(
    private onEvent: (e: ActivityEvent) => void,
    private onShipName?: (name: string) => void,
    private onShard?: (s: ShardInfo) => void,
    private onLocation?: (location: string) => void,
    private onZoneStatus?: (patch: ZoneStatusPatch) => void,
  ) {}

  /** 語言包索引（null = 原文比對降級）。 */
  setLocalization(loc: ContractLocalization | null): void {
    this.localization = loc;
  }

  start(filePath: string): boolean {
    this.stop();
    this.path = filePath;
    // TASK-010S4: redacted active path only (parent dir + basename,
    // e.g. <path>/PTU/Game.log) — never the local drive/user path.
    if (filePath) recordDiag('gamelog-path', redactDiagPath(filePath));
    if (!filePath || !fs.existsSync(filePath)) return false;
    try {
      this.offset = fs.statSync(filePath).size; // 只看新行，不重播舊日誌
      this.scanLogForInitialState();
    } catch { return false; }
    this.timer = setInterval(() => this.poll(), 1500);
    return true;
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * 啟動時由 EOF 向前以 1 MB chunk 回掃（總讀取上限 64 MB），找最近的
   * shard、位置與區域狀態；皆找到即停。只回報狀態，絕不重播 activity 事件。
   * chunk 邊界的 partial line 攜至下一 chunk 處理。
   */
  private scanLogForInitialState(): void {
    const CHUNK = 1024 * 1024;
    const MAX_READ = 64 * 1024 * 1024;
    try {
      const size = fs.statSync(this.path).size;
      if (size === 0) return;
      const fd = fs.openSync(this.path, 'r');
      let shard: ShardInfo | null = null;
      let location: string | null = null;
      const zone: ZoneStatusPatch = {};
      const zoneDone = () => zone.armistice !== undefined && zone.monitored !== undefined;
      const scanZone = (line: string) => {
        if (zoneDone()) return;
        const patch = parseZoneStatusLogLine(line);
        if (!patch) return;
        if (zone.armistice === undefined && patch.armistice !== undefined) zone.armistice = patch.armistice;
        if (zone.monitored === undefined && patch.monitored !== undefined) zone.monitored = patch.monitored;
      };
      try {
        let end = size;
        let carry = ''; // 下一（較舊）chunk 尾端接續的 partial line 前段
        while (end > 0 && size - end < MAX_READ && (!shard || !location || !zoneDone())) {
          const len = Math.min(CHUNK, end, MAX_READ - (size - end));
          const start = end - len;
          const buf = Buffer.alloc(len);
          fs.readSync(fd, buf, 0, len, start);
          const lines = (buf.toString('utf8') + carry).split(/\r?\n/);
          // 第一行可能被 chunk 邊界切斷（start>0 時）攜至下一輪；其餘由新至舊掃。
          carry = start > 0 ? lines.shift() ?? '' : '';
          for (let i = lines.length - 1; i >= 0 && (!shard || !location || !zoneDone()); i--) {
            if (!shard) shard = parseShardLogLine(lines[i]);
            if (!location) location = parseLocationLogLine(lines[i]);
            scanZone(lines[i]);
          }
          end = start;
        }
        // 檔案開頭的 carry 是完整第一行（或上限截斷的殘行，仍嘗試解析）。
        if ((!shard || !location || !zoneDone()) && carry) {
          if (!shard) shard = parseShardLogLine(carry);
          if (!location) location = parseLocationLogLine(carry);
          scanZone(carry);
        }
      } finally { fs.closeSync(fd); }
      if (shard && (shard.shardId || shard.shardName)) this.onShard?.(shard);
      if (location) this.onLocation?.(location);
      if (zone.armistice !== undefined || zone.monitored !== undefined) this.onZoneStatus?.(zone);
    } catch { /* 忽略 */ }
  }

  private poll(): void {
    let size: number;
    try { size = fs.statSync(this.path).size; } catch { return; }
    if (size < this.offset) { this.offset = 0; this.remainder = ''; } // 日誌輪替/截斷
    if (size === this.offset) return;
    const fd = fs.openSync(this.path, 'r');
    try {
      // TASK-013: bounded chunk — a huge append is consumed over
      // successive polls (offset advances by the chunk only), so
      // Buffer.alloc never exceeds MAX_POLL_CHUNK_BYTES and no
      // appended line is skipped.
      const len = Math.min(size - this.offset, MAX_POLL_CHUNK_BYTES);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, this.offset);
      this.offset += len;
      const text = this.remainder + buf.toString('utf8');
      const lines = text.split(/\r?\n/);
      this.remainder = lines.pop() ?? '';
      // TASK-013: cap a newline-free remainder (keep the tail, which
      // is where a completing newline / parseable suffix will land).
      if (this.remainder.length > MAX_REMAINDER_BYTES) {
        this.remainder = this.remainder.slice(-MAX_REMAINDER_BYTES);
      }
      for (const line of lines) {
        captureDiagDeathLogLine(line);
        const ev = parseGameLogLine(line, Date.now(), this.localization);
        if (ev) this.onEvent(ev);
        const shipName = extractShipNameFromLogLine(line);
        if (shipName) this.onShipName?.(shipName);
        const shard = parseShardLogLine(line);
        if (shard) this.onShard?.(shard);
        const location = parseLocationLogLine(line);
        if (location) this.onLocation?.(location);
        const zonePatch = parseZoneStatusLogLine(line);
        if (zonePatch) this.onZoneStatus?.(zonePatch);
      }
    } catch { /* 讀取失敗下一輪再試 */ } finally {
      fs.closeSync(fd);
    }
  }
}
