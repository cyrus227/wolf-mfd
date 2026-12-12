import { BrowserWindow, WebContentsView, shell } from 'electron';
import { WOLFSC_SITE_ORIGIN, WOLFSC_SITE_URL } from '../shared/types';
import { isSafeExternalUrl } from './externalUrl';

// MFD「網站」分頁：WebContentsView 嵌入 WolfSCTool。
// - 僅允許網站 origin 導航；外連一律開系統瀏覽器，不在 MFD 內跳轉。
// - 網站 view 無 preload、nodeIntegration 關、sandbox 開，與 MFD 本體隔離。
// - 橋接開啟時，頁面載入後注入 window.__WOLF_MFD_BRIDGE__ 設定並派發
//   'wolf-mfd-bridge' 事件（wolfsc-bridge.js 監聽）；橋接關閉不注入 token。

export interface WebsiteBounds { x: number; y: number; width: number; height: number; visible: boolean }

export class WebsiteView {
  private view: WebContentsView | null = null;
  private loaded = false;
  private lastInjectedPayload: string | null = null;

  constructor(
    private parent: () => BrowserWindow | null,
    private bridgeConfig: () => { apiBase: string; token: string } | null,
  ) {}

  private ensure(): WebContentsView | null {
    const win = this.parent();
    if (!win || win.isDestroyed()) return null;
    if (this.view) return this.view;
    const view = new WebContentsView({
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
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
    wc.on('did-finish-load', () => { this.loaded = true; this.lastInjectedPayload = null; this.injectBridge(); });
    win.contentView.addChildView(view);
    view.setVisible(false);
    void wc.loadURL(WOLFSC_SITE_URL);
    this.view = view;
    return view;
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
    const view = this.ensure();
    if (!view) return;
    const width = Math.max(0, Math.round(bounds.width));
    const height = Math.max(0, Math.round(bounds.height));
    view.setBounds({
      x: Math.round(bounds.x), y: Math.round(bounds.y), width, height,
    });
    view.setVisible(bounds.visible && width > 0 && height > 0);
    if (bounds.visible) this.injectBridge();
  }

  hide(): void {
    this.view?.setVisible(false);
  }

  reload(): void {
    const view = this.ensure();
    if (!view) return;
    this.loaded = false;
    void view.webContents.loadURL(WOLFSC_SITE_URL);
  }

  refreshBridgeInjection(): void {
    this.injectBridge();
  }
}
