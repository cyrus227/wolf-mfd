import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFile } from 'node:child_process';

// USER.cfg 5.0 Telemetry cvar：一鍵寫入僅使用者按鈕授權時呼叫，備份
// USER.cfg.bak 後 upsert，不重複、不動其他行。external 檢查唯讀。

export const DISPLAYINFO_LINE = 'server.game.telemetry.debug.displayinfo = 1';
const DISPLAYINFO_RE = /^\s*server\.game\.telemetry\.debug\.displayinfo\s*=.*$/i;

/** 純函式：加入或更新 displayinfo 行，其餘內容原樣保留。 */
export function upsertDisplayInfo(content: string): { content: string; changed: boolean } {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  let found = false;
  const out = lines.map((line) => {
    if (DISPLAYINFO_RE.test(line)) {
      found = true;
      return DISPLAYINFO_LINE;
    }
    return line;
  });
  if (found) {
    const next = out.join(eol);
    return { content: next, changed: next !== content };
  }
  const base = content.length && !content.endsWith('\n') ? content + eol : content;
  return { content: base + DISPLAYINFO_LINE + eol, changed: true };
}

export interface UserCfgWriteResult {
  ok: boolean;
  message: string;
  written: string[];
}

/** 由 Game.log 路徑推導頻道資料夾，並補上常見 LIVE/PTU/EPTU 安裝路徑（僅既存資料夾）。 */
export function channelDirs(gameLogPath: string): string[] {
  const dirs: string[] = [];
  if (gameLogPath.trim()) dirs.push((gameLogPath.includes('\\') ? path.win32 : path).dirname(gameLogPath.trim()));
  const base = 'C:\\Program Files\\Roberts Space Industries\\StarCitizen';
  for (const ch of ['LIVE', 'PTU', 'EPTU']) {
    const dir = `${base}\\${ch}`;
    if (!dirs.includes(dir)) dirs.push(dir);
  }
  return dirs;
}

export function writeDisplayInfoToUserCfg(gameLogPath: string): UserCfgWriteResult {
  const written: string[] = [];
  const errors: string[] = [];
  for (const dir of channelDirs(gameLogPath)) {
    try {
      if (!fs.existsSync(dir)) continue;
      const cfgPath = path.join(dir, 'USER.cfg');
      const existing = fs.existsSync(cfgPath) ? fs.readFileSync(cfgPath, 'utf8') : '';
      const { content, changed } = upsertTelemetry50(existing);
      if (!changed) { written.push(`${cfgPath}（已是最新，未變更）`); continue; }
      if (existing) fs.copyFileSync(cfgPath, `${cfgPath}.bak`);
      fs.writeFileSync(cfgPath, content, 'utf8');
      written.push(cfgPath);
    } catch (err) {
      errors.push(`${dir}：${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (!written.length) {
    return { ok: false, message: `找不到頻道資料夾，未寫入。${errors.join('；')}`, written };
  }
  return {
    ok: true,
    message: `已寫入 ${written.join('、')}（原檔備份為 USER.cfg.bak）。請完全重開遊戲後生效。${errors.length ? ` 部分失敗：${errors.join('；')}` : ''}`,
    written,
  };
}

/** 純函式：tasklist CSV 輸出是否含 StarCitizen.exe。 */
export function isGameRunningFromTasklist(output: string): boolean {
  return /"?StarCitizen\.exe"?\s*,/i.test(output);
}

/** 唯讀檢查遊戲是否執行中（Windows tasklist；非 Windows 回傳 false）。 */
export function isGameRunning(): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile('tasklist', ['/FI', 'IMAGENAME eq StarCitizen.exe', '/FO', 'CSV', '/NH'],
      { timeout: 5000, windowsHide: true },
      (err, stdout) => resolve(!err && isGameRunningFromTasklist(stdout)));
  });
}

/** 5.0 USER.cfg 建議行（啟用 Telemetry + shard 顯示 + 預設埠）。 */
export const TELEMETRY_50_LINES = [
  'server.game.telemetry.enabled = 1',
  'server.game.telemetry.debug.displayinfo = 1',
  'grpc.client.server.port = 2942',
] as const;

const EXTERNAL_RE = /^\s*server\.game\.telemetry\.external\s*=\s*(\S+)\s*$/i;

/** 純函式：USER.cfg 是否啟用 External 模式（=1/true）；未設定回 false。 */
export function detectExternalTelemetry(content: string): boolean {
  for (const line of String(content ?? '').split(/\r?\n/)) {
    const m = EXTERNAL_RE.exec(line);
    if (m) return ['1', 'true', 'yes'].includes(m[1].trim().toLowerCase());
  }
  return false;
}

/**
 * 唯讀檢查各頻道 USER.cfg 的 external 設定：任一為 1 回 true；
 * 全部可讀且非 1 回 false；找不到任何 USER.cfg 回 null（未知，不編造）。
 */
export function readUserCfgExternal(gameLogPath: string): boolean | null {
  let sawCfg = false;
  for (const dir of channelDirs(gameLogPath)) {
    try {
      const cfgPath = path.join(dir, 'USER.cfg');
      if (!fs.existsSync(cfgPath)) continue;
      sawCfg = true;
      if (detectExternalTelemetry(fs.readFileSync(cfgPath, 'utf8'))) return true;
    } catch { /* 不可讀視為未知，繼續其他頻道 */ }
  }
  return sawCfg ? false : null;
}

/** 純函式：upsert 全部 5.0 Telemetry 行，其餘內容原樣保留。 */
export function upsertTelemetry50(content: string): { content: string; changed: boolean } {
  let next = content;
  let changed = false;
  for (const line of TELEMETRY_50_LINES) {
    const key = line.split('=')[0].trim().replace(/\./g, '\\.');
    const re = new RegExp(`^\\s*${key}\\s*=.*$`, 'i');
    const eol = next.includes('\r\n') ? '\r\n' : '\n';
    const lines = next.split(/\r?\n/);
    let found = false;
    const out = lines.map((l) => {
      if (re.test(l)) { found = true; return line; }
      return l;
    });
    if (found) {
      const joined = out.join(eol);
      if (joined !== next) changed = true;
      next = joined;
    } else {
      const base = next.length && !next.endsWith('\n') ? next + eol : next;
      next = base + line + eol;
      changed = true;
    }
  }
  return { content: next, changed };
}
