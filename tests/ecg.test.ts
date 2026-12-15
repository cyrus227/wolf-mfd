import { describe, expect, it } from 'vitest';
import { beatsPerSecond, ecgValue } from '../src/shared/ecg';

describe('ecg waveform', () => {
  it('R peak near phase 0.275 is the maximum', () => {
    let maxPhase = 0; let maxVal = -Infinity;
    for (let i = 0; i < 1000; i++) {
      const v = ecgValue(i / 1000);
      if (v > maxVal) { maxVal = v; maxPhase = i / 1000; }
    }
    expect(maxVal).toBeGreaterThan(0.9);
    expect(Math.abs(maxPhase - 0.275)).toBeLessThan(0.01);
  });
  it('has P and T waves, baseline near zero elsewhere', () => {
    expect(ecgValue(0.14)).toBeGreaterThan(0.08);
    expect(ecgValue(0.46)).toBeGreaterThan(0.15);
    expect(Math.abs(ecgValue(0.8))).toBeLessThan(0.01);
    expect(ecgValue(0.298)).toBeLessThan(-0.1); // S dip
  });
  it('bpm sync: 60bpm = 1 beat/sec, invalid = flatline', () => {
    expect(beatsPerSecond(60)).toBe(1);
    expect(beatsPerSecond(120)).toBe(2);
    expect(beatsPerSecond(null)).toBe(0);
    expect(beatsPerSecond(0)).toBe(0);
    expect(beatsPerSecond(999)).toBe(0);
  });
});

import { ecgBpmColor, ecgPeakColumns } from '../src/shared/ecg';

describe('hospital ECG peak preservation (TASK-008A)', () => {
  it('180 BPM R-wave peak stays >= 0.95 at 400px width', () => {
    const cols = ecgPeakColumns(180, 37.31, 400, 4);
    const peak = Math.max(...cols.map((c) => c.max));
    expect(peak).toBeGreaterThanOrEqual(0.95);
  });
  it('220 BPM narrow canvas still preserves peak', () => {
    const cols = ecgPeakColumns(220, 11.77, 240, 4);
    expect(Math.max(...cols.map((c) => c.max))).toBeGreaterThanOrEqual(0.95);
  });
  it('invalid bpm is flatline', () => {
    expect(ecgPeakColumns(null, 0, 10).every((c) => c.min === 0 && c.max === 0)).toBe(true);
  });
  it('bpm colors', () => {
    expect(ecgBpmColor(null)).toBe('#38e8ff');
    expect(ecgBpmColor(89)).toBe('#38e8ff');
    expect(ecgBpmColor(90)).toBe('#ffb020');
    expect(ecgBpmColor(159)).toBe('#ffb020');
    expect(ecgBpmColor(160)).toBe('#ff4242');
  });
});
