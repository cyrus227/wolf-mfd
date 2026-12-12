import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  buildContractLocalization, loadLocalization, parseGlobalIni,
  parseLanguageFromUserCfg,
} from '../src/main/localization';
import { parseMissionLogLine } from '../src/main/telemetry/gameLogWatcher';

const INI = [
  '; comment',
  'thecollector_recipes_title_bigbooma=好奇武器',
  'adagio_industrial_component_salvage_universal_h_title_001=[CLAIM] 號：[SHIP] 打撈權',
  'ui_contract_accepted_notification=合約已接受：%ls',
  'ui_contract_complete_notification=合約完成：%ls',
  'unrelated_key=無關',
].join('\n');

describe('語言包正規化', () => {
  it('parseGlobalIni / g_language', () => {
    expect(parseGlobalIni(INI).get('thecollector_recipes_title_bigbooma')).toBe('好奇武器');
    expect(parseLanguageFromUserCfg('g_language = chinesetraditional\n')).toBe('chinesetraditional');
    expect(parseLanguageFromUserCfg('')).toBe('english');
  });

  it('翻譯合約名 → 英文 canonical（含模板）', () => {
    const loc = buildContractLocalization(INI, 'chinesetraditional')!;
    expect(loc.resolveTitle('好奇武器')).toBe('Curious Weapon');
    expect(loc.resolveTitle('123 號：Cutlass Black 打撈權'))
      .toBe('Claim #[CLAIM]: [SHIP] Salvage Rights');
    expect(loc.resolveTitle('不存在的合約')).toBeNull();
    expect(loc.mappedContracts).toBe(2);
  });

  it('翻譯 HUD 前綴解析任務事件並正規化名稱', () => {
    const loc = buildContractLocalization(INI, 'chinesetraditional')!;
    const line = '<SHUDEvent_OnNotification> Added notification "合約已接受： 好奇武器: " [6] to queue. MissionId: [abc-123]';
    const ev = parseMissionLogLine(line, 1000, loc)!;
    expect(ev.type).toBe('MISSION_ACCEPTED');
    expect(ev.missionName).toBe('Curious Weapon');
    const done = parseMissionLogLine(
      'Added notification "合約完成： 好奇武器" [1] to queue.', 2000, loc)!;
    expect(done.type).toBe('MISSION_COMPLETED');
    expect(done.missionName).toBe('Curious Weapon');
  });

  it('無語言包降級原文行為', () => {
    const ev = parseMissionLogLine(
      'Added notification "Contract Accepted: Curious Weapon: " [6] to queue.', 1000, null)!;
    expect(ev.missionName).toBe('Curious Weapon');
    expect(parseMissionLogLine('Added notification "合約已接受： 好奇武器"', 1000, null)).toBeNull();
  });

  it('loadLocalization 由 Game.log 路徑推導頻道資料夾（唯讀）', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-loc-'));
    try {
      const langDir = path.join(root, 'data', 'Localization', 'chinesetraditional');
      fs.mkdirSync(langDir, { recursive: true });
      fs.writeFileSync(path.join(root, 'USER.cfg'), 'g_language = chinesetraditional\n');
      fs.writeFileSync(path.join(langDir, 'global.ini'), INI);
      fs.writeFileSync(path.join(root, 'Game.log'), '');
      const loaded = loadLocalization(path.join(root, 'Game.log'));
      expect(loaded.status.state).toBe('loaded');
      expect(loaded.status.lang).toBe('chinesetraditional');
      expect(loaded.index?.resolveTitle('好奇武器')).toBe('Curious Weapon');
      // 找不到語言包降級
      const missing = loadLocalization(path.join(root, 'nope', 'Game.log'));
      expect(missing.status.state).toBe('not-found');
      expect(missing.index).toBeNull();
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
