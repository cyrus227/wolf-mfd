// 共用型別 barrel：main / preload / renderer 三方共用，實際定義在 ./types/* domain modules。
// 原則：live Telemetry 沒有的欄位一律 nullable，UI 顯示 -- / N/A，不假裝有資料。

export type { UpdateStatus, UpdateStateKind, UpdateManifest } from './updater';
export * from './types/common';
export * from './types/telemetry';
export * from './types/alerts';
export * from './types/settings';
export * from './types/recorder';
export * from './types/bridge';
export * from './types/appState';
export * from './types/actions';
export * from './themes';
export {
  DEFAULT_UI_LANGUAGE, UI_LANGUAGE_OPTIONS, normalizeUiLanguage,
} from './i18n';
export type { UiLanguage } from './i18n';
