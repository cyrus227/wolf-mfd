import { describe, expect, it } from 'vitest';
import { AlertEngine } from '../src/main/engine/alertEngine';
import {
  DEFAULT_OFF_CUES, VOICE_CUES, defaultSettings, emptySnapshot, TelemetrySnapshot,
} from '../src/shared/types';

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

  it('GPWS cooldown：30 秒內不重複 PULL UP / SINK RATE', () => {
    const engine = new AlertEngine();
    const mk = (now: number) => shipSnap((s) => { s.ship.radarAltitudeM = 80; s.ship.verticalSpeedMps = -30; }, now);
    expect(engine.evaluate(mk(1000), defaultSettings(), 1000).some((a) => a.key === 'pull_up')).toBe(true);
    expect(engine.evaluate(mk(29000), defaultSettings(), 29000)
      .some((a) => a.key === 'pull_up')).toBe(false);
    expect(engine.evaluate(mk(31000), defaultSettings(), 31000)
      .some((a) => a.key === 'pull_up')).toBe(true);

    const sinkEngine = new AlertEngine();
    const mkSink = (now: number) => shipSnap((s) => {
      s.ship.radarAltitudeM = 80; s.ship.verticalSpeedMps = -15; s.ship.speedMps = 80;
    }, now);
    expect(sinkEngine.evaluate(mkSink(1000), defaultSettings(), 1000).some((a) => a.key === 'sink_rate')).toBe(false);
    expect(sinkEngine.evaluate(mkSink(1600), defaultSettings(), 1600).some((a) => a.key === 'sink_rate')).toBe(true);
    expect(sinkEngine.evaluate(mkSink(31000), defaultSettings(), 31000).some((a) => a.key === 'sink_rate')).toBe(false);
    expect(sinkEngine.evaluate(mkSink(31600), defaultSettings(), 31600).some((a) => a.key === 'sink_rate')).toBe(true);
  });

  it('低護盾 debounce：持續 1 秒後才觸發 shields_low', () => {
    const engine = new AlertEngine();
    const mk = (now: number) => shipSnap((s) => { s.ship.shields = [20]; }, now); // 1-face overall
    expect(engine.evaluate(mk(0), defaultSettings(), 0)
      .some((a) => a.key === 'shields_low')).toBe(false);
    expect(engine.evaluate(mk(1500), defaultSettings(), 1500)
      .some((a) => a.key === 'shields_low' && a.level === 'CAUTION')).toBe(true);
  });

  it('護盾危急升級為 CRITICAL 且不與 shields_low 同時觸發', () => {
    const engine = new AlertEngine();
    const mk = (now: number) => shipSnap((s) => { s.ship.shields = [5]; }, now); // 1-face overall
    engine.evaluate(mk(0), defaultSettings(), 0);
    const alerts = engine.evaluate(mk(2000), defaultSettings(), 2000);
    expect(alerts.some((a) => a.key === 'shields_critical' && a.level === 'CRITICAL')).toBe(true);
    expect(alerts.some((a) => a.key === 'shields_low')).toBe(false);
  });

  it('氧氣門檻 70/50：69% CAUTION、49% CRITICAL、70%/94% 無警告', () => {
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
    expect(run(69).some((a) => a.key === 'oxygen_low' && a.level === 'CAUTION')).toBe(true);
    expect(run(49).some((a) => a.key === 'oxygen_critical' && a.level === 'CRITICAL')).toBe(true);
    expect(run(49).some((a) => a.key === 'oxygen_low')).toBe(false);
    expect(run(70).some((a) => a.key.startsWith('oxygen_'))).toBe(false);
    expect(run(94).some((a) => a.key.startsWith('oxygen_'))).toBe(false);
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
    const mk = (now: number) => shipSnap((s) => { s.ship.shields = [40]; }, now); // 1-face overall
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

describe('shields_restored（v0.1.19）', () => {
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
  it('gear down vs-30 ra100 spd>=50 pull_up 觸發（spd<50 依 GPWS 速度下限抑制）', () => {
    const fast = shipSnap((s) => {
      s.ship.gearDown = true; s.ship.radarAltitudeM = 100; s.ship.verticalSpeedMps = -30;
      s.ship.speedMps = 80; s.estimates.brakingMarginSec = 0;
    }, 1000);
    const a = new AlertEngine().evaluate(fast, defaultSettings(), 1000);
    expect(a.some((x) => x.key === 'pull_up' && x.level === 'CRITICAL')).toBe(true);
    const slow = new AlertEngine().evaluate(mk(true, 100, -30, 0, 1000), defaultSettings(), 1000);
    expect(slow.some((x) => x.key === 'pull_up')).toBe(false);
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
  it('Simulator QT 燃料由正值跌至 0 警告一次；開機即 0 依 Zero-Mute 靜音', () => {
    const engine = new AlertEngine();
    const mk = (qt: number, now: number) => shipSnap((s) => { s.ship.qtFuelPercent = qt; }, now);
    engine.evaluate(mk(50, 0), defaultSettings(), 0); // 見正值
    engine.evaluate(mk(0, 1000), defaultSettings(), 1000);
    expect(engine.evaluate(mk(0, 5000), defaultSettings(), 5000)
      .some((a) => a.key === 'quantum_fuel_low')).toBe(true);
    const startup = new AlertEngine();
    startup.evaluate(mk(0, 0), defaultSettings(), 0);
    expect(startup.evaluate(mk(0, 5000), defaultSettings(), 5000)
      .some((a) => a.key === 'quantum_fuel_low')).toBe(false);
  });
});

describe('4.10.3 新增警報（TASK-006）', () => {
  const onFoot = (now: number) => {
    const s = emptySnapshot(now);
    s.source = 'grpc'; s.connected = true; s.inShip = false;
    s.character.oxygenPercent = 90;
    return s;
  };
  const keys = (alerts: { key: string }[]) => alerts.map((a) => a.key);

  it('4 個新 cue 預設開；doors_open 與 deploy_landing_gear 預設關（TASK-010H2/010P）', () => {
    const s = defaultSettings();
    for (const key of [
      'ship_boarding_status', 'countermeasures_low',
      'proximity_warning', 'intoxication_warning',
    ] as const) {
      expect(DEFAULT_OFF_CUES.has(key)).toBe(false);
      expect(s.cueEnabled[key]).toBe(true);
      expect(VOICE_CUES.some((c) => c.key === key)).toBe(true);
    }
    expect(DEFAULT_OFF_CUES.has('doors_open')).toBe(true);
    expect(s.cueEnabled.doors_open).toBe(false);
    expect(VOICE_CUES.some((c) => c.key === 'doors_open')).toBe(true);
    expect(DEFAULT_OFF_CUES.has('deploy_landing_gear')).toBe(true);
    expect(s.cueEnabled.deploy_landing_gear).toBe(false);
    expect(VOICE_CUES.some((c) => c.key === 'deploy_landing_gear')).toBe(true);
  });

  it('ship_boarding_status：false->true 後等 H2 填入才回報（無固定延遲）', () => {
    const engine = new AlertEngine();
    const ship = (now: number, h2: number | null) => shipSnap((x) => {
      x.ship.h2FuelPercent = h2; x.ship.qtFuelPercent = 40; x.ship.hullPercent = 82;
    }, now);
    engine.evaluate(onFoot(0), defaultSettings(), 0);
    // H2 尚未填入：不回報（即使等很久）
    expect(keys(engine.evaluate(ship(1000, null), defaultSettings(), 1000)))
      .not.toContain('ship_boarding_status');
    expect(keys(engine.evaluate(ship(10000, null), defaultSettings(), 10000)))
      .not.toContain('ship_boarding_status');
    // H2 填入的同一幀立即回報
    const alerts = engine.evaluate(ship(10500, 76), defaultSettings(), 10500);
    const boarding = alerts.find((a) => a.key === 'ship_boarding_status');
    expect(boarding?.level).toBe('INFO');
    expect(boarding?.voiceClips).toEqual([
      'hydrogen', 'num_70', 'num_6', 'percent',
      'quantum', 'num_40', 'percent',
      'hull', 'damaged', 'num_80', 'num_2', 'percent',
    ]);
    expect(boarding?.speechEnOverride).toBe(
      'Welcome aboard. Hydrogen fuel at 76 percent. Quantum fuel at 40 percent. '
      + 'Warning. Hull damaged, at 82 percent.');
    expect(keys(engine.evaluate(ship(12000, 76), defaultSettings(), 12000)))
      .not.toContain('ship_boarding_status');
  });

  it('ship_boarding_status：等待中離船取消，下次登船才回報', () => {
    const engine = new AlertEngine();
    const ship = (now: number, h2: number | null) => shipSnap((x) => {
      x.ship.h2FuelPercent = h2;
    }, now);
    engine.evaluate(onFoot(0), defaultSettings(), 0);
    engine.evaluate(ship(1000, null), defaultSettings(), 1000); // 等待中
    engine.evaluate(onFoot(2000), defaultSettings(), 2000); // 離船取消
    // 再次登船且 H2 已填入 → 回報（新的 false->true 邊緣）
    const alerts = engine.evaluate(ship(3000, 60), defaultSettings(), 3000);
    expect(keys(alerts)).toContain('ship_boarding_status');
    // 取消後若未再經 false->true（持續在船上）不補播
    const e2 = new AlertEngine();
    e2.evaluate(onFoot(0), defaultSettings(), 0);
    e2.evaluate(ship(1000, null), defaultSettings(), 1000);
    e2.evaluate(onFoot(2000), defaultSettings(), 2000);
    e2.evaluate(ship(3000, null), defaultSettings(), 3000); // 新邊緣、等待
    e2.evaluate(onFoot(4000), defaultSettings(), 4000); // 再取消
    expect(keys(e2.evaluate(onFoot(5000), defaultSettings(), 5000)))
      .not.toContain('ship_boarding_status');
  });

  it('ship_boarding_status：null->true（開機/重連）與 true->false 不觸發', () => {
    const engine = new AlertEngine();
    const ship = (now: number) => shipSnap((x) => { x.ship.h2FuelPercent = 76; }, now);
    engine.evaluate(ship(0), defaultSettings(), 0);
    expect(keys(engine.evaluate(ship(5000), defaultSettings(), 5000)))
      .not.toContain('ship_boarding_status');
    expect(keys(engine.evaluate(onFoot(6000), defaultSettings(), 6000)))
      .not.toContain('ship_boarding_status');
  });

  it('ship_boarding_status：船體 >=99 不報、null 欄位跳過、全 null 靜默、15 秒 cooldown', () => {
    const engine = new AlertEngine();
    const ship = (now: number, h2: number | null, hull: number) => shipSnap((x) => {
      x.ship.h2FuelPercent = h2; x.ship.qtFuelPercent = null; x.ship.hullPercent = hull;
    }, now);
    engine.evaluate(onFoot(0), defaultSettings(), 0);
    const first = engine.evaluate(ship(1000, 50, 100), defaultSettings(), 1000)
      .find((a) => a.key === 'ship_boarding_status');
    expect(first?.voiceClips).toEqual(['hydrogen', 'num_50', 'percent']);
    // 15 秒內重新登船不重播
    engine.evaluate(onFoot(4000), defaultSettings(), 4000);
    expect(keys(engine.evaluate(ship(5000, 50, 100), defaultSettings(), 5000)))
      .not.toContain('ship_boarding_status');
    // cooldown 後、H2 null 持續等待不播（全 null 靜默）
    engine.evaluate(onFoot(20000), defaultSettings(), 20000);
    engine.evaluate(ship(21000, null, 100), defaultSettings(), 21000);
    expect(keys(engine.evaluate(ship(24000, null, 100), defaultSettings(), 24000)))
      .not.toContain('ship_boarding_status');
  });

  it('deploy_landing_gear：低空低速未放輪 debounce 後警告；gunner/crew 不警告', () => {
    const mk = (now: number, role: string | null) => shipSnap((x) => {
      x.ship.gearDown = false; x.ship.radarAltitudeM = 30;
      x.ship.speedMps = 20; x.ship.verticalSpeedMps = -2;
      x.character.crewRole = role;
    }, now);
    const engine = new AlertEngine();
    expect(keys(engine.evaluate(mk(0, 'pilot'), defaultSettings(), 0)))
      .not.toContain('deploy_landing_gear');
    const alerts = engine.evaluate(mk(2000, 'pilot'), defaultSettings(), 2000);
    expect(alerts.find((a) => a.key === 'deploy_landing_gear')?.level).toBe('CAUTION');
    for (const role of ['gunner', 'crew']) {
      const e2 = new AlertEngine();
      e2.evaluate(mk(0, role), defaultSettings(), 0);
      expect(keys(e2.evaluate(mk(3000, role), defaultSettings(), 3000)))
        .not.toContain('deploy_landing_gear');
    }
    // 高速平飛不警告（speed>=60 且未下降）
    const e3 = new AlertEngine();
    const fast = (now: number) => shipSnap((x) => {
      x.ship.gearDown = false; x.ship.radarAltitudeM = 30;
      x.ship.speedMps = 120; x.ship.verticalSpeedMps = 0;
    }, now);
    e3.evaluate(fast(0), defaultSettings(), 0);
    expect(keys(e3.evaluate(fast(3000), defaultSettings(), 3000)))
      .not.toContain('deploy_landing_gear');
  });

  it('deploy_landing_gear：收輪後 2 分鐘抑制，之後恢復', () => {
    const engine = new AlertEngine();
    const mk = (now: number, gear: boolean) => shipSnap((x) => {
      x.ship.gearDown = gear; x.ship.radarAltitudeM = 30;
      x.ship.speedMps = 20; x.ship.verticalSpeedMps = -2;
    }, now);
    engine.evaluate(mk(0, true), defaultSettings(), 0);
    engine.evaluate(mk(1000, false), defaultSettings(), 1000); // 收輪
    expect(keys(engine.evaluate(mk(90000, false), defaultSettings(), 90000)))
      .not.toContain('deploy_landing_gear');
    engine.evaluate(mk(121500, false), defaultSettings(), 121500);
    expect(keys(engine.evaluate(mk(123500, false), defaultSettings(), 123500)))
      .toContain('deploy_landing_gear');
  });

  it('countermeasures_low：曾高於門檻後耗低才警告；離船重置；戰鬥專注保留', () => {
    const mk = (now: number, decoy: number, noise: number) => shipSnap((x) => {
      x.ship.countermeasures = { decoy, noise };
    }, now);
    // 開機已低不警告
    const e1 = new AlertEngine();
    e1.evaluate(mk(0, 2, 0), defaultSettings(), 0);
    expect(keys(e1.evaluate(mk(2000, 2, 0), defaultSettings(), 2000)))
      .not.toContain('countermeasures_low');
    // 12 -> 3 警告，戰鬥專注仍保留
    const e2 = new AlertEngine();
    const combat = { ...defaultSettings(), combatFocus: true };
    e2.evaluate(mk(0, 12, 6), combat, 0);
    e2.evaluate(mk(1000, 3, 6), combat, 1000);
    expect(keys(e2.evaluate(mk(2000, 3, 6), combat, 2000)))
      .toContain('countermeasures_low');
    // 離船重置 saw：重新登船時已低不警告
    e2.evaluate(onFoot(40000), defaultSettings(), 40000);
    e2.evaluate(mk(41000, 3, 6), defaultSettings(), 41000);
    expect(keys(e2.evaluate(mk(43000, 3, 6), defaultSettings(), 43000)))
      .not.toContain('countermeasures_low');
    // noise 6 -> 1 警告
    const e3 = new AlertEngine();
    e3.evaluate(mk(0, 12, 6), defaultSettings(), 0);
    e3.evaluate(mk(1000, 12, 1), defaultSettings(), 1000);
    expect(keys(e3.evaluate(mk(2000, 12, 1), defaultSettings(), 2000)))
      .toContain('countermeasures_low');
  });

  it('doors_open：移動中開門警告；已落地/gunner/靜止低空不警告', () => {
    const mk = (now: number, over: (x: TelemetrySnapshot) => void) => shipSnap((x) => {
      x.ship.doorsOpen = true; x.ship.isLanded = false;
      x.ship.speedMps = 40; x.ship.radarAltitudeM = 100;
      over(x);
    }, now);
    const run = (over: (x: TelemetrySnapshot) => void) => {
      const e = new AlertEngine();
      e.evaluate(mk(0, over), defaultSettings(), 0);
      return keys(e.evaluate(mk(3000, over), defaultSettings(), 3000));
    };
    expect(run(() => {})).toContain('doors_open');
    expect(run((x) => { x.ship.isLanded = true; })).not.toContain('doors_open');
    expect(run((x) => { x.character.crewRole = 'gunner'; })).not.toContain('doors_open');
    expect(run((x) => { x.ship.speedMps = 0; x.ship.radarAltitudeM = 5; }))
      .not.toContain('doors_open');
  });

  it('proximity_warning：prox major 才警告，戰鬥專注保留', () => {
    const mk = (now: number, prox: 'major_on' | 'major_flashing' | 'minor_on') =>
      shipSnap((x) => { x.ship.annunciators.prox = prox; }, now);
    const combat = { ...defaultSettings(), combatFocus: true };
    const e1 = new AlertEngine();
    e1.evaluate(mk(0, 'major_on'), combat, 0);
    expect(keys(e1.evaluate(mk(500, 'major_on'), combat, 500)))
      .toContain('proximity_warning');
    const e2 = new AlertEngine();
    e2.evaluate(mk(0, 'minor_on'), defaultSettings(), 0);
    expect(keys(e2.evaluate(mk(2000, 'minor_on'), defaultSettings(), 2000)))
      .not.toContain('proximity_warning');
    // 碰撞警告標題；放輪時抑制
    const e3 = new AlertEngine();
    const gearDown = (now: number) => shipSnap((x) => {
      x.ship.annunciators.prox = 'major_flashing'; x.ship.gearDown = true;
    }, now);
    e3.evaluate(gearDown(0), defaultSettings(), 0);
    expect(keys(e3.evaluate(gearDown(2000), defaultSettings(), 2000)))
      .not.toContain('proximity_warning');
    const e4 = new AlertEngine();
    e4.evaluate(mk(0, 'major_on'), defaultSettings(), 0);
    const collision = e4.evaluate(mk(500, 'major_on'), defaultSettings(), 500)
      .find((a) => a.key === 'proximity_warning');
    expect(collision?.titleEn).toBe('COLLISION ALERT');
    expect(collision?.titleZh).toBe('碰撞警告');
  });

  it('intoxication_warning：>=80 警告、79 不警告、戰鬥專注靜音', () => {
    const mk = (now: number, level: number) => {
      const s = onFoot(now);
      s.character.intoxicationLevel = level;
      return s;
    };
    const e1 = new AlertEngine();
    e1.evaluate(mk(0, 80), defaultSettings(), 0);
    expect(keys(e1.evaluate(mk(2000, 80), defaultSettings(), 2000)))
      .toContain('intoxication_warning');
    const e2 = new AlertEngine();
    e2.evaluate(mk(0, 79), defaultSettings(), 0);
    expect(keys(e2.evaluate(mk(3000, 79), defaultSettings(), 3000)))
      .not.toContain('intoxication_warning');
    const e3 = new AlertEngine();
    const combat = { ...defaultSettings(), combatFocus: true };
    e3.evaluate(mk(0, 95), combat, 0);
    expect(keys(e3.evaluate(mk(3000, 95), combat, 3000)))
      .not.toContain('intoxication_warning');
  });

  it('戰鬥專注：boarding/deploy/doors 靜音', () => {
    const combat = { ...defaultSettings(), combatFocus: true };
    const engine = new AlertEngine();
    engine.evaluate(onFoot(0), combat, 0);
    const ship = (now: number) => shipSnap((x) => {
      x.ship.h2FuelPercent = 76;
      x.ship.gearDown = false; x.ship.radarAltitudeM = 30;
      x.ship.speedMps = 40; x.ship.verticalSpeedMps = -2;
      x.ship.doorsOpen = true; x.ship.isLanded = false;
    }, now);
    engine.evaluate(ship(1000), combat, 1000);
    const alerts = keys(engine.evaluate(ship(5000), combat, 5000));
    expect(alerts).not.toContain('ship_boarding_status');
    expect(alerts).not.toContain('deploy_landing_gear');
    expect(alerts).not.toContain('doors_open');
  });

  it('reset() 清除 boarding/countermeasures 跨幀狀態', () => {
    const engine = new AlertEngine();
    const ship = (now: number) => shipSnap((x) => {
      x.ship.h2FuelPercent = 76;
      x.ship.countermeasures = { decoy: 12, noise: 6 };
    }, now);
    engine.evaluate(onFoot(0), defaultSettings(), 0);
    engine.evaluate(ship(1000), defaultSettings(), 1000);
    engine.reset();
    // reset 後 prevInShip=null，登船邊緣不成立
    expect(keys(engine.evaluate(ship(5000), defaultSettings(), 5000)))
      .not.toContain('ship_boarding_status');
  });
});

describe('TASK-007B 警報修訂', () => {
  const keys = (alerts: { key: string }[]) => alerts.map((a) => a.key);

  it('deploy_landing_gear：cooldown 5 分鐘（TASK-010H）', () => {
    const engine = new AlertEngine();
    const mk = (now: number) => shipSnap((x) => {
      x.ship.gearDown = false; x.ship.radarAltitudeM = 30;
      x.ship.speedMps = 20; x.ship.verticalSpeedMps = -2;
    }, now);
    engine.evaluate(mk(0), defaultSettings(), 0);
    expect(keys(engine.evaluate(mk(2000), defaultSettings(), 2000)))
      .toContain('deploy_landing_gear');
    // 60 秒後仍在 cooldown
    expect(keys(engine.evaluate(mk(62000), defaultSettings(), 62000)))
      .not.toContain('deploy_landing_gear');
    // 4 分鐘仍在 cooldown（TASK-010H 延長至 5 分鐘）
    expect(keys(engine.evaluate(mk(242000), defaultSettings(), 242000)))
      .not.toContain('deploy_landing_gear');
    // 5 分鐘後可再警告
    expect(keys(engine.evaluate(mk(303000), defaultSettings(), 303000)))
      .toContain('deploy_landing_gear');
  });

  it('GPWS 速度下限：spd < 50 不觸發 pull_up / sink_rate', () => {
    const mk = (spd: number, now: number) => shipSnap((x) => {
      x.ship.radarAltitudeM = 80; x.ship.verticalSpeedMps = -30; x.ship.speedMps = spd;
    }, now);
    const slow = new AlertEngine();
    expect(keys(slow.evaluate(mk(49, 1000), defaultSettings(), 1000)))
      .not.toContain('pull_up');
    expect(keys(slow.evaluate(mk(49, 3000), defaultSettings(), 3000)))
      .not.toContain('sink_rate');
    const fast = new AlertEngine();
    expect(keys(fast.evaluate(mk(50, 1000), defaultSettings(), 1000)))
      .toContain('pull_up');
  });

  it('Zero-Mute：開機即 0% 不播（shields/oxygen）', () => {
    const engine = new AlertEngine();
    const mk = (now: number) => shipSnap((x) => {
      x.ship.shields = [0, 0, 0, 0]; x.character.oxygenPercent = 0;
    }, now);
    expect(keys(engine.evaluate(mk(0), defaultSettings(), 0)))
      .not.toContain('shields_critical');
    const later = keys(engine.evaluate(mk(10000), defaultSettings(), 10000));
    expect(later).not.toContain('shields_critical');
    expect(later).not.toContain('oxygen_critical');
  });

  it('Zero-Mute：由正值跌至 0% 只播最後一次，停在 0% 靜音', () => {
    const engine = new AlertEngine();
    const mk = (shield: number, now: number) => shipSnap((x) => {
      x.ship.shields = [shield];
    }, now);
    engine.evaluate(mk(50, 0), defaultSettings(), 0); // 見正值
    engine.evaluate(mk(0, 1000), defaultSettings(), 1000); // debounce 起
    expect(keys(engine.evaluate(mk(0, 2000), defaultSettings(), 2000)))
      .toContain('shields_critical'); // 最後一次
    // cooldown 過後仍靜音（gate 已 latch）
    expect(keys(engine.evaluate(mk(0, 60000), defaultSettings(), 60000)))
      .not.toContain('shields_critical');
  });

  it('Zero-Mute：回到 >0% 持續 5 秒才解除；中斷重新計時', () => {
    const engine = new AlertEngine();
    const mk = (shield: number, now: number) => shipSnap((x) => {
      x.ship.shields = [shield];
    }, now);
    engine.evaluate(mk(0, 0), defaultSettings(), 0); // 開機 0% 靜音
    engine.evaluate(mk(5, 1000), defaultSettings(), 1000); // >0 開始計時（仍危急值）
    expect(keys(engine.evaluate(mk(5, 4000), defaultSettings(), 4000)))
      .not.toContain('shields_critical'); // 未滿 5 秒
    engine.evaluate(mk(0, 5000), defaultSettings(), 5000); // 中斷
    engine.evaluate(mk(5, 6000), defaultSettings(), 6000); // 重新計時
    expect(keys(engine.evaluate(mk(5, 10000), defaultSettings(), 10000)))
      .not.toContain('shields_critical');
    // 滿 5 秒解除，debounce 後警告
    engine.evaluate(mk(5, 11000), defaultSettings(), 11000);
    expect(keys(engine.evaluate(mk(5, 12000), defaultSettings(), 12000)))
      .toContain('shields_critical');
  });

  it('Zero-Mute：reset() 清除 gate', () => {
    const engine = new AlertEngine();
    const mk = (now: number) => shipSnap((x) => {
      x.ship.shields = [0]; // single-face overall shields_critical
    }, now);
    engine.evaluate(mk(0), defaultSettings(), 0);
    engine.reset();
    // reset 後視為開機 0%：仍不播
    expect(keys(engine.evaluate(mk(10000), defaultSettings(), 10000)))
      .not.toContain('shields_critical');
  });
});

describe('TASK-007C 體溫過熱/失溫', () => {
  const keys = (alerts: { key: string }[]) => alerts.map((a) => a.key);
  const mk = (temp: number | null, now: number) => shipSnap((x) => {
    x.character.bodyTempC = temp;
  }, now);

  it('失溫 CAUTION（<=35.5）與 CRITICAL（<=33）分級', () => {
    const e1 = new AlertEngine();
    e1.evaluate(mk(35.0, 0), defaultSettings(), 0);
    const caution = e1.evaluate(mk(35.0, 4000), defaultSettings(), 4000)
      .find((a) => a.key === 'hypothermia_warning');
    expect(caution?.level).toBe('CAUTION');
    expect(caution?.titleEn).toBe('HYPOTHERMIA WARNING');
    expect(caution?.detail).toBe('體溫 35.0 °C');

    const e2 = new AlertEngine();
    e2.evaluate(mk(32.5, 0), defaultSettings(), 0);
    const critical = e2.evaluate(mk(32.5, 3000), defaultSettings(), 3000)
      .find((a) => a.key === 'hypothermia_warning');
    expect(critical?.level).toBe('CRITICAL');
    expect(critical?.titleEn).toBe('HYPOTHERMIA CRITICAL');
    expect(critical?.speechEnOverride).toBe('Hypothermia critical.');
  });

  it('過熱 CAUTION（>=38.5）與 CRITICAL（>=40.5）分級', () => {
    const e1 = new AlertEngine();
    e1.evaluate(mk(39.0, 0), defaultSettings(), 0);
    const caution = e1.evaluate(mk(39.0, 4000), defaultSettings(), 4000)
      .find((a) => a.key === 'overheat_warning');
    expect(caution?.level).toBe('CAUTION');
    expect(caution?.titleEn).toBe('OVERHEAT WARNING');

    const e2 = new AlertEngine();
    e2.evaluate(mk(41.0, 0), defaultSettings(), 0);
    const critical = e2.evaluate(mk(41.0, 3000), defaultSettings(), 3000)
      .find((a) => a.key === 'overheat_warning');
    expect(critical?.level).toBe('CRITICAL');
    expect(critical?.speechEnOverride).toBe('Overheat critical.');
  });

  it('CAUTION 後升級 CRITICAL 不被 CAUTION cooldown 擋', () => {
    const engine = new AlertEngine();
    engine.evaluate(mk(35.0, 0), defaultSettings(), 0);
    expect(keys(engine.evaluate(mk(35.0, 4000), defaultSettings(), 4000)))
      .toContain('hypothermia_warning'); // CAUTION 已播，cooldown 120 秒
    engine.evaluate(mk(32.0, 5000), defaultSettings(), 5000);
    const escalated = engine.evaluate(mk(32.0, 8000), defaultSettings(), 8000)
      .find((a) => a.key === 'hypothermia_warning');
    expect(escalated?.level).toBe('CRITICAL');
  });

  it('bodyTemp <= 0 / null / 正常範圍不警告', () => {
    for (const temp of [0, -5, null, 36.8]) {
      const engine = new AlertEngine();
      engine.evaluate(mk(temp, 0), defaultSettings(), 0);
      const alerts = keys(engine.evaluate(mk(temp, 10000), defaultSettings(), 10000));
      expect(alerts).not.toContain('hypothermia_warning');
      expect(alerts).not.toContain('overheat_warning');
    }
  });
});

describe('CRITICAL cooldown 同步抑制對應 CAUTION', () => {
  const keys = (alerts: { key: string }[]) => alerts.map((a) => a.key);

  it('shields_critical 冷卻 20s 內抑制 shields_low，期滿後才可觸發', () => {
    const engine = new AlertEngine();
    const mk = (v: number, now: number) => shipSnap((s) => { s.ship.shields = [v]; }, now); // 1-face overall
    engine.evaluate(mk(5, 0), defaultSettings(), 0);
    expect(keys(engine.evaluate(mk(5, 1000), defaultSettings(), 1000))).toContain('shields_critical');
    // 回到 CAUTION 帶（15%），critical 冷卻至 21000 前不觸發
    engine.evaluate(mk(15, 5000), defaultSettings(), 5000);
    expect(keys(engine.evaluate(mk(15, 20000), defaultSettings(), 20000))).not.toContain('shields_low');
    expect(keys(engine.evaluate(mk(15, 21000), defaultSettings(), 21000))).toContain('shields_low');
  });

  it('pull_up 冷卻 30s 內抑制 sink_rate', () => {
    const engine = new AlertEngine();
    const mkPull = (now: number) => shipSnap((s) => {
      s.ship.radarAltitudeM = 80; s.ship.verticalSpeedMps = -30; s.ship.speedMps = 80;
    }, now);
    const mkSink = (now: number) => shipSnap((s) => {
      s.ship.radarAltitudeM = 80; s.ship.verticalSpeedMps = -15; s.ship.speedMps = 80;
    }, now);
    expect(keys(engine.evaluate(mkPull(1000), defaultSettings(), 1000))).toContain('pull_up');
    engine.evaluate(mkSink(5000), defaultSettings(), 5000);
    expect(keys(engine.evaluate(mkSink(30000), defaultSettings(), 30000))).not.toContain('sink_rate');
    expect(keys(engine.evaluate(mkSink(31000), defaultSettings(), 31000))).toContain('sink_rate');
  });

  it('hypothermia CRITICAL 冷卻 60s 內抑制 CAUTION', () => {
    const engine = new AlertEngine();
    const mk = (temp: number, now: number) => shipSnap((s) => { s.character.bodyTempC = temp; }, now);
    engine.evaluate(mk(32.0, 0), defaultSettings(), 0);
    expect(engine.evaluate(mk(32.0, 3000), defaultSettings(), 3000)
      .find((a) => a.key === 'hypothermia_warning')?.level).toBe('CRITICAL');
    engine.evaluate(mk(35.0, 10000), defaultSettings(), 10000);
    expect(keys(engine.evaluate(mk(35.0, 62000), defaultSettings(), 62000))).not.toContain('hypothermia_warning');
    expect(engine.evaluate(mk(35.0, 63000), defaultSettings(), 63000)
      .find((a) => a.key === 'hypothermia_warning')?.level).toBe('CAUTION');
  });

  it('oxygen_critical 冷卻 30s 內抑制 oxygen_low', () => {
    const engine = new AlertEngine();
    const mk = (o2: number, now: number) => shipSnap((s) => { s.character.oxygenPercent = o2; }, now);
    engine.evaluate(mk(40, 0), defaultSettings(), 0);
    expect(keys(engine.evaluate(mk(40, 1500), defaultSettings(), 1500))).toContain('oxygen_critical');
    engine.evaluate(mk(69, 5000), defaultSettings(), 5000);
    expect(keys(engine.evaluate(mk(69, 31000), defaultSettings(), 31000))).not.toContain('oxygen_low');
    expect(keys(engine.evaluate(mk(69, 31500), defaultSettings(), 31500))).toContain('oxygen_low');
  });
});
