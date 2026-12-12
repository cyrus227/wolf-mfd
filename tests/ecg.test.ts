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
