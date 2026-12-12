import { describe, expect, it } from 'vitest';
import {
  MetricTrend, computeBraking, fuelMinutesRemaining, hullDamagePerMin,
  shieldRegenEtaSec, slopePerMin, touchdownSec,
} from '../src/main/engine/shipEstimator';
import { ShipDataEntry } from '../src/shared/shipData';

const ship = (retro: number | null, vertical: number | null = null): ShipDataEntry => ({
  name: 'Test Ship', slug: 'test', scIdentifier: null, massKg: 100000,
  mainAccelMps2: 50, retroAccelMps2: retro, verticalAccelMps2: vertical, scmSpeedMps: 200,
});

describe('slopePerMin / MetricTrend', () => {
  it('線性下降斜率', () => {
    const samples = [0, 30, 60].map((sec) => ({ t: sec * 1000, v: 80 - sec * 0.1 }));
    expect(slopePerMin(samples)).toBeCloseTo(-6, 5);
  });
  it('樣本不足回傳 null', () => {
    expect(slopePerMin([{ t: 0, v: 1 }, { t: 10000, v: 2 }])).toBeNull();
  });
  it('大幅跳變清空視窗', () => {
    const trend = new MetricTrend();
    trend.add('h2', 0, 50); trend.add('h2', 30000, 49); trend.add('h2', 60000, 48);
    expect(trend.slope('h2')).not.toBeNull();
    trend.add('h2', 61000, 95); // 補給跳升
    expect(trend.slope('h2')).toBeNull();
  });
});

describe('估算器', () => {
  it('燃料續航', () => {
    expect(fuelMinutesRemaining(60, -0.5)).toBe(120);
    expect(fuelMinutesRemaining(60, 0)).toBeNull();
    expect(fuelMinutesRemaining(null, -0.5)).toBeNull();
  });
  it('護盾回復 ETA', () => {
    expect(shieldRegenEtaSec(80, 10)).toBe(120);
    expect(shieldRegenEtaSec(100, null)).toBe(0);
    expect(shieldRegenEtaSec(80, -5)).toBeNull();
  });
  it('受損速率與觸地倒數', () => {
    expect(hullDamagePerMin(-2.5)).toBe(2.5);
    expect(hullDamagePerMin(1)).toBe(0);
    expect(hullDamagePerMin(-0.04)).toBe(0); // 微小正值不亮警告色
    expect(touchdownSec(340, -34)).toBe(10);
    expect(touchdownSec(340, 5)).toBeNull();
  });
});

describe('煞車模型', () => {
  it('retro proxy：70% 安全係數、不扣重力', () => {
    const b = computeBraking({
      radarAltitudeM: 600, verticalSpeedMps: -34, speedMps: 265, gravityG: 0.98, ship: ship(12.06),
    });
    // net = 0.7*12.06 = 8.442；required = 34^2/(2*8.442) ≈ 68.5m
    expect(b.requiredAltitudeM).toBeCloseTo(68.5, 0);
    expect(b.marginSec).toBeCloseTo((600 - 68.5) / 34, 0);
    expect(b.verticalIsProxy).toBe(true);
    expect(b.horizontalBrakingDistM).toBeCloseTo(265 ** 2 / (2 * 0.7 * 12.06), 0);
  });
  it('有垂直資料時扣環境重力', () => {
    const b = computeBraking({
      radarAltitudeM: 500, verticalSpeedMps: -20, speedMps: 100, gravityG: 1, ship: ship(20, 40),
    });
    const net = 0.7 * 40 - 9.80665;
    expect(b.requiredAltitudeM).toBeCloseTo(400 / (2 * net), 5);
    expect(b.verticalIsProxy).toBe(false);
  });
  it('已越過臨界點 margin 為負', () => {
    const b = computeBraking({
      radarAltitudeM: 30, verticalSpeedMps: -34, speedMps: 200, gravityG: 1, ship: ship(12.06),
    });
    expect(b.marginSec).not.toBeNull();
    expect(b.marginSec!).toBeLessThan(0);
  });
  it('船型未知用保守預設並標示', () => {
    const b = computeBraking({
      radarAltitudeM: 300, verticalSpeedMps: -20, speedMps: 150, gravityG: 1, ship: null,
    });
    expect(b.usedDefaultDecel).toBe(true);
    expect(b.retroDecelMps2).toBe(10);
  });
  it('未下降 margin 為 null', () => {
    const b = computeBraking({
      radarAltitudeM: 300, verticalSpeedMps: 5, speedMps: 150, gravityG: 1, ship: ship(20),
    });
    expect(b.marginSec).toBeNull();
  });
});
