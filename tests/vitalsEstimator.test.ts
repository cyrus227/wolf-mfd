import { describe, expect, it } from 'vitest';
import { VitalsEstimator, estimateMinutesFromSamples } from '../src/main/engine/vitalsEstimator';

describe('vitalsEstimator', () => {
  it('線性消耗：每分鐘 -2%，剩 60% → 約 30 分鐘', () => {
    const samples = Array.from({ length: 13 }, (_, i) => ({
      t: i * 10000, // 每 10 秒
      v: 64 - i * (2 / 6), // 每分鐘 -2
    }));
    const est = estimateMinutesFromSamples(samples);
    expect(est).not.toBeNull();
    expect(est!).toBeCloseTo(30, 0);
  });

  it('無消耗（靜止）→ null', () => {
    const samples = Array.from({ length: 10 }, (_, i) => ({ t: i * 10000, v: 80 }));
    expect(estimateMinutesFromSamples(samples)).toBeNull();
  });

  it('樣本不足 → null', () => {
    expect(estimateMinutesFromSamples([{ t: 0, v: 50 }])).toBeNull();
    expect(estimateMinutesFromSamples([])).toBeNull();
  });

  it('補給回升後清空視窗，重新累積才估算', () => {
    const est = new VitalsEstimator();
    for (let i = 0; i < 20; i++) est.add('oxygen', i * 10000, 60 - i * 0.5);
    expect(est.estimateMinutes('oxygen')).not.toBeNull();
    est.add('oxygen', 200000, 95); // 補給跳升
    expect(est.estimateMinutes('oxygen')).toBeNull();
  });

  it('null 值忽略', () => {
    const est = new VitalsEstimator();
    est.add('oxygen', 0, null);
    expect(est.estimateMinutes('oxygen')).toBeNull();
  });
});
