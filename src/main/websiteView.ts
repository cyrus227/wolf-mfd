import { BrowserWindow, WebContentsView, shell } from 'electron';
import { WOLFSC_SITE_ORIGIN, WOLFSC_SITE_URL, WebsiteLoadStatus } from '../shared/types';
import { WEBSITE_LOAD_TIMEOUT_MS, WebsiteLoadTracker, normalizeWebsiteBounds } from '../shared/websiteLoad';
import { isSafeExternalUrl } from './externalUrl';

// MFD「網站」分頁：WebContentsView 嵌入 WolfSCTool。
// - 僅允許網站 origin 導航；外連一律開系統瀏覽器，不在 MFD 內跳轉。
// - 網站 view 無 preload、nodeIntegration 關、sandbox 開，與 MFD 本體隔離。
// - 橋接開啟時，頁面載入後注入 window.__WOLF_MFD_BRIDGE__ 設定並派發
//   'wolf-mfd-bridge' 事件（wolfsc-bridge.js 監聽）；橋接關閉不注入 token。
// - v0.1.40 黑屏修正：view 在 did-finish-load 前保持隱藏（renderer 佔位區
//   顯示載入中/錯誤），不再以黑底覆蓋；did-fail-load 自動重試一次，
//   之後停在 error 並回報 renderer；bounds 以 zoomFactor 校正並夾限於
//   視窗 content 區（DIP 已吸收 devicePixelRatio，不再乘 DPR）。

export interface WebsiteBounds { x: number; y: number; width: number; height: number; visible: boolean }

const RETRY_DELAY_MS = 1200;

export class WebsiteView {
  private view: WebContentsView | null = null;
  private loaded = false;
  private desired: WebsiteBounds = { x: 0, y: 0, width: 0, height: 0, visible: false };
  private lastInjectedPayload: string | null = null;
  private tracker = new WebsiteLoadTracker();
  private attemptSeq = 0;
  private failureHandledAttempt = 0;
  private retryTimer: NodeJS.Timeout | null = null;
  private loadTimer: NodeJS.Timeout | null = null;
  private consoleMessages: string[] = [];
  private lastRawBounds: WebsiteBounds | null = null;

  constructor(
    private parent: () => BrowserWindow | null,
    private bridgeConfig: () => { apiBase: string; token: string } | null,
    private onStatus: (status: WebsiteLoadStatus) => void = () => {},
  ) {}

  private emitStatus(): void {
    this.onStatus(this.tracker.current);
  }

  private applyVisibility(): void {
    if (!this.view) return;
    const show = this.desired.visible && this.loaded
      && this.desired.width > 0 && this.desired.height > 0;
    this.view.setVisible(show);
  }

  private ensure(): WebContentsView | null {
    const win = this.parent();
    if (!win || win.isDestroyed()) return null;
    if (this.view) return this.view;
    const view = new WebContentsView({
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    this.view = view;
    // 深色底與 MFD 背景一致；載入完成前 view 隱藏，佔位區提示可見，不黑屏。
    view.setBackgroundColor('#070B12');
    const wc = view.webContents;
    wc.setWindowOpenHandler(({ url }) => {
      if (isSafeExternalUrl(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    const guardNav = (event: Electron.Event, url: string) => {
      let ok = false;
      try { ok = new URL(url).origin === WOLFSC_SITE_ORIGIN; } catch { ok = false; }
      if (!ok) {
        event.preventDefault();
        if (isSafeExternalUrl(url)) void shell.openExternal(url);
      }
    };
    wc.on('will-navigate', guardNav);
    wc.on('will-redirect', guardNav);
    wc.on('did-start-navigation', (_e, _url, isInPlace, isMainFrame) => {
      // 站內換頁時先隱藏 view，佔位區顯示載入中，避免白/黑閃爍覆蓋。
      if (isMainFrame && !isInPlace && this.loaded) {
        this.loaded = false;
        this.applyVisibility();
      }
    });
    wc.on('did-finish-load', () => {
      this.clearLoadTimer();
      this.loaded = true;
      this.lastInjectedPayload = null;
      this.tracker.markLoaded();
      this.emitStatus();
      this.applyVisibility();
      this.injectBridge();
    });
    wc.on('did-fail-load', (_e, errorCode, errorDescription, _url, isMainFrame) => {
      this.handleFailure(this.attemptSeq, errorCode, errorDescription, isMainFrame);
    });
    wc.on('console-message', (details) => {
      // 只記錄 warning/error 供除錯；截斷長度並遮蔽疑似 token 字串。
      if (details.level !== 'warning' && details.level !== 'error') return;
      const msg = String(details.message ?? '')
        .replace(/(token\s*[=:]\s*)\S+/gi, '$1<redacted>')
        .slice(0, 500);
      this.consoleMessages = [...this.consoleMessages.slice(-49),
        `${details.level}: ${msg} (${details.sourceId}:${details.lineNumber})`];
      console.warn(`[website:${details.level}] ${msg} (${details.sourceId}:${details.lineNumber})`);
    });
    wc.on('render-process-gone', (_e, details) => {
      this.loaded = false;
      this.applyVisibility();
      this.handleFailure(this.attemptSeq, -1, `render process gone: ${details.reason}`, true);
    });
    win.contentView.addChildView(view);
    view.setVisible(false);
    this.startLoad(false);
    return view;
  }

  private clearLoadTimer(): void {
    if (this.loadTimer) { clearTimeout(this.loadTimer); this.loadTimer = null; }
  }

  private startLoad(manual: boolean): void {
    const view = this.view;
    if (!view) return;
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    this.loaded = false;
    this.attemptSeq += 1;
    const attempt = this.attemptSeq;
    this.tracker.beginLoad(manual);
    this.emitStatus();
    this.applyVisibility();
    this.clearLoadTimer();
    this.loadTimer = setTimeout(() => {
      this.loadTimer = null;
      if (attempt !== this.attemptSeq || this.loaded) return;
      this.failureHandledAttempt = attempt;
      this.tracker.markTimeout();
      this.emitStatus();
      this.applyVisibility();
      console.warn('[website] load timeout (10s)');
    }, WEBSITE_LOAD_TIMEOUT_MS);
    view.webContents.loadURL(WOLFSC_SITE_URL).catch((err: unknown) => {
      // did-fail-load 通常也會觸發；handleFailure 以 attempt 去重，只處理一次。
      const code = (err as { code?: unknown })?.code;
      this.handleFailure(
        attempt,
        typeof code === 'number' ? code : -1,
        err instanceof Error ? err.message : String(err),
        true,
      );
    });
  }

  private handleFailure(
    attempt: number, errorCode: number, errorDescription: string, isMainFrame: boolean,
  ): void {
    if (attempt !== this.attemptSeq || this.failureHandledAttempt === attempt) return;
    const result = this.tracker.markFailed(errorCode, errorDescription, isMainFrame);
    if (result) this.clearLoadTimer();
    if (!result) return; // 子 frame / ERR_ABORTED 不算失敗
    this.failureHandledAttempt = attempt;
    this.loaded = false;
    this.applyVisibility();
    this.emitStatus();
    console.warn(`[website] load failed (${errorCode}): ${errorDescription}`);
    if (result.retry) {
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        if (this.view && !this.view.webContents.isDestroyed()) this.startLoad(false);
      }, RETRY_DELAY_MS);
    }
  }

  private injectBridge(): void {
    if (!this.view || !this.loaded) return;
    const cfg = this.bridgeConfig();
    const payload = cfg ? JSON.stringify(cfg) : 'null';
    // setBounds(resize) 連發不重複注入，避免網站端重複啟動輪詢；
    // 橋接關閉/token 重生時 payload 改變，注入 null 清除網站舊 config。
    if (payload === this.lastInjectedPayload) return;
    this.lastInjectedPayload = payload;
    // 只注入 apiBase/token 給使用者自己的網站頁面；橋接關閉時注入 null。
    void this.view.webContents.executeJavaScript(
      `window.__WOLF_MFD_BRIDGE__ = ${payload};` +
      `window.dispatchEvent(new CustomEvent('wolf-mfd-bridge', { detail: ${payload} }));`,
    ).catch(() => { /* 頁面未就緒時忽略，下次載入再注入 */ });
  }

  setBounds(bounds: WebsiteBounds): void {
    this.lastRawBounds = bounds;
    const view = this.ensure();
    if (!view) return;
    const win = this.parent();
    const content = win && !win.isDestroyed()
      ? win.getContentBounds() : { width: 0, height: 0 };
    const zoom = win && !win.isDestroyed() ? win.webContents.getZoomFactor() : 1;
    this.desired = normalizeWebsiteBounds(bounds, content, zoom);
    view.setBounds({
      x: this.desired.x, y: this.desired.y,
      width: this.desired.width, height: this.desired.height,
    });
    this.applyVisibility();
    if (this.desired.visible) this.injectBridge();
  }

  /** 除錯 log 用：原始/校正後 bounds、載入狀態、console 訊息。 */
  debugInfo(): Record<string, unknown> {
    const win = this.parent();
    return {
      rawBounds: this.lastRawBounds,
      appliedBounds: this.desired,
      loaded: this.loaded,
      loadStatus: this.tracker.current,
      contentBounds: win && !win.isDestroyed() ? win.getContentBounds() : null,
      zoomFactor: win && !win.isDestroyed() ? win.webContents.getZoomFactor() : null,
      consoleMessages: this.consoleMessages,
    };
  }

  get consoleLog(): string[] { return this.consoleMessages; }

  hide(): void {
    this.desired = { ...this.desired, visible: false };
    this.applyVisibility();
  }

  reload(): void {
    const view = this.ensure();
    if (!view) return;
    this.startLoad(true);
  }

  refreshBridgeInjection(): void {
    this.injectBridge();
  }
}
