import { describe, expect, it } from 'vitest';
import {
  estimateIncome, initBridgePanel, isBridgeConnected, syncBridgePanel, toggleBridgePanel,
} from '../src/shared/websitePanel';
import { BridgeStatus } from '../src/shared/types';

const noData = {
  lastFullHourPerHour: null,
  websiteEstimatedIncomeAuec: null,
  topPlaystylePerHourAuec: null,
  topContractPerHourAuec: null,
};

describe('estimateIncome 預估收入（既有資料推估、標示依據）', () => {
  it('優先用最近完整小時結算 × 1 小時，負值照實', () => {
    const r = estimateIncome({
      ...noData, lastFullHourPerHour: 60000, lastFullHourIndex: 2,
      websiteEstimatedIncomeAuec: 999, topPlaystylePerHourAuec: 888,
    });
    expect(r.amountAuec).toBe(60000);
    expect(r.source).toBe('last-full-hour');
    expect(r.basisZh).toContain('最近完整小時');
    expect(r.basisZh).toContain('第 2 小時');
    expect(estimateIncome({ ...noData, lastFullHourPerHour: -5000 }).amountAuec).toBe(-5000);
  });

  it('無完整小時用網站回傳預估，並標示時間範圍由網站定義', () => {
    const r = estimateIncome({ ...noData, websiteEstimatedIncomeAuec: 123456, topPlaystylePerHourAuec: 888 });
    expect(r.amountAuec).toBe(123456);
    expect(r.source).toBe('website');
    expect(r.basisZh).toContain('網站回傳');
  });

  it('再退到最高玩法時薪、最後最高實測時薪，皆標上限參考', () => {
    const p = estimateIncome({
      ...noData, topPlaystylePerHourAuec: 80000, topPlaystyleLabelZh: '賞金',
      topContractPerHourAuec: 120000, topContractName: 'X',
    });
    expect(p.amountAuec).toBe(80000);
    expect(p.source).toBe('top-playstyle');
    expect(p.basisZh).toContain('上限參考');
    const c = estimateIncome({ ...noData, topContractPerHourAuec: 120000, topContractName: 'X' });
    expect(c.amountAuec).toBe(120000);
    expect(c.source).toBe('top-contract');
    expect(c.basisZh).toContain('上限參考');
  });

  it('無資料回 null（UI 顯示 --），非有限值不採用、不編造', () => {
    const r = estimateIncome(noData);
    expect(r.amountAuec).toBeNull();
    expect(r.source).toBe('none');
    expect(estimateIncome({ ...noData, lastFullHourPerHour: Number.NaN }).amountAuec).toBeNull();
    expect(estimateIncome({ ...noData, topContractPerHourAuec: Infinity }).amountAuec).toBeNull();
  });
});

const bridge = (patch: Partial<BridgeStatus>): BridgeStatus => ({
  enabled: true, running: true, port: 2943, apiBase: 'http://127.0.0.1:2943',
  lastRequestAt: null, lastImportAt: null, message: '', ...patch,
});

describe('橋接面板自動摺疊', () => {
  it('連線成功需啟用+執行中+最近成功請求或回傳', () => {
    expect(isBridgeConnected(bridge({ lastRequestAt: 1 }))).toBe(true);
    expect(isBridgeConnected(bridge({ lastImportAt: 1 }))).toBe(true);
    expect(isBridgeConnected(bridge({}))).toBe(false);
    expect(isBridgeConnected(bridge({ enabled: false, lastRequestAt: 1 }))).toBe(false);
    expect(isBridgeConnected(bridge({ running: false, lastRequestAt: 1 }))).toBe(false);
  });

  it('初始已連線摺疊、未連線展開', () => {
    expect(initBridgePanel(true).expanded).toBe(false);
    expect(initBridgePanel(false).expanded).toBe(true);
  });

  it('狀態變化才自動摺疊/展開；手動展開後輪詢不立即收起', () => {
    let s = initBridgePanel(false);
    s = syncBridgePanel(s, true); // 連線成功 → 自動摺疊
    expect(s.expanded).toBe(false);
    s = toggleBridgePanel(s); // 手動展開
    expect(s.expanded).toBe(true);
    s = syncBridgePanel(s, true); // web 持續輪詢、狀態未變 → 不收起
    s = syncBridgePanel(s, true);
    expect(s.expanded).toBe(true);
    s = syncBridgePanel(s, false); // 斷線 → 展開（設定入口）
    expect(s.expanded).toBe(true);
    s = syncBridgePanel(s, true); // 再次連線成功 → 再摺疊
    expect(s.expanded).toBe(false);
  });
});
