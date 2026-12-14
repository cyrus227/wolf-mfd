import type { Nullable } from './common';

// ---------- 網站橋接（WolfSCTool） ----------

export const WOLFSC_SITE_URL = 'https://cyrus227.github.io/WolfSCTool/';
export const WOLFSC_SITE_ORIGIN = 'https://cyrus227.github.io';

export interface BridgeStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  /** 本機 API 位址，如 http://127.0.0.1:2943（僅 loopback）。 */
  apiBase: string;
  lastRequestAt: Nullable<number>;
  lastImportAt: Nullable<number>;
  message: string;
}

/** 網站回傳的摘要（藍圖/追蹤物品/合約）；只接受白名單欄位，main 端淨化後保存。 */
export interface WebsiteImportSummary {
  blueprintsObtained: Nullable<number>;
  blueprintsTotal: Nullable<number>;
  trackedItems: Nullable<number>;
  contractsAccepted: Nullable<number>;
  contractsCompleted: Nullable<number>;
  contractsFailed: Nullable<number>;
  estimatedIncomeAuec: Nullable<number>;
  playtimeHours: Nullable<number>;
  blueprintNames: string[];
  trackedItemNames: string[];
  /** 合約→歷史掉落藍圖對照（web 明細；mfd 接取時查未取得者提醒）。 */
  contractBlueprintDrops: ContractBlueprintDrop[];
  updatedAt: number;
}

export interface ContractBlueprintDrop {
  contract: string;
  blueprints: { name: string; found: boolean }[];
}

/** mfd 藍圖掉落提醒一行摘要（明細在 web）。 */
export interface BlueprintReminder {
  contract: string;
  missingCount: number;
  /** 未取得藍圖名（最多 3 個摘要顯示）。 */
  missingNames: string[];
  at: number;
}

/** 語言包載入狀態（設定頁顯示；找不到降級原文比對）。 */
export interface LocalizationStatus {
  state: 'loaded' | 'not-found';
  lang: Nullable<string>;
  mappedContracts: number;
  message: string;
}

/** 玩法分類（第二期玩法時薪；classifyContract 自動分類，web 可改分類覆寫）。 */
export type PlaystyleCategory =
  | 'cargo' | 'salvage' | 'mining' | 'bounty' | 'investigation' | 'other';

/** 單一玩法彙總（groupPlaystyles 輸出；perHour 無耗時依據為 null，不編造）。 */
export interface PlaystyleStat {
  category: PlaystyleCategory;
  labelZh: string;
  completions: number;
  /** 該玩法全部合約 totalIncome 合計（含未標記平攤 allocated）。 */
  totalIncomeAuec: number;
  /** 有耗時依據合約的估計總耗時合計；全無依據為 null。 */
  estimatedTotalDurationMs: Nullable<number>;
  /** 有耗時依據合約的收入 / 其估計總耗時（小時）；無依據為 null。 */
  perHourAuec: Nullable<number>;
  contractCount: number;
}

/** 單一合約實測統計（橋接 /api/state contractStats.contracts 元素）。 */
export interface ContractStat {
  /** 英文 canonical 合約名（語言包正規化後；無語言包為原文）。 */
  name: string;
  /** 玩法分類（關鍵字自動分類；web 可覆寫後重算）。 */
  category: PlaystyleCategory;
  accepted: number;
  completions: number;
  failed: number;
  /** 已標記到此合約的正收入合計。 */
  taggedIncomeAuec: number;
  /** 未標記收入依完成次數比例平攤到此合約的金額。 */
  allocatedUntaggedAuec: number;
  /** tagged + allocated。 */
  totalIncomeAuec: number;
  /** 成功配對接取→完成的筆數（耗時估計依據）。 */
  pairedDurations: number;
  avgDurationMs: Nullable<number>;
  /** avgDuration × completions 估計總耗時；無配對為 null。 */
  estimatedTotalDurationMs: Nullable<number>;
  /** totalIncome / 估計總耗時（小時）；無耗時依據為 null，不編造。 */
  perHourAuec: Nullable<number>;
  lastCompletedAt: Nullable<number>;
}

export interface ContractStatsSummary {
  generatedAt: number;
  totals: {
    completions: number;
    taggedIncomeAuec: number;
    untaggedIncomeAuec: number;
    /** 未標記收入是否已平攤（無完成合約時為 false，金額保留未分配）。 */
    untaggedAllocated: boolean;
  };
  /** 依 perHourAuec 降冪（null 在後），上限 200。明細排行在 web 顯示。 */
  contracts: ContractStat[];
}
