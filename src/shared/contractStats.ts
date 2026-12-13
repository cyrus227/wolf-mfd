import {
  ActivityEvent, ContractStat, ContractStatsSummary, FlightSession,
} from './types';
import { classifyContract } from './playstyle';

// 合約實測時薪統計（第一期：web 明細排行、mfd 一行摘要）。
// 規則（agreed spec）：全部正收入計入——已標記收入歸該合約，
// 未標記收入依各合約完成次數比例平攤；web 可標記排除不計（web 端重算）。
// 耗時以接取→完成配對估計（missionId 優先、合約名次之，FIFO），
// 無配對依據的合約 perHourAuec 為 null，不編造。

export const CONTRACT_STATS_MAX = 200;

/** 模擬事件標記（Simulator 按鈕產生）：統計與橋接一律排除，絕不混入實測資料。 */
export function isSimulatorEvent(e: ActivityEvent): boolean {
  return e.id.startsWith('sim-')
    || (e.missionId?.startsWith('sim-') ?? false)
    || /[（(]SIM[）)]/.test(e.missionName ?? '')
    || /[（(]SIM[）)]/.test(e.label ?? '')
    || e.detail === 'SIM';
}
const UNLABELED = '未分類';

interface Acc {
  name: string;
  accepted: number;
  completions: number;
  failed: number;
  taggedIncomeAuec: number;
  pairedDurations: number;
  pairedDurationMs: number;
  lastCompletedAt: number | null;
}

/**
 * @param windowDays 時間窗（天）：null = 全部（預設，既有呼叫相容）；
 * 30 / 7 = 只計窗內完成/收入/接取/失敗。窗前接取仍入配對佇列，
 * 可配對窗內完成（耗時依據不因窗界遺失）；窗前完成/失敗照常消耗佇列。
 */
export function computeContractStats(
  sessions: Pick<FlightSession, 'events'>[],
  now = Date.now(),
  windowDays: null | 30 | 7 = null,
): ContractStatsSummary {
  const cutoff = windowDays === null ? Number.NEGATIVE_INFINITY : now - windowDays * 86400000;
  const events: ActivityEvent[] = sessions
    .flatMap((s) => s.events)
    .filter((e) => !isSimulatorEvent(e))
    .sort((a, b) => a.timestamp - b.timestamp);

  const byName = new Map<string, Acc>();
  const acc = (name: string): Acc => {
    let a = byName.get(name);
    if (!a) {
      a = {
        name, accepted: 0, completions: 0, failed: 0, taggedIncomeAuec: 0,
        pairedDurations: 0, pairedDurationMs: 0, lastCompletedAt: null,
      };
      byName.set(name, a);
    }
    return a;
  };

  // 接取佇列：missionId 與合約名各一，FIFO 配對完成事件。
  const acceptById = new Map<string, number[]>();
  const acceptByName = new Map<string, number[]>();
  const pushQueue = (map: Map<string, number[]>, key: string, at: number) => {
    const q = map.get(key) ?? [];
    q.push(at);
    map.set(key, q);
  };
  const shiftQueue = (map: Map<string, number[]>, key: string): number | null => {
    const q = map.get(key);
    if (!q?.length) return null;
    const at = q.shift()!;
    if (!q.length) map.delete(key);
    return at;
  };

  let untaggedIncomeAuec = 0;
  let taggedIncomeAuec = 0;

  for (const e of events) {
    const name = e.missionName?.trim() || null;
    const inWindow = e.timestamp >= cutoff;
    if (e.type === 'MISSION_ACCEPTED') {
      // 接取一律入佇列（窗前接取可配對窗內完成）；計數只計窗內。
      if (name) { if (inWindow) acc(name).accepted++; pushQueue(acceptByName, name, e.timestamp); }
      if (e.missionId) pushQueue(acceptById, e.missionId, e.timestamp);
    } else if (e.type === 'MISSION_COMPLETED') {
      // 先消耗配對佇列（窗前完成也要消耗，免得舊接取誤配窗內完成）。
      const startedAt = (e.missionId ? shiftQueue(acceptById, e.missionId) : null)
        ?? (name ? shiftQueue(acceptByName, name) : null);
      if (!name || !inWindow) continue; // 無合約名的完成不建列、不猜測
      const a = acc(name);
      a.completions++;
      a.lastCompletedAt = e.timestamp;
      if (startedAt !== null && e.timestamp > startedAt) {
        a.pairedDurations++;
        a.pairedDurationMs += e.timestamp - startedAt;
      }
    } else if (e.type === 'MISSION_FAILED') {
      if (name && inWindow) acc(name).failed++;
      if (e.missionId) shiftQueue(acceptById, e.missionId);
      if (name) shiftQueue(acceptByName, name);
    } else if (e.type === 'AUEC_CHANGE' && (e.auecDelta ?? 0) > 0 && inWindow) {
      const label = (e.label ?? '').trim();
      const target = name && name !== UNLABELED
        ? name
        : label && label !== UNLABELED ? label : null;
      if (target) {
        acc(target).taggedIncomeAuec += e.auecDelta!;
        taggedIncomeAuec += e.auecDelta!;
      } else {
        untaggedIncomeAuec += e.auecDelta!;
      }
    }
  }

  const totalCompletions = [...byName.values()].reduce((s, a) => s + a.completions, 0);
  const untaggedAllocated = totalCompletions > 0 && untaggedIncomeAuec > 0;

  const contracts: ContractStat[] = [...byName.values()]
    .filter((a) => a.completions > 0 || a.taggedIncomeAuec > 0)
    .map((a) => {
      const allocatedUntaggedAuec = totalCompletions > 0
        ? untaggedIncomeAuec * (a.completions / totalCompletions)
        : 0;
      const totalIncomeAuec = a.taggedIncomeAuec + allocatedUntaggedAuec;
      const avgDurationMs = a.pairedDurations > 0
        ? a.pairedDurationMs / a.pairedDurations
        : null;
      const estimatedTotalDurationMs = avgDurationMs !== null && a.completions > 0
        ? avgDurationMs * a.completions
        : null;
      const perHourAuec = estimatedTotalDurationMs !== null && estimatedTotalDurationMs > 0
        ? totalIncomeAuec / (estimatedTotalDurationMs / 3600000)
        : null;
      return {
        name: a.name,
        category: classifyContract(a.name),
        accepted: a.accepted,
        completions: a.completions,
        failed: a.failed,
        taggedIncomeAuec: Math.round(a.taggedIncomeAuec),
        allocatedUntaggedAuec: Math.round(allocatedUntaggedAuec),
        totalIncomeAuec: Math.round(totalIncomeAuec),
        pairedDurations: a.pairedDurations,
        avgDurationMs: avgDurationMs !== null ? Math.round(avgDurationMs) : null,
        estimatedTotalDurationMs: estimatedTotalDurationMs !== null
          ? Math.round(estimatedTotalDurationMs) : null,
        perHourAuec: perHourAuec !== null ? Math.round(perHourAuec) : null,
        lastCompletedAt: a.lastCompletedAt,
      };
    })
    .sort((x, y) => (y.perHourAuec ?? -1) - (x.perHourAuec ?? -1)
      || y.totalIncomeAuec - x.totalIncomeAuec)
    .slice(0, CONTRACT_STATS_MAX);

  return {
    generatedAt: now,
    totals: {
      completions: totalCompletions,
      taggedIncomeAuec: Math.round(taggedIncomeAuec),
      untaggedIncomeAuec: Math.round(untaggedIncomeAuec),
      untaggedAllocated,
    },
    contracts,
  };
}

/** mfd 一行摘要：最高實測時薪合約（需有時薪依據，否則 null）。 */
export function topContractStat(summary: ContractStatsSummary): ContractStat | null {
  return summary.contracts.find((c) => c.perHourAuec !== null) ?? null;
}
