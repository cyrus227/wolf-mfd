import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  AppState, TriggerableActionInfo, defaultSettings, emptySnapshot,
} from '../src/shared/types';
import { App } from '../src/renderer/mfd/App';
import { ShipMfdView } from '../src/renderer/mfd/ShipMfdView';
import { OverlayApp } from '../src/renderer/overlay/OverlayApp';

// TASK-010S1: overlay QT destination, topbar flush-right/focus/dot,
// cockpit Master/Operator swap, unsupported hatch.

const read = (p: string) => readFileSync(
  new URL(`../${p}`, import.meta.url), 'utf8',
);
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
  snapshot.shipName = 'Cutlass Black';
  snapshot.ship.masterMode = 'SCM';
  snapshot.ship.masterModeSpooled = true;
  snapshot.ship.shields = [100, 100, 100, 100];
  snapshot.ship.shieldLevelPercent = 100;
  snapshot.ship.hullPercent = 100;
  snapshot.character.oxygenPercent = 90;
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
  (state as { newAlerts: unknown[] }).newAlerts = [];
  mutate?.(state);
  return state;
}

function overlayState(destinationName: string | null): AppState {
  return makeState((state) => {
    state.gameForeground = true;
    state.snapshot.ship.quantumTravel = {
      state: 'traveling', spoolPercent: 100, calibrationPercent: 100,
      destinationName, etaSeconds: 125, remainingDistanceM: 12_600_000,
    };
  });
}

describe('TASK-010S1 overlay QT destination', () => {
  it('ETA above destination name, no DIST/DEST label, 2x class', () => {
    const html = render(React.createElement(OverlayApp, {
      initialState: overlayState('Port Tressler'),
    }));
    expect(html).toContain('overlay-qt');
    expect(html).toContain('ETA');
    expect(html).toContain('02:05');
    expect(html).toContain('overlay-qt-dest');
    expect(html).toContain('Port Tressler');
    expect(html).not.toContain('DIST');
    expect(html).not.toContain('DEST');
    expect(html.indexOf('ETA')).toBeLessThan(html.indexOf('Port Tressler'));
    const css = read('src/renderer/styles/wolf.css').replace(/\r\n/g, '\n');
    expect(css).toContain('flex-direction: column; align-items: center');
    const dest = css.match(/\.overlay-qt-dest \{[^}]*font-size: (\d+)px/);
    const eta = css.match(/\.overlay-qt-item \{[^}]*font-size: (\d+)px/);
    expect(Number(dest![1])).toBe(2 * Number(eta![1]));
  });

  it('null/empty destination: no dest element, no DIST, ETA only', () => {
    for (const name of [null, '', '   ']) {
      const html = render(React.createElement(OverlayApp, {
        initialState: overlayState(name),
      }));
      expect(html).toContain('ETA');
      expect(html).not.toContain('overlay-qt-dest');
      expect(html).not.toContain('DIST');
    }
  });

  it('linger wiring: destination held 5000 ms after travel ends', () => {
    const src = read('src/renderer/overlay/OverlayApp.tsx');
    expect(src).toContain('lingerDest');
    expect(src).toContain('lastDestRef');
    expect(src).toContain('5000');
    expect(src).toContain('setLingerDest(null)');
    expect(src).not.toContain('DIST');
    expect(src).not.toContain('lingerDistM');
  });
});

describe('TASK-010S1 topbar', () => {
  it('row 2 not indented by 126px; clearance only on row-1 cluster', () => {
    const css = read('src/renderer/styles/wolf.css').replace(/\r\n/g, '\n');
    const block = css.slice(css.indexOf('TASK-010S1'));
    expect(block).toContain('.mfd-root .topbar { padding-right: 11px; }');
    expect(block).toContain('.topbar-right-cluster { margin-right: 118px; }');
    expect(block).not.toContain('padding-right: 126px');
    // S1 override comes after the legacy 126px rule.
    expect(css.lastIndexOf('padding-right: 11px'))
      .toBeGreaterThan(css.indexOf('padding-right: 126px'));
  });

  it('win-btn blurs on click; focus ring only for keyboard', () => {
    const app = read('src/renderer/mfd/App.tsx');
    expect(app.match(/e\.currentTarget\.blur\(\)/g)).toHaveLength(3);
    const css = read('src/renderer/styles/wolf.css').replace(/\r\n/g, '\n');
    expect(css).toContain('.win-btn:focus:not(:focus-visible)');
    expect(css).toContain('button:focus-visible');
  });

  it('server dot before shard chip in DOM; focus-mute gap <= 6px', () => {
    const html = render(React.createElement(App));
    expect(html.indexOf('server-status-dot'))
      .toBeLessThan(html.indexOf('shard-chip'));
    const css = read('src/renderer/styles/wolf.css').replace(/\r\n/g, '\n');
    const gap = css.match(/\.topbar-focus-mute \{\s*display: inline-flex; align-items: center; gap: (\d+)px;/);
    expect(Number(gap![1])).toBeLessThanOrEqual(6);
    expect(css).toContain('.topbar .server-status-dot');
    expect(css).toContain('-webkit-app-region: no-drag;');
  });
});

describe('TASK-010S1 cockpit swap', () => {
  it('header clickable SCM; deck tile short Operator M.MIN', () => {
    const html = render(React.createElement(ShipMfdView, {
      state: makeState((state) => {
        state.snapshot.character.operatorMode = 'mining';
      }, [act('v_master_mode_cycle_long'), act('v_operator_mode_cycle')]),
    }));
    const header = html.slice(
      html.indexOf('cockpit-header'), html.indexOf('power-core-deck'),
    );
    expect(header).toContain('cockpit-mode-btn');
    expect(header).toContain('>SCM<');
    expect(header).not.toContain('Mining');
    const deck = html.slice(html.indexOf('power-core-deck'));
    expect(deck).toContain('>M.MIN<');
    expect('M.MIN'.length).toBeLessThanOrEqual(5);
    const src = read('src/renderer/mfd/ShipMfdView.tsx');
    expect(src).toContain("gridId: 'master-mode', slotId: 'operatorMode'");
    expect(src).toContain("slotById.get('masterMode')");
  });

  it('header shows NAV in navigation mode', () => {
    const html = render(React.createElement(ShipMfdView, {
      state: makeState((state) => {
        state.snapshot.ship.masterMode = 'NAVIGATION';
      }, [act('v_master_mode_cycle')]),
    }));
    const header = html.slice(
      html.indexOf('cockpit-header'), html.indexOf('power-core-deck'),
    );
    expect(header).toContain('>NAV<');
  });
});

describe('TASK-010S1 unsupported hatch', () => {
  it('VTOL/XFORM/LAMP hatch+disabled despite generic actions', () => {
    const html = render(React.createElement(ShipMfdView, {
      state: makeState((state) => {
        state.snapshot.ship.vtol = null;
        state.snapshot.ship.vtolState = null;
        state.snapshot.ship.transformation = null;
        state.snapshot.ship.ifcs.lightAmplification = null;
      }, [
        act('v_vtol_toggle'),
        act('v_toggle_configuration'),
        act('v_light_amplification_toggle'),
        act('v_toggle_landing_system'),
      ]),
    }));
    const buttons = html.match(/<button[^>]*>[\s\S]*?<\/button>/g) ?? [];
    for (const label of ['VTOL', 'XFORM', 'LAMP']) {
      const btn = buttons.find((b) => b.includes(`>${label}<`));
      expect(btn, label).toBeDefined();
      expect(btn).toContain('btn-unsupported');
      expect(btn).toContain('disabled');
    }
  });

  it('supported VTOL (telemetry present) is not hatched', () => {
    const html = render(React.createElement(ShipMfdView, {
      state: makeState((state) => {
        state.snapshot.ship.vtol = false;
        state.snapshot.ship.transformation = 'retracted';
        state.snapshot.ship.ifcs.lightAmplification = false;
      }, [
        act('v_vtol_toggle'),
        act('v_toggle_configuration'),
        act('v_light_amplification_toggle'),
      ]),
    }));
    const buttons = html.match(/<button[^>]*>[\s\S]*?<\/button>/g) ?? [];
    const vtol = buttons.find((b) => b.includes('>VTOL<'));
    expect(vtol).toBeDefined();
    expect(vtol).not.toContain('btn-unsupported');
  });

  it('CSS hatch overrides generic bb-btn disabled dimming', () => {
    const css = read('src/renderer/styles/wolf.css').replace(/\r\n/g, '\n');
    const block = css.slice(css.indexOf('TASK-010S1'));
    expect(block).toContain('button.bb-btn.btn-unsupported:disabled');
    expect(block).toContain('repeating-linear-gradient(');
    expect(block).toContain('-45deg');
    expect(block).toContain('cursor: not-allowed');
    expect(block.indexOf('button.bb-btn.btn-unsupported:disabled'))
      .toBeGreaterThan(-1);
    // Higher specificity than button.bb-btn:disabled (0,2,1 > 0,1,1)
    // and later in the file than both generic disabled rules.
    expect(css.lastIndexOf('button.bb-btn.btn-unsupported:disabled'))
      .toBeGreaterThan(css.lastIndexOf('button.bb-btn:disabled'));
    expect(block).not.toContain('clip-path');
    expect(block).not.toMatch(/url\(\s*['"]?https?:\/\//);
    expect(block).not.toContain('@media (max-width: 639px)');
    expect(css).toContain('.tabs { flex-wrap: nowrap;');
  });
});
