import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  OVERLAY_QT_DEFAULTS, OVERLAY_SUPPRESSED_ALERT_KEYS,
  clampOverlayQtSettings, computeOverlayQtScale, isOverlayAlertVisible,
  pointerToOverlayQtPct,
} from '../src/shared/overlayQt';
import { shouldShowOverlay } from '../src/shared/qtFormat';
import {
  AppState, defaultSettings, emptySnapshot, mergeSettings,
} from '../src/shared/types';
import { OverlayApp } from '../src/renderer/overlay/OverlayApp';
import { SettingsView } from '../src/renderer/mfd/SettingsView';

// TASK-010S5: overlay QT customization (anchor/opacity/scale/drag,
// ETA/DEST separation, lingering fade) + PULL UP / BRAKE NOW
// suppressed on the Overlay only.

const read = (p: string) => readFileSync(
  new URL(`../${p}`, import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');
const render = (el: React.ReactElement) => renderToStaticMarkup(el);

function overlayState(mutate?: (state: AppState) => void): AppState {
  const snapshot = emptySnapshot(0);
  snapshot.source = 'grpc';
  snapshot.ship.quantumTravel = {
    state: 'traveling', spoolPercent: 100, calibrationPercent: 100,
    destinationName: 'Port Tressler', etaSeconds: 125,
    remainingDistanceM: 12_600_000,
  } as never;
  const state = {
    settings: defaultSettings(), snapshot, gameForeground: true,
    newAlerts: [],
  } as unknown as AppState;
  mutate?.(state);
  return state;
}

function settingsState(mutate?: (state: AppState) => void): AppState {
  const state = {
    settings: defaultSettings(), snapshot: emptySnapshot(0),
    updater: {
      state: 'up-to-date', currentVersion: '0.0.0', latestVersion: null,
      notes: '', dependenciesChanged: false, message: '',
      lastCheckedAt: null, backupVersion: null,
    },
    connection: {
      grpcState: 'disabled', grpcMessage: '', gameLogState: 'disabled',
      gameLogPath: '', gameLogMessage: '', customAudioDir: '', userDataDir: '',
    },
    localization: { state: 'not-found', lang: null, mappedContracts: 0, message: '' },
    shipData: {
      patch: null, fetchedAt: '', sources: [], shipCount: 0, withDecelCount: 0,
      shipNames: [], latestPatch: null, updateState: 'idle', message: '',
    },
  } as unknown as AppState;
  mutate?.(state);
  return state;
}

describe('TASK-010S5 overlayQt helpers', () => {
  it('defaults and suppressed keys', () => {
    expect(OVERLAY_QT_DEFAULTS).toEqual({
      x: 50, y: 2, etaOpacity: 0.72, scale: 1,
    });
    expect([...OVERLAY_SUPPRESSED_ALERT_KEYS].sort())
      .toEqual(['brake_now', 'pull_up']);
  });

  it('isOverlayAlertVisible: suppression + test exemption', () => {
    expect(isOverlayAlertVisible(
      { id: 'a1', level: 'CRITICAL', key: 'pull_up' },
    )).toBe(false);
    expect(isOverlayAlertVisible(
      { id: 'a2', level: 'CRITICAL', key: 'brake_now' },
    )).toBe(false);
    expect(isOverlayAlertVisible(
      { id: 'test-1', level: 'CRITICAL', key: 'pull_up' },
    )).toBe(true);
    expect(isOverlayAlertVisible(
      { id: 'a3', level: 'CRITICAL', key: 'shields_critical' },
    )).toBe(true);
    expect(isOverlayAlertVisible(
      { id: 'a4', level: 'CAUTION', key: 'shields_critical' },
    )).toBe(false);
    expect(isOverlayAlertVisible(
      { id: 'test-2', level: 'INFO', key: 'pull_up' },
    )).toBe(false);
  });

  it('clampOverlayQtSettings ranges + fallbacks + explicit 0', () => {
    expect(clampOverlayQtSettings({
      overlayQtX: -10, overlayQtY: 120,
      overlayQtEtaOpacity: 5, overlayQtScale: 0.1,
    })).toEqual({
      overlayQtX: 5, overlayQtY: 90,
      overlayQtEtaOpacity: 1, overlayQtScale: 0.5,
    });
    expect(clampOverlayQtSettings({
      overlayQtX: 200, overlayQtY: -5,
      overlayQtEtaOpacity: 0, overlayQtScale: 9,
    })).toEqual({
      overlayQtX: 95, overlayQtY: 0,
      overlayQtEtaOpacity: 0, overlayQtScale: 2,
    });
    const defaults = {
      overlayQtX: 50, overlayQtY: 2,
      overlayQtEtaOpacity: 0.72, overlayQtScale: 1,
    };
    expect(clampOverlayQtSettings(null)).toEqual(defaults);
    expect(clampOverlayQtSettings(undefined)).toEqual(defaults);
    expect(clampOverlayQtSettings({})).toEqual(defaults);
    expect(clampOverlayQtSettings({
      overlayQtX: Number.NaN, overlayQtY: Number.POSITIVE_INFINITY,
      overlayQtEtaOpacity: '0.5', overlayQtScale: null,
    })).toEqual(defaults);
  });

  it('computeOverlayQtScale resolution + user + degenerate input', () => {
    expect(computeOverlayQtScale(2160, 1.0)).toBe(2);
    expect(computeOverlayQtScale(1440, 1.0)).toBe(1.333);
    expect(computeOverlayQtScale(1080, 1.5)).toBe(1.5);
    expect(computeOverlayQtScale(0, Number.NaN)).toBe(1);
    expect(computeOverlayQtScale(1080, 1)).toBe(1);
    expect(computeOverlayQtScale(720, 1)).toBe(0.667);
    expect(computeOverlayQtScale(540, 1)).toBe(0.6); // floor
    expect(computeOverlayQtScale(4320, 1)).toBe(2.25); // ceiling
    expect(computeOverlayQtScale(2160, 2)).toBe(4);
    expect(computeOverlayQtScale(1080, 99)).toBe(2);
    expect(computeOverlayQtScale(1080, 0)).toBe(1);
    expect(computeOverlayQtScale(-1080, -1)).toBe(1);
  });

  it('pointerToOverlayQtPct anchor math, clamp, degenerate viewport', () => {
    expect(pointerToOverlayQtPct(960, 108, 1920, 1080, 0, 0))
      .toEqual({ x: 50, y: 10 });
    // Grab offset keeps the block from jumping to the cursor.
    expect(pointerToOverlayQtPct(1060, 118, 1920, 1080, 100, 10))
      .toEqual({ x: 50, y: 10 });
    expect(pointerToOverlayQtPct(-500, -500, 1920, 1080, 0, 0))
      .toEqual({ x: 5, y: 0 });
    expect(pointerToOverlayQtPct(9999, 9999, 1920, 1080, 0, 0))
      .toEqual({ x: 95, y: 90 });
    expect(pointerToOverlayQtPct(100, 100, 0, 1080, 0, 0))
      .toEqual({ x: 50, y: 2 });
    expect(pointerToOverlayQtPct(100, 100, 1920, -1, 0, 0))
      .toEqual({ x: 50, y: 2 });
    expect(pointerToOverlayQtPct(Number.NaN, 100, 1920, 1080, 0, 0))
      .toEqual({ x: 50, y: 2 });
    // 1-decimal rounding.
    expect(pointerToOverlayQtPct(1000, 100, 1920, 1080, 0, 0).x)
      .toBe(52.1);
  });

  it('shouldShowOverlay: edit mode bypasses foreground gate', () => {
    expect(shouldShowOverlay({
      isSimulator: false, hasTestAlert: false,
      gameForeground: false, overlayEditMode: true,
    })).toBe(true);
    expect(shouldShowOverlay({
      isSimulator: false, hasTestAlert: false,
      gameForeground: undefined, overlayEditMode: true,
    })).toBe(true);
    expect(shouldShowOverlay({
      isSimulator: false, hasTestAlert: false,
      gameForeground: false, overlayEditMode: false,
    })).toBe(false);
  });
});

describe('TASK-010S5 settings persistence', () => {
  it('defaults in defaultSettings', () => {
    const s = defaultSettings();
    expect(s.overlayQtX).toBe(50);
    expect(s.overlayQtY).toBe(2);
    expect(s.overlayQtEtaOpacity).toBe(0.72);
    expect(s.overlayQtScale).toBe(1);
  });

  it('mergeSettings clamps, keeps explicit 0, defaults when absent', () => {
    const clamped = mergeSettings({
      overlayQtX: -10, overlayQtY: 120,
      overlayQtEtaOpacity: 0, overlayQtScale: 0.1,
    });
    expect(clamped.overlayQtX).toBe(5);
    expect(clamped.overlayQtY).toBe(90);
    expect(clamped.overlayQtEtaOpacity).toBe(0);
    expect(clamped.overlayQtScale).toBe(0.5);
    const absent = mergeSettings({ overlayEnabled: true });
    expect(absent.overlayQtX).toBe(50);
    expect(absent.overlayQtEtaOpacity).toBe(0.72);
    const roundTrip = mergeSettings({
      ...defaultSettings(), overlayQtEtaOpacity: 0, overlayQtX: 33.3,
    });
    expect(roundTrip.overlayQtEtaOpacity).toBe(0);
    expect(roundTrip.overlayQtX).toBe(33.3);
    // Session-only edit mode is never a settings field.
    expect('overlayEditMode' in roundTrip).toBe(false);
  });
});

describe('TASK-010S5 OverlayApp', () => {
  it('traveling: eta slot + boxed ETA + borderless dest, vars set', () => {
    const html = render(React.createElement(OverlayApp, {
      initialState: overlayState((s) => {
        s.settings = {
          ...s.settings, overlayQtX: 30, overlayQtY: 10,
          overlayQtEtaOpacity: 0.5, overlayQtScale: 1.5,
        };
      }),
    }));
    expect(html).toContain('overlay-qt-eta-slot');
    expect(html).toContain('overlay-qt-item overlay-qt-eta');
    expect(html).toContain('02:05');
    expect(html).toContain('overlay-qt-dest');
    expect(html).toContain('Port Tressler');
    expect(html).not.toContain('overlay-qt-dest-lingering');
    expect(html).not.toContain('overlay-qt-editing');
    expect(html).toContain('left:30%');
    expect(html).toContain('top:10%');
    expect(html).toContain('--overlay-qt-eta-opacity:0.5');
    expect(html).toContain('--overlay-qt-scale:1.5');
    expect(html.indexOf('overlay-qt-eta-slot'))
      .toBeLessThan(html.indexOf('Port Tressler'));
  });

  it('edit mode: preview bypasses gate, sample ETA + Crusader + done', () => {
    const html = render(React.createElement(OverlayApp, {
      initialState: overlayState((s) => {
        s.gameForeground = false;
        s.overlayEditMode = true;
        s.snapshot.ship.quantumTravel = null;
      }),
    }));
    expect(html).toContain('overlay-qt overlay-qt-editing');
    expect(html).toContain('01:23');
    expect(html).toContain('Crusader');
    expect(html).toContain('overlay-qt-done');
    expect(html).toContain('完成');
    expect(html).not.toContain('overlay-qt-dest-lingering');
  });

  it('edit mode while traveling shows live ETA/destination', () => {
    const html = render(React.createElement(OverlayApp, {
      initialState: overlayState((s) => { s.overlayEditMode = true; }),
    }));
    expect(html).toContain('02:05');
    expect(html).toContain('Port Tressler');
    expect(html).not.toContain('Crusader');
  });

  it('alert suppression + drag + linger wiring (source)', () => {
    const src = read('src/renderer/overlay/OverlayApp.tsx');
    expect(src).toContain('isOverlayAlertVisible(a)');
    expect(src).toContain('overlay-qt-eta-slot');
    expect(src).toContain('overlay-qt-dest-lingering');
    expect(src).toContain('lingerDest !== null');
    expect(src).toContain('setPointerCapture');
    expect(src).toContain('pointerToOverlayQtPct');
    expect(src).toContain('onPointerCancel');
    expect(src).toContain('overlayQtX: next.x, overlayQtY: next.y');
    expect(src).toContain('setOverlayEditMode(false)');
    expect(src).toContain("window.addEventListener('resize'");
    expect(src).toContain("window.removeEventListener('resize'");
    expect(src).toContain('computeOverlayQtScale');
  });

  it('main/preload wiring: session-only edit mode (source)', () => {
    const index = read('src/main/index.ts');
    expect(index).toContain('let overlayEditMode = false;');
    expect(index).toContain('overlayEditMode,');
    expect(index).toContain('windows?.setOverlayEditMode(false)');
    const windows = read('src/main/windows.ts');
    expect(windows).toContain('overlay.setIgnoreMouseEvents(false)');
    expect(windows).toContain(
      'overlay.setIgnoreMouseEvents(true, { forward: true })',
    );
    expect(windows).toContain('focusable: false');
    const ipc = read('src/main/ipcHandlers.ts');
    expect(ipc).toContain("'overlay:setEditMode'");
    expect(ipc).toContain('if (!next.overlayEnabled) setOverlayEditMode(false);');
    const preload = read('src/preload/index.ts');
    expect(preload).toContain(
      'setOverlayEditMode(enabled: boolean): Promise<boolean>',
    );
    expect(preload).toContain("'overlay:setEditMode'");
  });
});

describe('TASK-010S5 SettingsView QT controls', () => {
  const renderSettings = (state: AppState) => render(
    React.createElement(SettingsView, {
      state, update: () => undefined, tourPanel: 'window',
    }),
  );

  it('6 panels preserved; QT controls in window panel', () => {
    const html = renderSettings(settingsState());
    expect(html.match(/class="panel"/g)).toHaveLength(6);
    expect(html).toContain('QT 疊加層自訂');
    expect(html).toContain('調整 QT 位置（主螢幕拖曳）');
    expect(html).toContain('重設 QT 預設值');
    expect(html).toContain('ETA 底框透明度');
    expect(html).toContain('QT 大小縮放');
    expect(html).toContain('水平位置 X');
    expect(html).toContain('垂直位置 Y');
    expect(html).toContain('72%');
    expect(html).toContain('100%');
    expect(html).toContain('50%');
    expect(html).toContain('2%');
    // Slider ranges: opacity 0-100, scale 50-200, X 5-95, Y 0-90.
    expect(html).toContain('min="0" max="100"');
    expect(html).toContain('min="50" max="200"');
    expect(html).toContain('min="5" max="95"');
    expect(html).toContain('min="0" max="90"');
  });

  it('edit toggle reflects state and disables with overlay off', () => {
    const editing = renderSettings(settingsState((s) => {
      s.overlayEditMode = true;
    }));
    expect(editing).toContain('完成 QT 位置調整');
    const off = renderSettings(settingsState((s) => {
      s.settings = { ...s.settings, overlayEnabled: false };
    }));
    const toggle = off.match(
      /<button[^>]*>調整 QT 位置（主螢幕拖曳）<\/button>/,
    );
    expect(toggle).not.toBeNull();
    expect(toggle![0]).toContain('disabled');
  });
});

describe('TASK-010S5 CSS contracts', () => {
  const css = read('src/renderer/styles/wolf.css');

  it('box on ETA only; dest borderless outlined; slot fixed height', () => {
    const qt = css.match(/\.overlay-qt \{[^}]*\}/)![0];
    expect(qt).toContain('background: none');
    expect(qt).toContain('border: none');
    expect(qt).toContain(
      'transform: translateX(-50%) scale(var(--overlay-qt-scale, 1))',
    );
    expect(qt).toContain('transform-origin: top center');
    expect(qt).toContain('flex-direction: column; align-items: center');
    const eta = css.match(/\.overlay-qt-eta \{[^}]*\}/)![0];
    expect(eta).toContain(
      'background: rgba(5, 9, 15, var(--overlay-qt-eta-opacity, 0.72))',
    );
    const slot = css.match(/\.overlay-qt-eta-slot \{[^}]*\}/)![0];
    expect(slot).toMatch(/min-height: \d+px/);
    const dest = css.match(/\.overlay-qt-dest \{[^}]*\}/)![0];
    expect(dest).toContain('font-size: 34px');
    expect(dest).toContain('background: none');
    expect(dest).toContain('border: none');
    expect(dest).toContain('-webkit-text-stroke');
    expect(dest).toContain('paint-order: stroke fill');
    expect(dest).toContain('text-shadow:');
    const item = css.match(/\.overlay-qt-item \{[^}]*\}/)![0];
    expect(item).toContain('font-size: 17px');
  });

  it('lingering 5s fade, edit frame, reduced motion, clean tail', () => {
    expect(css).toContain('@keyframes overlayQtDestFade');
    expect(css).toContain(
      'animation: overlayQtDestFade 5s linear forwards',
    );
    expect(css).toContain('.overlay-qt-editing');
    expect(css).toContain('pointer-events: auto; cursor: grab');
    expect(css).toContain('.overlay-qt-dragging { cursor: grabbing; }');
    const s5 = css.slice(css.indexOf('TASK-010S5'));
    expect(s5).toContain('@media (prefers-reduced-motion: reduce)');
    expect(s5).not.toContain('@media (max-width: 639px)');
    expect(s5).not.toContain('clip-path');
    const tail = css.slice(css.lastIndexOf('@media (max-width: 639px)'));
    expect(tail).not.toContain('@media (max-width: 639px)\n  .overlay-qt');
  });
});
