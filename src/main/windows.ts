import { BrowserWindow, Menu, Tray, app, globalShortcut, nativeImage, screen } from 'electron';
import { APP_TITLE } from '../shared/version';
import {
  MIN_WINDOW_HEIGHT, MIN_WINDOW_WIDTH, parseSavedWindowBounds, resolveWindowBounds,
} from '../shared/windowBounds';
import * as fs from 'node:fs';
import * as path from 'node:path';

// 多螢幕視窗管理：副螢幕 MFD + 主螢幕點擊穿透疊加層 + 系統列 + 全域快捷鍵。
// 疊加層只顯示警報橫幅，不注入遊戲、不搶焦點；需遊戲 Borderless 模式。

export interface WindowHandles {
  mfd: BrowserWindow;
  overlay: BrowserWindow;
  tray: Tray | null;
  /** TASK-010S5: edit mode makes the overlay mouse-reachable for
   *  QT dragging (still focusable: false); off restores click-through. */
  setOverlayEditMode: (enabled: boolean) => void;
  /** TASK-012A: really show/hide the overlay window (hidden unless
   *  game foreground, QT edit mode, or overlay test). */
  setOverlayVisible: (visible: boolean) => void;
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

  // 視窗 bounds 持久化：還原上次位置/尺寸；螢幕拔除（off-screen）時智慧尺寸。
  const boundsFile = path.join(app.getPath('userData'), 'window-bounds.json');
  let savedBounds = null;
  try {
    savedBounds = parseSavedWindowBounds(JSON.parse(fs.readFileSync(boundsFile, 'utf8')));
  } catch { savedBounds = null; }
  const initialBounds = resolveWindowBounds(
    savedBounds,
    displays.map((d) => d.workArea),
    secondary.workArea,
  );

  const mfd = new BrowserWindow({
    x: initialBounds.x,
    y: initialBounds.y,
    width: initialBounds.width,
    height: initialBounds.height,
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    backgroundColor: '#05090F',
    frame: false, // v0.1.29：視窗控制移入 MFD 頂欄
    title: APP_TITLE,
    icon: path.join(app.getAppPath(), 'resources', 'icon.png'), // v0.1.36 使用者 GitHub 頭像
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false, // TASK-013: no text-entry spellcheck needed
    },
  });
  if (initialBounds.maximized) mfd.maximize();
  loadRenderer(mfd, 'mfd');

  // debounced 儲存 bounds（move/resize/maximize 變更後 400ms）。
  let boundsSaveTimer: ReturnType<typeof setTimeout> | null = null;
  const saveBounds = () => {
    if (boundsSaveTimer) clearTimeout(boundsSaveTimer);
    boundsSaveTimer = setTimeout(() => {
      try {
        const normal = mfd.getNormalBounds();
        fs.writeFileSync(boundsFile, JSON.stringify({
          x: normal.x, y: normal.y, width: normal.width, height: normal.height,
          maximized: mfd.isMaximized(),
        }), 'utf8');
      } catch { /* 儲存失敗不影響主功能 */ }
    }, 400);
  };
  mfd.on('resize', saveBounds);
  mfd.on('move', saveBounds);
  mfd.on('maximize', saveBounds);
  mfd.on('unmaximize', saveBounds);

  const overlay = new BrowserWindow({
    x: primary.bounds.x,
    y: primary.bounds.y,
    width: primary.bounds.width,
    height: primary.bounds.height,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    // TASK-012A: no DWM non-client frame — prevents the residual 1px
    // white top border after exiting QT edit mode on Windows.
    thickFrame: false,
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
      spellcheck: false, // TASK-013: no text-entry spellcheck needed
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
  // TASK-012A: overlay starts hidden; only show when syncOverlayVisibility
  // (index.ts) says it should be visible. No unconditional showInactive.
  let overlayVisible = false;
  const setOverlayVisible = (visible: boolean) => {
    if (overlay.isDestroyed() || visible === overlayVisible) return;
    overlayVisible = visible;
    if (visible) {
      fitOverlay();
      overlay.showInactive();
      fitOverlay();
    } else {
      overlay.hide();
    }
  };
  overlay.once('ready-to-show', () => {
    fitOverlay();
    if (overlayVisible) { overlay.showInactive(); fitOverlay(); }
  });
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

  const setOverlayEditMode = (enabled: boolean) => {
    if (overlay.isDestroyed()) return;
    if (enabled) overlay.setIgnoreMouseEvents(false);
    else overlay.setIgnoreMouseEvents(true, { forward: true });
  };

  return { mfd, overlay, tray, setOverlayEditMode, setOverlayVisible };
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

let markMomentAccel = '';

/**
 * 同步手動標記全域快捷鍵：先解除先前註冊，accel 非空且在白名單內才註冊。
 * 註冊失敗（被占用/無效）回 false，不 throw。白名單永不含 Control+Alt+B
 * 與既有 Control+Shift+M/F/T。
 */
export function syncMarkMomentShortcut(accel: string, handler: () => void): boolean {
  const whitelist = ['Control+Shift+B', 'Control+Shift+K', 'Control+Alt+M', 'F9'];
  try {
    if (markMomentAccel) globalShortcut.unregister(markMomentAccel);
  } catch { /* 解除失敗不影響後續 */ }
  markMomentAccel = '';
  if (!accel) return true;
  if (!whitelist.includes(accel)) return false;
  try {
    if (!globalShortcut.register(accel, handler)) return false;
    markMomentAccel = accel;
    return true;
  } catch {
    return false;
  }
}
