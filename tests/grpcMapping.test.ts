import { describe, expect, it } from 'vitest';
import { FuelZeroGuard, mapGrpcMessage } from '../src/main/telemetry/grpcClient';

describe('mapGrpcMessage 防禦性映射', () => {
  it('巢狀欄位與 0-1 百分比轉換', () => {
    const snap = mapGrpcMessage({
      ship: { ship_name: 'Cutlass Black', heading: 90, radar_altitude: 120, vertical_speed: -5 },
      player: { oxygen_percent: 0.42, health_percent: 88 },
      wallet: { auec: 123456 },
    }, 1000, 20);
    expect(snap.shipName).toBe('Cutlass Black');
    expect(snap.ship.headingDeg).toBe(90);
    expect(snap.ship.radarAltitudeM).toBe(120);
    expect(snap.character.oxygenPercent).toBeCloseTo(42);
    expect(snap.walletAuec).toBe(123456);
    expect(snap.simAttitude).toBeNull(); // live 永遠不編造 pitch/roll
  });

  it('未知訊息 → 欄位維持 null（UI 顯示 --）', () => {
    const snap = mapGrpcMessage({ something: 'else' }, 0, 0);
    expect(snap.ship.headingDeg).toBeNull();
    expect(snap.ship.shields).toEqual([]);
    expect(snap.walletAuec).toBeNull();
  });
});

describe('mapGrpcMessage 實機形狀（文件路徑）', () => {
  const frame = {
    actor: {
      state: { locomotion: 'SEATED', seat_name: 'pilot_seat', crew_role: 'PILOT', uec_balance: 1234567 },
      vitals: {
        health: { current: 85, max: 100 }, oxygen: { current: 42, max: 100 },
        hunger: { current: 70, max: 100 }, thirst: { current: 55, max: 100 },
        body_temperature: { current: 36.6, max: 100 },
        heart_rate: 60, pressure: 1, gravity: 1, intoxication_level: 0,
      },
      environment: { external_temperature: -12, breathable_atmosphere: false, ambient_radiation_rate: 3.5 },
    },
    vehicle: { state: {
      name: 'DRAK_Cutlass_Black_123456', class_name: 'Cutlass Black', manufacturer: 'Drake',
      health: { current: 800, max: 1000 },
      master_mode: { mode: 'SCM', spooled: true },
      shields: { level: { current: 90, max: 100 }, faces: [{ current: 90, max: 100 }, 0.8, { percent: 70 }, { current: 60, max: 100 }] },
      power: { powerplants: true, engines: { on: true }, weapons: false, coolers: [{ on: false }, { on: true }], life_support: true, sensors: true, shield_generators: true, shield_emitters: false, gravity_generators: true },
      annunciators: { misl: { major_on: true, minor_on: false } },
      flight: {
        state: { gear: 'DEPLOYED', vtol: 'RETRACTED', is_landed: false },
        instruments: {
          speed: { current: 120, max: 1000 }, altitude: 3.4028235e38, radar_altitude: 250,
          heading: 360, vertical_speed_indicator: -8, g_meter: { current: 2.5, max: 10 },
          hydrogen_fuel: { current: 75, max: 100 }, quantum_fuel: 0.4,
          boost: { reserves: { current: 30, max: 100 } },
        },
      },
    } },
  };

  it('全部欄位對到', () => {
    const s = mapGrpcMessage(frame, 1000, 19);
    expect(s.inShip).toBe(true);
    expect(s.shipName).toBe('Cutlass Black');
    expect(s.walletAuec).toBe(1234567);
    expect(s.character).toEqual({ healthPercent: 85, heartRateBpm: 60, bodyTempC: 36.6, oxygenPercent: 42, hydrationPercent: 55, nutritionPercent: 70 });
    expect(s.environment.gravityG).toBe(1);
    expect(s.environment.pressureKpa).toBe(1);
    expect(s.environment.ambientTempC).toBe(-12);
    expect(s.environment.radiation).toBe(3.5);
    expect(s.ship.headingDeg).toBe(360);
    expect(s.ship.altitudeM).toBeNull(); // FLT_MAX 哨兵
    expect(s.ship.radarAltitudeM).toBe(250);
    expect(s.ship.verticalSpeedMps).toBe(-8);
    expect(s.ship.speedMps).toBe(120);
    expect(s.ship.gForce).toBe(2.5);
    expect(s.ship.shields).toEqual([90, 80, 70, 60]);
    expect(s.ship.hullPercent).toBe(80);
    expect(s.ship.h2FuelPercent).toBe(75);
    expect(s.ship.qtFuelPercent).toBeCloseTo(40);
    expect(s.ship.boostPercent).toBe(30);
    expect(s.ship.gearDown).toBe(true);
    expect(s.ship.vtol).toBe(false);
    expect(s.ship.masterMode).toBe('SCM');
    expect(s.ship.quantumReady).toBe(true);
    expect(s.ship.missileLock).toBe(true);
    expect(s.ship.subsystems).toHaveLength(9);
    expect(s.ship.subsystems.find((x) => x.name === '武器')?.on).toBe(false);
    expect(s.ship.subsystems.find((x) => x.name === '冷卻')?.on).toBe(true);
  });

  it('quantum_fuel 恆 0 視為未知 null（4.10.3）', () => {
    const f = JSON.parse(JSON.stringify(frame));
    f.vehicle.state.flight.instruments.quantum_fuel = 0;
    expect(mapGrpcMessage(f, 0, 19).ship.qtFuelPercent).toBeNull();
  });

  it('徒步：無 vehicle → inShip false；defaults 0/0 不假裝 0%', () => {
    const s = mapGrpcMessage({ actor: { state: { locomotion: 'WALKING' }, vitals: { health: { current: 0, max: 0 }, heart_rate: 72 } } }, 0, 19);
    expect(s.inShip).toBe(false);
    expect(s.character.healthPercent).toBeNull();
    expect(s.character.heartRateBpm).toBe(72);
  });
});

describe('引擎關閉 fuel 0% 防護（v0.1.27）', () => {
  const mk = (h2: number, engines = true) => mapGrpcMessage({ vehicle: { state: {
    flight: { instruments: { hydrogen_fuel: h2, boost: { reserves: h2 } } },
    power: { engines, powerplants: true },
  } } }, 0, 19);
  it('引擎 OFF 且燃料 0 → null', () => {
    const s = mk(0, false);
    expect(s.ship.h2FuelPercent).toBeNull();
    expect(s.ship.boostPercent).toBeNull();
  });
  it('瞬間歸零鎖定至非 0 恢復', () => {
    const g = new FuelZeroGuard();
    expect(g.apply(mk(0.92)).ship.h2FuelPercent).toBeCloseTo(92);
    expect(g.apply(mk(0)).ship.h2FuelPercent).toBeNull();
    expect(g.apply(mk(0)).ship.h2FuelPercent).toBeNull();
    expect(g.apply(mk(0.9)).ship.h2FuelPercent).toBeCloseTo(90);
  });
  it('真低油漸進下降照常顯示', () => {
    const g = new FuelZeroGuard();
    g.apply(mk(0.04));
    expect(g.apply(mk(0)).ship.h2FuelPercent).toBe(0);
  });
});
