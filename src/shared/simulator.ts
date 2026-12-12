import { SimulatorScenario, TelemetrySnapshot, emptySnapshot } from './types';

// 內建模擬器：未連上遊戲也能完整驗收 MFD / HUD / 語音 / 疊加層。
// simAttitude 僅模擬器提供，UI 必須標示 SIM ONLY；live 資料沒有 pitch/roll。

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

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
    snap.connected = true;
    snap.hz = 20;
    snap.walletAuec = this.walletAuec;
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
    };
    snap.environment = {
      gravityG: 0.98, pressureKpa: 84, ambientTempC: 18, radiation: 4, radiationLabel: 'LOW',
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
          hullPercent: 100,
          h2FuelPercent: clamp(76 - t * 0.01, 0, 100),
          qtFuelPercent: 64,
          boostPercent: 82,
          gearDown: false, vtol: false, masterMode: 'SCM',
          quantumReady: false, quantumActive: false, missileLock: false,
          subsystems: [
            { name: 'Weapons', on: true }, { name: 'Shields', on: true },
            { name: 'Thrusters', on: true }, { name: 'Lights', on: false },
          ],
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
          hullPercent: 98,
          h2FuelPercent: clamp(58 - t * 0.03, 0, 100), qtFuelPercent: 51, boostPercent: 44,
          gearDown: false, vtol: false, masterMode: 'SCM',
          quantumReady: false, quantumActive: false, missileLock: false,
          subsystems: [
            { name: 'Weapons', on: true }, { name: 'Shields', on: true },
            { name: 'Thrusters', on: true }, { name: 'Lights', on: true },
          ],
        };
        break;
      }
      case 'ship_combat': {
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
          hullPercent: clamp(100 - Math.max(0, dmg - 40) * 1.2, 8, 100),
          h2FuelPercent: clamp(44 - t * 0.05, 0, 100),
          qtFuelPercent: 38, boostPercent: clamp(70 - t * 0.4, 0, 100),
          gearDown: false, vtol: false, masterMode: 'SCM',
          quantumReady: false, quantumActive: false,
          missileLock: Math.sin(t / 4) > 0.55,
          subsystems: [
            { name: 'Weapons', on: true }, { name: 'Shields', on: true },
            { name: 'Thrusters', on: true }, { name: 'Lights', on: false },
          ],
        };
        snap.character.heartRateBpm = Math.round(104 + wave * 10);
        break;
      }
      case 'onfoot_normal': {
        snap.inShip = false;
        snap.shipName = null;
        snap.character.oxygenPercent = clamp(92 - t * 0.08, 0, 100); // 可觀測消耗趨勢
        snap.character.hydrationPercent = clamp(80 - t * 0.05, 0, 100);
        snap.character.nutritionPercent = clamp(72 - t * 0.03, 0, 100);
        snap.environment = { gravityG: 0.92, pressureKpa: 61, ambientTempC: 12, radiation: 6, radiationLabel: 'LOW' };
        break;
      }
      case 'onfoot_hazard': {
        snap.inShip = false;
        snap.shipName = null;
        snap.character = {
          healthPercent: clamp(88 - t * 0.15, 20, 100),
          heartRateBpm: Math.round(118 + wave * 8),
          bodyTempC: clamp(36.6 - t * 0.01, 34.5, 37),
          oxygenPercent: clamp(21 - t * 0.06, 2, 100),
          hydrationPercent: 16,
          nutritionPercent: 14,
        };
        snap.environment = { gravityG: 0.34, pressureKpa: 3, ambientTempC: -68, radiation: 86, radiationLabel: 'HIGH' };
        break;
      }
    }
    return snap;
  }
}
