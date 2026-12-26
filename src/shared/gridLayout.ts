// Two-tier grid-snapping layout engine (TASK-010J).
// Pure and framework-free so Part 2 (TASK-010K: Controls / Recorder /
// Website) can reuse it. Invariant: every visible item is in bounds,
// at least minW x minH, and overlaps no other visible item. Moves and
// resizes either commit a zero-overlap layout or reject unchanged.

export type OrientationKey = 'portrait' | 'landscape';
export type LayoutPageId =
  | 'ship' | 'suit' | 'shipDeck' | 'suitEmotes'
  | 'controls' | 'recorder' | 'website';

export interface GridItemLayout {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  hidden?: boolean;
}

export interface GridItemSpec {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  minW: number;
  minH: number;
}

export interface GridSpec {
  cols: number;
  rows: number;
  fixedRows: number | null;
  defaults: readonly GridItemSpec[];
}

export type LayoutProfileMap = Partial<Record<LayoutPageId, GridItemLayout[]>>;
export interface LayoutProfilesSettings {
  portrait: LayoutProfileMap;
  landscape: LayoutProfileMap;
}

export interface GridOpResult {
  ok: boolean;
  items: GridItemLayout[];
}

const item = (
  id: string, x: number, y: number, w: number, h: number,
  minW: number, minH: number,
): GridItemSpec => ({ id, x, y, w, h, minW, minH });

// Unified cockpit deck (8x8 subdivision):
// Row 1 (y=0, h=3): PWR | WPN | THR | SHLD (2x3 each)
// Row 2 (y=3, h=2): XFORM | VTOL | GEAR | QT (2x2 each)
// Row 3 (y=5, h=2): LGHT (1x2) | DOOR (3x2) | ATC (3x2) | LAMP (1x2)
// Row 4 (y=7, h=1): GSAFE | CPLD | SPED | MODE (2x1 each)
const shipDeckSpec: GridSpec = {
  cols: 8, rows: 8, fixedRows: 8,
  defaults: [
    item('power-core', 0, 0, 2, 3, 1, 1),
    item('power-weapons', 2, 0, 2, 3, 1, 1),
    item('power-thrusters', 4, 0, 2, 3, 1, 1),
    item('power-shields', 6, 0, 2, 3, 1, 1),
    item('sys-transform', 0, 3, 2, 2, 1, 1),
    item('vtol', 2, 3, 2, 2, 1, 1),
    item('gear', 4, 3, 2, 2, 1, 1),
    item('qt', 6, 3, 2, 2, 1, 1),
    item('sys-lights', 0, 5, 1, 2, 1, 1),
    item('sys-doors', 1, 5, 3, 2, 1, 1),
    item('ifcs-atc', 4, 5, 3, 2, 1, 1),
    item('ifcs-lamp', 7, 5, 1, 2, 1, 1),
    item('ifcs-gsafe', 0, 7, 2, 1, 1, 1),
    item('ifcs-coupled', 2, 7, 2, 1, 1, 1),
    item('ifcs-limiter', 4, 7, 2, 1, 1, 1),
    item('master-mode', 6, 7, 2, 1, 1, 1),
  ],
};

const suitEmotesSpec: GridSpec = {
  cols: 8, rows: 6, fixedRows: 6,
  defaults: Array.from({ length: 12 }, (_, i) => item(
    `slot-${i}`, (i % 4) * 2, Math.floor(i / 4) * 2, 2, 2, 1, 1,
  )),
};

/** Default grids matching the current production layouts 1:1. */
export const GRID_LAYOUT_SPECS: Record<OrientationKey, Record<LayoutPageId, GridSpec>> = {
  portrait: {
    ship: {
      cols: 12, rows: 12, fixedRows: 12,
      defaults: [
        item('flight', 0, 0, 6, 6, 4, 4),
        item('shield', 6, 0, 6, 6, 4, 4),
        item('cockpit', 0, 6, 12, 6, 6, 4),
      ],
    },
    suit: {
      cols: 12, rows: 10, fixedRows: 10,
      defaults: [
        item('vitals', 0, 0, 12, 6, 6, 4),
        item('env', 0, 6, 12, 4, 6, 3),
      ],
    },
    shipDeck: shipDeckSpec,
    suitEmotes: suitEmotesSpec,
    // TASK-010K scrollable pages: 12 cols, fixedRows null (no vertical cap).
    controls: {
      cols: 12, rows: 10, fixedRows: null,
      defaults: [
        item('weapons', 0, 0, 12, 3, 4, 2),
        item('assist', 0, 3, 12, 3, 4, 2),
        item('discovered', 0, 6, 12, 4, 6, 3),
      ],
    },
    recorder: {
      cols: 12, rows: 19, fixedRows: null,
      defaults: [
        item('run-timer', 0, 0, 12, 2, 4, 2),
        item('current-session', 0, 2, 12, 4, 6, 3),
        item('hourly-earnings', 0, 6, 6, 4, 4, 3),
        item('ledger', 6, 6, 6, 4, 4, 3),
        item('timeline', 0, 10, 12, 2, 4, 2),
        item('history', 0, 12, 12, 2, 4, 2),
        item('blackbox', 0, 14, 12, 5, 6, 3),
      ],
    },
    website: {
      cols: 12, rows: 10, fixedRows: null,
      defaults: [
        item('income', 0, 0, 12, 3, 4, 2),
        item('summary', 0, 3, 12, 3, 4, 2),
        item('bridge', 0, 6, 12, 4, 4, 2),
      ],
    },
  },
  landscape: {
    ship: {
      cols: 12, rows: 12, fixedRows: 12,
      defaults: [
        item('flight', 0, 0, 4, 12, 3, 5),
        item('shield', 4, 0, 4, 12, 3, 5),
        item('cockpit', 8, 0, 4, 12, 4, 5),
      ],
    },
    suit: {
      cols: 12, rows: 10, fixedRows: 10,
      defaults: [
        item('vitals', 0, 0, 7, 10, 4, 4),
        item('env', 7, 0, 5, 10, 4, 4),
      ],
    },
    shipDeck: shipDeckSpec,
    suitEmotes: suitEmotesSpec,
    controls: {
      cols: 12, rows: 8, fixedRows: null,
      defaults: [
        item('weapons', 0, 0, 6, 3, 4, 2),
        item('assist', 6, 0, 6, 3, 4, 2),
        item('discovered', 0, 3, 12, 5, 6, 3),
      ],
    },
    recorder: {
      cols: 12, rows: 16, fixedRows: null,
      defaults: [
        item('run-timer', 0, 0, 4, 3, 4, 2),
        item('current-session', 4, 0, 8, 3, 6, 3),
        item('hourly-earnings', 0, 3, 6, 4, 4, 3),
        item('ledger', 6, 3, 6, 4, 4, 3),
        item('timeline', 0, 7, 12, 2, 4, 2),
        item('history', 0, 9, 12, 2, 4, 2),
        item('blackbox', 0, 11, 12, 5, 6, 3),
      ],
    },
    website: {
      cols: 12, rows: 7, fixedRows: null,
      defaults: [
        item('income', 0, 0, 6, 3, 4, 2),
        item('summary', 6, 0, 6, 3, 4, 2),
        item('bridge', 0, 3, 12, 4, 4, 2),
      ],
    },
  },
};

export const LAYOUT_PAGE_IDS: readonly LayoutPageId[] = [
  'ship', 'suit', 'shipDeck', 'suitEmotes', 'controls', 'recorder', 'website',
];

export function getGridSpec(orientation: OrientationKey, pageId: LayoutPageId): GridSpec {
  return GRID_LAYOUT_SPECS[orientation][pageId];
}

export function defaultGridLayout(spec: GridSpec): GridItemLayout[] {
  return spec.defaults.map((d) => ({ id: d.id, x: d.x, y: d.y, w: d.w, h: d.h }));
}

type Rect = Pick<GridItemLayout, 'x' | 'y' | 'w' | 'h'>;

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function specOf(spec: GridSpec, id: string): GridItemSpec | undefined {
  return spec.defaults.find((d) => d.id === id);
}

function inBounds(rect: Rect, spec: GridSpec, minW = 1, minH = 1): boolean {
  return Number.isInteger(rect.x) && Number.isInteger(rect.y)
    && Number.isInteger(rect.w) && Number.isInteger(rect.h)
    && rect.x >= 0 && rect.y >= 0 && rect.w >= minW && rect.h >= minH
    && rect.x + rect.w <= spec.cols
    && (spec.fixedRows === null || rect.y + rect.h <= spec.fixedRows);
}

const clone = (items: readonly GridItemLayout[]): GridItemLayout[] =>
  items.map((i) => ({ ...i }));

/** True when every visible item is in bounds, >= min size, zero overlap. */
export function isValidGridLayout(
  items: readonly GridItemLayout[], spec: GridSpec,
): boolean {
  const visible = items.filter((i) => !i.hidden);
  for (const it of visible) {
    const def = specOf(spec, it.id);
    if (!def || !inBounds(it, spec, def.minW, def.minH)) return false;
  }
  for (let a = 0; a < visible.length; a++) {
    for (let b = a + 1; b < visible.length; b++) {
      if (overlaps(visible[a], visible[b])) return false;
    }
  }
  return true;
}

function rowSearchLimit(spec: GridSpec, items: readonly GridItemLayout[], h: number): number {
  if (spec.fixedRows !== null) return spec.fixedRows;
  const bottom = items.reduce((m, i) => Math.max(m, i.y + i.h), spec.rows);
  return bottom + h;
}

/** First free non-overlapping anchor (row-major) for a w x h rect, or null. */
export function findFirstFreeSlot(
  items: readonly GridItemLayout[], w: number, h: number, spec: GridSpec,
  excludeId?: string,
): { x: number; y: number } | null {
  const visible = items.filter((i) => !i.hidden && i.id !== excludeId);
  const limit = rowSearchLimit(spec, visible, h);
  for (let y = 0; y + h <= limit; y++) {
    for (let x = 0; x + w <= spec.cols; x++) {
      if (!visible.some((i) => overlaps({ x, y, w, h }, i))) return { x, y };
    }
  }
  return null;
}

/**
 * Deterministic displacement: place each displaced item at the anchor
 * nearest its current position (move-vector shift tried first) that is
 * in bounds and overlaps nothing already placed. Null if any cannot fit.
 */
function displace(
  placed: GridItemLayout[], displaced: GridItemLayout[], spec: GridSpec,
  dx: number, dy: number,
): GridItemLayout[] | null {
  const out = clone(placed);
  for (const it of displaced) {
    const def = specOf(spec, it.id);
    const minW = def?.minW ?? 1;
    const minH = def?.minH ?? 1;
    const candidates: { x: number; y: number; score: number }[] = [];
    const limit = rowSearchLimit(spec, out, it.h);
    for (let y = 0; y + it.h <= limit; y++) {
      for (let x = 0; x + it.w <= spec.cols; x++) {
        const rect = { x, y, w: it.w, h: it.h };
        if (!inBounds(rect, spec, minW, minH)) continue;
        if (out.some((o) => !o.hidden && overlaps(rect, o))) continue;
        const alongVector = x === it.x + dx && y === it.y + dy;
        const dist = Math.abs(x - it.x) + Math.abs(y - it.y);
        candidates.push({ x, y, score: (alongVector ? -1000 : 0) + dist * 10 + y });
      }
    }
    if (candidates.length === 0) return null;
    candidates.sort((a, b) => a.score - b.score || a.y - b.y || a.x - b.x);
    out.push({ ...it, x: candidates[0].x, y: candidates[0].y });
  }
  return out;
}

/** Reassemble in catalog order so persisted layouts stay stable. */
function inCatalogOrder(items: GridItemLayout[], spec: GridSpec): GridItemLayout[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  const ordered = spec.defaults
    .map((d) => byId.get(d.id))
    .filter((i): i is GridItemLayout => i !== undefined);
  for (const i of items) if (!specOf(spec, i.id)) ordered.push(i);
  return ordered;
}

export function moveGridItem(
  items: readonly GridItemLayout[], id: string,
  targetX: number, targetY: number, spec: GridSpec,
): GridOpResult {
  const original = clone(items);
  const mover = original.find((i) => i.id === id);
  const def = specOf(spec, id);
  if (!mover || !def || mover.hidden) return { ok: false, items: original };
  const target: Rect = { x: targetX, y: targetY, w: mover.w, h: mover.h };
  if (!inBounds(target, spec, def.minW, def.minH)) return { ok: false, items: original };
  if (targetX === mover.x && targetY === mover.y) return { ok: true, items: original };

  const others = original.filter((i) => i.id !== id);
  const colliding = others.filter((i) => !i.hidden && overlaps(target, i));
  const movedMover = { ...mover, x: targetX, y: targetY };
  if (colliding.length === 0) {
    return { ok: true, items: inCatalogOrder([movedMover, ...others], spec) };
  }

  const dx = targetX - mover.x;
  const dy = targetY - mover.y;
  if (colliding.length === 1) {
    // Clean swap first: colliding item takes the mover's origin, or the
    // closest valid anchor near it when sizes differ.
    const other = colliding[0];
    const rest = others.filter((i) => i.id !== other.id);
    const swapped = displace(
      [movedMover, ...rest],
      [{ ...other, x: mover.x, y: mover.y }],
      spec, 0, 0,
    );
    if (swapped && isValidGridLayout(swapped, spec)) {
      return { ok: true, items: inCatalogOrder(swapped, spec) };
    }
  }
  // Push: shift every colliding item to a free cell, else reject.
  const rest = others.filter((i) => !colliding.some((c) => c.id === i.id));
  const pushed = displace([movedMover, ...rest], colliding, spec, dx, dy);
  if (pushed && isValidGridLayout(pushed, spec)) {
    return { ok: true, items: inCatalogOrder(pushed, spec) };
  }
  return { ok: false, items: original };
}

export function resizeGridItem(
  items: readonly GridItemLayout[], id: string,
  nextW: number, nextH: number, spec: GridSpec,
): GridOpResult {
  const original = clone(items);
  const target0 = original.find((i) => i.id === id);
  const def = specOf(spec, id);
  if (!target0 || !def || target0.hidden) return { ok: false, items: original };
  const rect: Rect = { x: target0.x, y: target0.y, w: nextW, h: nextH };
  if (!inBounds(rect, spec, def.minW, def.minH)) return { ok: false, items: original };
  if (nextW === target0.w && nextH === target0.h) return { ok: true, items: original };

  const others = original.filter((i) => i.id !== id);
  const colliding = others.filter((i) => !i.hidden && overlaps(rect, i));
  const resized = { ...target0, w: nextW, h: nextH };
  if (colliding.length === 0) {
    return { ok: true, items: inCatalogOrder([resized, ...others], spec) };
  }
  const rest = others.filter((i) => !colliding.some((c) => c.id === i.id));
  const pushed = displace(
    [resized, ...rest], colliding, spec,
    Math.sign(nextW - target0.w), Math.sign(nextH - target0.h),
  );
  if (pushed && isValidGridLayout(pushed, spec)) {
    return { ok: true, items: inCatalogOrder(pushed, spec) };
  }
  // Shrink-to-fit (TASK-010J2A): packed grid with nowhere to push.
  // Resize anchors at (x, y) and only grows right/down, so a colliding
  // neighbor sits past the original right and/or bottom edge; shrink it
  // from the crossed edge(s). A shrunk rect is a subset of the original,
  // so it cannot create new overlaps. Any neighbor that would drop
  // below its minW/minH rejects the whole resize unchanged.
  const shrunk = clone(others);
  for (const neighbor of colliding) {
    const target = shrunk.find((i) => i.id === neighbor.id);
    const nDef = specOf(spec, neighbor.id);
    if (!target || !nDef) return { ok: false, items: original };
    const shrinkX = rect.x + rect.w > neighbor.x
      && neighbor.x >= target0.x + target0.w;
    const shrinkY = rect.y + rect.h > neighbor.y
      && neighbor.y >= target0.y + target0.h;
    if (!shrinkX && !shrinkY) return { ok: false, items: original };
    if (shrinkX) {
      target.x = rect.x + rect.w;
      target.w = (neighbor.x + neighbor.w) - target.x;
    }
    if (shrinkY) {
      target.y = rect.y + rect.h;
      target.h = (neighbor.y + neighbor.h) - target.y;
    }
    if (target.w < nDef.minW || target.h < nDef.minH) {
      return { ok: false, items: original };
    }
  }
  const fitted = [resized, ...shrunk];
  if (isValidGridLayout(fitted, spec)) {
    return { ok: true, items: inCatalogOrder(fitted, spec) };
  }
  return { ok: false, items: original };
}

export function hideGridItem(
  items: readonly GridItemLayout[], id: string,
): GridOpResult {
  const original = clone(items);
  const target = original.find((i) => i.id === id);
  if (!target) return { ok: false, items: original };
  target.hidden = true;
  return { ok: true, items: original };
}

export function restoreGridItem(
  items: readonly GridItemLayout[], id: string, spec: GridSpec,
): GridOpResult {
  const original = clone(items);
  const target = original.find((i) => i.id === id);
  const def = specOf(spec, id);
  if (!target || !def) return { ok: false, items: original };
  if (!target.hidden) return { ok: true, items: original };
  const sizes = [
    { w: target.w, h: target.h },
    { w: def.w, h: def.h },
    { w: def.minW, h: def.minH },
  ].filter((s, idx, arr) => s.w >= def.minW && s.h >= def.minH
    && arr.findIndex((o) => o.w === s.w && o.h === s.h) === idx);
  for (const size of sizes) {
    const slot = findFirstFreeSlot(original, size.w, size.h, spec, id);
    if (slot) {
      target.x = slot.x; target.y = slot.y;
      target.w = size.w; target.h = size.h;
      delete target.hidden;
      return { ok: true, items: original };
    }
  }
  return { ok: false, items: original };
}

/**
 * Sanitize persisted layout: unknown IDs dropped, missing catalog items
 * filled (default rect, else first free slot, else hidden), and any
 * visible overlap / out-of-bounds / below-min rect falls back to the
 * default layout wholesale so a corrupt profile can never render broken.
 */
export function sanitizeGridLayout(raw: unknown, spec: GridSpec): GridItemLayout[] {
  if (!Array.isArray(raw)) return defaultGridLayout(spec);
  const seen = new Set<string>();
  const kept: GridItemLayout[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    if (typeof e.id !== 'string' || seen.has(e.id)) continue;
    const def = specOf(spec, e.id);
    if (!def) continue;
    const nums = [e.x, e.y, e.w, e.h];
    if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) continue;
    seen.add(e.id);
    const rect: GridItemLayout = {
      id: e.id,
      x: Math.round(e.x as number), y: Math.round(e.y as number),
      w: Math.round(e.w as number), h: Math.round(e.h as number),
    };
    if (e.hidden === true) {
      rect.hidden = true;
      if (!inBounds(rect, spec, def.minW, def.minH)) {
        rect.x = def.x; rect.y = def.y; rect.w = def.w; rect.h = def.h;
      }
    }
    kept.push(rect);
  }
  // TASK-010L legacy migration: a persisted pre-subdivision profile
  // (every item 1x1 inside the top-left 4 x rows/2 quadrant with no
  // overlaps) scales x2 so buttons keep their visual size on 8-wide.
  if (spec.cols === 8 && kept.length === spec.defaults.length
    && kept.every((rect) => rect.w === 1 && rect.h === 1
      && rect.x >= 0 && rect.x < 4
      && rect.y >= 0 && rect.y < spec.rows / 2)
    && isValidGridLayout(kept, spec)) {
    for (const rect of kept) {
      rect.x *= 2; rect.y *= 2; rect.w = 2; rect.h = 2;
    }
  }
  if (!isValidGridLayout(kept, spec)) return defaultGridLayout(spec);
  const out = clone(kept);
  for (const def of spec.defaults) {
    if (seen.has(def.id)) continue;
    const preferred = { x: def.x, y: def.y, w: def.w, h: def.h };
    const visible = out.filter((i) => !i.hidden);
    if (inBounds(preferred, spec, def.minW, def.minH)
      && !visible.some((i) => overlaps(preferred, i))) {
      out.push({ id: def.id, ...preferred });
      continue;
    }
    const slot = findFirstFreeSlot(out, def.w, def.h, spec)
      ?? findFirstFreeSlot(out, def.minW, def.minH, spec);
    if (slot) {
      const size = findFirstFreeSlot(out, def.w, def.h, spec)
        ? { w: def.w, h: def.h } : { w: def.minW, h: def.minH };
      out.push({ id: def.id, x: slot.x, y: slot.y, ...size });
    } else {
      out.push({ id: def.id, x: def.x, y: def.y, w: def.w, h: def.h, hidden: true });
    }
  }
  return inCatalogOrder(out, spec);
}

export function resolvePageLayout(
  profiles: LayoutProfilesSettings | null | undefined,
  orientation: OrientationKey, pageId: LayoutPageId,
): GridItemLayout[] {
  const spec = getGridSpec(orientation, pageId);
  return sanitizeGridLayout(profiles?.[orientation]?.[pageId], spec);
}

/** Strict settings sanitize: only known orientations/pages, no raw spread. */
export function sanitizeLayoutProfiles(raw: unknown): LayoutProfilesSettings {
  const out: LayoutProfilesSettings = { portrait: {}, landscape: {} };
  if (!raw || typeof raw !== 'object') return out;
  const source = raw as Record<string, unknown>;
  for (const orientation of ['portrait', 'landscape'] as const) {
    const map = source[orientation];
    if (!map || typeof map !== 'object') continue;
    const pages = map as Record<string, unknown>;
    for (const pageId of LAYOUT_PAGE_IDS) {
      if (pages[pageId] === undefined) continue;
      out[orientation][pageId] = sanitizeGridLayout(
        pages[pageId], getGridSpec(orientation, pageId),
      );
    }
  }
  return out;
}

export function withLayoutPage(
  profiles: LayoutProfilesSettings | null | undefined,
  orientation: OrientationKey, pageId: LayoutPageId, items: GridItemLayout[],
): LayoutProfilesSettings {
  const base = sanitizeLayoutProfiles(profiles);
  base[orientation] = { ...base[orientation], [pageId]: clone(items) };
  return base;
}

/** Reset pages to defaults by dropping their persisted profile entries. */
export function resetLayoutPages(
  profiles: LayoutProfilesSettings | null | undefined,
  orientation: OrientationKey, pageIds: readonly LayoutPageId[],
): LayoutProfilesSettings {
  const base = sanitizeLayoutProfiles(profiles);
  const next = { ...base[orientation] };
  for (const pageId of pageIds) delete next[pageId];
  base[orientation] = next;
  return base;
}
