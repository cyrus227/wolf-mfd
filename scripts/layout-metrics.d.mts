import type { Simulator } from '../src/shared/simulator';
import type {
  AppSettings,
  AppState,
  SimulatorScenario,
} from '../src/shared/types';
import type { UiLanguage } from '../src/shared/i18n';

export interface LayoutViewport {
  id: 'portrait' | 'compact';
  width: number;
  height: number;
  expectFitMode: boolean;
}

export interface LayoutCase {
  viewport: LayoutViewport;
  language: UiLanguage;
  scenario: SimulatorScenario;
}

export interface LayoutRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface LayoutGridItem extends LayoutRect {
  id: string;
}

export interface LayoutDomMetrics {
  innerWidth: number;
  innerHeight: number;
  docLang: string;
  docScrollWidth: number;
  docScrollHeight: number;
  mfdRootHasFitMode: boolean;
  mfdRootClientWidth: number;
  mfdRootClientHeight: number;
  mfdRootScrollWidth: number;
  mfdRootScrollHeight: number;
  contentHasFitClass: boolean;
  contentClientWidth: number;
  contentClientHeight: number;
  contentScrollWidth: number;
  contentScrollHeight: number;
  contentBottom: number;
  activeViewSelector: '.ship-fit' | '.suit-fit' | null;
  activeViewHeight: number;
  activeViewScrollHeight: number;
  activeViewClientHeight: number;
  activeViewBottom: number;
  topbarPaddingRight: number;
  topbarLeftRect: LayoutRect | null;
  windowControlsRect: LayoutRect | null;
  gridItems: LayoutGridItem[];
}

export const LAYOUT_VIEWPORTS: LayoutViewport[];
export const LAYOUT_LANGUAGES: UiLanguage[];
export const LAYOUT_SCENARIOS: SimulatorScenario[];

export function buildLayoutMatrix(): LayoutCase[];

export function buildLayoutTestState(options: {
  Simulator: typeof Simulator;
  defaultSettings: () => AppSettings;
  scenario: SimulatorScenario;
  language: UiLanguage;
  baseTimeMs?: number;
}): AppState;

export const COLLECT_LAYOUT_METRICS_JS: string;

export function evaluateLayoutMetrics(options: {
  viewport: LayoutViewport;
  scenario: SimulatorScenario;
  language: UiLanguage;
  metrics: LayoutDomMetrics;
  tolerancePx?: number;
}): { ok: boolean; failures: string[] };
