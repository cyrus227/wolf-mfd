import type { Nullable } from './common';

export type SimulatorScenario =
  | 'ship_cruise'
  | 'ship_gpws'
  | 'ship_combat'
  | 'onfoot_normal'
  | 'onfoot_hazard';

export const SIMULATOR_SCENARIOS: { id: SimulatorScenario; labelZh: string }[] = [
  { id: 'ship_cruise', labelZh: '飛船巡航' },
  { id: 'ship_gpws', labelZh: 'GPWS 近地危險' },
  { id: 'ship_combat', labelZh: '飛船戰鬥' },
  { id: 'onfoot_normal', labelZh: '徒步巡邏' },
  { id: 'onfoot_hazard', labelZh: '徒步環境危害' },
];

export interface SubsystemState {
  name: string;
  on: Nullable<boolean>;
}

export interface ShipState {
  headingDeg: Nullable<number>;
  radarAltitudeM: Nullable<number>;
  altitudeM: Nullable<number>;
  verticalSpeedMps: Nullable<number>;
  speedMps: Nullable<number>;
  gForce: Nullable<number>;
  /** 護盾面 0-100，方向未確認，UI 只標 A/B/C/D。長度可變。 */
  shields: number[];
  hullPercent: Nullable<number>;
  h2FuelPercent: Nullable<number>;
  qtFuelPercent: Nullable<number>;
  boostPercent: Nullable<number>;
  gearDown: Nullable<boolean>;
  vtol: Nullable<boolean>;
  /** 例如 'SCM' / 'NAV'，欄位不存在時 null。 */
  masterMode: Nullable<string>;
  quantumReady: Nullable<boolean>;
  quantumActive: Nullable<boolean>;
  missileLock: Nullable<boolean>;
  subsystems: SubsystemState[];
}

export interface CharacterState {
  healthPercent: Nullable<number>;
  heartRateBpm: Nullable<number>;
  bodyTempC: Nullable<number>;
  oxygenPercent: Nullable<number>;
  hydrationPercent: Nullable<number>;
  nutritionPercent: Nullable<number>;
}

export interface EnvironmentState {
  gravityG: Nullable<number>;
  pressureKpa: Nullable<number>;
  ambientTempC: Nullable<number>;
  /** 輻射等級數值（單位依來源，未確認前僅顯示數值）。 */
  radiation: Nullable<number>;
  radiationLabel: Nullable<string>;
}

export interface TelemetrySnapshot {
  timestamp: number;
  source: 'simulator' | 'grpc' | 'none';
  connected: boolean;
  hz: number;
  inShip: Nullable<boolean>;
  shipName: Nullable<string>;
  /** game.debug.shardId / shardName（需 displayinfo cvar）或 Game.log fallback；無資料 null。 */
  shardId: Nullable<string>;
  shardName: Nullable<string>;
  /** shard 資料來源：telemetry=game.debug、gamelog=Game.log fallback、null=無資料。 */
  shardSource: 'telemetry' | 'gamelog' | null;
  ship: ShipState;
  character: CharacterState;
  environment: EnvironmentState;
  walletAuec: Nullable<number>;
  /** 僅 Simulator 提供；live 永遠 null。UI 必須標示 SIM ONLY。 */
  simAttitude: Nullable<{ pitchDeg: number; rollDeg: number }>;
  estimates: {
    oxygenMinutes: Nullable<number>;
    hydrationMinutes: Nullable<number>;
    nutritionMinutes: Nullable<number>;
    /** 第一期估算（滑動視窗回歸/煞車模型，缺資料 null）。 */
    fuelMinutes: Nullable<number>;
    shieldRegenEtaSec: Nullable<number>;
    hullDamagePerMin: Nullable<number>;
    touchdownSec: Nullable<number>;
    brakingMarginSec: Nullable<number>;
    brakingRequiredAltitudeM: Nullable<number>;
    horizontalBrakingDistM: Nullable<number>;
    /** 煞車模型採用的船名與來源：dataset=自動偵測、override=手動覆寫、default=保守預設。 */
    brakingShipName: Nullable<string>;
    brakingShipSource: 'dataset' | 'override' | 'default';
    brakingVerticalIsProxy: boolean;
  };
}

export function emptySnapshot(now = Date.now()): TelemetrySnapshot {
  return {
    timestamp: now,
    source: 'none',
    connected: false,
    hz: 0,
    inShip: null,
    shipName: null,
    shardId: null,
    shardName: null,
    shardSource: null,
    ship: {
      headingDeg: null, radarAltitudeM: null, altitudeM: null, verticalSpeedMps: null,
      speedMps: null, gForce: null, shields: [], hullPercent: null, h2FuelPercent: null,
      qtFuelPercent: null, boostPercent: null, gearDown: null, vtol: null,
      masterMode: null, quantumReady: null, quantumActive: null, missileLock: null,
      subsystems: [],
    },
    character: {
      healthPercent: null, heartRateBpm: null, bodyTempC: null,
      oxygenPercent: null, hydrationPercent: null, nutritionPercent: null,
    },
    environment: { gravityG: null, pressureKpa: null, ambientTempC: null, radiation: null, radiationLabel: null },
    walletAuec: null,
    simAttitude: null,
    estimates: {
      oxygenMinutes: null, hydrationMinutes: null, nutritionMinutes: null,
      fuelMinutes: null, shieldRegenEtaSec: null, hullDamagePerMin: null,
      touchdownSec: null, brakingMarginSec: null, brakingRequiredAltitudeM: null,
      horizontalBrakingDistM: null, brakingShipName: null,
      brakingShipSource: 'default', brakingVerticalIsProxy: true,
    },
  };
}
