import { describe, expect, it } from 'vitest';
import { computeContractStats, topContractStat } from '../src/shared/contractStats';
import { ActivityEvent } from '../src/shared/types';

let seq = 0;
const ev = (partial: Partial<ActivityEvent>): ActivityEvent => ({
  id: `e${seq++}`, timestamp: 0, type: 'INFO', title: '', ...partial,
});
const H = 3600000;

describe('合約實測時薪（全部收入平攤）', () => {
  it('標記收入歸合約、未標記依完成次數平攤、耗時配對算時薪', () => {
    const events = [
      ev({ type: 'MISSION_ACCEPTED', missionName: 'Alpha', missionId: 'a1', timestamp: 0 }),
      ev({ type: 'MISSION_COMPLETED', missionName: 'Alpha', missionId: 'a1', timestamp: H }),
      ev({ type: 'AUEC_CHANGE', auecDelta: 100000, label: 'Alpha', missionName: 'Alpha', timestamp: H + 1000 }),
      ev({ type: 'MISSION_ACCEPTED', missionName: 'Beta', timestamp: 0 }),
      ev({ type: 'MISSION_COMPLETED', missionName: 'Beta', timestamp: H / 2 }),
      ev({ type: 'MISSION_ACCEPTED', missionName: 'Beta', timestamp: H }),
      ev({ type: 'MISSION_COMPLETED', missionName: 'Beta', timestamp: H + H / 2 }),
      // 未標記收入 30000：Alpha 完成 1、Beta 完成 2 → 平攤 10000 / 20000
      ev({ type: 'AUEC_CHANGE', auecDelta: 30000, label: '未分類', timestamp: 2 * H }),
      // 支出不計入收入
      ev({ type: 'AUEC_CHANGE', auecDelta: -5000, label: 'Alpha', timestamp: 2 * H + 1 }),
    ];
    const stats = computeContractStats([{ events }], 3 * H);
    expect(stats.totals).toEqual({
      completions: 3, taggedIncomeAuec: 100000,
      untaggedIncomeAuec: 30000, untaggedAllocated: true,
    });
    const alpha = stats.contracts.find((c) => c.name === 'Alpha')!;
    const beta = stats.contracts.find((c) => c.name === 'Beta')!;
    expect(alpha.allocatedUntaggedAuec).toBe(10000);
    expect(alpha.totalIncomeAuec).toBe(110000);
    expect(alpha.perHourAuec).toBe(110000); // 1 小時
    expect(beta.allocatedUntaggedAuec).toBe(20000);
    expect(beta.estimatedTotalDurationMs).toBe(H); // 平均 0.5h × 2
    expect(beta.perHourAuec).toBe(20000);
    expect(stats.contracts[0].name).toBe('Alpha');
    expect(topContractStat(stats)?.name).toBe('Alpha');
  });

  it('無接取配對 → 時薪 null 不編造；無完成合約未標記不平攤', () => {
    const stats = computeContractStats([{
      events: [
        ev({ type: 'MISSION_COMPLETED', missionName: 'Gamma', timestamp: H }),
        ev({ type: 'AUEC_CHANGE', auecDelta: 10000, label: '未分類', timestamp: H }),
      ],
    }]);
    expect(stats.contracts[0].perHourAuec).toBeNull();
    expect(topContractStat(stats)).toBeNull();

    const empty = computeContractStats([{
      events: [ev({ type: 'AUEC_CHANGE', auecDelta: 10000, label: '未分類', timestamp: 0 })],
    }]);
    expect(empty.contracts).toEqual([]);
    expect(empty.totals.untaggedAllocated).toBe(false);
  });
});
