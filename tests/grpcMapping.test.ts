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
    expect(s.character).toEqual({
      healthPercent: 85, heartRateBpm: 60, bodyTempC: 36.6, oxygenPercent: 42,
      hydrationPercent: 55, nutritionPercent: 70,
      locomotion: 'seated', crewRole: 'pilot', intoxicationLevel: 0, operatorMode: null,
    });
    expect(s.ship.manufacturer).toBe('Drake');
    expect(s.ship.annunciators.misl).toBe('major_on');
    expect(s.ship.annunciators.prox).toBeNull();
    expect(s.environment.breathableAtmosphere).toBe(false);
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

  it('quantum_fuel 明確 0 = 空油箱保留 0（5.0 optional presence）', () => {
    const f = JSON.parse(JSON.stringify(frame));
    f.vehicle.state.flight.instruments.quantum_fuel = 0;
    expect(mapGrpcMessage(f, 0, 19).ship.qtFuelPercent).toBe(0);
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

describe('mapGrpcMessage 4.10.3 新增欄位', () => {
  it('string enum / 物件形狀全欄位映射', () => {
    const s = mapGrpcMessage({
      actor: {
        state: { locomotion: 'WALKING', crew_role: 'GUNNER', seat_name: 'turret' },
        vitals: { intoxication_level: 85 },
        environment: { breathable_atmosphere: true },
      },
      vehicle: { state: {
        class_name: 'Cutlass Black', manufacturer: 'Drake', vehicle_type: 'ship',
        doors: { open: true, locked: false },
        lights_enabled: true, transformation: 'LANDING', atmospheric_density: 1.2,
        annunciators: {
          pwr: 'NOMINAL', wpn: 'MINOR_ON', thr: 'MINOR_FLASHING', shld: 'MAJOR_ON',
          cool: 'OFF', qdrv: 'MAJOR_FLASHING', radr: 'nominal', prox: 'major_on',
          hit: 'minor_flashing', misl: 'major_flashing',
        },
        ifcs: {
          coupled: true, esp: false, g_safe: true, cruise: false,
          speed_limiter: true, proximity_assist: true, light_amplification: false,
        },
        countermeasures: { decoy: { current: 9, max: 12 }, noise: 2 },
        weapons: { preset_name: 'combat', gimbals_locked: true, count: 6, ready_count: 5 },
        flight: { state: { is_landed: true } },
      } },
    }, 0, 19);
    expect(s.character.locomotion).toBe('walking');
    expect(s.character.crewRole).toBe('gunner');
    expect(s.character.intoxicationLevel).toBe(85);
    expect(s.environment.breathableAtmosphere).toBe(true);
    expect(s.ship.manufacturer).toBe('Drake');
    expect(s.ship.vehicleType).toBe('ship');
    expect(s.ship.isLanded).toBe(true);
    expect(s.ship.lightsEnabled).toBe(true);
    expect(s.ship.doorsOpen).toBe(true);
    expect(s.ship.doorsLocked).toBe(false);
    expect(s.ship.transformation).toBe('landing');
    expect(s.ship.atmosphericDensity).toBe(1.2);
    expect(s.ship.annunciators).toEqual({
      pwr: 'nominal', wpn: 'minor_on', thr: 'minor_flashing', shld: 'major_on',
      cool: 'off', qdrv: 'major_flashing', radr: 'nominal', prox: 'major_on',
      hit: 'minor_flashing', misl: 'major_flashing',
    });
    expect(s.ship.missileLock).toBe(true);
    expect(s.ship.ifcs).toEqual({
      coupled: true, esp: false, gSafe: true, cruise: false,
      speedLimiter: true, proximityAssist: true, lightAmplification: false,
    });
    expect(s.ship.countermeasures).toEqual({ decoy: 9, noise: 2 });
    expect(s.ship.weapons).toEqual({
      presetName: 'combat', gimbalsLocked: true, count: 6, readyCount: 5,
    });
  });

  it('numeric enum / Availability 包裝 / 武器陣列', () => {
    const s = mapGrpcMessage({
      vehicle: { state: {
        class_name: 'Cutlass Black',
        doors: { state: 'OPEN' },
        lights: { enabled: true },
        annunciators: {
          prox: 4, misl: 0,
          pwr: { available: true, value: 'MINOR_ON' },
          wpn: { available: false, value: 'MAJOR_ON' },
        },
        ifcs: { coupled: { available: true, value: false }, esp: 'ENABLED' },
        countermeasures: {
          decoy: { available: true, value: 3 },
          noise: { count: 1 },
        },
        weapons: [
          { preset_name: 'combat', ready: true }, { ready: false }, {},
        ],
      } },
    }, 0, 19);
    // numeric enum：0 = UNSPECIFIED（null），1..6 依序 nominal..major_on
    expect(s.ship.annunciators.prox).toBe('minor_on'); // 4
    expect(s.ship.annunciators.misl).toBeNull(); // 0
    expect(s.ship.missileLock).toBeNull();
    expect(s.ship.annunciators.pwr).toBe('minor_on');
    expect(s.ship.annunciators.wpn).toBeNull(); // Availability false = 無資料
    expect(s.ship.ifcs.coupled).toBe(false);
    expect(s.ship.ifcs.esp).toBe(true);
    expect(s.ship.ifcs.gSafe).toBeNull();
    expect(s.ship.countermeasures).toEqual({ decoy: 3, noise: 1 });
    expect(s.ship.weapons.count).toBe(3);
    expect(s.ship.weapons.readyCount).toBe(1);
    expect(s.ship.weapons.presetName).toBe('combat');
    expect(s.ship.doorsOpen).toBe(true);
    expect(s.ship.doorsLocked).toBe(false);
    expect(s.ship.lightsEnabled).toBe(true);
  });

  it('legacy annunciator 物件：minor 觸發 missile、nominal/off 不觸發', () => {
    const mk = (misl: unknown) => mapGrpcMessage(
      { vehicle: { state: { annunciators: { misl } } } }, 0, 19);
    expect(mk({ minor_on: true, major_on: false }).ship.missileLock).toBe(true);
    expect(mk({ minor_on: true }).ship.annunciators.misl).toBe('minor_on');
    expect(mk({ major_on: false, minor_on: false }).ship.missileLock).toBe(false);
    expect(mk({ major_on: false, minor_on: false }).ship.annunciators.misl).toBe('nominal');
    expect(mk('OFF').ship.missileLock).toBe(false);
    expect(mk('MINOR_FLASHING').ship.missileLock).toBe(true);
  });

  it('新欄位缺失維持 null，不編造', () => {
    const s = mapGrpcMessage({ actor: { state: {} } }, 0, 19);
    expect(s.ship.annunciators.prox).toBeNull();
    expect(s.ship.countermeasures).toEqual({ decoy: null, noise: null });
    expect(s.ship.weapons).toEqual({
      presetName: null, gimbalsLocked: null, count: null, readyCount: null,
    });
    expect(s.ship.doorsOpen).toBeNull();
    expect(s.character.crewRole).toBeNull();
    expect(s.character.intoxicationLevel).toBeNull();
    expect(s.environment.breathableAtmosphere).toBeNull();
  });
});

describe('mapGrpcMessage 4.10.3 真實訊息形狀（Review Round 1）', () => {
  it('numeric annunciator 0=null、1..6 依序映射', () => {
    const mk = (v: number) => mapGrpcMessage(
      { vehicle: { state: { annunciators: { prox: v, misl: v } } } }, 0, 19);
    expect(mk(0).ship.annunciators.prox).toBeNull();
    expect(mk(0).ship.missileLock).toBeNull();
    const expected = ['nominal', 'off', 'minor_flashing', 'minor_on', 'major_flashing', 'major_on'];
    expected.forEach((state, i) => {
      expect(mk(i + 1).ship.annunciators.prox).toBe(state);
    });
    expect(mk(1).ship.missileLock).toBe(false); // nominal
    expect(mk(2).ship.missileLock).toBe(false); // off
    expect(mk(3).ship.missileLock).toBe(true); // minor_flashing
    expect(mk(6).ship.missileLock).toBe(true); // major_on
  });

  it('doors open_state/lock_state enum（字串與 numeric，0=null）', () => {
    const mk = (doors: unknown) => mapGrpcMessage(
      { vehicle: { state: { doors } } }, 0, 19).ship;
    expect(mk({ open_state: 'DOOR_OPEN_STATE_OPENED' }).doorsOpen).toBe(true);
    expect(mk({ open_state: 'OPENED' }).doorsOpen).toBe(true);
    expect(mk({ open_state: 1 }).doorsOpen).toBe(true);
    expect(mk({ open_state: 'DOOR_OPEN_STATE_CLOSED' }).doorsOpen).toBe(false);
    expect(mk({ open_state: 'CLOSED' }).doorsOpen).toBe(false);
    expect(mk({ open_state: 2 }).doorsOpen).toBe(false);
    expect(mk({ open_state: 0 }).doorsOpen).toBeNull();
    expect(mk({ open_state: 'DOOR_OPEN_STATE_UNSPECIFIED' }).doorsOpen).toBeNull();
    expect(mk({ lock_state: 'DOOR_LOCK_STATE_LOCKED' }).doorsLocked).toBe(true);
    expect(mk({ lock_state: 'LOCKED' }).doorsLocked).toBe(true);
    expect(mk({ lock_state: 2 }).doorsLocked).toBe(true);
    expect(mk({ lock_state: 'DOOR_LOCK_STATE_UNLOCKED' }).doorsLocked).toBe(false);
    expect(mk({ lock_state: 'UNLOCKED' }).doorsLocked).toBe(false);
    expect(mk({ lock_state: 1 }).doorsLocked).toBe(false);
    expect(mk({ lock_state: 0 }).doorsLocked).toBeNull();
  });

  it('flight.settings IFCS 欄位；{enabled,active} 優先 active', () => {
    const s = mapGrpcMessage({
      vehicle: { state: { flight: { settings: {
        ifcs_coupled: { enabled: true, active: false },
        ifcs_esp: { enabled: true },
        ifcs_g_safe: true,
        ifcs_cruise_mode: { enabled: false, active: true },
        ifcs_speed_limiter: false,
        ifcs_proximity_assist: true,
        flight_light_amplification: { enabled: true, active: true },
      } } } },
    }, 0, 19);
    expect(s.ship.ifcs).toEqual({
      coupled: false, esp: true, gSafe: true, cruise: null, // TASK-010N enabled:false = unsupported
      speedLimiter: false, proximityAssist: true, lightAmplification: true,
    });
  });

  it('top-level weapons：countermeasures repeated array + weapons 物件形狀', () => {
    const s = mapGrpcMessage({
      vehicle: { state: { class_name: 'Cutlass Black' } },
      weapons: {
        preset_name: 'combat',
        settings: { gimbals_locked: true },
        weapons: [
          { ready_to_fire: true }, { ready_to_fire: false }, { ready: true }, {},
        ],
        countermeasures: [
          { type: 'COUNTERMEASURE_TYPE_DECOY', amount: 7 },
          { type: 'COUNTERMEASURE_TYPE_NOISE', amount: 2 },
        ],
      },
    }, 0, 19);
    expect(s.ship.countermeasures).toEqual({ decoy: 7, noise: 2 });
    expect(s.ship.weapons).toEqual({
      presetName: 'combat', gimbalsLocked: true, count: 4, readyCount: 2,
    });
    // numeric type 1/2
    const s2 = mapGrpcMessage({
      weapons: { countermeasures: [{ type: 1, amount: 3 }, { type: 2, amount: 1 }] },
    }, 0, 19);
    expect(s2.ship.countermeasures).toEqual({ decoy: 3, noise: 1 });
  });

  it('crew_role/locomotion/vehicle type/transformation prefix 與 numeric（0=null）', () => {
    const s = mapGrpcMessage({
      actor: { state: {
        crew_role: 'ACTOR_CREW_ROLE_GUNNER',
        locomotion: 'ACTOR_LOCOMOTION_STATE_SEATED',
        seat_name: 'turret',
      } },
      vehicle: { state: {
        type: 'VEHICLE_TYPE_SPACESHIP',
        transformation: 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED',
      } },
    }, 0, 19);
    expect(s.character.crewRole).toBe('gunner');
    expect(s.character.locomotion).toBe('seated');
    expect(s.ship.vehicleType).toBe('spaceship');
    expect(s.ship.transformation).toBe('deployed');

    const n = mapGrpcMessage({
      actor: { state: { crew_role: 3, locomotion: 2 } },
      vehicle: { state: { type: 3, transformation: 4 } },
    }, 0, 19);
    expect(n.character.crewRole).toBe('crew');
    expect(n.character.locomotion).toBe('eva');
    expect(n.ship.vehicleType).toBe('gravlev');
    expect(n.ship.transformation).toBe('retracting');

    const z = mapGrpcMessage({
      actor: { state: { crew_role: 0, locomotion: 0 } },
      vehicle: { state: { type: 0, transformation: 0 } },
    }, 0, 19);
    expect(z.character.crewRole).toBeNull();
    expect(z.character.locomotion).toBeNull();
    expect(z.ship.vehicleType).toBeNull();
    expect(z.ship.transformation).toBeNull();

    // vState.type 優先於 vehicle_type
    const both = mapGrpcMessage({
      vehicle: { state: { type: 2, vehicle_type: 'VEHICLE_TYPE_SPACESHIP' } },
    }, 0, 19);
    expect(both.ship.vehicleType).toBe('ground');
  });
});

describe('actorDead gRPC 解析（TASK-007B）', () => {
  it('events.events type 2 / ACTOR_DEAD 字串', () => {
    expect(mapGrpcMessage({ events: { events: [{ type: 2 }] } }, 0, 19).actorDead).toBe(true);
    expect(mapGrpcMessage(
      { events: { events: [{ type: 'EVENT_TYPE_ACTOR_DEAD' }] } }, 0, 19,
    ).actorDead).toBe(true);
    expect(mapGrpcMessage(
      { events: { events: [{ type: 1 }, { type: 'ACTOR_SPAWNED' }] } }, 0, 19,
    ).actorDead).toBe(false);
    expect(mapGrpcMessage({}, 0, 19).actorDead).toBe(false);
  });
});

describe('gear / vtol VehicleComponentDeploymentState 解析', () => {
  it('帶前綴字串 enum 與 numeric enum（含 0=UNSPECIFIED）', () => {
    const mk = (gear: unknown, vtol: unknown, is_landed = false) => mapGrpcMessage(
      { vehicle: { state: { flight: { state: { gear, vtol, is_landed } } } } }, 0, 19,
    );
    expect(mk('VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED', 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED').ship)
      .toMatchObject({ gearDown: true, vtol: true });
    expect(mk('VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYING', 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTING').ship)
      .toMatchObject({ gearDown: true, vtol: false });
    expect(mk('VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED', 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_UNSPECIFIED').ship)
      .toMatchObject({ gearDown: false, vtol: null });
    // numeric: 1=RETRACTED, 2=DEPLOYING, 3=DEPLOYED, 4=RETRACTING, 0=UNSPECIFIED
    expect(mk(1, 3).ship).toMatchObject({ gearDown: false, vtol: true });
    expect(mk(3, 1).ship).toMatchObject({ gearDown: true, vtol: false });
    expect(mk(0, 0, true).ship).toMatchObject({ gearDown: true, vtol: null }); // gear=0 降級 is_landed
  });
});

describe('gearState VehicleComponentDeploymentState 1-4（TASK-009A）', () => {
  const mk = (gear: unknown) => mapGrpcMessage(
    { vehicle: { state: { flight: { state: { gear } } } } }, 0, 19,
  ).ship;

  it('numeric 1-4 對應四狀態，gearDown 不變', () => {
    expect(mk(1)).toMatchObject({ gearState: 'retracted', gearDown: false });
    expect(mk(2)).toMatchObject({ gearState: 'deploying', gearDown: true });
    expect(mk(3)).toMatchObject({ gearState: 'deployed', gearDown: true });
    expect(mk(4)).toMatchObject({ gearState: 'retracting', gearDown: false });
  });

  it('帶前綴字串 enum；0/UNSPECIFIED/缺欄位 → null', () => {
    expect(mk('VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYING').gearState).toBe('deploying');
    expect(mk('VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTING').gearState).toBe('retracting');
    expect(mk(0).gearState).toBeNull();
    expect(mk('VEHICLE_COMPONENT_DEPLOYMENT_STATE_UNSPECIFIED').gearState).toBeNull();
    expect(mapGrpcMessage({}, 0, 19).ship.gearState).toBeNull();
    expect(mapGrpcMessage({}, 0, 19).zoneStatus)
      .toEqual({ armistice: null, monitored: null });
  });
});
