import type { WebsiteLoadStatus } from './types';

// 網站分頁載入狀態與 bounds 校正（純函式，方便單元測試）。
// renderer 送出的是 CSS px（getBoundingClientRect）；Electron View bounds
// 是 DIP。兩者在 zoom=1 時相等、與 devicePixelRatio 無關（DIP 已吸收
// 螢幕縮放，勿再乘 DPR）；zoom != 1 時 CSS px 需乘 zoomFactor 才是 DIP。

export interface WebsiteBoundsInput {
  x: number; y: number; width: number; height: number; visible: boolean;
}

export function normalizeWebsiteBounds(
  input: WebsiteBoundsInput,
  contentSize: { width: number; height: number },
  zoomFactor: number,
): WebsiteBoundsInput {
  const zoom = Number.isFinite(zoomFactor) && zoomFactor > 0
    ? Math.min(5, Math.max(0.25, zoomFactor)) : 1;
  const cw = Number.isFinite(contentSize.width) && contentSize.width > 0 ? contentSize.width : 0;
  const ch = Number.isFinite(contentSize.height) && contentSize.height > 0 ? contentSize.height : 0;
  const num = (v: number) => (Number.isFinite(v) ? v * zoom : 0);
  let x = Math.round(num(input.x));
  let y = Math.round(num(input.y));
  let width = Math.max(0, Math.round(num(input.width)));
  let height = Math.max(0, Math.round(num(input.height)));
  if (cw > 0) {
    x = Math.min(Math.max(0, x), cw);
    width = Math.min(width, Math.max(0, cw - x));
  } else {
    x = Math.max(0, x);
  }
  if (ch > 0) {
    y = Math.min(Math.max(0, y), ch);
    height = Math.min(height, Math.max(0, ch - y));
  } else {
    y = Math.max(0, y);
  }
  // 整窗覆蓋防護：佔位區不可能貼齊視窗四邊（頂欄+內容 padding 必然存在）。
  // 若 bounds 幾乎覆蓋整個 content 區，視為量測錯誤（整窗黑屏成因），強制隱藏。
  const coversWholeWindow = cw > 0 && ch > 0 && x <= 2 && y <= 2
    && width >= cw - 4 && height >= ch - 4;
  return { x, y, width, height, visible: input.visible === true && !coversWholeWindow };
}

export const WEBSITE_MAX_ATTEMPTS = 2; // 首次載入 + 自動重試一次
export const WEBSITE_LOAD_TIMEOUT_MS = 10000; // 載入逾時顯示錯誤，不黑屏等待

/** 載入狀態機：手動重新載入重置次數；主 frame 失敗自動重試一次，之後停在 error。 */
export class WebsiteLoadTracker {
  private attempts = 0;
  private status: WebsiteLoadStatus = {
    state: 'idle', message: '尚未載入', errorCode: null, attempts: 0, updatedAt: 0,
  };

  get current(): WebsiteLoadStatus { return this.status; }

  beginLoad(manual: boolean, now = Date.now()): WebsiteLoadStatus {
    if (manual) this.attempts = 0;
    this.attempts += 1;
    this.status = {
      state: this.attempts > 1 ? 'retrying' : 'loading',
      message: this.attempts > 1 ? '載入失敗，自動重試中…' : '網站載入中…',
      errorCode: null, attempts: this.attempts, updatedAt: now,
    };
    return this.status;
  }

  /** 載入逾時（10 秒未 did-finish-load）：停在 error 顯示訊息，不黑屏。 */
  markTimeout(now = Date.now()): WebsiteLoadStatus {
    this.status = {
      state: 'error',
      message: '網站載入逾時（10 秒）。可按重新載入，或以系統瀏覽器開啟；除錯 log 在設定頁匯出。',
      errorCode: -1000, attempts: this.attempts, updatedAt: now,
    };
    return this.status;
  }

  markLoaded(now = Date.now()): WebsiteLoadStatus {
    this.status = {
      state: 'loaded', message: '已載入', errorCode: null,
      attempts: this.attempts, updatedAt: now,
    };
    return this.status;
  }

  /**
   * 主 frame 載入失敗。回傳是否應自動重試；子 frame 失敗與
   * ERR_ABORTED（-3，使用者/程式中止導航）不算失敗，回傳 null。
   */
  markFailed(
    errorCode: number, errorDescription: string, isMainFrame: boolean,
    now = Date.now(),
  ): { status: WebsiteLoadStatus; retry: boolean } | null {
    if (!isMainFrame || errorCode === -3) return null;
    const retry = this.attempts < WEBSITE_MAX_ATTEMPTS;
    this.status = {
      state: retry ? 'retrying' : 'error',
      message: retry
        ? `載入失敗（${errorDescription || errorCode}），自動重試中…`
        : `網站載入失敗：${errorDescription || '未知錯誤'}（${errorCode}）。可按重新載入，或以系統瀏覽器開啟。`,
      errorCode, attempts: this.attempts, updatedAt: now,
    };
    return { status: this.status, retry };
  }
}
