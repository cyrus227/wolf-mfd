import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { readWolfCss } from './helpers/readWolfCss';
import {
  GRID_LAYOUT_SPECS, LAYOUT_PAGE_IDS, defaultGridLayout, getGridSpec,
  hideGridItem, isValidGridLayout, moveGridItem, resizeGridItem,
  restoreGridItem, sanitizeLayoutProfiles,
} from '../src/shared/gridLayout';
import { GridCanvas } from '../src/renderer/mfd/GridCanvas';
import {
  CONTROLS_GRID_LABELS, ControlsView,
} from '../src/renderer/mfd/ControlsView';
import {
  RECORDER_GRID_LABELS, RecorderView,
} from '../src/renderer/mfd/RecorderView';
import {
  WEBSITE_GRID_LABELS, WebsiteView,
} from '../src/renderer/mfd/WebsiteView';
import { AppState, defaultSettings, emptySnapshot } from '../src/shared/types';

// TASK-010K grid tabs part 2: Controls / Recorder / Website scrollable grids.

const render = (el: React.ReactElement) => renderToStaticMarkup(el);
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

function makeState(): AppState {
  return {
    settings: defaultSettings(),
    snapshot: emptySnapshot(0),
    actionsState: {
      available: true, actions: [], discoveredAt: 0, error: null, lastResult: null,
    },
    currentSession: null,
    sessions: [],
    activeRun: null,
    bridge: {
      enabled: false, running: false, port: 2943,
      apiBase: 'http://127.0.0.1:2943', lastRequestAt: null,
      lastImportAt: null, message: '',
    },
    websiteImport: null,
    topContract: null,
    topPlaystyle: null,
    blackboxSummary: { count: 0, latest: null, capturing: false },
  } as unknown as AppState;
}

describe('grid specs: 3 scrollable pages', () => {
  it('LAYOUT_PAGE_IDS has 7 pages in order', () => {
    expect(LAYOUT_PAGE_IDS).toEqual([
      'ship', 'suit', 'shipDeck', 'suitEmotes',
      'controls', 'recorder', 'website',
    ]);
  });

  it('portrait + landscape specs valid, 12 cols, fixedRows null, minimums', () => {
    const expected: Record<string, Record<string, [number, number]>> = {
      controls: { portrait: [10, 3], landscape: [8, 3] },
      recorder: { portrait: [19, 7], landscape: [16, 7] },
      website: { portrait: [10, 3], landscape: [7, 3] },
    };
    for (const orientation of ['portrait', 'landscape'] as const) {
      for (const page of ['controls', 'recorder', 'website'] as const) {
        const spec = GRID_LAYOUT_SPECS[orientation][page];
        expect(spec.cols, `${orientation}/${page}`).toBe(12);
        expect(spec.fixedRows).toBeNull();
        expect(spec.rows).toBe(expected[page][orientation][0]);
        expect(spec.defaults).toHaveLength(expected[page][orientation][1]);
        expect(isValidGridLayout(defaultGridLayout(spec), spec)).toBe(true);
        for (const d of spec.defaults) {
          expect(d.x).toBeGreaterThanOrEqual(0);
          expect(d.x + d.w).toBeLessThanOrEqual(12);
          expect(d.w).toBeGreaterThanOrEqual(d.minW);
          expect(d.h).toBeGreaterThanOrEqual(d.minH);
        }
      }
    }
  });

  it('default rects match spec (spot checks)', () => {
    const controls = getGridSpec('landscape', 'controls').defaults;
    expect(controls).toContainEqual(
      { id: 'assist', x: 6, y: 0, w: 6, h: 3, minW: 4, minH: 2 },
    );
    const recorder = getGridSpec('portrait', 'recorder').defaults;
    expect(recorder).toContainEqual(
      { id: 'blackbox', x: 0, y: 14, w: 12, h: 5, minW: 6, minH: 3 },
    );
    const website = getGridSpec('landscape', 'website').defaults;
    expect(website).toContainEqual(
      { id: 'bridge', x: 0, y: 3, w: 12, h: 4, minW: 4, minH: 2 },
    );
  });

  it('move past bottom succeeds on fixedRows null (website income y=12)', () => {
    const spec = getGridSpec('portrait', 'website');
    const result = moveGridItem(defaultGridLayout(spec), 'income', 0, 12, spec);
    expect(result.ok).toBe(true);
    expect(result.items.find((i) => i.id === 'income')?.y).toBe(12);
    expect(isValidGridLayout(result.items, spec)).toBe(true);
  });

  it('resize pushes neighbor down (controls landscape weapons h 3->5)', () => {
    const spec = getGridSpec('landscape', 'controls');
    const result = resizeGridItem(defaultGridLayout(spec), 'weapons', 6, 5, spec);
    expect(result.ok).toBe(true);
    expect(result.items.find((i) => i.id === 'discovered')?.y).toBe(5);
    expect(isValidGridLayout(result.items, spec)).toBe(true);
  });

  it('hide + restore blackbox on recorder portrait, no overlap', () => {
    const spec = getGridSpec('portrait', 'recorder');
    const hidden = hideGridItem(defaultGridLayout(spec), 'blackbox');
    expect(hidden.ok).toBe(true);
    const restored = restoreGridItem(hidden.items, 'blackbox', spec);
    expect(restored.ok).toBe(true);
    const blackbox = restored.items.find((i) => i.id === 'blackbox');
    expect(blackbox?.hidden).toBeFalsy();
    expect(isValidGridLayout(restored.items, spec)).toBe(true);
  });

  it('sanitizeLayoutProfiles accepts new pages, drops unknown keys', () => {
    const profiles = sanitizeLayoutProfiles({
      portrait: {
        controls: defaultGridLayout(getGridSpec('portrait', 'controls')),
        recorder: defaultGridLayout(getGridSpec('portrait', 'recorder')),
        website: defaultGridLayout(getGridSpec('portrait', 'website')),
        bogusPage: [{ id: 'x', x: 0, y: 0, w: 1, h: 1 }],
      },
      landscape: {},
    });
    expect(profiles.portrait.controls).toHaveLength(3);
    expect(profiles.portrait.recorder).toHaveLength(7);
    expect(profiles.portrait.website).toHaveLength(3);
    expect('bogusPage' in profiles.portrait).toBe(false);
  });
});

describe('GridCanvas scrollable mode', () => {
  it('fixedRows null renders grid-canvas-scroll + minmax(56px, auto)', () => {
    const spec = getGridSpec('portrait', 'website');
    const html = render(React.createElement(GridCanvas, {
      spec,
      items: defaultGridLayout(spec),
      editMode: false,
      labels: WEBSITE_GRID_LABELS,
      onChange: () => undefined,
      renderItem: (item) => React.createElement('section', { className: 'panel' }, item.id),
    }));
    expect(html).toContain('grid-canvas-scroll');
    expect(html).toContain('minmax(56px, auto)');
    expect(html).toContain('--grid-rows:10');
  });

  it('fixedRows spec keeps fit rows, no scroll class', () => {
    const spec = getGridSpec('portrait', 'ship');
    const html = render(React.createElement(GridCanvas, {
      spec,
      items: defaultGridLayout(spec),
      editMode: false,
      labels: {},
      onChange: () => undefined,
      renderItem: (item) => React.createElement('section', { className: 'panel' }, item.id),
    }));
    expect(html).not.toContain('grid-canvas-scroll');
    expect(html).toContain('repeat(12, minmax(0, 1fr))');
  });

  it('source: dynamicRows, downward preview ceiling, cell height floor', () => {
    const src = read('src/renderer/mfd/GridCanvas.tsx');
    expect(src).toContain('spec.fixedRows === null');
    expect(src).toContain('Math.max(spec.rows, ...visible.map((i) => i.y + i.h))');
    expect(src).toContain('dynamicRows + 2');
    expect(src).toContain('Math.max(48, (rect.height + gapY) / dynamicRows)');
    expect(src).toContain("gridAutoRows: scrollable ? 'minmax(56px, auto)' : undefined");
  });
});

describe('view integration SSR', () => {
  it('ControlsView default locked: scroll page, panels, no edit chrome', () => {
    const html = render(React.createElement(ControlsView, { state: makeState() }));
    expect(html).toContain('controls-page grid-page-scroll');
    expect(html).toContain('controls-status-pill');
    expect(html).toContain('controls-toolbar');
    expect(html).toContain('WEAPON SETTINGS');
    expect(html).toContain('FLIGHT ASSIST');
    expect(html).toContain('OTHER DISCOVERED');
    expect(html).toContain('grid-canvas-scroll');
    expect(html).not.toContain('grid-grip');
    expect(Object.keys(CONTROLS_GRID_LABELS)).toEqual(
      ['weapons', 'assist', 'discovered'],
    );
  });

  it('ControlsView editMode: grip/hide/resize chrome', () => {
    const html = render(React.createElement(ControlsView, {
      state: makeState(), editMode: true, orientation: 'landscape',
      onUpdateSettings: () => undefined,
    }));
    expect(html).toContain('grid-grip');
    expect(html).toContain('grid-hide');
    expect(html).toContain('grid-resize');
  });

  it('RecorderView default + editMode: 7 panels incl blackbox', () => {
    const locked = render(React.createElement(RecorderView, { state: makeState() }));
    expect(locked).toContain('recorder-page grid-page-scroll');
    for (const heading of [
      'RUN TIMER', 'CURRENT SESSION', 'HOURLY EARNINGS',
      '收支明細', 'TIMELINE', 'HISTORY',
    ]) expect(locked).toContain(heading);
    expect(locked.match(/data-grid-id=/g)).toHaveLength(7);
    expect(locked).not.toContain('grid-grip');
    const editing = render(React.createElement(RecorderView, {
      state: makeState(), editMode: true, onUpdateSettings: () => undefined,
    }));
    expect(editing).toContain('grid-grip');
    expect(editing).toContain('grid-hide');
    expect(editing).toContain('grid-resize');
    expect(Object.keys(RECORDER_GRID_LABELS)).toHaveLength(7);
  });

  it('WebsiteView default + editMode: income/summary/bridge', () => {
    const locked = render(React.createElement(WebsiteView, {
      state: makeState(), update: () => undefined,
    }));
    expect(locked).toContain('website-page grid-page-scroll');
    expect(locked).toContain('收入 INCOME');
    expect(locked).toContain('網站 WOLFSC TOOL');
    expect(locked).toContain('網站橋接 WOLFSC TOOL BRIDGE');
    expect(locked).not.toContain('grid-grip');
    const editing = render(React.createElement(WebsiteView, {
      state: makeState(), update: () => undefined, editMode: true,
      orientation: 'landscape',
    }));
    expect(editing).toContain('grid-grip');
    expect(editing).toContain('grid-hide');
    expect(editing).toContain('grid-resize');
    expect(Object.keys(WEBSITE_GRID_LABELS)).toEqual(
      ['income', 'summary', 'bridge'],
    );
  });

  it('no .grid-page wrapper on scrollable tabs', () => {
    for (const file of ['ControlsView.tsx', 'RecorderView.tsx', 'WebsiteView.tsx']) {
      const src = read(`src/renderer/mfd/${file}`);
      expect(src).toContain('grid-page-scroll');
      expect(src).not.toMatch(/className="[^"]*\bgrid-page\b(?!-scroll)/);
    }
  });
});

describe('App.tsx wiring', () => {
  const app = read('src/renderer/mfd/App.tsx');

  it('layoutEditable covers 5 tabs, settings excluded + editMode reset', () => {
    expect(app).toContain("effectiveTab === 'controls'");
    expect(app).toContain("effectiveTab === 'recorder'");
    expect(app).toContain("effectiveTab === 'website'");
    expect(app).not.toContain("layoutEditable = effectiveTab === 'settings'");
    expect(app).toContain('if (!layoutEditable) setEditMode(false);');
  });

  it('fitPage + standby stay ship/suit only', () => {
    expect(app).toContain(
      "const fitPage = effectiveTab === 'ship' || effectiveTab === 'suit';",
    );
    expect(app).toContain(
      "(effectiveTab === 'ship' || effectiveTab === 'suit')",
    );
  });

  it('topbar edit wiring + view props for all editable tabs', () => {
    expect(app).toContain('CONTROLS_GRID_LABELS');
    expect(app).toContain('RECORDER_GRID_LABELS');
    expect(app).toContain('WEBSITE_GRID_LABELS');
    expect(app).toContain(
      'editInnerPage ? [editOuterPage, editInnerPage] : [editOuterPage]',
    );
    expect(app).toContain('onUpdateSettings={update}');
    expect(app).toMatch(/<WebsiteView state=\{state\} update=\{update\} editMode=\{editMode\}/);
  });
});

describe('wolf.css hygiene (CRLF-normalized)', () => {
  const raw = readWolfCss();
  const css = raw.replace(/\r\n/g, '\n');

  it('scroll page/canvas rules present', () => {
    expect(css).toContain('.grid-page-scroll {');
    expect(css).toContain('.website-page.grid-page-scroll { height: auto; }');
    expect(css).toContain('.grid-canvas-scroll {');
    expect(css).toContain('align-content: start');
    expect(css).toContain(
      '.grid-canvas-scroll > .grid-item > .panel { margin: 0; height: 100%; }',
    );
    expect(css).toContain('container-type: inline-size');
  });

  it('final <640 block still the compact grid fallback; no clip-path/URLs', () => {
    const compact = css.slice(css.lastIndexOf('@media (max-width: 639px)'));
    expect(compact).toContain('grid-template-columns: 1fr !important');
    expect(compact).toContain('.content .grid-canvas');
    expect(css).not.toContain('clip-path');
    expect(css).not.toMatch(/url\(\s*['"]?https?:\/\//);
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(raw.includes('\r\n') && /(^|[^\r])\n/.test(raw)).toBe(false);
  });
});
