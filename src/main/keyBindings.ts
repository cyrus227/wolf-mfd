import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  KeyBindingsState, defaultKeyBindingsState, parseCockpitKeyBindings,
} from '../shared/keyBindings';

// actionmaps.xml 唯讀載入：由 Game.log 頻道資料夾推導
// USER/Client/0/Profiles/default/actionmaps.xml（逐段大小寫不敏感）。
// mtime+size 快取；force 時重讀內容（connections restart / settings 變更）。

function findEntryCI(dir: string, name: string): string | null {
  try {
    const target = name.toLowerCase();
    for (const entry of fs.readdirSync(dir)) {
      if (entry.toLowerCase() === target) return path.join(dir, entry);
    }
  } catch { /* 不存在/無權限 */ }
  return null;
}

export function deriveActionmapsPath(gameLogPath: string): string | null {
  if (!gameLogPath) return null;
  let dir = path.dirname(gameLogPath);
  for (const seg of ['USER', 'Client', '0', 'Profiles', 'default', 'actionmaps.xml']) {
    const next = findEntryCI(dir, seg);
    if (!next) return null;
    dir = next;
  }
  return dir;
}

export class KeyBindingsStore {
  private cachedPath: string | null = null;
  private cachedMtimeMs = -1;
  private cachedSize = -1;
  state: KeyBindingsState = defaultKeyBindingsState();

  load(gameLogPath: string, force = false): KeyBindingsState {
    const filePath = deriveActionmapsPath(gameLogPath);
    if (!filePath) {
      this.cachedPath = null;
      this.cachedMtimeMs = -1;
      this.cachedSize = -1;
      this.state = defaultKeyBindingsState(
        gameLogPath
          ? '找不到 actionmaps.xml（USER/Client/0/Profiles/default），使用已知預設鍵'
          : '尚未偵測到 Game.log，無法推導 actionmaps.xml，使用已知預設鍵',
      );
      this.state.checkedAt = Date.now();
      return this.state;
    }
    try {
      const stat = fs.statSync(filePath);
      if (!force && this.cachedPath === filePath
        && this.cachedMtimeMs === stat.mtimeMs && this.cachedSize === stat.size
        && this.state.state === 'loaded') {
        return this.state;
      }
      const xml = fs.readFileSync(filePath, 'utf8');
      this.cachedPath = filePath;
      this.cachedMtimeMs = stat.mtimeMs;
      this.cachedSize = stat.size;
      this.state = {
        state: 'loaded',
        path: filePath,
        message: 'actionmaps.xml 已讀取（唯讀）',
        checkedAt: Date.now(),
        buttons: parseCockpitKeyBindings(xml),
      };
    } catch {
      this.state = {
        state: 'error',
        path: filePath,
        message: 'actionmaps.xml 讀取失敗，使用已知預設鍵',
        checkedAt: Date.now(),
        buttons: parseCockpitKeyBindings(null),
      };
    }
    return this.state;
  }
}
