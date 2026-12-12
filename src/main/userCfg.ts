import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFile } from 'node:child_process';

// USER.cfg 一鍵寫入 displayinfo cvar：僅使用者按鈕授權時呼叫。
// 備份 USER.cfg.bak 後 upsert 單行，不重複、不動其他行。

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
      const { content, changed } = upsertDisplayInfo(existing);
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
