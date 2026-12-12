import { describe, expect, it } from 'vitest';
import { AlertEngine } from '../src/main/engine/alertEngine';
import { defaultSettings, emptySnapshot, TelemetrySnapshot } from '../src/shared/types';

function shipSnap(mutate: (s: TelemetrySnapshot) => void, now: number): TelemetrySnapshot {
  const s = emptySnapshot(now);
  s.source = 'simulator';
  s.connected = true;
  s.inShip = true;
  s.shipName = 'Cutlass Black';
  s.ship.shields = [100, 100, 100, 100];
  s.ship.hullPercent = 100;
  s.character.oxygenPercent = 90;
  mutate(s);
  return s;
}

describe('alertEngine', () => {
  it('GPWS：低雷達高度 + 高下墜率 → PULL UP（CRITICAL，立即觸發）', () => {
    const engine = new AlertEngine();
    const alerts = engine.evaluate(
      shipSnap((s) => { s.ship.radarAltitudeM = 80; s.ship.verticalSpeedMps = -30; }, 1000),
      defaultSettings(), 1000,
    );
    expect(alerts.some((a) => a.key === 'pull_up' && a.level === 'CRITICAL')).toBe(true);
  });

  it('GPWS cooldown：8 秒內不重複 PULL UP', () => {
    const engine = new AlertEngine();
    const mk = (now: number) => shipSnap((s) => { s.ship.radarAltitudeM = 80; s.ship.verticalSpeedMps = -30; }, now);
    expect(engine.evaluate(mk(1000), defaultSettings(), 1000).length).toBeGreaterThan(0);
    expect(engine.evaluate(mk(3000), defaultSettings(), 3000)
      .some((a) => a.key === 'pull_up')).toBe(false);
    expect(engine.evaluate(mk(10000), defaultSettings(), 10000)
      .some((a) => a.key === 'pull_up')).toBe(true);
  });

  it('低護盾 debounce：持續 1 秒後才觸發 shields_low', () => {
    const engine = new AlertEngine();
    const mk = (now: number) => shipSnap((s) => { s.ship.shields = [20, 90, 90, 90]; }, now);
    expect(engine.evaluate(mk(0), defaultSettings(), 0)
      .some((a) => a.key === 'shields_low')).toBe(false);
    expect(engine.evaluate(mk(1500), defaultSettings(), 1500)
      .some((a) => a.key === 'shields_low' && a.level === 'CAUTION')).toBe(true);
  });

  it('護盾危急升級為 CRITICAL 且不與 shields_low 同時觸發', () => {
    const engine = new AlertEngine();
    const mk = (now: number) => shipSnap((s) => { s.ship.shields = [5, 90, 90, 90]; }, now);
    engine.evaluate(mk(0), defaultSettings(), 0);
    const alerts = engine.evaluate(mk(2000), defaultSettings(), 2000);
    expect(alerts.some((a) => a.key === 'shields_critical' && a.level === 'CRITICAL')).toBe(true);
    expect(alerts.some((a) => a.key === 'shields_low')).toBe(false);
  });

  it('氧氣門檻 95/50：94% CAUTION、49% CRITICAL、96% 無警告', () => {
    const run = (pct: number) => {
      const engine = new AlertEngine();
      const mk = (now: number) => {
        const s = emptySnapshot(now);
        s.inShip = false;
        s.character.oxygenPercent = pct;
        return s;
      };
      engine.evaluate(mk(0), defaultSettings(), 0);
      return engine.evaluate(mk(3000), defaultSettings(), 3000);
    };
    expect(run(94).some((a) => a.key === 'oxygen_low' && a.level === 'CAUTION')).toBe(true);
    expect(run(49).some((a) => a.key === 'oxygen_critical' && a.level === 'CRITICAL')).toBe(true);
    expect(run(49).some((a) => a.key === 'oxygen_low')).toBe(false);
    expect(run(96).some((a) => a.key.startsWith('oxygen_'))).toBe(false);
  });

  it('低氧氣：<50% CRITICAL', () => {
    const engine = new AlertEngine();
    const mk = (now: number) => {
      const s = emptySnapshot(now);
      s.inShip = false;
      s.character.oxygenPercent = 8;
      return s;
    };
    engine.evaluate(mk(0), defaultSettings(), 0);
    const alerts = engine.evaluate(mk(2000), defaultSettings(), 2000);
    expect(alerts.some((a) => a.key === 'oxygen_critical')).toBe(true);
  });

  it('戰鬥專注：過濾水分 CAUTION 與起落架 INFO，保留 PULL UP', () => {
    const engine = new AlertEngine();
    const settings = { ...defaultSettings(), combatFocus: true };
    const mk = (now: number, gear: boolean, gpws: boolean) => shipSnap((s) => {
      s.ship.radarAltitudeM = gpws ? 60 : 900;
      s.ship.verticalSpeedMps = gpws ? -35 : 0;
      s.ship.gearDown = gear;
      s.character.hydrationPercent = 10;
    }, now);
    engine.evaluate(mk(0, false, false), settings, 0);
    const alerts = engine.evaluate(mk(5000, true, true), settings, 5000);
    expect(alerts.some((a) => a.key === 'pull_up')).toBe(true);
    expect(alerts.some((a) => a.key === 'hydration_low')).toBe(false);
    expect(alerts.some((a) => a.key === 'landing_gear_deployed')).toBe(false);
  });

  it('座艙狀態變化 callout：起落架放下 INFO（首次觀測不播）', () => {
    const engine = new AlertEngine();
    const first = engine.evaluate(shipSnap((s) => { s.ship.gearDown = false; }, 0), defaultSettings(), 0);
    expect(first.some((a) => a.key === 'landing_gear_retracted')).toBe(false);
    const second = engine.evaluate(shipSnap((s) => { s.ship.gearDown = true; }, 1000), defaultSettings(), 1000);
    expect(second.some((a) => a.key === 'landing_gear_deployed' && a.level === 'INFO')).toBe(true);
  });

  it('per-ship profile 覆寫門檻，無專屬設定時回退全域', () => {
    const settings = defaultSettings();
    settings.shipProfiles = { 'Cutlass Black': { shieldLowPercent: 50 } };
    const engine = new AlertEngine();
    const mk = (now: number) => shipSnap((s) => { s.ship.shields = [40, 90, 90, 90]; }, now);
    engine.evaluate(mk(0), settings, 0);
    const alerts = engine.evaluate(mk(2000), settings, 2000);
    // 全域門檻 25% 不會觸發；per-ship 50% 會
    expect(alerts.some((a) => a.key === 'shields_low')).toBe(true);
  });

  it('缺欄位不觸發警報（不假裝資料）', () => {
    const engine = new AlertEngine();
    const s = emptySnapshot(5000);
    expect(engine.evaluate(s, defaultSettings(), 5000)).toEqual([]);
  });
});

describe('煞車餘裕警報（v0.1.17）', () => {
  const mk = (margin: number, now: number) => shipSnap((s) => {
    s.ship.radarAltitudeM = 600;
    s.ship.verticalSpeedMps = -34;
    s.ship.speedMps = 200;
    s.estimates.brakingMarginSec = margin;
  }, now);

  it('餘裕 ≤15s CAUTION braking_margin_low', () => {
    const engine = new AlertEngine();
    const alerts = engine.evaluate(mk(12, 1000), defaultSettings(), 1000);
    expect(alerts.some((a) => a.key === 'braking_margin_low' && a.level === 'CAUTION')).toBe(true);
    expect(alerts.some((a) => a.key === 'brake_now')).toBe(false);
  });

  it('餘裕 ≤5s CRITICAL brake_now', () => {
    const engine = new AlertEngine();
    const alerts = engine.evaluate(mk(3, 1000), defaultSettings(), 1000);
    expect(alerts.some((a) => a.key === 'brake_now' && a.level === 'CRITICAL')).toBe(true);
  });

  it('餘裕充足或未下降不觸發', () => {
    const engine = new AlertEngine();
    expect(engine.evaluate(mk(30, 1000), defaultSettings(), 1000)
      .some((a) => a.key === 'braking_margin_low' || a.key === 'brake_now')).toBe(false);
    const level = shipSnap((s) => {
      s.ship.radarAltitudeM = 600; s.ship.verticalSpeedMps = 0;
      s.estimates.brakingMarginSec = 3;
    }, 2000);
    expect(engine.evaluate(level, defaultSettings(), 2000)
      .some((a) => a.key === 'brake_now')).toBe(false);
  });
});

describe('煞車警告降落剖面門檻（v0.1.24 實機誤報修復）', () => {
  const landing = (ra: number, vs: number, margin: number, now: number) => shipSnap((s) => {
    s.ship.radarAltitudeM = ra;
    s.ship.verticalSpeedMps = vs;
    s.ship.gearDown = true;
    s.ship.speedMps = 20;
    s.estimates.brakingMarginSec = margin;
  }, now);
  const brakingKeys = (alerts: { key: string }[]) =>
    alerts.some((a) => a.key === 'braking_margin_low' || a.key === 'brake_now');

  it('正常降落 ra100 vs-6 gear down speed20 不警告（即使 margin 小）', () => {
    const engine = new AlertEngine();
    expect(brakingKeys(engine.evaluate(landing(100, -6, 3, 1000), defaultSettings(), 1000))).toBe(false);
  });

  it('最終進場 ra20 vs-8 不警告', () => {
    const engine = new AlertEngine();
    expect(brakingKeys(engine.evaluate(landing(20, -8, 3, 1000), defaultSettings(), 1000))).toBe(false);
  });

  it('俯衝 ra800 vs-60 兩段警告（margin 12 → CAUTION，margin 3 → CRITICAL）', () => {
    const dive = (margin: number, now: number) => shipSnap((s) => {
      s.ship.radarAltitudeM = 800;
      s.ship.verticalSpeedMps = -60;
      s.ship.gearDown = false;
      s.ship.speedMps = 200;
      s.estimates.brakingMarginSec = margin;
    }, now);
    const e1 = new AlertEngine();
    expect(e1.evaluate(dive(12, 1000), defaultSettings(), 1000)
      .some((a) => a.key === 'braking_margin_low' && a.level === 'CAUTION')).toBe(true);
    const e2 = new AlertEngine();
    expect(e2.evaluate(dive(3, 1000), defaultSettings(), 1000)
      .some((a) => a.key === 'brake_now' && a.level === 'CRITICAL')).toBe(true);
  });
});

describe('shields_restored / fuel_endurance_low（v0.1.19）', () => {
  it('護盾曾低於警戒後回復至近滿持續 2 秒 → shields_restored 只播一次', () => {
    const engine = new AlertEngine();
    const low = (now: number) => shipSnap((s) => { s.ship.shields = [20, 90, 90, 90]; }, now);
    const full = (now: number) => shipSnap((s) => { s.ship.shields = [100, 100, 100, 100]; }, now);
    engine.evaluate(low(0), defaultSettings(), 0);
    expect(engine.evaluate(full(1000), defaultSettings(), 1000)
      .some((a) => a.key === 'shields_restored')).toBe(false); // 未滿 2 秒 debounce
    expect(engine.evaluate(full(3500), defaultSettings(), 3500)
      .some((a) => a.key === 'shields_restored' && a.level === 'INFO')).toBe(true);
    expect(engine.evaluate(full(10000), defaultSettings(), 10000)
      .some((a) => a.key === 'shields_restored')).toBe(false); // 不重複
  });

  it('從未低於警戒（開機滿盾）不播 shields_restored', () => {
    const engine = new AlertEngine();
    const full = (now: number) => shipSnap((s) => { s.ship.shields = [100, 100, 100, 100]; }, now);
    engine.evaluate(full(0), defaultSettings(), 0);
    expect(engine.evaluate(full(5000), defaultSettings(), 5000)
      .some((a) => a.key === 'shields_restored')).toBe(false);
  });

  it('回復未達近滿（<95%）不播；再次跌破後回復可再播', () => {
    const engine = new AlertEngine();
    const at = (v: number, now: number) => shipSnap((s) => { s.ship.shields = [v, 100, 100, 100]; }, now);
    engine.evaluate(at(20, 0), defaultSettings(), 0);
    engine.evaluate(at(90, 1000), defaultSettings(), 1000);
    expect(engine.evaluate(at(90, 5000), defaultSettings(), 5000)
      .some((a) => a.key === 'shields_restored')).toBe(false);
    engine.evaluate(at(96, 6000), defaultSettings(), 6000);
    expect(engine.evaluate(at(96, 9000), defaultSettings(), 9000)
      .some((a) => a.key === 'shields_restored')).toBe(true);
  });

  it('燃料續航跨入低門檻持續 3 秒 → fuel_endurance_low 只播一次，遲滯重新武裝', () => {
    const engine = new AlertEngine();
    const at = (min: number, now: number) => shipSnap((s) => { s.estimates.fuelMinutes = min; }, now);
    engine.evaluate(at(30, 0), defaultSettings(), 0); // 武裝
    engine.evaluate(at(14, 1000), defaultSettings(), 1000); // 跨入門檻 15
    expect(engine.evaluate(at(14, 3000), defaultSettings(), 3000)
      .some((a) => a.key === 'fuel_endurance_low')).toBe(false); // 未滿 3 秒確認
    expect(engine.evaluate(at(13, 4500), defaultSettings(), 4500)
      .some((a) => a.key === 'fuel_endurance_low' && a.level === 'CAUTION')).toBe(true);
    expect(engine.evaluate(at(12, 10000), defaultSettings(), 10000)
      .some((a) => a.key === 'fuel_endurance_low')).toBe(false); // 不重複
    engine.evaluate(at(18, 11000), defaultSettings(), 11000); // 未達門檻+5，不重新武裝
    engine.evaluate(at(14, 12000), defaultSettings(), 12000);
    expect(engine.evaluate(at(14, 16000), defaultSettings(), 16000)
      .some((a) => a.key === 'fuel_endurance_low')).toBe(false);
    engine.evaluate(at(25, 17000), defaultSettings(), 17000); // 重新武裝
    engine.evaluate(at(14, 18000), defaultSettings(), 18000);
    expect(engine.evaluate(at(14, 22000), defaultSettings(), 22000)
      .some((a) => a.key === 'fuel_endurance_low')).toBe(true);
  });

  it('首次觀測已低於門檻不播 fuel_endurance_low（無跨越事件）', () => {
    const engine = new AlertEngine();
    const at = (min: number, now: number) => shipSnap((s) => { s.estimates.fuelMinutes = min; }, now);
    engine.evaluate(at(10, 0), defaultSettings(), 0);
    expect(engine.evaluate(at(9, 5000), defaultSettings(), 5000)
      .some((a) => a.key === 'fuel_endurance_low')).toBe(false);
  });
});

describe('降落意圖抑制（v0.1.25 實機）', () => {
  const mk = (gear: boolean, ra: number, vs: number, margin: number, now: number) => shipSnap((s) => {
    s.ship.gearDown = gear; s.ship.radarAltitudeM = ra; s.ship.verticalSpeedMps = vs;
    s.ship.speedMps = 20; s.estimates.brakingMarginSec = margin;
  }, now);
  it('gear down ra50 vs-15 margin0 不警告 braking/sink', () => {
    const a = new AlertEngine().evaluate(mk(true, 50, -15, 0, 1000), defaultSettings(), 1000);
    expect(a.some((x) => ['braking_margin_low', 'brake_now', 'sink_rate'].includes(x.key))).toBe(false);
  });
  it('gear up 俯衝仍兩段', () => {
    const dive = (margin: number) => shipSnap((s) => {
      s.ship.gearDown = false; s.ship.radarAltitudeM = 800; s.ship.verticalSpeedMps = -60;
      s.ship.speedMps = 200; s.estimates.brakingMarginSec = margin;
    }, 1000);
    expect(new AlertEngine().evaluate(dive(12), defaultSettings(), 1000)
      .some((x) => x.key === 'braking_margin_low')).toBe(true);
    expect(new AlertEngine().evaluate(dive(3), defaultSettings(), 1000)
      .some((x) => x.key === 'brake_now')).toBe(true);
  });
  it('gear down vs-30 ra100 pull_up 觸發', () => {
    const a = new AlertEngine().evaluate(mk(true, 100, -30, 0, 1000), defaultSettings(), 1000);
    expect(a.some((x) => x.key === 'pull_up' && x.level === 'CRITICAL')).toBe(true);
  });
});

describe('低速低空進場不警告（v0.1.26 實機）', () => {
  const mk = (ra: number, spd: number, vs: number, margin: number) => shipSnap((s) => {
    s.ship.gearDown = false; s.ship.radarAltitudeM = ra; s.ship.speedMps = spd;
    s.ship.verticalSpeedMps = vs; s.estimates.brakingMarginSec = margin;
  }, 1000);
  const keys = (a: { key: string }[]) => a.some((x) => ['braking_margin_low', 'brake_now', 'sink_rate'].includes(x.key));
  it('ra3 spd0 vs-8 margin0 gear up 不警告', () => {
    expect(keys(new AlertEngine().evaluate(mk(3, 0, -8, 0), defaultSettings(), 1000))).toBe(false);
  });
  it('ra100 spd20 vs-12 不警告', () => {
    expect(keys(new AlertEngine().evaluate(mk(100, 20, -12, 0), defaultSettings(), 1000))).toBe(false);
  });
  it('俯衝 ra800 spd200 vs-60 兩段警告', () => {
    expect(new AlertEngine().evaluate(mk(800, 200, -60, 12), defaultSettings(), 1000)
      .some((x) => x.key === 'braking_margin_low')).toBe(true);
    expect(new AlertEngine().evaluate(mk(800, 200, -60, 3), defaultSettings(), 1000)
      .some((x) => x.key === 'brake_now')).toBe(true);
  });
});

describe('4.10.3 無資料不語音（v0.1.26）', () => {
  it('gRPC live QT 燃料恆 0 不觸發 quantum_fuel_low', () => {
    const engine = new AlertEngine();
    const mk = (now: number) => shipSnap((s) => { s.source = 'grpc'; s.ship.qtFuelPercent = 0; }, now);
    engine.evaluate(mk(0), defaultSettings(), 0);
    expect(engine.evaluate(mk(5000), defaultSettings(), 5000)
      .some((a) => a.key === 'quantum_fuel_low')).toBe(false);
  });
  it('gRPC live 護盾/船體未知不觸發 shields/hull 警告', () => {
    const engine = new AlertEngine();
    const mk = (now: number) => shipSnap((s) => {
      s.source = 'grpc'; s.ship.shields = []; s.ship.hullPercent = null;
      s.ship.vtol = null; s.ship.masterMode = null; s.ship.quantumReady = null;
    }, now);
    engine.evaluate(mk(0), defaultSettings(), 0);
    const a = engine.evaluate(mk(5000), defaultSettings(), 5000);
    expect(a.some((x) => ['shields_low', 'shields_critical', 'shields_restored', 'hull_critical',
      'vtol_engaged', 'vtol_disengaged', 'mode_nav', 'mode_scm', 'quantum_ready'].includes(x.key))).toBe(false);
  });
  it('Simulator QT 燃料真 0 照常警告', () => {
    const engine = new AlertEngine();
    const mk = (now: number) => shipSnap((s) => { s.ship.qtFuelPercent = 0; }, now);
    engine.evaluate(mk(0), defaultSettings(), 0);
    expect(engine.evaluate(mk(5000), defaultSettings(), 5000)
      .some((a) => a.key === 'quantum_fuel_low')).toBe(true);
  });
});
