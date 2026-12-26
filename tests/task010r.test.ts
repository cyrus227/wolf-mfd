import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { readWolfCss } from './helpers/readWolfCss';
import {
  formatQtDistance as sharedDistance, formatQtEta as sharedEta,
  shouldShowOverlay,
} from '../src/shared/qtFormat';
import { stepQtFuelEstimator } from '../src/shared/qtFuelEstimate';
import {
  ForegroundWindowMonitor, parseForegroundLine,
} from '../src/main/foregroundWindow';
import { CircleDial } from '../src/renderer/mfd/components';
import {
  formatQtArrivalClock, formatQtDistance, formatQtEta,
} from '../src/renderer/mfd/ShipMfdView';
import { OverlayApp } from '../src/renderer/overlay/OverlayApp';
import {
  AppState, DEFAULT_THRESHOLDS, defaultSettings, emptySnapshot,
  mergeSettings,
} from '../src/shared/types';

// TASK-010R/S1: overlay foreground gate + QT ETA/destination, QT fuel
// marker, oxygen default 70%.

const read = (p: string) => readFileSync(
  new URL(`../${p}`, import.meta.url), 'utf8',
);
const render = (el: React.ReactElement) => renderToStaticMarkup(el);

function makeOverlayState(overrides: {
  gameForeground?: boolean;
  source?: string;
  qtState?: string;
  newAlerts?: unknown[];
} = {}): AppState {
  const snapshot = emptySnapshot(0);
  (snapshot as { source: string }).source = overrides.source ?? 'grpc';
  snapshot.ship.quantumTravel = {
    state: (overrides.qtState ?? 'traveling') as never,
    spoolPercent: 100, calibrationPercent: 100,
    destinationName: 'Test Destination',
    etaSeconds: 125, remainingDistanceM: 12_600_000,
  };
  return {
    settings: defaultSettings(),
    snapshot,
    gameForeground: overrides.gameForeground,
    newAlerts: overrides.newAlerts ?? [],
  } as unknown as AppState;
}

describe('TASK-010R overlay foreground gate', () => {
  it('parseForegroundLine', () => {
    expect(parseForegroundLine('1')).toBe(true);
    expect(parseForegroundLine('0')).toBe(false);
    expect(parseForegroundLine('')).toBeNull();
    expect(parseForegroundLine('abc')).toBeNull();
    expect(parseForegroundLine(' 1\r')).toBe(true);
    expect(parseForegroundLine('10')).toBeNull();
  });

  it('shouldShowOverlay truth table (fail closed)', () => {
    expect(shouldShowOverlay({
      isSimulator: true, hasTestAlert: false, gameForeground: false,
    })).toBe(true);
    expect(shouldShowOverlay({
      isSimulator: false, hasTestAlert: true, gameForeground: false,
    })).toBe(true);
    expect(shouldShowOverlay({
      isSimulator: false, hasTestAlert: false, gameForeground: false,
    })).toBe(false);
    expect(shouldShowOverlay({
      isSimulator: false, hasTestAlert: false, gameForeground: undefined,
    })).toBe(false);
    expect(shouldShowOverlay({
      isSimulator: false, hasTestAlert: false, gameForeground: true,
    })).toBe(true);
  });

  it('monitor fails closed off-Windows and stop() is safe', () => {
    const monitor = new ForegroundWindowMonitor(() => undefined);
    expect(monitor.isForeground()).toBe(false);
    if (process.platform !== 'win32') {
      monitor.start();
      expect(monitor.isForeground()).toBe(false);
    }
    monitor.stop();
    expect(monitor.isForeground()).toBe(false);
  });

  it('helper script + main wiring (source)', () => {
    const fg = read('src/main/foregroundWindow.ts');
    expect(fg).toContain('GetForegroundWindow');
    expect(fg).toContain('GetWindowThreadProcessId');
    expect(fg).toContain("ProcessName -ieq 'StarCitizen'");
    expect(fg).toContain('windowsHide: true');
    expect(fg).toContain('powershell.exe');
    const index = read('src/main/index.ts');
    expect(index).toContain('new ForegroundWindowMonitor');
    expect(index).toContain('gameForeground: foregroundMonitor?.isForeground()');
    expect(index).toContain('foregroundMonitor?.stop()');
  });
});

describe('TASK-010R overlay QT HUD', () => {
  it('traveling + foreground: ETA above destination, no DIST', () => {
    const html = render(React.createElement(OverlayApp, {
      initialState: makeOverlayState({ gameForeground: true }),
    }));
    expect(html).toContain('overlay-qt');
    expect(html).toContain('ETA');
    expect(html).toContain('02:05');
    expect(html).toContain('overlay-qt-dest');
    expect(html).toContain('Test Destination');
    expect(html).not.toContain('DIST');
    expect(html.indexOf('ETA'))
      .toBeLessThan(html.indexOf('Test Destination'));
  });

  it('gated off: no banner, vignette, or QT HUD visible', () => {
    for (const gameForeground of [false, undefined]) {
      const html = render(React.createElement(OverlayApp, {
        initialState: makeOverlayState({ gameForeground }),
      }));
      expect(html).toContain('overlay-root');
      expect(html).not.toContain('overlay-qt');
      expect(html).not.toContain('overlay-banner');
      expect(html).not.toContain('overlay-vignette');
      expect(html).not.toContain('overlay-touchdown');
    }
  });

  it('Simulator and test alert bypass the foreground gate', () => {
    const sim = render(React.createElement(OverlayApp, {
      initialState: makeOverlayState({
        gameForeground: false, source: 'simulator',
      }),
    }));
    expect(sim).toContain('overlay-qt');
    const test = render(React.createElement(OverlayApp, {
      initialState: makeOverlayState({
        gameForeground: false,
        newAlerts: [{ id: 'test-1', level: 'CRITICAL' }],
      }),
    }));
    expect(test).toContain('overlay-qt');
  });

  it('destination linger wiring: 5000 ms, cleared on travel/unmount', () => {
    const src = read('src/renderer/overlay/OverlayApp.tsx');
    expect(src).toContain('5000');
    expect(src).toContain('lingerDest');
    expect(src).toContain('wasTravelingRef');
    expect(src).toContain('clearTimeout(lingerTimerRef.current)');
    expect(src).toContain("a.id.startsWith('test-')");
    expect(src).toContain('testActiveUntil');
  });
});

describe('TASK-010R QT fuel estimator + dial', () => {
  const frame = (fuel: number | null, dist: number | null, extra = {}) => ({
    qtState: 'traveling', destinationName: 'Dest',
    qtFuelPercent: fuel, remainingDistanceM: dist, ...extra,
  });

  it('non-traveling or null fuel/dist -> null', () => {
    expect(stepQtFuelEstimator(null, frame(80, 100_000, { qtState: 'idle' })))
      .toBeNull();
    expect(stepQtFuelEstimator(null, frame(null, 100_000))).toBeNull();
    expect(stepQtFuelEstimator(null, frame(80, null))).toBeNull();
    expect(stepQtFuelEstimator(null, frame(0, 100_000))).toBeNull();
    expect(stepQtFuelEstimator(null, frame(80, 0))).toBeNull();
  });

  it('first frame starts fresh with no marker; burn gives estimate', () => {
    const first = stepQtFuelEstimator(null, frame(80, 100_000));
    expect(first).toEqual({
      destinationKey: 'Dest', startFuelPct: 80, startDistM: 100_000,
      estArrivalPct: null,
    });
    const next = stepQtFuelEstimator(first, frame(70, 50_000));
    expect(next?.estArrivalPct).toBe(60);
    expect(next?.startFuelPct).toBe(80);
  });

  it('over-burn clamps to 0; destination change resets', () => {
    const first = stepQtFuelEstimator(null, frame(80, 100_000));
    const over = stepQtFuelEstimator(first, frame(40, 80_000));
    expect(over?.estArrivalPct).toBe(0);
    const reset = stepQtFuelEstimator(over, frame(40, 80_000, {
      destinationName: 'Elsewhere',
    }));
    expect(reset).toEqual({
      destinationKey: 'Elsewhere', startFuelPct: 40, startDistM: 80_000,
      estArrivalPct: null,
    });
  });

  it('no observed consumption -> no invented marker', () => {
    const first = stepQtFuelEstimator(null, frame(80, 100_000));
    expect(stepQtFuelEstimator(first, frame(80, 50_000))?.estArrivalPct)
      .toBeNull();
    expect(stepQtFuelEstimator(first, frame(70, 100_000))?.estArrivalPct)
      .toBeNull();
  });

  it('CircleDial marker: burn arc + tick, meter tip preserved', () => {
    const html = render(React.createElement(CircleDial, {
      label: 'QT', value: 70, markerPercent: 60,
    }));
    expect(html).toContain('circle-dial-burn-arc');
    expect(html).toContain('circle-dial-marker');
    expect(html).toContain('circle-dial-marker-border');
    expect(html).toContain('meter-tip');
    expect(html).toContain('meter-tip-border');
  });

  it('CircleDial without marker renders as before', () => {
    for (const markerPercent of [null, undefined, 70, 90]) {
      const html = render(React.createElement(CircleDial, {
        label: 'QT', value: 70, markerPercent,
      }));
      expect(html).not.toContain('circle-dial-burn-arc');
      expect(html).not.toContain('circle-dial-marker');
      expect(html).toContain('meter-tip');
    }
    const zero = render(React.createElement(CircleDial, {
      label: 'QT', value: 70, markerPercent: 0,
    }));
    expect(zero).toContain('circle-dial-burn-arc');
    expect(zero).toContain('circle-dial-marker');
  });

  it('formatters re-exported from ShipMfdView (same functions)', () => {
    expect(formatQtEta).toBe(sharedEta);
    expect(formatQtDistance).toBe(sharedDistance);
    expect(formatQtEta(125)).toBe('02:05');
    expect(formatQtDistance(12_600_000)).toBe('12.60 Mm');
    expect(formatQtArrivalClock(null)).toBeNull();
    const ship = read('src/renderer/mfd/ShipMfdView.tsx');
    expect(ship).toContain('stepQtFuelEstimator');
    expect(ship).toContain('markerPercent={qtFuelEstRef.current?.estArrivalPct ?? null}');
  });
});

describe('TASK-010R oxygen default 70%', () => {
  it('defaults: oxygenLowPercent 70, thresholdsDefaultsVersion 2', () => {
    expect(DEFAULT_THRESHOLDS.oxygenLowPercent).toBe(70);
    expect(DEFAULT_THRESHOLDS.oxygenCriticalPercent).toBe(50);
    expect(defaultSettings().thresholdsDefaultsVersion).toBe(2);
  });

  it('v1 old default 95 migrates to 70; custom and v2 values preserved', () => {
    const migrated = mergeSettings({
      thresholdsDefaultsVersion: 1,
      thresholds: { ...DEFAULT_THRESHOLDS, oxygenLowPercent: 95 },
    });
    expect(migrated.thresholds.oxygenLowPercent).toBe(70);
    expect(migrated.thresholdsDefaultsVersion).toBe(2);

    const custom = mergeSettings({
      thresholdsDefaultsVersion: 1,
      thresholds: { ...DEFAULT_THRESHOLDS, oxygenLowPercent: 80 },
    });
    expect(custom.thresholds.oxygenLowPercent).toBe(80);

    const v2 = mergeSettings({
      thresholdsDefaultsVersion: 2,
      thresholds: { ...DEFAULT_THRESHOLDS, oxygenLowPercent: 95 },
    });
    expect(v2.thresholds.oxygenLowPercent).toBe(95);
  });
});

describe('TASK-010R CSS hygiene (CRLF-normalized)', () => {
  const raw = readWolfCss();
  const css = raw.replace(/\r\n/g, '\n');
  const block = css.slice(css.indexOf('TASK-010R'));

  it('no mixed line endings; tabs nowrap preserved', () => {
    expect(raw.includes('\r\n') && /(^|[^\r])\n/.test(raw)).toBe(false);
    expect(css).toContain('.tabs { flex-wrap: nowrap;');
  });

  it('TASK-010R block: overlay-qt top-center, clean CSS', () => {
    expect(block.length).toBeGreaterThan(0);
    expect(block).toContain('.overlay-qt');
    expect(block).toContain('.overlay-qt-item');
    expect(block).toContain('top:');
    expect(block).toContain('left: 50%');
    expect(block).toContain('translateX(-50%)');
    expect(block).toContain('pointer-events: none');
    expect(block).toContain('.circle-dial-burn-arc');
    expect(block).not.toContain('clip-path');
    expect(block).not.toMatch(/url\(\s*['"]?https?:\/\//);
    expect(block).not.toContain('@media (max-width: 639px)');
    expect(block).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).not.toContain('clip-path');
  });
});
