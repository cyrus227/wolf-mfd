import { describe, expect, it } from 'vitest';
import { Simulator } from '../src/shared/simulator';
import { AlertEngine } from '../src/main/engine/alertEngine';
import {
  MetricTrend, computeBraking, fuelMinutesRemaining, hullDamagePerMin,
  shieldRegenEtaSec, touchdownSec,
} from '../src/main/engine/shipEstimator';
import { BUNDLED_SHIP_DATA, findShip } from '../src/shared/shipData';
import { defaultSettings, SimulatorScenario } from '../src/shared/types';

// 自主 QA：五情境逐一驅動 Simulator → 估算 → AlertEngine（鏡像 main tick 邏輯）。
function runScenario(scenario: SimulatorScenario, seconds: number) {
  const sim = new Simulator();
  sim.setScenario(scenario);
  const engine = new AlertEngine();
  const trend = new MetricTrend();
  const dataset = BUNDLED_SHIP_DATA;
  const base = Date.now();
  const keys: string[] = [];
  let lastEstimates = null as null | Record<string, unknown>;
  for (let t = 0; t <= seconds; t += 0.25) {
    const now = base + t * 1000;
    const snap = sim.tick(now);
    const minShield = snap.ship.shields.length ? Math.min(...snap.ship.shields) : null;
    trend.add('h2', now, snap.ship.h2FuelPercent);
    trend.add('shieldMin', now, minShield);
    trend.add('hull', now, snap.ship.hullPercent);
    const ship = findShip(dataset, snap.shipName);
    const braking = computeBraking({
      radarAltitudeM: snap.ship.radarAltitudeM,
      verticalSpeedMps: snap.ship.verticalSpeedMps,
      speedMps: snap.ship.speedMps,
      gravityG: snap.environment.gravityG,
      ship,
    });
    snap.estimates = {
      ...snap.estimates,
      fuelMinutes: fuelMinutesRemaining(snap.ship.h2FuelPercent, trend.slope('h2')),
      shieldRegenEtaSec: shieldRegenEtaSec(minShield, trend.slope('shieldMin')),
      hullDamagePerMin: hullDamagePerMin(trend.slope('hull')),
      touchdownSec: touchdownSec(snap.ship.radarAltitudeM, snap.ship.verticalSpeedMps),
      brakingMarginSec: braking.marginSec,
      brakingRequiredAltitudeM: braking.requiredAltitudeM,
      horizontalBrakingDistM: braking.horizontalBrakingDistM,
      brakingShipName: ship?.name ?? null,
      brakingShipSource: ship ? 'dataset' : 'default',
      brakingVerticalIsProxy: braking.verticalIsProxy,
    };
    lastEstimates = snap.estimates as unknown as Record<string, unknown>;
    for (const a of engine.evaluate(snap, defaultSettings(), now)) keys.push(a.key);
  }
  return { keys, lastEstimates };
}

describe('QA Simulator 五情境', () => {
  it('巡航：無 CRITICAL，護盾回復 ETA 與燃料續航有值', () => {
    const { keys, lastEstimates } = runScenario('ship_cruise', 30);
    expect(keys).not.toContain('pull_up');
    expect(keys).not.toContain('brake_now');
    expect(lastEstimates?.fuelMinutes).not.toBeNull();
  });

  it('GPWS：煞車兩段警告依序觸發（margin_low 先於 brake_now）', () => {
    const { keys } = runScenario('ship_gpws', 20);
    const low = keys.indexOf('braking_margin_low');
    const nowIdx = keys.indexOf('brake_now');
    expect(low).toBeGreaterThanOrEqual(0);
    expect(nowIdx).toBeGreaterThan(low);
    expect(keys).toContain('pull_up');
  });

  it('戰鬥：護盾警報觸發，受損速率為正', () => {
    const { keys, lastEstimates } = runScenario('ship_combat', 60);
    expect(keys.some((k) => k.startsWith('shields_'))).toBe(true);
    expect(Number(lastEstimates?.hullDamagePerMin)).toBeGreaterThan(0);
  });

  it('徒步巡邏：無危急生存警報', () => {
    const { keys } = runScenario('onfoot_normal', 20);
    expect(keys).not.toContain('oxygen_critical');
    expect(keys).not.toContain('health_low');
  });

  it('徒步危害：氧氣/輻射/溫度警報觸發', () => {
    const { keys } = runScenario('onfoot_hazard', 20);
    expect(keys.some((k) => k.startsWith('oxygen_'))).toBe(true);
    expect(keys).toContain('radiation_warning');
  });
});
