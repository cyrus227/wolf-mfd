import type { Nullable } from './common';
import type { TelemetrySnapshot } from './telemetry';
import type { AlertEvent } from './alerts';
import type { AppSettings } from './settings';
import type { BlackBoxStateSummary, FlightSession, RunSegment } from './recorder';
import type { BlueprintReminder, BridgeStatus, ContractStat, LocalizationStatus, PlaystyleStat, WebsiteImportSummary } from './bridge';
import type { KeyBindingsState, KeySendResult } from '../keyBindings';
import type { UpdateStatus } from '../updater';

// ---------- 連線狀態 / IPC 狀態 ----------

export interface ConnectionStatus {
  grpcState: 'no-proto' | 'connecting' | 'connected' | 'error' | 'disabled';
  grpcMessage: string;
  gameLogState: 'watching' | 'not-found' | 'disabled';
  gameLogPath: string;
  gameLogMessage: string;
  customAudioDir: string;
  userDataDir: string;
}

export interface WizardCheck {
  id: 'env' | 'tcp' | 'proto' | 'grpc';
  titleZh: string;
  status: 'ok' | 'warn' | 'error';
  detail: string;
  hint: string;
}

export interface WizardReport {
  checkedAt: number;
  checks: WizardCheck[];
}

export interface UserCfgWriteResult {
  ok: boolean;
  message: string;
  written: string[];
}

export interface ShipDataStatus {
  patch: Nullable<string>;
  fetchedAt: string;
  sources: string[];
  shipCount: number;
  withDecelCount: number;
  shipNames: string[];
  latestPatch: Nullable<string>;
  updateState: 'idle' | 'checking' | 'up-to-date' | 'update-available' | 'updated' | 'error';
  message: string;
}

export interface AppState {
  shipData: ShipDataStatus;
  snapshot: TelemetrySnapshot;
  settings: AppSettings;
  connection: ConnectionStatus;
  recentAlerts: AlertEvent[];
  /** 本次推送新觸發的警報（語音/疊加層用，renderer 以 id 去重）。 */
  newAlerts: AlertEvent[];
  currentSession: Nullable<FlightSession>;
  sessions: FlightSession[];
  activeRun: Nullable<RunSegment>;
  bridge: BridgeStatus;
  websiteImport: Nullable<WebsiteImportSummary>;
  localization: LocalizationStatus;
  /** 最高實測時薪合約一行摘要（明細排行在 web，避免重複顯示）。 */
  topContract: Nullable<ContractStat>;
  /** 最高玩法時薪一行摘要（all 窗；明細在 web）。 */
  topPlaystyle: Nullable<PlaystyleStat>;
  /** 黑盒子最新事件一行摘要（回放明細在 web）。 */
  blackboxSummary: BlackBoxStateSummary;
  blueprintReminder: Nullable<BlueprintReminder>;
  /** actionmaps.xml 四按鈕綁定狀態（唯讀解析）。 */
  keyBindings: KeyBindingsState;
  /** 最近一次一按一鍵結果；尚未送鍵為 null。 */
  lastKeySend: Nullable<KeySendResult>;
  /** Updater 狀態（公開 release repo；啟動檢查失敗靜默）。 */
  updater: UpdateStatus;
  /** true = 唯讀（keySendEnabled 關）；false = opt-in 一按一鍵已啟用。 */
  readonlyMode: boolean;
}
