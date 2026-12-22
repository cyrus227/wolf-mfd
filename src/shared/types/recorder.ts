import type { Nullable } from './common';
import type { AlertLevel } from './alerts';

// ---------- 紀錄器 ----------

export type ActivityEventType =
  | 'ALERT' | 'KILL' | 'DEATH' | 'VEHICLE_DESTROY' | 'ZONE'
  | 'VEHICLE_ENTER' | 'VEHICLE_EXIT' | 'AUEC_CHANGE'
  | 'MISSION_ACCEPTED' | 'MISSION_COMPLETED' | 'MISSION_FAILED' | 'MISSION_REWARD'
  | 'RUN_START' | 'RUN_END' | 'INFO';

export interface ActivityEvent {
  id: string;
  timestamp: number;
  type: ActivityEventType;
  title: string;
  detail?: string;
  auecDelta?: number;
  auecBalance?: number;
  /** 收支標籤（任務名或使用者自訂）；AUEC_CHANGE 未關聯時為「未分類」，可編輯。 */
  label?: string;
  /** 使用者手動編輯過標籤後，自動關聯不再覆寫。 */
  labelEdited?: boolean;
  /** TASK-010S3: last merge time for AUEC_CHANGE sliding window. */
  updatedAt?: number;
  /** TASK-010S3: session activeDurationMs when this event landed. */
  activeDurationMs?: number;
  /** Game.log 解析到的任務名（解析不到不填，不編造）。 */
  missionName?: string;
  /** Game.log 的 MissionId / 合約 ID（若有）。 */
  missionId?: string;
  /** Game.log 獎勵通知金額（Awarded N aUEC，若有）。 */
  rewardAuec?: number;
}

/** 每滿 1 小時結算一筆的收益（自 session 開始起算，不即時跳動）。 */
export interface HourlyEarning {
  /** 第幾小時（1 起算）。 */
  index: number;
  startedAt: number;
  endedAt: number;
  startAuec: Nullable<number>;
  endAuec: Nullable<number>;
  /** 該完整小時淨收支，即該小時的 aUEC/hr。 */
  netAuec: Nullable<number>;
}

export interface RunSegment {
  id: string;
  name: string;
  startedAt: number;
  endedAt: Nullable<number>;
  startAuec: Nullable<number>;
  endAuec: Nullable<number>;
  netAuec: Nullable<number>;
  auecPerHour: Nullable<number>;
}

export interface FlightSession {
  id: string;
  startedAt: number;
  endedAt: Nullable<number>;
  shipName: Nullable<string>;
  startAuec: Nullable<number>;
  endAuec: Nullable<number>;
  netAuec: Nullable<number>;
  /** 最近一個完整小時的結算收益；未滿 1 小時為 null（不即時估算）。 */
  auecPerHour: Nullable<number>;
  /** 每小時結算歷史（每滿 1 小時一筆）。 */
  hourlyEarnings: HourlyEarning[];
  /** TASK-010S3: accumulated in-game (connected+ungated) time; paused otherwise. */
  activeDurationMs?: number;
  /** TASK-010S3: true while the active timer is paused. */
  paused?: boolean;
  maxSpeedMps: number;
  maxG: number;
  alertCount: number;
  /** 5.0 context 本機紀錄（可匯出；永不含 player_name / passphrase）。 */
  lastLocation?: Nullable<string>;
  locationsVisited?: string[];
  lastContractTitle?: Nullable<string>;
  shardLabel?: Nullable<string>;
  minServerFps?: Nullable<number>;
  recovered?: boolean;
  events: ActivityEvent[];
  runs: RunSegment[];
}

// ---------- 黑盒子（第三期：事件前 5 分鐘 + 後 60 秒回放紀錄） ----------

export type BlackBoxTriggerKind = 'DEATH' | 'VEHICLE_DESTROY' | 'CRITICAL' | 'MANUAL';

/** 4Hz 降頻樣本；缺欄位保留 null，不編造。t 為 epoch ms。 */
export interface BlackBoxSample {
  t: number;
  speedMps: Nullable<number>;
  altitudeM: Nullable<number>;
  radarAltitudeM: Nullable<number>;
  verticalSpeedMps: Nullable<number>;
  gForce: Nullable<number>;
  inShip: Nullable<boolean>;
  healthPercent: Nullable<number>;
}

export interface BlackBoxEvent {
  t: number;
  kind: 'alert' | 'activity' | 'trigger';
  level: Nullable<AlertLevel>;
  title: string;
  detail: Nullable<string>;
}

export interface BlackBoxTrigger {
  kind: BlackBoxTriggerKind;
  title: string;
  at: number;
}

export interface BlackBoxSummary {
  id: string;
  triggerKind: BlackBoxTriggerKind;
  title: string;
  triggeredAt: number;
  /** 樣本涵蓋起訖（前 5 分鐘緩衝至觸發後 60 秒；無樣本時為觸發時刻）。 */
  startedAt: number;
  endedAt: number;
  sampleCount: number;
  eventCount: number;
}

/** 觸發前 3 分鐘趨勢摘要（僅黑盒子紀錄/回放/匯出，不上主 MFD/HUD）。 */
export interface BlackBoxTrendSummary {
  windowMs: number;
  sampleCount: number;
  speedMps: { min: Nullable<number>; max: Nullable<number>; avg: Nullable<number>; latest: Nullable<number> };
  altitudeM: { min: Nullable<number>; max: Nullable<number>; latest: Nullable<number> };
  radarAltitudeM: { min: Nullable<number>; max: Nullable<number>; latest: Nullable<number> };
  gForce: { max: Nullable<number>; avg: Nullable<number> };
}

/** 手動標記結果（Simulator 中不建立紀錄）。 */
export interface BlackBoxMarkResult {
  ok: boolean;
  status: 'started' | 'merged' | 'cooldown' | 'simulator';
  capturing: boolean;
  message: string;
}

export interface BlackBoxRecord extends BlackBoxSummary {
  /** 合併的全部觸發（擷取期間新觸發延長/合併，不重複建檔）。 */
  triggers: BlackBoxTrigger[];
  samples: BlackBoxSample[];
  events: BlackBoxEvent[];
  /** 觸發前 3 分鐘趨勢摘要（舊紀錄缺欄位 undefined）。 */
  trendSummary?: BlackBoxTrendSummary;
  /** 已遮蔽的 Game.log 尾段摘錄（僅 MANUAL；本機限定，bridge 不外送）。 */
  gameLogExcerpt?: string[];
  /** 擷取窗（含觸發前緩衝）內 game.debug 伺服器降級標記；舊紀錄 undefined。 */
  serverDegraded?: boolean;
  serverHealthSummary?: {
    degraded: boolean;
    minServerFps: Nullable<number>;
    maxPacketLossPercent: Nullable<number>;
  };
}

/** mfd 摘要：黑盒子總數 + 最新一筆（明細回放在 web）。 */
export interface BlackBoxStateSummary {
  count: number;
  latest: Nullable<BlackBoxSummary>;
  /** 是否擷取中（手動標記後 3 分鐘 / 自動觸發後續收期間）。 */
  capturing?: boolean;
}
