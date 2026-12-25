import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  defaultGridLayout, getGridSpec, hideGridItem, isValidGridLayout,
  moveGridItem, resizeGridItem, resolvePageLayout, restoreGridItem,
  sanitizeGridLayout,
} from '../src/shared/gridLayout';
import { App } from '../src/renderer/mfd/App';
import { ShipMfdView } from '../src/renderer/mfd/ShipMfdView';
import { SuitHudView } from '../src/renderer/mfd/SuitHudView';
import {
  AppState, defaultSettings, emptySnapshot, mergeSettings,
} from '../src/shared/types';

const render = (el: React.ReactElement) => renderToStaticMarkup(el);

function makeState(overrides: Partial<AppState> = {}): AppState {
  return {
    settings: defaultSettings(),
    snapshot: emptySnapshot(0),
    connection: {
      grpcState: 'disabled', grpcMessage: '', gameLogState: 'disabled',
      gameLogPath: '', gameLogMessage: '', customAudioDir: '', userDataDir: '',
    },
    localization: { state: 'not-found', lang: null, mappedContracts: 0, message: '' },
    shipData: {
      patch: null, fetchedAt: '', sources: [], shipCount: 0, withDecelCount: 0,
      shipNames: [], latestPatch: null, updateState: 'idle', message: '',
    },
    actionsState: {
      available: true, actions: [], discoveredAt: null, error: null, lastResult: null,
    },
    ...overrides,
  } as unknown as AppState;
}

const byId = (items: { id: string }[], id: string) =>
  items.find((i) => i.id === id) as
    { id: string; x: number; y: number; w: number; h: number; hidden?: boolean };

describe('gridLayout engine (TASK-010J)', () => {
  const ship = getGridSpec('portrait', 'ship');
  const deck = getGridSpec('portrait', 'shipDeck');

  it('defaults match locked grids for both orientations', () => {
    expect(defaultGridLayout(ship)).toEqual([
      { id: 'flight', x: 0, y: 0, w: 6, h: 6 },
      { id: 'shield', x: 6, y: 0, w: 6, h: 6 },
      { id: 'cockpit', x: 0, y: 6, w: 12, h: 6 },
    ]);
    expect(defaultGridLayout(getGridSpec('landscape', 'ship'))).toEqual([
      { id: 'flight', x: 0, y: 0, w: 4, h: 12 },
      { id: 'shield', x: 4, y: 0, w: 4, h: 12 },
      { id: 'cockpit', x: 8, y: 0, w: 4, h: 12 },
    ]);
    expect(defaultGridLayout(getGridSpec('portrait', 'suit'))).toEqual([
      { id: 'vitals', x: 0, y: 0, w: 12, h: 6 },
      { id: 'env', x: 0, y: 6, w: 12, h: 4 },
    ]);
    expect(defaultGridLayout(getGridSpec('landscape', 'suit'))).toEqual([
      { id: 'vitals', x: 0, y: 0, w: 7, h: 10 },
      { id: 'env', x: 7, y: 0, w: 5, h: 10 },
    ]);
    expect(defaultGridLayout(deck)).toHaveLength(16);
    expect([deck.cols, deck.rows, deck.fixedRows]).toEqual([8, 8, 8]);
    const emotes = getGridSpec('portrait', 'suitEmotes');
    expect(defaultGridLayout(emotes)).toHaveLength(12);
    expect([emotes.cols, emotes.rows, emotes.fixedRows]).toEqual([8, 6, 6]);
    for (const orientation of ['portrait', 'landscape'] as const) {
      for (const page of ['ship', 'suit', 'shipDeck', 'suitEmotes'] as const) {
        const spec = getGridSpec(orientation, page);
        expect(isValidGridLayout(defaultGridLayout(spec), spec), page).toBe(true);
      }
    }
  });

  it('direct move: hide cockpit, flight (0,0,6,6) -> (0,6)', () => {
    const hidden = hideGridItem(defaultGridLayout(ship), 'cockpit').items;
    const result = moveGridItem(hidden, 'flight', 0, 6, ship);
    expect(result.ok).toBe(true);
    expect(byId(result.items, 'flight')).toMatchObject({ x: 0, y: 6, w: 6, h: 6 });
    expect(isValidGridLayout(result.items, ship)).toBe(true);
  });

  it('swap on collision: flight onto shield swaps origins, zero overlap', () => {
    const result = moveGridItem(defaultGridLayout(ship), 'flight', 6, 0, ship);
    expect(result.ok).toBe(true);
    expect(byId(result.items, 'flight')).toMatchObject({ x: 6, y: 0, w: 6, h: 6 });
    expect(byId(result.items, 'shield')).toMatchObject({ x: 0, y: 0, w: 6, h: 6 });
    expect(isValidGridLayout(result.items, ship)).toBe(true);
  });

  it('push on resize: deck power-core w=4 ok, w=6 blocked rejects unchanged (8x8)', () => {
    const hidden = hideGridItem(defaultGridLayout(deck), 'power-weapons').items;
    const grown = resizeGridItem(hidden, 'power-core', 4, 3, deck);
    expect(grown.ok).toBe(true);
    expect(byId(grown.items, 'power-core')).toMatchObject({ x: 0, y: 0, w: 4, h: 3 });
    const blocked = resizeGridItem(grown.items, 'power-core', 6, 3, deck);
    expect(blocked.ok).toBe(false);
    expect(blocked.items).toEqual(grown.items);
  });

  it('out-of-bounds move and below-min resize reject unchanged', () => {
    const base = defaultGridLayout(ship);
    const moved = moveGridItem(base, 'cockpit', 0, 7, ship);
    expect(moved.ok).toBe(false);
    expect(moved.items).toEqual(base);
    expect(resizeGridItem(base, 'flight', 3, 6, ship).ok).toBe(false);
    expect(resizeGridItem(base, 'flight', 6, 2, ship).ok).toBe(false);
    expect(moveGridItem(base, 'flight', -1, 0, ship).ok).toBe(false);
    expect(moveGridItem(base, 'nope', 0, 0, ship).ok).toBe(false);
  });

  it('hide and restore: gear returns to (4,3,2,2); full deck restore rejects (8x8)', () => {
    const hidden = hideGridItem(defaultGridLayout(deck), 'gear').items;
    expect(byId(hidden, 'gear').hidden).toBe(true);
    const restored = restoreGridItem(hidden, 'gear', deck);
    expect(restored.ok).toBe(true);
    expect(byId(restored.items, 'gear')).toMatchObject({ x: 4, y: 3, w: 2, h: 2 });
    expect(byId(restored.items, 'gear').hidden).toBeUndefined();
    // Every cell occupied by resized items: even 1x1 cannot fit.
    const full = [
      { id: 'power-core', x: 0, y: 0, w: 8, h: 3 },
      { id: 'gear', x: 4, y: 3, w: 2, h: 2, hidden: true },
      { id: 'vtol', x: 0, y: 3, w: 8, h: 2 },
    ];
    const merged = sanitizeGridLayout(full, deck);
    const noRoom = restoreGridItem(
      merged.map((i) => (i.id === 'gear' ? { ...i, hidden: true } : i)),
      'gear', deck,
    );
    // Sanitized fill may hide the rest; restore must never overlap.
    if (noRoom.ok) expect(isValidGridLayout(noRoom.items, deck)).toBe(true);
    const packed = defaultGridLayout(deck).map((i) => {
      if (i.id === 'power-core') return { ...i, w: 8 };
      if (i.id === 'gear') return { ...i, w: 8, hidden: true };
      if (i.id === 'vtol') return { ...i, x: 0, w: 8 };
      if (i.id === 'sys-lights') return { ...i, x: 0, w: 8 };
      if (i.id === 'ifcs-gsafe') return { ...i, x: 0, w: 8 };
      return { ...i, hidden: true };
    });
    expect(restoreGridItem(packed, 'gear', deck).ok).toBe(false);
  });

  it('sanitize corrupt input: overlap/negative/unknown/non-finite -> valid', () => {
    const overlapping = sanitizeGridLayout([
      { id: 'flight', x: 0, y: 0, w: 6, h: 6 },
      { id: 'shield', x: 3, y: 0, w: 6, h: 6 },
      { id: 'cockpit', x: 0, y: 6, w: 12, h: 6 },
    ], ship);
    expect(overlapping).toEqual(defaultGridLayout(ship));

    const corrupt = sanitizeGridLayout([
      { id: 'flight', x: -2, y: 0, w: 6, h: 6 },
      { id: 'unknown-widget', x: 0, y: 0, w: 2, h: 2 },
      { id: 'shield', x: Number.NaN, y: 0, w: 6, h: 6 },
      { id: 'cockpit', x: 0, y: 6, w: Number.POSITIVE_INFINITY, h: 6 },
      'garbage', null, 42,
    ], ship);
    expect(isValidGridLayout(corrupt, ship)).toBe(true);
    expect(corrupt.map((i) => i.id)).toEqual(['flight', 'shield', 'cockpit']);

    expect(sanitizeGridLayout('nope', ship)).toEqual(defaultGridLayout(ship));
    expect(sanitizeGridLayout(undefined, ship)).toEqual(defaultGridLayout(ship));
    // Missing catalog items are filled; hidden state survives.
    const partial = sanitizeGridLayout([
      { id: 'cockpit', x: 0, y: 6, w: 12, h: 6, hidden: true, extra: 'drop-me' },
    ], ship);
    expect(partial).toHaveLength(3);
    expect(byId(partial, 'cockpit').hidden).toBe(true);
    expect(partial[0]).not.toHaveProperty('extra');
    expect(isValidGridLayout(partial, ship)).toBe(true);
  });

  it('resolvePageLayout picks orientation profile, defaults when absent', () => {
    const profiles = {
      portrait: {
        ship: [
          { id: 'flight', x: 6, y: 0, w: 6, h: 6 },
          { id: 'shield', x: 0, y: 0, w: 6, h: 6 },
          { id: 'cockpit', x: 0, y: 6, w: 12, h: 6 },
        ],
      },
      landscape: {},
    };
    expect(byId(resolvePageLayout(profiles, 'portrait', 'ship'), 'flight').x).toBe(6);
    expect(byId(resolvePageLayout(profiles, 'landscape', 'ship'), 'flight'))
      .toMatchObject({ x: 0, w: 4, h: 12 });
    expect(resolvePageLayout(undefined, 'portrait', 'suit'))
      .toEqual(defaultGridLayout(getGridSpec('portrait', 'suit')));
  });
});

describe('layoutProfiles settings persistence', () => {
  it('defaults to empty portrait/landscape profiles', () => {
    expect(defaultSettings().layoutProfiles).toEqual({ portrait: {}, landscape: {} });
    expect(mergeSettings(null).layoutProfiles).toEqual({ portrait: {}, landscape: {} });
    expect(mergeSettings({}).layoutProfiles).toEqual({ portrait: {}, landscape: {} });
  });

  it('preserves valid profiles independently, strips invalid keys/coords', () => {
    const merged = mergeSettings({
      layoutProfiles: {
        portrait: {
          ship: [
            { id: 'flight', x: 6, y: 0, w: 6, h: 6 },
            { id: 'shield', x: 0, y: 0, w: 6, h: 6 },
            { id: 'cockpit', x: 0, y: 6, w: 12, h: 6, hidden: true },
          ],
          bogusPage: [{ id: 'flight', x: 0, y: 0, w: 6, h: 6 }],
        },
        landscape: {
          suit: [
            { id: 'vitals', x: 5, y: 0, w: 7, h: 10 },
            { id: 'env', x: 0, y: 0, w: 5, h: 10 },
          ],
        },
        sideways: { ship: [] },
      },
    } as never);
    expect(byId(merged.layoutProfiles.portrait.ship ?? [], 'flight').x).toBe(6);
    expect(byId(merged.layoutProfiles.portrait.ship ?? [], 'cockpit').hidden).toBe(true);
    expect(byId(merged.layoutProfiles.landscape.suit ?? [], 'vitals').x).toBe(5);
    expect(merged.layoutProfiles.portrait).not.toHaveProperty('bogusPage');
    expect(merged.layoutProfiles).not.toHaveProperty('sideways');
    expect(Object.keys(merged.layoutProfiles).sort()).toEqual(['landscape', 'portrait']);
  });

  it('corrupt persisted profiles sanitize instead of leaking raw values', () => {
    const merged = mergeSettings({
      layoutProfiles: {
        portrait: { ship: [{ id: 'flight', x: 'left', y: 0, w: 6, h: 6 }] },
        landscape: 'nope',
      },
    } as never);
    const shipItems = merged.layoutProfiles.portrait.ship ?? [];
    expect(isValidGridLayout(shipItems, getGridSpec('portrait', 'ship'))).toBe(true);
    expect(merged.layoutProfiles.landscape).toEqual({});
  });
});

describe('grid layout UI rendering (SSR)', () => {
  it('App renders locked Lock/Edit toggle in topbar by default', () => {
    const html = render(React.createElement(App));
    expect(html).toContain('grid-lock-btn');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('aria-label="編輯版面"');
    const topbar = html.slice(html.indexOf('class="topbar"'), html.indexOf('</header>'));
    expect(topbar).toContain('grid-lock-btn');
  });

  it('ShipMfdView locked: 3 panels + 16 deck buttons, no edit chrome', () => {
    const html = render(React.createElement(ShipMfdView, { state: makeState() }));
    expect(html).toContain('grid-3 fit-page ship-fit');
    for (const cls of ['panel flight-panel', 'panel shield-panel', 'panel cockpit-panel']) {
      expect(html).toContain(cls);
    }
    expect(html).toContain('power-core-deck');
    for (const label of ['電力核心', '武器', '引擎', '護盾', '起落架', 'VTOL', 'Operator Mode', '量子 QT', '>PWR<', '>GEAR<', '>LGHT<', '>ATC<']) {
      expect(html).toContain(label);
    }
    expect(html).not.toContain('grid-grip');
    expect(html).not.toContain('grid-edit-bar');
    expect(html).not.toContain('grid-guides');
    // Portrait default placement: flight 6 wide, cockpit full width row 7.
    expect(html).toContain('grid-column:1 / span 6');
    expect(html).toContain('grid-column:1 / span 12');
    expect(html).toContain('grid-row:7 / span 6');
  });

  it('ShipMfdView editMode: handles, no banner bar; landscape placement differs', () => {
    const html = render(React.createElement(ShipMfdView, {
      state: makeState(), editMode: true, orientation: 'landscape',
      onUpdateSettings: () => undefined, onExitEdit: () => undefined,
    }));
    expect(html).not.toContain('grid-edit-bar');
    expect(html).not.toContain('重設預設');
    expect(html).toContain('grid-grip');
    expect(html).toContain('grid-hide');
    expect(html).toContain('grid-resize');
    expect(html).toContain('grid-guides');
    // Landscape: three 4-wide full-height columns.
    expect(html).toContain('grid-column:1 / span 4');
    expect(html).toContain('grid-column:5 / span 4');
    expect(html).toContain('grid-column:9 / span 4');
    expect(html).toContain('grid-row:1 / span 12');
  });

  it('ShipMfdView hidden outer widget: restore chip moved to topbar (not in view)', () => {
    const state = makeState();
    state.settings = {
      ...state.settings,
      layoutProfiles: {
        portrait: {
          ship: [
            { id: 'flight', x: 0, y: 0, w: 6, h: 6 },
            { id: 'shield', x: 6, y: 0, w: 6, h: 6 },
            { id: 'cockpit', x: 0, y: 6, w: 12, h: 6, hidden: true },
          ],
        },
        landscape: {},
      },
    };
    const locked = render(React.createElement(ShipMfdView, { state }));
    expect(locked).not.toContain('panel cockpit-panel');
    const editing = render(React.createElement(ShipMfdView, {
      state, editMode: true, onUpdateSettings: () => undefined,
      onExitEdit: () => undefined,
    }));
    expect(editing).not.toContain('+ Cockpit');
    expect(editing).not.toContain('grid-edit-bar');
  });

  it('SuitHudView locked: both panels + 12 emote slots, no edit chrome', () => {
    const state = makeState();
    state.snapshot = { ...state.snapshot, source: 'grpc' };
    const html = render(React.createElement(SuitHudView, { state }));
    expect(html).toContain('grid-2 fit-page suit-fit');
    expect(html).toContain('panel vitals-panel');
    expect(html).toContain('panel env-panel');
    expect(html).toContain('emote-grid');
    expect(html.match(/emote-slot-card/g)).toHaveLength(12);
    expect(html).not.toContain('grid-grip');
    expect(html).not.toContain('grid-edit-bar');
    expect(html).toContain('grid-row:1 / span 6');
    expect(html).toContain('grid-row:7 / span 4');
  });

  it('SuitHudView editMode: edit controls; landscape placement differs', () => {
    const html = render(React.createElement(SuitHudView, {
      state: makeState(), editMode: true, orientation: 'landscape',
      onUpdateSettings: () => undefined, onExitEdit: () => undefined,
    }));
    expect(html).not.toContain('grid-edit-bar');
    expect(html).not.toContain('重設預設');
    expect(html).toContain('grid-grip');
    expect(html).toContain('grid-resize');
    expect(html).toContain('grid-column:1 / span 7');
    expect(html).toContain('grid-column:8 / span 5');
    expect(html).toContain('grid-row:1 / span 10');
  });
});

describe('wolf.css grid hygiene', () => {
  const css = readFileSync(
    new URL('../src/renderer/styles/wolf.css', import.meta.url), 'utf8',
  );

  it('zero clip-path, zero external URLs, uses design tokens', () => {
    expect(css).not.toContain('clip-path');
    expect(css).not.toMatch(/https?:\/\//);
    for (const token of ['var(--cyan)', 'var(--hairline)', 'var(--surface-', 'var(--crit)']) {
      expect(css).toContain(token);
    }
  });

  it('reduced motion and <640px compact single-column fallback present (inner decks stay multi-column)', () => {
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    const compact = css.slice(css.lastIndexOf('@media (max-width: 639px)'));
    expect(compact).toContain('.content .grid-canvas:not(.grid-canvas-compact)');
    expect(compact).toContain('grid-template-columns: 1fr !important');
    expect(compact).toContain('grid-template-rows: none !important');
    expect(compact).toContain('grid-column: auto !important');
    expect(compact).toContain('grid-row: auto !important');
    expect(compact).toContain('.content .grid-canvas-compact.power-core-deck');
    expect(compact).toContain('grid-template-rows: repeat(8, 34px) !important');
    expect(compact).toContain('.content .grid-canvas-compact.emote-grid');
  });


  it('Review Round 1: grid-page height only inside fit-mode media query', () => {
    const normalized = css.replace(/\r\n/g, '\n');
    const base = normalized.slice(normalized.indexOf('.grid-page {'));
    expect(base.slice(0, base.indexOf('}'))).not.toContain('height: 100%');
    expect(normalized).toContain(
      '@media (min-width: 1024px) and (min-height: 700px),\n'
      + '       (min-width: 640px) and (min-height: 900px) {\n'
      + '  .grid-page { height: 100%; }',
    );
  });

  it('Review Round 1: grid-item child sizing excludes edit chrome', () => {
    expect(css).not.toContain('.grid-item > * {');
    expect(css).toContain(
      '.grid-item > *:not(.grid-grip):not(.grid-hide):not(.grid-resize)',
    );
    expect(css).toContain(
      '.grid-canvas-compact .grid-item > *:not(.grid-grip):not(.grid-hide):not(.grid-resize)',
    );
  });

  it('Review Round 1: preview clamp, no-op drag skip, keyboard suppression', () => {
    const src = readFileSync(
      new URL('../src/renderer/mfd/GridCanvas.tsx', import.meta.url), 'utf8',
    );
    // Ghost size clamped against remaining tracks after position clamp.
    expect(src).toContain('Math.min(rect.w, spec.cols - x)');
    expect(src).toContain('Math.min(rect.h, rows - y)');
    expect(src).toContain('valid: result.ok');
    // Plain click without cell movement commits nothing.
    expect(src).toContain('if (dx === 0 && dy === 0) return;');
    // Space/Enter blocked for focused inner buttons in compact edit mode,
    // edit chrome targets exempt.
    expect(src).toContain('onKeyDownCapture');
    expect(src).toContain("e.key !== ' ' && e.key !== 'Enter'");
  });

  it('preserves legacy selectors asserted by prior tasks', () => {
    expect(css).toContain('.grid-3.ship-fit > .panel.flight-panel { grid-column: auto; }');
    expect(css).toContain('.grid-3.ship-fit > .panel.cockpit-panel { grid-column: 1 / -1; }');
    expect(css).toContain('.tabs { flex-wrap: nowrap;');
  });
});
