/**
 * Wolf MFD 多主題註冊表（單一事實來源）。
 * 新增主題只需：
 *   1. 在此檔 MFD_THEMES 補上一筆設定（id / 雙語名稱 / 說明 / 色票）
 *   2. 在 src/renderer/styles/wolf.css 補上對應的 [data-theme="<id>"] Token 區塊
 * React 元件與 Canvas/SVG 一律讀取語義 CSS 變數，無需散落 if/else。
 */

export type MfdThemeId = 'instrument' | 'pitwall' | 'tactical' | 'daylight';

export interface MfdThemeMeta {
  id: MfdThemeId;
  labelZh: string;
  labelEn: string;
  descZh: string;
  descEn: string;
  isLight: boolean;
  /** 三色預覽色票：[底色, 面板色, 主強調色] */
  swatches: readonly [string, string, string];
}

export const DEFAULT_MFD_THEME: MfdThemeId = 'instrument';

export const MFD_THEMES: readonly MfdThemeMeta[] = [
  {
    id: 'instrument',
    labelZh: '德系精密儀器（預設）',
    labelEn: 'Instrument (Default)',
    descZh: '消光石墨機身、立體鍵帽與單點 LED，克制耐看',
    descEn: 'Matte graphite chassis, tactile keycaps, precision LED dots',
    isLight: false,
    swatches: ['#111214', '#181a1e', '#e2e6ec'],
  },
  {
    id: 'pitwall',
    labelZh: '賽車遙測儀表',
    labelEn: 'Motorsport Pitwall',
    descZh: '純碳黑極高密度矩陣與高對比工程語義色',
    descEn: 'Carbon black, dense telemetry matrix, high-contrast engineering states',
    isLight: false,
    swatches: ['#050608', '#0d0f13', '#a3e635'],
  },
  {
    id: 'tactical',
    labelZh: '工業儀表銘牌',
    labelEn: 'Tactical Field Manual',
    descZh: '消光暖炭底、反白實體銘牌標頭與段狀計量條',
    descEn: 'Warm matte charcoal, inverted nameplate headers, segmented bars',
    isLight: false,
    swatches: ['#0e100e', '#151815', '#4ade80'],
  },
  {
    id: 'daylight',
    labelZh: '星艦白晝紙墨',
    labelEn: 'Daylight Aerospace',
    descZh: '防眩光霧灰白底與深墨黑數據，適合明亮環境',
    descEn: 'Anti-glare light paper ground with crisp dark ink numerals',
    isLight: true,
    swatches: ['#e5e8ee', '#f4f6f9', '#1d4ed8'],
  },
] as const;

const VALID_THEME_IDS = new Set<string>(MFD_THEMES.map((t) => t.id));

/** 白名單正規化：未知或非字串值一律退回預設主題。 */
export function normalizeMfdTheme(value: unknown): MfdThemeId {
  return typeof value === 'string' && VALID_THEME_IDS.has(value)
    ? (value as MfdThemeId)
    : DEFAULT_MFD_THEME;
}
