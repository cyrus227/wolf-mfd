import {
  GameDebugTelemetry, LocationTelemetry, OperatorMode, QuantumTravelInfo, ShipState,
  SimulatorScenario, TelemetrySnapshot, TrackedContractTelemetry, emptySnapshot,
} from './types';

// 內建模擬器：未連上遊戲也能完整驗收 MFD / HUD / 語音 / 疊加層。
// simAttitude 僅模擬器提供，UI 必須標示 SIM ONLY；live 資料沒有 pitch/roll。

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 5.0 護盾 fixture：0/1(bubble)/2(前後)/4(象限) 面，level 為整體百分比。 */
export function simShieldFaces(count: 0 | 1 | 2 | 4, level = 90): { shields: number[]; shieldLevelPercent: number | null } {
  if (count === 0) return { shields: [], shieldLevelPercent: null };
  const offsets = [0, -6, 4, -3];
  const shields = Array.from({ length: count }, (_, i) => clamp(level + offsets[i], 0, 100));
  return { shields, shieldLevelPercent: clamp(level, 0, 100) };
}

/** 5.0 QT fixture：單一狀態的 quantumTravel（可覆寫欄位）。 */
export function simQuantumTravel(
  state: QuantumTravelInfo['state'], over: Partial<QuantumTravelInfo> = {},
): QuantumTravelInfo {
  return {
    state,
    spoolPercent: state === 'off' ? 0 : 100,
    calibrationPercent: state === 'traveling' || state === 'cooldown' ? 100 : 0,
    destinationName: state === 'aligning' || state === 'traveling' ? 'Daymar' : null,
    etaSeconds: state === 'traveling' ? 40 : null,
    remainingDistanceM: state === 'traveling' ? 12_000_000 : null,
    ...over,
  };
}

/**
 * 5.0 QT 完整循環 fixture（60 秒）：idle -> aligning -> traveling（ETA/距離倒數）
 * -> cooldown -> idle。abort=true 時 aligning 中途中止回 idle。
 */
export function simQtCycle(tSec: number, abort = false): QuantumTravelInfo {
  const t = ((tSec % 60) + 60) % 60;
  if (t < 5) return simQuantumTravel('idle', { spoolPercent: 100 });
  if (t < 15) {
    if (abort && t >= 10) return simQuantumTravel('idle', { spoolPercent: 40 });
    const r = (t - 5) / 10;
    return simQuantumTravel('aligning', {
      spoolPercent: clamp(r * 100, 0, 100), calibrationPercent: clamp(r * 100, 0, 100),
    });
  }
  if (abort) return simQuantumTravel('idle', { spoolPercent: 40 });
  if (t < 55) {
    const eta = 55 - t;
    return simQuantumTravel('traveling', {
      etaSeconds: eta, remainingDistanceM: eta * 300_000,
    });
  }
  return simQuantumTravel('cooldown', { spoolPercent: 0, calibrationPercent: 0 });
}

/** SCM <-> NAV 切換 fixture（20 秒一循環，NAV 段帶 QT aligning/traveling）。 */
export function simNavScmSwap(tSec: number): {
  masterMode: string; masterModeSpooled: boolean;
  quantumTravel: QuantumTravelInfo; operatorMode: OperatorMode;
} {
  const t = ((tSec % 20) + 20) % 20;
  if (t < 10) {
    return {
      masterMode: 'SCM', masterModeSpooled: true,
      quantumTravel: simQuantumTravel('idle'), operatorMode: 'flight',
    };
  }
  return {
    masterMode: 'NAVIGATION', masterModeSpooled: true,
    quantumTravel: simQtCycle(t - 10 + 5), operatorMode: 'quantum_navigation',
  };
}

/** 5.0 location fixture：hierarchy 由外而內 + jurisdiction + armistice。 */
export function simLocationInfo(
  hierarchy: string[], jurisdiction: string | null, armisticeZone: boolean,
): LocationTelemetry {
  return { hierarchy, jurisdiction, armisticeZone };
}

/** 5.0 tracked contract fixture：endsAt 以 now + remainingSec 計。 */
export function simTrackedContract(
  now: number, remainingSec = 360, over: Partial<TrackedContractTelemetry> = {},
): TrackedContractTelemetry {
  return {
    revision: 1, contractId: 'sim-contract', title: 'Bounty (SIM)',
    giverName: 'Sim Giver', currentObjective: 'Eliminate the target (SIM)',
    objectivesCompleted: 1, objectivesTotal: 3,
    endsAtUnixMs: now + remainingSec * 1000,
    ...over,
  };
}

/** 5.0 game.debug fixture；degraded=true 時 server FPS 低 + 封包遺失高。 */
export function simGameDebug(degraded = false, now = Date.now()): GameDebugTelemetry {
  return {
    fps: degraded ? 42 : 72, frameTimeMs: degraded ? 23.8 : 13.9,
    mainThreadMs: 8.2, renderThreadMs: 6.1, gpuMs: degraded ? 18.4 : 9.7,
    vramUsedMb: 6144, vramBudgetMb: 12288,
    networkPingMs: degraded ? 148 : 38,
    networkPacketLossPercent: degraded ? 7.5 : 0.2,
    networkBpsIn: 1_240_000, networkBpsOut: 312_000,
    serverFps: degraded ? 3.5 : 30,
    serverMinFrameTimeMs: degraded ? 90 : 28,
    serverMaxFrameTimeMs: degraded ? 420 : 46,
    serverHitchCount: degraded ? 17 : 0,
    universeTimeUnixMs: now,
  };
}

type ShipExtras = Pick<ShipState,
  'annunciators' | 'manufacturer' | 'vehicleType' | 'isLanded' | 'lightsEnabled'
  | 'doorsOpen' | 'doorsLocked' | 'transformation' | 'atmosphericDensity'
  | 'ifcs' | 'countermeasures' | 'weapons' | 'gearState'>;

/** 4.10.3 新欄位的模擬預設（巡航常態）；各情境覆寫差異。 */
function shipExtras(over: Partial<ShipExtras> = {}): ShipExtras {
  return {
    annunciators: {
      pwr: 'nominal', wpn: 'nominal', thr: 'nominal', shld: 'nominal', cool: 'nominal',
      qdrv: 'nominal', radr: 'nominal', prox: 'nominal', hit: 'nominal', misl: 'nominal',
    },
    manufacturer: 'Drake Interplanetary',
    vehicleType: 'ship',
    isLanded: false,
    lightsEnabled: false,
    doorsOpen: false,
    doorsLocked: true,
    transformation: 'flight',
    atmosphericDensity: 0.42,
    ifcs: {
      coupled: true, esp: true, gSafe: true, cruise: false,
      speedLimiter: true, proximityAssist: true, lightAmplification: false,
    },
    countermeasures: { decoy: 12, noise: 6 },
    weapons: { presetName: 'default', gimbalsLocked: false, count: 4, readyCount: 4 },
    gearState: 'retracted',
    ...over,
  };
}

export class Simulator {
  scenario: SimulatorScenario = 'ship_cruise';
  private startedAt = Date.now();
  walletAuec = 1_250_000;

  setScenario(s: SimulatorScenario): void {
    this.scenario = s;
    this.startedAt = Date.now();
  }

  /** 模擬 aUEC 異動（任務獎金/支出），回傳異動後餘額。 */
  adjustWallet(delta: number): number {
    this.walletAuec += delta;
    return this.walletAuec;
  }

  tick(now = Date.now()): TelemetrySnapshot {
    const t = (now - this.startedAt) / 1000; // 秒
    const snap = emptySnapshot(now);
    snap.source = 'simulator';
    snap.schemaVersion = 'sc-5.0.0';
    snap.connected = true;
    snap.hz = 20;
    snap.walletAuec = this.walletAuec;
    snap.location = 'Daymar';
    snap.locationInfo = simLocationInfo(['Stanton', 'Crusader', 'Daymar'], 'UEE', false);
    snap.zoneStatus = { armistice: false, monitored: true };
    snap.crimeStat = 0;
    snap.debugInfo = simGameDebug(false, now);
    // 合約倒數 6 分鐘起算（跨 5/2 分鐘門檻可驗收 contract_timeout_low）。
    snap.trackedContract = simTrackedContract(now, Math.max(0, 360 - t));
    const wave = Math.sin(t / 3);
    const wave2 = Math.sin(t / 7 + 1.3);

    // 角色生理（所有情境都有，讓 Suit HUD 與駕駛員條可驗收）
    snap.character = {
      healthPercent: 96,
      heartRateBpm: Math.round(72 + wave * 6),
      bodyTempC: 36.8,
      oxygenPercent: 88,
      hydrationPercent: clamp(74 - t * 0.02, 0, 100),
      nutritionPercent: clamp(68 - t * 0.012, 0, 100),
      locomotion: 'seated', crewRole: 'pilot', intoxicationLevel: 0, operatorMode: 'flight',
    };
    snap.environment = {
      gravityG: 0.98, pressureKpa: 84, ambientTempC: 18, radiation: 4, radiationLabel: 'LOW',
      breathableAtmosphere: true,
    };

    switch (this.scenario) {
      case 'ship_cruise': {
        snap.inShip = true;
        snap.shipName = 'Cutlass Black (SIM)';
        snap.simAttitude = { pitchDeg: wave * 6, rollDeg: wave2 * 12 };
        snap.ship = {
          headingDeg: (128 + wave2 * 20 + 360) % 360,
          radarAltitudeM: 420 + wave * 60,
          altitudeM: 1250 + wave * 60,
          verticalSpeedMps: wave * 8,
          speedMps: 185 + wave2 * 25,
          gForce: 1.1 + Math.abs(wave) * 0.6,
          shields: [clamp(88 + t * 0.2, 0, 100), clamp(84 + t * 0.2, 0, 100), clamp(92 + t * 0.2, 0, 100), clamp(86 + t * 0.2, 0, 100)], // 護盾回復中，估算列 ETA 有值
          shieldLevelPercent: 88, hullPercent: 100,
          h2FuelPercent: clamp(76 - t * 0.01, 0, 100),
          qtFuelPercent: 64,
          boostPercent: 82,
          gearDown: false, vtol: false, masterMode: 'SCM', masterModeSpooled: true,
          quantumTravel: simQuantumTravel('idle'),
          quantumReady: true, quantumActive: false, missileLock: false,
          subsystems: [
            { name: 'Weapons', on: true }, { name: 'Shields', on: true },
            { name: 'Thrusters', on: true }, { name: 'Lights', on: false },
          ],
          ...shipExtras(),
        };
        break;
      }
      case 'ship_gpws': {
        snap.inShip = true;
        snap.shipName = 'Cutlass Black (SIM)';
        const cycle = (t % 20) / 20; // 20 秒一循環：俯衝迫近 → 拉起
        const diving = cycle < 0.6;
        const ra = diving ? 600 - cycle * 900 : 60 + (cycle - 0.6) * 900;
        snap.simAttitude = { pitchDeg: diving ? -22 : 14, rollDeg: wave * 8 };
        snap.ship = {
          headingDeg: 42,
          radarAltitudeM: clamp(ra, 35, 900),
          altitudeM: clamp(ra, 35, 900) + 300,
          verticalSpeedMps: diving ? -34 : 18,
          speedMps: diving ? 265 : 190,
          gForce: diving ? 1.4 : 4.8,
          shields: [92, 90, 94, 91],
          shieldLevelPercent: 92, hullPercent: 98,
          h2FuelPercent: clamp(58 - t * 0.03, 0, 100), qtFuelPercent: 51, boostPercent: 44,
          gearDown: false, vtol: false, masterMode: 'SCM', masterModeSpooled: true,
          quantumTravel: simQuantumTravel('idle'),
          quantumReady: true, quantumActive: false, missileLock: false,
          subsystems: [
            { name: 'Weapons', on: true }, { name: 'Shields', on: true },
            { name: 'Thrusters', on: true }, { name: 'Lights', on: true },
          ],
          ...shipExtras({
            lightsEnabled: true,
            atmosphericDensity: 0.85,
            annunciators: {
              pwr: 'nominal', wpn: 'nominal', thr: 'minor_on', shld: 'nominal', cool: 'nominal',
              qdrv: 'off', radr: 'nominal', prox: 'minor_flashing', hit: 'nominal', misl: 'nominal',
            },
          }),
        };
        break;
      }
      case 'ship_combat': {
        snap.location = 'Port Tressler';
        snap.locationInfo = simLocationInfo(['Stanton', 'microTech', 'Port Tressler'], 'UEE', true);
        snap.zoneStatus = { armistice: true, monitored: true };
        snap.crimeStat = t >= 10 ? 1 : 0; // CrimeStat 上升 fixture
        snap.debugInfo = simGameDebug(true, now); // 伺服器降級 fixture
        snap.inShip = true;
        snap.shipName = 'Cutlass Black (SIM)';
        const dmg = clamp(t * 1.6, 0, 88); // 護盾/船體隨時間下降，循環靠切換情境重置
        snap.simAttitude = { pitchDeg: wave * 14, rollDeg: wave2 * 38 };
        snap.ship = {
          headingDeg: (300 + t * 9) % 360,
          radarAltitudeM: 1800 + wave * 300,
          altitudeM: 4200 + wave * 300,
          verticalSpeedMps: wave * 22,
          speedMps: 320 + wave2 * 60,
          gForce: 3.2 + Math.abs(wave) * 4.5,
          shields: [clamp(95 - dmg, 2, 100), clamp(88 - dmg * 0.8, 2, 100), clamp(99 - dmg * 0.5, 2, 100), clamp(90 - dmg * 0.7, 2, 100)],
          shieldLevelPercent: clamp(93 - dmg * 0.7, 2, 100),
          hullPercent: clamp(100 - Math.max(0, dmg - 40) * 1.2, 8, 100),
          h2FuelPercent: clamp(44 - t * 0.05, 0, 100),
          qtFuelPercent: 38, boostPercent: clamp(70 - t * 0.4, 0, 100),
          gearDown: false, vtol: false, masterMode: 'SCM', masterModeSpooled: true,
          quantumTravel: simQuantumTravel('idle'),
          quantumReady: true, quantumActive: false,
          missileLock: Math.sin(t / 4) > 0.55,
          subsystems: [
            { name: 'Weapons', on: true }, { name: 'Shields', on: true },
            { name: 'Thrusters', on: true }, { name: 'Lights', on: false },
          ],
          ...shipExtras({
            atmosphericDensity: 0.08,
            countermeasures: {
              decoy: Math.max(2, 12 - Math.floor(t / 4)),
              noise: Math.max(1, 6 - Math.floor(t / 6)),
            },
            weapons: { presetName: 'default', gimbalsLocked: true, count: 4, readyCount: 3 },
            annunciators: {
              pwr: 'nominal', wpn: 'minor_on', thr: 'nominal',
              shld: dmg > 50 ? 'major_on' : 'minor_on', cool: 'nominal',
              qdrv: 'off', radr: 'nominal',
              prox: Math.sin(t / 4) > 0.55 ? 'major_on' : 'minor_on',
              hit: dmg > 30 ? 'minor_flashing' : 'nominal',
              misl: Math.sin(t / 4) > 0.55 ? 'major_on' : 'nominal',
            },
          }),
        };
        snap.character.heartRateBpm = Math.round(104 + wave * 10);
        snap.character.operatorMode = 'combat';
        break;
      }
      case 'onfoot_normal': {
        snap.location = 'Orison';
        snap.locationInfo = simLocationInfo(['Stanton', 'Crusader', 'Orison'], 'UEE', true);
        snap.zoneStatus = { armistice: true, monitored: true };
        snap.trackedContract = null;
        snap.inShip = false;
        snap.shipName = null;
        snap.character.oxygenPercent = clamp(92 - t * 0.08, 0, 100); // 可觀測消耗趨勢
        snap.character.hydrationPercent = clamp(80 - t * 0.05, 0, 100);
        snap.character.nutritionPercent = clamp(72 - t * 0.03, 0, 100);
        snap.character.locomotion = 'walking';
        snap.character.crewRole = null;
        snap.character.operatorMode = null;
        snap.environment = { gravityG: 0.92, pressureKpa: 61, ambientTempC: 12, radiation: 6, radiationLabel: 'LOW', breathableAtmosphere: true };
        break;
      }
      case 'onfoot_hazard': {
        snap.location = 'Grim HEX';
        snap.locationInfo = simLocationInfo(['Stanton', 'Crusader', 'Grim HEX'], null, false);
        snap.zoneStatus = { armistice: false, monitored: false };
        snap.crimeStat = 2;
        snap.trackedContract = null;
        snap.inShip = false;
        snap.shipName = null;
        snap.character = {
          healthPercent: clamp(88 - t * 0.15, 20, 100),
          heartRateBpm: Math.round(118 + wave * 8),
          bodyTempC: clamp(36.6 - t * 0.01, 34.5, 37),
          oxygenPercent: clamp(21 - t * 0.06, 2, 100),
          hydrationPercent: 16,
          nutritionPercent: 14,
          locomotion: 'running', crewRole: null, intoxicationLevel: 12, operatorMode: null,
        };
        snap.environment = { gravityG: 0.34, pressureKpa: 3, ambientTempC: -68, radiation: 86, radiationLabel: 'HIGH', breathableAtmosphere: false };
        break;
      }
    }
    return snap;
  }
}
