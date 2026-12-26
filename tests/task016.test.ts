import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { beatsPerSecond, shouldRunEcgSweep } from '../src/shared/ecg';
import { SuitHudView } from '../src/renderer/mfd/SuitHudView';
import {
  AppState, defaultSettings, emptySnapshot,
} from '../src/shared/types';

// TASK-016 ecg-flatline-sweep: the Suit HUD ECG keeps sweeping a
// moving flatline while visible with no valid BPM, and pauses the
// RAF loop only while the document is hidden.

const read = (p: string) => readFileSync(
  new URL(`../${p}`, import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');

function makeState(heartRateBpm: number | null): AppState {
  const snapshot = emptySnapshot(0);
  snapshot.character = { ...snapshot.character, heartRateBpm };
  return {
    settings: defaultSettings(),
    snapshot,
    connection: {
      grpcState: 'disabled', grpcMessage: '', gameLogState: 'disabled',
      gameLogPath: '', gameLogMessage: '', customAudioDir: '',
      userDataDir: '',
    },
    localization: {
      state: 'not-found', lang: null, mappedContracts: 0, message: '',
    },
    shipData: {
      patch: null, fetchedAt: '', sources: [], shipCount: 0,
      withDecelCount: 0, shipNames: [], latestPatch: null,
      updateState: 'idle', message: '',
    },
    actionsState: {
      available: true, actions: [], discoveredAt: null, error: null,
      lastResult: null,
    },
  } as unknown as AppState;
}

describe('TASK-016 shouldRunEcgSweep', () => {
  it('runs while visible regardless of bpm, pauses while hidden', () => {
    for (const bpm of [null, 0, 72, 180]) {
      // The predicate takes visibility only; bpm never gates it.
      expect(shouldRunEcgSweep(false)).toBe(true);
      expect(beatsPerSecond(bpm)).toBe(bpm === null || bpm === 0 ? 0 : bpm / 60);
    }
    expect(shouldRunEcgSweep(true)).toBe(false);
  });
});

describe('TASK-016 beatsPerSecond flatline inputs', () => {
  it('null/0/out-of-range -> 0, valid bpm -> bpm/60', () => {
    expect(beatsPerSecond(null)).toBe(0);
    expect(beatsPerSecond(undefined)).toBe(0);
    expect(beatsPerSecond(0)).toBe(0);
    expect(beatsPerSecond(19)).toBe(0);
    expect(beatsPerSecond(241)).toBe(0);
    expect(beatsPerSecond(72)).toBe(1.2);
    expect(beatsPerSecond(180)).toBe(3);
  });
});

describe('TASK-016 EcgCanvas visibility-only pause contract', () => {
  const src = read('src/renderer/mfd/SuitHudView.tsx');

  it('gates RAF on shouldRunEcgSweep in draw() and syncLoop()', () => {
    const gates = src.match(/shouldRunEcgSweep\(document\.hidden\)/g) ?? [];
    expect(gates.length).toBeGreaterThanOrEqual(2);
    expect(src).toContain('if (!shouldRunEcgSweep(document.hidden))');
    expect(src).toContain('raf = requestAnimationFrame((t) => draw(t))');
  });

  it('does not freeze or cancel RAF on bpm null/0, no static frame', () => {
    expect(src).not.toContain('staticFrame');
    expect(src).not.toContain('bpmActive');
    expect(src).not.toContain(
      'bpmRef.current === null || bpmRef.current <= 0',
    );
    expect(src).not.toContain('bufMin.fill(0)');
    expect(src).not.toContain('bufMax.fill(0)');
  });

  it('flatline columns write 0, sweep/decay/gap/dot preserved', () => {
    expect(src).toContain('bufMin[col] = 0;');
    expect(src).toContain('bufMax[col] = 0;');
    expect(src).toContain('lastDotVal = 0;');
    expect(src).toContain('const WINDOW_SEC = 4;');
    expect(src).toContain('const gapPx = Math.max(8, Math.round(w * 0.11));');
    expect(src).toContain('Math.pow(1 - age, 1.8)');
    expect(src).toContain('const dotY = mid - lastDotVal * amp;');
  });

  it('registers and cleans up visibilitychange, cancels RAF', () => {
    expect(src).toContain(
      "document.addEventListener('visibilitychange', syncLoop)",
    );
    expect(src).toContain(
      "document.removeEventListener('visibilitychange', syncLoop)",
    );
    expect(src).toContain('cancelAnimationFrame(raf)');
    // Resume resets the clock so hidden time is not one large dt.
    expect(src).toContain('last = performance.now();');
  });

  it('theme colors still read via getComputedStyle tokens', () => {
    expect(src).toContain('getComputedStyle(canvas)');
    for (const token of [
      '--ecg-grid', '--ecg-nominal', '--warn', '--crit', '--ecg-dot',
    ]) {
      expect(src).toContain(`'${token}'`);
    }
  });
});

describe('TASK-016 SuitHudView SSR heart rate rendering', () => {
  it('heartRateBpm null renders canvas and -- bpm', () => {
    const html = renderToStaticMarkup(
      React.createElement(SuitHudView, { state: makeState(null) }),
    );
    expect(html).toContain('class="heart-wave"');
    expect(html).toContain('-- <small>bpm</small>');
  });

  it('positive heartRateBpm renders canvas and the bpm value', () => {
    const html = renderToStaticMarkup(
      React.createElement(SuitHudView, { state: makeState(72) }),
    );
    expect(html).toContain('class="heart-wave"');
    expect(html).toContain('72 <small>bpm</small>');
  });
});
