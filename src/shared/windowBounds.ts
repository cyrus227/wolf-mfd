// Electron 視窗 bounds 持久化純邏輯：解析、螢幕交集檢查、首次啟動智慧尺寸。
// 不依賴 Electron，可單元測試；windows.ts 負責讀寫 userData/window-bounds.json。

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
  maximized: boolean;
}

export interface WorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const MIN_WINDOW_WIDTH = 480;
export const MIN_WINDOW_HEIGHT = 540;

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

/** 解析已存 bounds（未知形狀回 null，呼叫端走智慧尺寸）。 */
export function parseSavedWindowBounds(raw: unknown): WindowBounds | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  if (!isFiniteNumber(b.x) || !isFiniteNumber(b.y)
    || !isFiniteNumber(b.width) || !isFiniteNumber(b.height)) return null;
  if (b.width <= 0 || b.height <= 0) return null;
  return {
    x: Math.round(b.x),
    y: Math.round(b.y),
    width: Math.max(MIN_WINDOW_WIDTH, Math.round(b.width)),
    height: Math.max(MIN_WINDOW_HEIGHT, Math.round(b.height)),
    maximized: b.maximized === true,
  };
}

/** bounds 是否與任一 display workArea 有實質交集（至少 80×80 可見）。 */
export function boundsIntersectWorkAreas(
  bounds: Pick<WindowBounds, 'x' | 'y' | 'width' | 'height'>,
  workAreas: WorkArea[],
): boolean {
  return workAreas.some((wa) => {
    const overlapW = Math.min(bounds.x + bounds.width, wa.x + wa.width)
      - Math.max(bounds.x, wa.x);
    const overlapH = Math.min(bounds.y + bounds.height, wa.y + wa.height)
      - Math.max(bounds.y, wa.y);
    return overlapW >= 80 && overlapH >= 80;
  });
}

/**
 * 首次啟動智慧尺寸：直向副螢幕用滿 workArea（上限 768×1336，無 920px 高度 cap）；
 * 橫向上限 1280×900。置中於 workArea，尺寸不小於 min、不超過 workArea。
 */
export function smartFirstLaunchBounds(workArea: WorkArea): WindowBounds {
  const portrait = workArea.height > workArea.width;
  const maxW = portrait ? 768 : 1280;
  const maxH = portrait ? 1336 : 900;
  const width = Math.min(workArea.width, Math.max(MIN_WINDOW_WIDTH, Math.min(workArea.width, maxW)));
  const height = Math.min(workArea.height, Math.max(MIN_WINDOW_HEIGHT, Math.min(workArea.height, maxH)));
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y + (workArea.height - height) / 2),
    width,
    height,
    maximized: false,
  };
}

/**
 * 決定啟動 bounds：已存且仍在任一螢幕上 → 還原（尺寸 clamp 至 min）；
 * 已存但螢幕已拔除（off-screen）或無已存 → 目標螢幕智慧尺寸。
 */
export function resolveWindowBounds(
  saved: WindowBounds | null,
  workAreas: WorkArea[],
  targetWorkArea: WorkArea,
): WindowBounds {
  if (saved && boundsIntersectWorkAreas(saved, workAreas)) {
    return {
      ...saved,
      width: Math.max(MIN_WINDOW_WIDTH, saved.width),
      height: Math.max(MIN_WINDOW_HEIGHT, saved.height),
    };
  }
  return smartFirstLaunchBounds(targetWorkArea);
}
