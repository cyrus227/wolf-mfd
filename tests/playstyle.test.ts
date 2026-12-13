import { describe, expect, it } from 'vitest';
import {
  PLAYSTYLE_LABELS_ZH, classifyContract, groupPlaystyles, topPlaystyle,
} from '../src/shared/playstyle';
import { ContractStat } from '../src/shared/types';

const H = 3600000;

function stat(partial: Partial<ContractStat> & { name: string }): ContractStat {
  return {
    category: classifyContract(partial.name),
    accepted: 0, completions: 0, failed: 0,
    taggedIncomeAuec: 0, allocatedUntaggedAuec: 0, totalIncomeAuec: 0,
    pairedDurations: 0, avgDurationMs: null, estimatedTotalDurationMs: null,
    perHourAuec: null, lastCompletedAt: null,
    ...partial,
  };
}

describe('classifyContract 自動分類', () => {
  it('英文關鍵字', () => {
    expect(classifyContract('Cargo Haul: Lorville to Area18')).toBe('cargo');
    expect(classifyContract('Urgent Delivery Request')).toBe('cargo');
    expect(classifyContract('Freight Transport Contract')).toBe('cargo');
    expect(classifyContract('Salvage Rights: Derelict Reclaimer')).toBe('salvage');
    expect(classifyContract('Scrap Recovery')).toBe('salvage');
    expect(classifyContract('Mining Ore Survey')).toBe('mining');
    expect(classifyContract('Bounty Hunting: Wanted Fugitive')).toBe('bounty');
    expect(classifyContract('Investigation: Missing Person')).toBe('investigation');
    expect(classifyContract('Search and Rescue')).toBe('investigation');
    expect(classifyContract('Eckhart Security Job')).toBe('other');
    expect(classifyContract('')).toBe('other');
  });

  it('繁中關鍵字', () => {
    expect(classifyContract('貨運合約')).toBe('cargo');
    expect(classifyContract('快遞運送')).toBe('cargo');
    expect(classifyContract('打撈殘骸')).toBe('salvage');
    expect(classifyContract('拆解艦船')).toBe('salvage');
    expect(classifyContract('採礦作業')).toBe('mining');
    expect(classifyContract('賞金獵殺')).toBe('bounty');
    expect(classifyContract('通緝犯追捕')).toBe('bounty');
    expect(classifyContract('調查失蹤人員')).toBe('investigation');
    expect(classifyContract('搜尋訊號')).toBe('investigation');
  });

  it('順序避免誤判 + 詞界比對', () => {
    // bounty 先於泛用詞 search；cargo 先於 missing。
    expect(classifyContract('Search for the Bounty Target')).toBe('bounty');
    expect(classifyContract('Missing Cargo Delivery')).toBe('cargo');
    // ore 不誤中 more、mine 不誤中 determine。
    expect(classifyContract('More Work Available')).toBe('other');
    expect(classifyContract('Determine the Cause')).toBe('other');
  });

  it('中文標籤', () => {
    expect(PLAYSTYLE_LABELS_ZH).toEqual({
      cargo: '貨運', salvage: '打撈', mining: '採礦',
      bounty: '賞金', investigation: '調查', other: '其他',
    });
  });
});

describe('groupPlaystyles 玩法彙總', () => {
  const contracts = [
    stat({
      name: 'Cargo Haul A', completions: 2, taggedIncomeAuec: 90000,
      allocatedUntaggedAuec: 10000, totalIncomeAuec: 100000,
      estimatedTotalDurationMs: H, perHourAuec: 100000,
    }),
    stat({
      name: 'Delivery B', completions: 1, taggedIncomeAuec: 30000,
      allocatedUntaggedAuec: 5000, totalIncomeAuec: 35000,
      estimatedTotalDurationMs: H / 2, perHourAuec: 70000,
    }),
    stat({
      name: 'Bounty C', completions: 3, taggedIncomeAuec: 60000,
      allocatedUntaggedAuec: 15000, totalIncomeAuec: 75000,
      estimatedTotalDurationMs: H / 2, perHourAuec: 150000,
    }),
    // 無耗時依據：計入總收入/完成數，但不進 perHour 分子分母。
    stat({
      name: 'Salvage D', completions: 4, taggedIncomeAuec: 40000,
      allocatedUntaggedAuec: 20000, totalIncomeAuec: 60000,
    }),
  ];

  it('彙總、perHour 降冪、無依據 null 不編造', () => {
    const groups = groupPlaystyles(contracts);
    expect(groups.map((g) => g.category)).toEqual(['bounty', 'cargo', 'salvage']);
    const cargo = groups.find((g) => g.category === 'cargo')!;
    expect(cargo.labelZh).toBe('貨運');
    expect(cargo.completions).toBe(3);
    expect(cargo.totalIncomeAuec).toBe(135000); // 含 allocated 平攤
    expect(cargo.estimatedTotalDurationMs).toBe(H * 1.5);
    expect(cargo.perHourAuec).toBe(90000);
    expect(cargo.contractCount).toBe(2);
    const salvage = groups.find((g) => g.category === 'salvage')!;
    expect(salvage.perHourAuec).toBeNull();
    expect(salvage.estimatedTotalDurationMs).toBeNull();
    expect(topPlaystyle(groups)?.category).toBe('bounty');
    expect(topPlaystyle([salvage])).toBeNull();
    expect(groupPlaystyles([])).toEqual([]);
  });

  it('排除 + 未標記重新平攤 + 改分類覆寫（web 重算）', () => {
    // 排除 Bounty C 後，未標記 50000 依剩餘完成數（cargo 3、salvage 4）重攤。
    const groups = groupPlaystyles(contracts, {
      excluded: ['Bounty C'], untaggedIncomeAuec: 50000,
    });
    const cargo = groups.find((g) => g.category === 'cargo')!;
    // tagged 120000 + 50000 * 3/7 ≈ 141429
    expect(cargo.totalIncomeAuec).toBe(141429);
    const salvage = groups.find((g) => g.category === 'salvage')!;
    expect(salvage.totalIncomeAuec).toBe(68571); // 40000 + 50000 * 4/7

    const overridden = groupPlaystyles(contracts, {
      overrides: { 'Salvage D': 'mining' },
    });
    expect(overridden.find((g) => g.category === 'mining')?.contractCount).toBe(1);
    expect(overridden.find((g) => g.category === 'salvage')).toBeUndefined();
  });
});
