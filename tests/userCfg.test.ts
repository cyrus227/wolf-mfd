import { describe, expect, it } from 'vitest';
import { channelDirs, isGameRunningFromTasklist, upsertDisplayInfo } from '../src/main/userCfg';

describe('upsertDisplayInfo', () => {
  it('空檔加入一行', () => {
    const r = upsertDisplayInfo('');
    expect(r.changed).toBe(true);
    expect(r.content).toBe('server.game.telemetry.debug.displayinfo = 1\n');
  });
  it('保留其他行並附加', () => {
    const r = upsertDisplayInfo('r_displayinfo = 3\n');
    expect(r.content).toBe('r_displayinfo = 3\nserver.game.telemetry.debug.displayinfo = 1\n');
  });
  it('既有行更新不重複', () => {
    const r = upsertDisplayInfo('server.game.telemetry.debug.displayinfo = 0\nother = 1\n');
    expect(r.content).toBe('server.game.telemetry.debug.displayinfo = 1\nother = 1\n');
    expect(r.content.match(/displayinfo/g)).toHaveLength(1);
  });
  it('已是最新不變更', () => {
    const src = 'server.game.telemetry.debug.displayinfo = 1\n';
    expect(upsertDisplayInfo(src)).toEqual({ content: src, changed: false });
  });
  it('CRLF 保留', () => {
    const r = upsertDisplayInfo('a = 1\r\n');
    expect(r.content).toBe('a = 1\r\nserver.game.telemetry.debug.displayinfo = 1\r\n');
  });
});

describe('channelDirs', () => {
  it('Game.log 路徑推導優先', () => {
    const dirs = channelDirs('D:\\Games\\StarCitizen\\LIVE\\Game.log');
    expect(dirs[0]).toContain('LIVE');
    expect(dirs.length).toBeGreaterThan(1);
  });
});

describe('isGameRunningFromTasklist', () => {
  it('含 StarCitizen.exe', () => {
    expect(isGameRunningFromTasklist('"StarCitizen.exe","1234","Console","1","1,000 K"')).toBe(true);
  });
  it('無符合程序', () => {
    expect(isGameRunningFromTasklist('INFO: No tasks are running which match the specified criteria.')).toBe(false);
    expect(isGameRunningFromTasklist('"RSI Launcher.exe","99"')).toBe(false);
  });
});
