import { BrowserWindow, Menu, Tray, app, globalShortcut, nativeImage, screen } from 'electron';
import { APP_TITLE } from '../shared/version';
import * as path from 'node:path';

// 多螢幕視窗管理：副螢幕 MFD + 主螢幕點擊穿透疊加層 + 系統列 + 全域快捷鍵。
// 疊加層只顯示警報橫幅，不注入遊戲、不搶焦點；需遊戲 Borderless 模式。

export interface WindowHandles {
  mfd: BrowserWindow;
  overlay: BrowserWindow;
  tray: Tray | null;
}

function loadRenderer(win: BrowserWindow, page: 'mfd' | 'overlay'): void {
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void win.loadURL(`${devUrl}/${page}.html`);
  } else {
    void win.loadFile(path.join(__dirname, '..', 'renderer', `${page}.html`));
  }
}

const preloadPath = () => path.join(__dirname, '..', 'preload', 'index.js');

export function createWindows(opts: {
  minimizeToTray: () => boolean;
  onTrayAction: (action: 'toggle-mfd' | 'combat-focus' | 'mute' | 'quit') => void;
}): WindowHandles {
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  const secondary = displays.find((d) => d.id !== primary.id) ?? primary;

  const mfd = new BrowserWindow({
    x: secondary.bounds.x + 40,
    y: secondary.bounds.y + 40,
    width: Math.min(1500, secondary.workAreaSize.width - 80),
    height: Math.min(920, secondary.workAreaSize.height - 80),
    backgroundColor: '#070B12',
    frame: false, // v0.1.29：視窗控制移入 MFD 頂欄
    title: APP_TITLE,
    icon: path.join(app.getAppPath(), 'resources', 'icon.png'), // v0.1.36 使用者 GitHub 頭像
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  loadRenderer(mfd, 'mfd');

  const overlay = new BrowserWindow({
    x: primary.bounds.x,
    y: primary.bounds.y,
    width: primary.bounds.width,
    height: primary.bounds.height,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    resizable: false,
    movable: false,
    hasShadow: false,
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setIgnoreMouseEvents(true, { forward: true }); // 完全點擊穿透
  // v0.1.26：全螢幕覆蓋主螢幕 display.bounds（DIP，勿乘 scaleFactor；非 workArea）。
  // ready/show 與顯示器變更時重設 bounds，避免 DPI/解析度變更後 vignette 缺邊。
  const fitOverlay = () => {
    const b = screen.getPrimaryDisplay().bounds;
    overlay.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height });
    overlay.setAlwaysOnTop(true, 'screen-saver');
  };
  overlay.once('ready-to-show', () => { fitOverlay(); overlay.showInactive(); fitOverlay(); });
  screen.on('display-metrics-changed', fitOverlay);
  screen.on('display-added', fitOverlay);
  screen.on('display-removed', fitOverlay);
  loadRenderer(overlay, 'overlay');

  // 系統列
  let tray: Tray | null = null;
  try {
    const iconPath = path.join(app.getAppPath(), 'resources', 'tray.png');
    const icon = nativeImage.createFromPath(iconPath);
    tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
    tray.setToolTip(APP_TITLE);
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: '顯示／隱藏副螢幕 MFD', click: () => opts.onTrayAction('toggle-mfd') },
      { label: '切換戰鬥專注模式', click: () => opts.onTrayAction('combat-focus') },
      { label: '靜音／取消靜音語音', click: () => opts.onTrayAction('mute') },
      { type: 'separator' },
      { label: '結束程式', click: () => opts.onTrayAction('quit') },
    ]));
    tray.on('click', () => opts.onTrayAction('toggle-mfd'));
  } catch {
    tray = null; // 系統列不可用不影響主功能
  }

  mfd.on('close', (event) => {
    if (opts.minimizeToTray() && !(app as unknown as { isQuitting?: boolean }).isQuitting) {
      event.preventDefault();
      mfd.hide();
    }
  });

  return { mfd, overlay, tray };
}

/** 全域快捷鍵；註冊失敗（被其他程式占用）容錯，不讓程式崩潰。 */
export function registerShortcuts(handlers: {
  mute: () => void;
  combatFocus: () => void;
  testOverlay: () => void;
}): string[] {
  const failed: string[] = [];
  const bind = (accel: string, fn: () => void) => {
    try {
      if (!globalShortcut.register(accel, fn)) failed.push(accel);
    } catch {
      failed.push(accel);
    }
  };
  bind('Control+Shift+M', handlers.mute);
  bind('Control+Shift+F', handlers.combatFocus);
  bind('Control+Shift+T', handlers.testOverlay);
  return failed;
}
