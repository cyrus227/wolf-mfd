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

  it('category 自動分類欄位', () => {
    const stats = computeContractStats([{
      events: [
        ev({ type: 'MISSION_COMPLETED', missionName: 'Cargo Haul', timestamp: H }),
        ev({ type: 'MISSION_COMPLETED', missionName: '賞金獵殺', timestamp: H }),
      ],
    }]);
    expect(stats.contracts.find((c) => c.name === 'Cargo Haul')?.category).toBe('cargo');
    expect(stats.contracts.find((c) => c.name === '賞金獵殺')?.category).toBe('bounty');
  });
});

describe('computeContractStats 時間窗', () => {
  const D = 86400000;
  const now = 100 * D;
  const events = [
    // 窗前（40 天前）完成 + 收入：d30/d7 不計，all 計。
    ev({ type: 'MISSION_ACCEPTED', missionName: 'Cargo Old', missionId: 'o1', timestamp: now - 40 * D }),
    ev({ type: 'MISSION_COMPLETED', missionName: 'Cargo Old', missionId: 'o1', timestamp: now - 40 * D + H }),
    ev({ type: 'AUEC_CHANGE', auecDelta: 50000, label: 'Cargo Old', missionName: 'Cargo Old', timestamp: now - 40 * D + H }),
    // 窗前接取（8 天前）、窗內完成（6 天前）：d7 完成計入且配對耗時成立，
    // 接取計數不計（窗外）。
    ev({ type: 'MISSION_ACCEPTED', missionName: 'Cargo Recent', missionId: 'r1', timestamp: now - 8 * D }),
    ev({ type: 'MISSION_COMPLETED', missionName: 'Cargo Recent', missionId: 'r1', timestamp: now - 6 * D }),
    ev({ type: 'AUEC_CHANGE', auecDelta: 240000, label: 'Cargo Recent', missionName: 'Cargo Recent', timestamp: now - 6 * D }),
    // 窗內失敗（1 天前）。
    ev({ type: 'MISSION_FAILED', missionName: 'Cargo Recent', timestamp: now - D }),
    // 窗外未標記收入不進 d7 平攤。
    ev({ type: 'AUEC_CHANGE', auecDelta: 99999, label: '未分類', timestamp: now - 40 * D }),
  ];

  it('all 預設全計（既有呼叫相容）', () => {
    const stats = computeContractStats([{ events }], now);
    expect(stats.totals.completions).toBe(2);
    expect(stats.contracts).toHaveLength(2);
  });

  it('d30 / d7 只計窗內，窗前接取可配對窗內完成', () => {
    const d30 = computeContractStats([{ events }], now, 30);
    expect(d30.totals.completions).toBe(1);
    expect(d30.contracts.map((c) => c.name)).toEqual(['Cargo Recent']);
    expect(d30.totals.untaggedIncomeAuec).toBe(0);

    const d7 = computeContractStats([{ events }], now, 7);
    const recent = d7.contracts[0];
    expect(recent.completions).toBe(1);
    expect(recent.accepted).toBe(0); // 接取在窗外
    expect(recent.failed).toBe(1);
    expect(recent.pairedDurations).toBe(1); // 窗前接取配對成功
    expect(recent.avgDurationMs).toBe(2 * D);
    expect(recent.totalIncomeAuec).toBe(240000);
    expect(recent.perHourAuec).toBe(5000); // 240000 / 48h
  });
});
