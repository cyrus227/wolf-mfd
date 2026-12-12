import { describe, expect, it } from 'vitest';
import { findBlueprintReminder } from '../src/shared/blueprintReminder';
import { sanitizeWebsiteImport } from '../src/main/bridge';
import { VOICE_CUES, DEFAULT_OFF_CUES } from '../src/shared/types';

const DROPS = [
  {
    contract: 'Curious Weapon',
    blueprints: [
      { name: 'BP A', found: true },
      { name: 'BP B', found: false },
      { name: 'BP C', found: false },
    ],
  },
  { contract: 'All Done', blueprints: [{ name: 'BP D', found: true }] },
];

describe('藍圖掉落提醒', () => {
  it('接取合約有未取得藍圖才提醒（大小寫不敏感）', () => {
    const r = findBlueprintReminder(DROPS, 'curious weapon', 1000)!;
    expect(r.missingCount).toBe(2);
    expect(r.missingNames).toEqual(['BP B', 'BP C']);
    expect(findBlueprintReminder(DROPS, 'All Done')).toBeNull();
    expect(findBlueprintReminder(DROPS, 'Unknown Contract')).toBeNull();
    expect(findBlueprintReminder(null, 'Curious Weapon')).toBeNull();
    expect(findBlueprintReminder(DROPS, null)).toBeNull();
  });

  it('橋接淨化 contractBlueprintDrops（夾限/丟棄壞資料）', () => {
    const s = sanitizeWebsiteImport({
      contractBlueprintDrops: [
        ...DROPS,
        { contract: '', blueprints: [{ name: 'X', found: false }] },
        { contract: 'Bad', blueprints: 'nope' },
        { contract: 'Mixed', blueprints: [{ name: 'Y', found: 'yes' }, { name: '', found: false }] },
      ],
    })!;
    expect(s.contractBlueprintDrops).toHaveLength(3);
    expect(s.contractBlueprintDrops[2]).toEqual({
      contract: 'Mixed', blueprints: [{ name: 'Y', found: false }],
    });
    expect(sanitizeWebsiteImport({})!.contractBlueprintDrops).toEqual([]);
  });

  it('語音 cue 預設開、設定可關', () => {
    expect(VOICE_CUES.some((c) => c.key === 'blueprint_drop_reminder')).toBe(true);
    expect(DEFAULT_OFF_CUES.has('blueprint_drop_reminder')).toBe(false);
  });
});
