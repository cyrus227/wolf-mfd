import { BridgeStatus, Nullable, fmtAuec } from './types';

// 網站分頁收入卡 + 橋接面板摺疊邏輯（純函式，可單測）。
// 預估收入只用既有資料推估並標示依據；無資料回 null（UI 顯示 --），不編造。

export interface IncomeEstimateInput {
  /** 最近一個完整小時結算淨收支（currentSession.auecPerHour，aUEC/hr）；未滿 1 小時為 null。 */
  lastFullHourPerHour: Nullable<number>;
  /** 最近完整小時序號（hourlyEarnings.length）；僅作依據標示。 */
  lastFullHourIndex?: Nullable<number>;
  /** 網站回傳預估收入（websiteImport.estimatedIncomeAuec）；時間範圍由網站定義。 */
  websiteEstimatedIncomeAuec: Nullable<number>;
  /** 最高玩法時薪（topPlaystyle.perHourAuec）。 */
  topPlaystylePerHourAuec: Nullable<number>;
  topPlaystyleLabelZh?: Nullable<string>;
  /** 最高實測時薪合約（topContract.perHourAuec）。 */
  topContractPerHourAuec: Nullable<number>;
  topContractName?: Nullable<string>;
}

export interface IncomeEstimate {
  /** 預估收入 aUEC；null = 無依據，UI 顯示 --。 */
  amountAuec: Nullable<number>;
  /** 依據標示（繁中）；無資料時說明缺什麼。 */
  basisZh: string;
  source: 'last-full-hour' | 'website' | 'top-playstyle' | 'top-contract' | 'none';
}

const finite = (v: Nullable<number> | undefined): v is number =>
  v !== null && v !== undefined && Number.isFinite(v);

/**
 * 預估收入優先序（由最貼近現況到上限參考）：
 * 1. 最近完整小時結算 × 1 小時（本航段實測，含負值照實顯示）
 * 2. 網站回傳預估收入（原值，時間範圍由網站定義，不冒充時薪推估）
 * 3. 最高玩法時薪 × 1 小時（彙總多筆完成，較單一合約穩定；標上限參考）
 * 4. 最高實測時薪合約 × 1 小時（標上限參考）
 * 皆無 → null。
 */
export function estimateIncome(input: IncomeEstimateInput): IncomeEstimate {
  if (finite(input.lastFullHourPerHour)) {
    const idx = finite(input.lastFullHourIndex) && input.lastFullHourIndex > 0
      ? `（第 ${input.lastFullHourIndex} 小時）` : '';
    return {
      amountAuec: input.lastFullHourPerHour,
      basisZh: `依據：最近完整小時結算 ${fmtAuec(input.lastFullHourPerHour)} aUEC/hr${idx} × 1 小時`,
      source: 'last-full-hour',
    };
  }
  if (finite(input.websiteEstimatedIncomeAuec)) {
    return {
      amountAuec: input.websiteEstimatedIncomeAuec,
      basisZh: '依據：網站回傳預估收入（時間範圍由網站定義）',
      source: 'website',
    };
  }
  if (finite(input.topPlaystylePerHourAuec)) {
    const label = input.topPlaystyleLabelZh ? `「${input.topPlaystyleLabelZh}」` : '';
    return {
      amountAuec: input.topPlaystylePerHourAuec,
      basisZh: `依據：最高玩法時薪${label} ${fmtAuec(input.topPlaystylePerHourAuec)} aUEC/hr × 1 小時（上限參考）`,
      source: 'top-playstyle',
    };
  }
  if (finite(input.topContractPerHourAuec)) {
    const name = input.topContractName ? `「${input.topContractName}」` : '';
    return {
      amountAuec: input.topContractPerHourAuec,
      basisZh: `依據：最高實測時薪合約${name} ${fmtAuec(input.topContractPerHourAuec)} aUEC/hr × 1 小時（上限參考）`,
      source: 'top-contract',
    };
  }
  return {
    amountAuec: null,
    basisZh: '尚無依據：未滿 1 小時結算、無網站回傳、無實測時薪',
    source: 'none',
  };
}

// ---------- 橋接面板自動摺疊 ----------

/**
 * 連線成功 = 橋接啟用且執行中，且有最近成功請求或網站回傳。
 * lastRequestAt 只在 2xx（非 OPTIONS）時更新、lastImportAt 只在回傳成功時更新
 * （見 src/main/bridge.ts），故有時間戳即代表成功過。
 */
export function isBridgeConnected(bridge: BridgeStatus): boolean {
  return bridge.enabled && bridge.running
    && (bridge.lastRequestAt !== null || bridge.lastImportAt !== null);
}

export interface BridgePanelState {
  expanded: boolean;
  /** 上次判定時的連線狀態；只在狀態變化（transition）時自動摺疊/展開。 */
  connected: boolean;
}

/** 初始：已連線自動摺疊，未連線展開（方便開啟/設定）。 */
export function initBridgePanel(connected: boolean): BridgePanelState {
  return { expanded: !connected, connected };
}

/**
 * 連線狀態變化才自動調整：
 * - 未連線 → 連線成功：自動摺疊
 * - 連線成功 → 未連線：自動展開
 * - 狀態未變（例如 web 持續輪詢、時間戳更新）：維持現況，
 *   手動展開後不會被下一次輪詢立即收起。
 */
export function syncBridgePanel(state: BridgePanelState, connected: boolean): BridgePanelState {
  if (connected === state.connected) return state;
  return { expanded: !connected, connected };
}

/** 手動展開/摺疊入口；之後只在連線狀態變化時才再自動調整。 */
export function toggleBridgePanel(state: BridgePanelState): BridgePanelState {
  return { ...state, expanded: !state.expanded };
}
