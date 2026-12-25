import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  GRID_LAYOUT_SPECS, defaultGridLayout, getGridSpec, isValidGridLayout,
  resizeGridItem,
} from '../src/shared/gridLayout';
import { App, GridEditTopbarControls, resolveMfdStandby } from '../src/renderer/mfd/App';
import {
  ShipMfdView, formatQtDistance, masterModeLabel,
} from '../src/renderer/mfd/ShipMfdView';
import { SuitHudView } from '../src/renderer/mfd/SuitHudView';
import {
  AppState, TriggerableActionInfo, defaultSettings, emptySnapshot,
  telemetryStandbyLabel,
} from '../src/shared/types';

// TASK-010J2A grid MFD polish part A (items 1-9).

const render = (el: React.ReactElement) => renderToStaticMarkup(el);
const act = (actionName: string): TriggerableActionInfo => ({
  actionName, category: 'vehicle', holdable: false,
});

function makeState(
  mutate?: (state: AppState) => void,
  actions: TriggerableActionInfo[] = [],
): AppState {
  const snapshot = emptySnapshot(0);
  snapshot.source = 'grpc';
  snapshot.connected = true;
  snapshot.inShip = true;
  const state = {
    settings: defaultSettings(),
    snapshot,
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
      available: true, actions, discoveredAt: 0, error: null, lastResult: null,
    },
  } as unknown as AppState;
  mutate?.(state);
  return state;
}

const byId = (items: { id: string }[], id: string) =>
  items.find((i) => i.id === id) as
    { id: string; x: number; y: number; w: number; h: number; hidden?: boolean };

/** Extract deck buttons (bb-btn) with their title + visible label text. */
function deckButtons(html: string): { title: string; text: string }[] {
  return [...html.matchAll(/<button[^>]*class="bb-btn[^>]*>(.*?)<\/button>/g)]
    .map((m) => ({
      title: /title="([^"]*)"/.exec(m[0])?.[1] ?? '',
      text: m[1].replace(/<[^>]+>/g, '').trim(),
    }));
}

describe('item 1: standby pause in edit mode', () => {
  it('resolveMfdStandby: locked standby on ship/suit, edit mode pauses', () => {
    expect(resolveMfdStandby('主選單 — MFD 已停用', 'ship', false)).toBe(true);
    expect(resolveMfdStandby('主選單 — MFD 已停用', 'suit', false)).toBe(true);
    expect(resolveMfdStandby('主選單 — MFD 已停用', 'ship', true)).toBe(false);
    expect(resolveMfdStandby('載入中 — MFD 已停用', 'suit', true)).toBe(false);
    expect(resolveMfdStandby(null, 'ship', false)).toBe(false);
    expect(resolveMfdStandby('主選單 — MFD 已停用', 'settings', false)).toBe(false);
  });

  it('App source gates banner + mfd-standby class on resolveMfdStandby', () => {
    const src = readFileSync(
      new URL('../src/renderer/mfd/App.tsx', import.meta.url), 'utf8',
    );
    expect(src).toContain(
      'const mfdStandby = resolveMfdStandby(standbyLabel, effectiveTab, editMode);',
    );
    expect(src).toContain("mfdStandby ? ' mfd-standby' : ''");
    expect(src).toContain('{mfdStandby && (');
    expect(src).toContain('className="standby-banner"');
    // telemetryStandbyLabel itself is unchanged (still main-menu label).
    const snap = emptySnapshot(0);
    snap.source = 'grpc';
    snap.gameState = 'FRONT_END';
    expect(telemetryStandbyLabel(snap)).not.toBeNull();
  });
});

describe('item 2: zero-shift edit controls in topbar', () => {
  it('GridEditTopbarControls renders reset + restore chips inline', () => {
    const html = render(React.createElement(GridEditTopbarControls, {
      hidden: [
        { id: 'cockpit', label: '座艙狀態', canRestore: true },
        { id: 'flight', label: 'FLIGHT 飛行', canRestore: false },
      ],
      onRestore: () => undefined,
      onReset: () => undefined,
    }));
    expect(html).toContain('grid-edit-controls');
    expect(html).toContain('>重設<');
    expect(html).toContain('+ 座艙狀態');
    expect(html).toContain('+ FLIGHT 飛行');
    expect(html).toContain('disabled');
  });

  it('App renders controls only in editMode on editable tabs, inside topbar', () => {
    const src = readFileSync(
      new URL('../src/renderer/mfd/App.tsx', import.meta.url), 'utf8',
    );
    expect(src).toContain('{editMode && layoutEditable && (');
    expect(src).toContain('<GridEditTopbarControls');
    const topbar = src.slice(src.indexOf('<header className="topbar">'), src.indexOf('</header>'));
    expect(topbar).toContain('<GridEditTopbarControls');
    // Locked SSR App: no edit controls, no banner bar anywhere.
    const html = render(React.createElement(App));
    expect(html).not.toContain('grid-edit-controls');
    expect(html).not.toContain('grid-edit-bar');
  });

  it('Ship/Suit editMode renders no banner bar above canvas', () => {
    for (const view of [ShipMfdView, SuitHudView]) {
      const html = render(React.createElement(view, {
        state: makeState(), editMode: true,
        onUpdateSettings: () => undefined, onExitEdit: () => undefined,
      }));
      expect(html).not.toContain('grid-edit-bar');
      expect(html).not.toContain('重設預設');
      expect(html).toContain('grid-grip');
    }
    const canvas = readFileSync(
      new URL('../src/renderer/mfd/GridCanvas.tsx', import.meta.url), 'utf8',
    );
    expect(canvas).not.toContain('GridEditBar');
  });
});

describe('item 3: shrink-to-fit resize', () => {
  const ship = getGridSpec('portrait', 'ship');
  const packed = () => defaultGridLayout(ship);

  it('flight w=8 shrinks shield to (8,0,4,6); w=9 rejects unchanged', () => {
    const ok = resizeGridItem(packed(), 'flight', 8, 6, ship);
    expect(ok.ok).toBe(true);
    expect(byId(ok.items, 'flight')).toMatchObject({ x: 0, y: 0, w: 8, h: 6 });
    expect(byId(ok.items, 'shield')).toMatchObject({ x: 8, y: 0, w: 4, h: 6 });
    expect(isValidGridLayout(ok.items, ship)).toBe(true);

    const base = packed();
    const rejected = resizeGridItem(base, 'flight', 9, 6, ship);
    expect(rejected.ok).toBe(false);
    expect(rejected.items).toEqual(base);
  });

  it('flight h=8 shrinks cockpit to (0,8,12,4); h=9 rejects unchanged', () => {
    const ok = resizeGridItem(packed(), 'flight', 6, 8, ship);
    expect(ok.ok).toBe(true);
    expect(byId(ok.items, 'cockpit')).toMatchObject({ x: 0, y: 8, w: 12, h: 4 });
    expect(isValidGridLayout(ok.items, ship)).toBe(true);

    const base = packed();
    const rejected = resizeGridItem(base, 'flight', 6, 9, ship);
    expect(rejected.ok).toBe(false);
    expect(rejected.items).toEqual(base);
  });

  it('diagonal expansion shrinks both crossed edges or rejects', () => {
    // flight 8x8: shield -> (8,0,4,6), cockpit -> (0,8,12,4), valid.
    const ok = resizeGridItem(packed(), 'flight', 8, 8, ship);
    expect(ok.ok).toBe(true);
    expect(byId(ok.items, 'shield')).toMatchObject({ x: 8, y: 0, w: 4, h: 6 });
    expect(byId(ok.items, 'cockpit')).toMatchObject({ x: 0, y: 8, w: 12, h: 4 });
    expect(isValidGridLayout(ok.items, ship)).toBe(true);
    // Below-min and out-of-bounds still reject before shrink is tried.
    expect(resizeGridItem(packed(), 'flight', 3, 6, ship).ok).toBe(false);
    expect(resizeGridItem(packed(), 'flight', 13, 6, ship).ok).toBe(false);
  });
});

describe('item 4: non-breaking minimums', () => {
  it('GRID_LAYOUT_SPECS minimums match the locked table', () => {
    const mins = (orientation: 'portrait' | 'landscape', page: 'ship' | 'suit') =>
      Object.fromEntries(GRID_LAYOUT_SPECS[orientation][page].defaults
        .map((d) => [d.id, [d.minW, d.minH]]));
    expect(mins('portrait', 'ship')).toEqual({
      flight: [4, 4], shield: [4, 4], cockpit: [6, 4],
    });
    expect(mins('landscape', 'ship')).toEqual({
      flight: [3, 5], shield: [3, 5], cockpit: [4, 5],
    });
    expect(mins('portrait', 'suit')).toEqual({ vitals: [6, 4], env: [6, 3] });
    expect(mins('landscape', 'suit')).toEqual({ vitals: [4, 4], env: [4, 4] });
    for (const orientation of ['portrait', 'landscape'] as const) {
      for (const page of ['ship', 'suit', 'shipDeck', 'suitEmotes'] as const) {
        const spec = getGridSpec(orientation, page);
        expect(isValidGridLayout(defaultGridLayout(spec), spec), page).toBe(true);
      }
    }
  });
});

describe('items 5-7: unified deck, labels, missile lock removal', () => {
  it('shipDeck spec: 16 items in 8x8 subdivision, exact default layout, both orientations', () => {
    const expected: [string, number, number, number, number][] = [
      ['power-core', 0, 0, 2, 3],
      ['power-weapons', 2, 0, 2, 3],
      ['power-thrusters', 4, 0, 2, 3],
      ['power-shields', 6, 0, 2, 3],
      ['sys-transform', 0, 3, 2, 2],
      ['vtol', 2, 3, 2, 2],
      ['gear', 4, 3, 2, 2],
      ['qt', 6, 3, 2, 2],
      ['sys-lights', 0, 5, 1, 2],
      ['sys-doors', 1, 5, 3, 2],
      ['ifcs-atc', 4, 5, 3, 2],
      ['ifcs-lamp', 7, 5, 1, 2],
      ['ifcs-gsafe', 0, 7, 2, 1],
      ['ifcs-coupled', 2, 7, 2, 1],
      ['ifcs-limiter', 4, 7, 2, 1],
      ['master-mode', 6, 7, 2, 1],
    ];
    for (const orientation of ['portrait', 'landscape'] as const) {
      const spec = GRID_LAYOUT_SPECS[orientation].shipDeck;
      expect(spec.cols).toBe(8);
      expect(spec.rows).toBe(8);
      expect(spec.fixedRows).toBe(8);
      expect(spec.defaults.map((d) => [d.id, d.x, d.y, d.w, d.h])).toEqual(expected);
      spec.defaults.forEach((d) => {
        expect([d.minW, d.minH], d.id).toEqual([1, 1]);
      });
      const area = spec.defaults.reduce((sum, d) => sum + d.w * d.h, 0);
      expect(area).toBe(64);
    }
  });

  it('renders 16 deck buttons in GridCanvas, no strips, locked labels/titles', () => {
    const html = render(React.createElement(ShipMfdView, {
      state: makeState((s) => { s.snapshot.ship.masterMode = 'SCM'; }),
    }));
    expect(html).toContain('power-core-deck power-4-row');
    expect(html).not.toContain('ship-control-strips');
    const buttons = deckButtons(html);
    expect(buttons).toHaveLength(16);
    expect(buttons.map((b) => b.text)).toEqual([
      'PWR', 'WPN', 'THR', 'SHLD', 'XFORM', 'VTOL', 'GEAR', 'QT',
      'LGHT', 'DOOR', 'ATC', 'LAMP', 'GSAFE', 'CPLD', 'SPED', 'MODE',
    ]);
    const originals = [
      '電力核心', '武器', '引擎', '護盾', 'Transform', 'VTOL', '起落架',
      '量子 QT', '燈光', '艙門/門鎖', '呼叫塔台', '夜視', 'G-Safe',
      'Coupled', 'Speed Limiter', 'Operator Mode',
    ];
    buttons.forEach((b, i) => {
      expect(b.text.length, b.text).toBeLessThanOrEqual(5);
      expect(b.title.startsWith(originals[i]), b.title).toBe(true);
      expect(b.text).not.toMatch(/^(ON|OFF|DOWN|UP|READY)$/);
    });
    expect(html).not.toContain('MASTER MODE');
    expect(html).not.toContain('MISSILE LOCK');
  });

  it('master-mode label: SCM / NAV / NAVIGATION->NAV / other / --', () => {
    expect(masterModeLabel('SCM')).toBe('SCM');
    expect(masterModeLabel('NAV')).toBe('NAV');
    expect(masterModeLabel('NAVIGATION')).toBe('NAV');
    expect(masterModeLabel('stealth')).toBe('STEALTH');
    expect(masterModeLabel(null)).toBe('--');
    expect(masterModeLabel('')).toBe('--');
    const nav = render(React.createElement(ShipMfdView, {
      state: makeState((s) => { s.snapshot.ship.masterMode = 'NAVIGATION'; }),
    }));
    expect(nav).toContain('>NAV<');
    expect(nav).not.toContain('MASTER MODE');
  });

  it('disabled deck title is `${original} — ${reason}`', () => {
    const html = render(React.createElement(ShipMfdView, {
      state: makeState((s) => {
        s.settings = { ...s.settings, actionsEnabled: false };
      }),
    }));
    const buttons = deckButtons(html);
    expect(buttons[0].title).toContain('電力核心 — ');
    expect(buttons[8].title).toContain('燈光 — ');
  });

  it('clickable subsystem buttons: short label, hover original, no ON/OFF', () => {
    const html = render(React.createElement(ShipMfdView, {
      state: makeState((s) => {
        s.snapshot.ship.subsystems = [
          { name: '冷卻', on: true },
          { name: '維生', on: false },
          { name: '感測器', on: true },
          { name: '護盾發射器', on: true },
          { name: '重力產生器', on: false },
          { name: '電力核心', on: true },
        ];
      }, [
        act('v_coolers_toggle'), act('v_life_support_toggle'),
        act('v_sensors_toggle'), act('v_shield_emitters_toggle'),
        act('v_gravity_toggle'),
      ]),
    }));
    const subs = [...html.matchAll(/<button[^>]*class="subsystem-btn[^>]*>(.*?)<\/button>/g)]
      .map((m) => ({
        title: /title="([^"]*)"/.exec(m[0])?.[1] ?? '',
        text: m[1].replace(/<[^>]+>/g, '').trim(),
      }));
    expect(subs.map((b) => b.text)).toEqual(['COOL', 'LIFE', 'SENS', 'EMIT', 'GRAV']);
    expect(subs.map((b) => b.title.split(' — ')[0]))
      .toEqual(['冷卻', '維生', '感測器', '護盾發射器', '重力產生器']);
    // 電力核心 deduped into deck, never duplicated in SUBSYSTEMS.
    const subsystems = html.slice(html.indexOf('SUBSYSTEMS'));
    expect(subsystems).not.toContain('電力核心');
  });
});

describe('item 8: QT DIST units', () => {
  it('formatQtDistance edge cases, never Mkm', () => {
    expect(formatQtDistance(850)).toBe('850 m');
    expect(formatQtDistance(42_500)).toBe('42.5 km');
    expect(formatQtDistance(12_600_000)).toBe('12.60 Mm');
    expect(formatQtDistance(999_000_000)).toBe('999.00 Mm');
    expect(formatQtDistance(12_345_000_000)).toBe('12.35 Gm');
    expect(formatQtDistance(null)).toBe('--');
    expect(formatQtDistance(999)).toBe('999 m');
    expect(formatQtDistance(1_000)).toBe('1.0 km');
    expect(formatQtDistance(999_999)).toBe('1000.0 km');
    expect(formatQtDistance(1_000_000)).toBe('1.00 Mm');
    expect(formatQtDistance(1_000_000_000)).toBe('1.00 Gm');
    for (const v of [0, 500, 5_000, 5_000_000, 5_000_000_000]) {
      expect(formatQtDistance(v)).not.toContain('Mkm');
    }
  });
});

describe('item 9: suit env swap', () => {
  it('.breathable-lamp before .env-arcs before AMBIENT', () => {
    const html = render(React.createElement(SuitHudView, {
      state: makeState((s) => {
        s.snapshot.environment.breathableAtmosphere = true;
        s.snapshot.environment.ambientTempC = 21;
      }),
    }));
    const cluster = html.slice(html.indexOf('env-cluster'));
    const lamp = cluster.indexOf('breathable-lamp');
    const arcs = cluster.indexOf('env-arcs');
    const ambient = cluster.indexOf('AMBIENT');
    expect(lamp).toBeGreaterThan(-1);
    expect(lamp).toBeLessThan(arcs);
    expect(arcs).toBeLessThan(ambient);
    expect(cluster).toContain('O2 OK');
  });
});

describe('item 4/7: CSS hygiene', () => {
  const css = readFileSync(
    new URL('../src/renderer/styles/wolf.css', import.meta.url), 'utf8',
  );

  it('container queries + clamp cqw/cqh typography present', () => {
    expect(css).toContain('container-type: inline-size');
    expect(css).toContain('container-type: size');
    for (const sel of [
      '.grid-item .big-num', '.grid-item .value-row b',
      '.grid-item .qt-destination', '.grid-item .qt-dest-val',
      '.grid-item .label', '.grid-item .panel h2',
      '.grid-canvas-compact .bb-btn .action-btn-label',
    ]) {
      expect(css, sel).toContain(sel);
    }
    expect(css).toMatch(/clamp\([^)]*cqw[^)]*cqh[^)]*\)/);
    // Fit-mode container size only inside the fit media query.
    // Normalize CRLF (Windows core.autocrlf checkout) before the
    // multiline assertion; the blob itself is LF.
    const normalized = css.replace(/\r\n/g, '\n');
    const fitBlock = normalized.slice(normalized.indexOf('TASK-010J2A fluid'));
    expect(fitBlock).toContain(
      '@media (min-width: 1024px) and (min-height: 700px),\n'
      + '       (min-width: 640px) and (min-height: 900px)',
    );
  });

  it('zero clip-path / external URLs; reduced motion + <640 fallback kept', () => {
    expect(css).not.toContain('clip-path');
    expect(css).not.toMatch(/url\(\s*['"]?https?:\/\//);
    expect(css).not.toContain('.grid-edit-bar');
    expect(css).not.toContain('.ship-control-strips');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    const compact = css.slice(css.lastIndexOf('@media (max-width: 639px)'));
    expect(compact).toContain('grid-template-columns: 1fr !important');
    // No mixed line endings (blob is LF; Windows autocrlf checkout
    // may present uniform CRLF, which is fine).
    expect(css.includes('\r\n') && /(^|[^\r])\n/.test(css)).toBe(false);
  });
});
