import { ContractStat, PlaystyleCategory, PlaystyleStat } from './types';

// 玩法時薪（第二期：web 明細、mfd 一行摘要）。
// 合約名以英文 + 繁中關鍵字自動分類；web 可改分類（overrides）/排除
// （excluded）後以同一純函式重算。未標記收入平攤沿用 contractStats 的
// allocated（已含在 totalIncomeAuec）；若傳入 untaggedIncomeAuec，則依
// 排除後剩餘完成次數重新平攤（排除重算用）。
// perHour 只用有耗時依據的合約（收入與耗時同子集），無依據為 null，不編造。

export type { PlaystyleCategory, PlaystyleStat };

export const PLAYSTYLE_CATEGORIES: PlaystyleCategory[] = [
  'cargo', 'salvage', 'mining', 'bounty', 'investigation', 'other',
];

export const PLAYSTYLE_LABELS_ZH: Record<PlaystyleCategory, string> = {
  cargo: '貨運',
  salvage: '打撈',
  mining: '採礦',
  bounty: '賞金',
  investigation: '調查',
  other: '其他',
};

// 順序即優先序，避免誤判：
// - bounty 先於其餘（"bounty hunting"、"hunt" 類先歸賞金，不被 search 等泛用詞搶走）
// - salvage / mining 專屬詞次之
// - cargo 先於 investigation（"missing cargo delivery" 歸貨運；
//   investigation 的 search/missing 為泛用詞，放最後避免搶走其他玩法）
// 英文關鍵字用詞界比對，避免 ore 誤中 more、mine 誤中 determine。
const RULES: { category: PlaystyleCategory; en: RegExp; zh: string[] }[] = [
  {
    category: 'bounty',
    en: /\b(bounty|bounties|hunt|hunting|hunter|wanted)\b/,
    zh: ['賞金', '通緝', '獵殺'],
  },
  {
    category: 'salvage',
    en: /\b(salvage|salvaging|scrap|scrapping)\b/,
    zh: ['打撈', '拆解'],
  },
  {
    category: 'mining',
    en: /\b(mining|mine|ore|ores)\b/,
    zh: ['採礦', '礦'],
  },
  {
    category: 'cargo',
    en: /\b(cargo|haul|hauling|hauler|delivery|deliver|delivering|transport|transporting|freight)\b/,
    zh: ['貨運', '運送', '快遞'],
  },
  {
    category: 'investigation',
    en: /\b(investigation|investigate|investigating|search|searching|missing)\b/,
    zh: ['調查', '搜尋', '失蹤'],
  },
];

export function classifyContract(name: string): PlaystyleCategory {
  const lower = (name ?? '').toLowerCase();
  if (!lower.trim()) return 'other';
  for (const rule of RULES) {
    if (rule.en.test(lower)) return rule.category;
    if (rule.zh.some((kw) => lower.includes(kw))) return rule.category;
  }
  return 'other';
}

export interface GroupPlaystylesOptions {
  /** 未標記收入總額；提供時依排除後剩餘完成次數重新平攤（取代既有 allocated）。 */
  untaggedIncomeAuec?: number;
  /** 排除的合約名（web 標記不計）。 */
  excluded?: Iterable<string>;
  /** 改分類覆寫：合約名 -> 玩法（web 手動修正自動分類）。 */
  overrides?: Record<string, PlaystyleCategory>;
}

/** 依玩法彙總合約統計；只回有合約的玩法，依 perHour 降冪（null 在後）。 */
export function groupPlaystyles(
  contracts: ContractStat[],
  options: GroupPlaystylesOptions = {},
): PlaystyleStat[] {
  const excluded = new Set(options.excluded ?? []);
  const kept = contracts.filter((c) => !excluded.has(c.name));
  const totalCompletions = kept.reduce((s, c) => s + c.completions, 0);
  const reallocate = options.untaggedIncomeAuec !== undefined
    && options.untaggedIncomeAuec > 0 && totalCompletions > 0;

  interface Acc {
    category: PlaystyleCategory;
    completions: number;
    totalIncomeAuec: number;
    durationMs: number;
    durationIncomeAuec: number;
    contractCount: number;
  }
  const byCategory = new Map<PlaystyleCategory, Acc>();
  for (const c of kept) {
    const category = options.overrides?.[c.name] ?? c.category ?? classifyContract(c.name);
    const income = reallocate
      ? c.taggedIncomeAuec + options.untaggedIncomeAuec! * (c.completions / totalCompletions)
      : c.totalIncomeAuec;
    let a = byCategory.get(category);
    if (!a) {
      a = {
        category, completions: 0, totalIncomeAuec: 0,
        durationMs: 0, durationIncomeAuec: 0, contractCount: 0,
      };
      byCategory.set(category, a);
    }
    a.completions += c.completions;
    a.totalIncomeAuec += income;
    a.contractCount++;
    if (c.estimatedTotalDurationMs !== null && c.estimatedTotalDurationMs > 0) {
      a.durationMs += c.estimatedTotalDurationMs;
      a.durationIncomeAuec += income;
    }
  }

  return [...byCategory.values()]
    .map((a) => ({
      category: a.category,
      labelZh: PLAYSTYLE_LABELS_ZH[a.category],
      completions: a.completions,
      totalIncomeAuec: Math.round(a.totalIncomeAuec),
      estimatedTotalDurationMs: a.durationMs > 0 ? Math.round(a.durationMs) : null,
      perHourAuec: a.durationMs > 0
        ? Math.round(a.durationIncomeAuec / (a.durationMs / 3600000))
        : null,
      contractCount: a.contractCount,
    }))
    .sort((x, y) => (y.perHourAuec ?? -1) - (x.perHourAuec ?? -1)
      || y.totalIncomeAuec - x.totalIncomeAuec);
}

/** mfd 一行摘要：最高玩法時薪（需有時薪依據，否則 null）。 */
export function topPlaystyle(categories: PlaystyleStat[]): PlaystyleStat | null {
  return categories.find((c) => c.perHourAuec !== null) ?? null;
}
