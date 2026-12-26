import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Simulator } from '../src/shared/simulator';
import { SIMULATOR_SCENARIOS, defaultSettings } from '../src/shared/types';
import {
  COLLECT_LAYOUT_METRICS_JS,
  LAYOUT_LANGUAGES,
  LAYOUT_SCENARIOS,
  LAYOUT_VIEWPORTS,
  buildLayoutMatrix,
  buildLayoutTestState,
  evaluateLayoutMetrics,
  type LayoutDomMetrics,
  type LayoutViewport,
} from '../scripts/layout-metrics.mjs';

const ROOT = path.resolve(__dirname, '..');
const portrait = LAYOUT_VIEWPORTS[0] as LayoutViewport;
const compact = LAYOUT_VIEWPORTS[1] as LayoutViewport;

function validPortraitMetrics(
  over: Partial<LayoutDomMetrics> = {},
): LayoutDomMetrics {
  return {
    innerWidth: 768,
    innerHeight: 1336,
    docLang: 'zh-Hant',
    docScrollWidth: 768,
    docScrollHeight: 1336,
    mfdRootHasFitMode: true,
    mfdRootClientWidth: 768,
    mfdRootClientHeight: 1336,
    mfdRootScrollWidth: 768,
    mfdRootScrollHeight: 1336,
    contentHasFitClass: true,
    contentClientWidth: 768,
    contentClientHeight: 1280,
    contentScrollWidth: 768,
    contentScrollHeight: 1280,
    contentBottom: 1336,
    activeViewSelector: '.ship-fit',
    activeViewHeight: 1280,
    activeViewScrollHeight: 1280,
    activeViewClientHeight: 1280,
    activeViewBottom: 1336,
    topbarPaddingRight: 124,
    topbarLeftRect: {
      left: 8, top: 6, right: 200, bottom: 40, width: 192, height: 34,
    },
    windowControlsRect: {
      left: 660, top: 6, right: 760, bottom: 40, width: 100, height: 34,
    },
    gridItems: [
      {
        id: 'flight', left: 0, top: 56, right: 380, bottom: 600, width: 380, height: 544,
      },
      {
        id: 'shield', left: 388, top: 56, right: 768, bottom: 600, width: 380, height: 544,
      },
      {
        id: 'cockpit', left: 0, top: 608, right: 768, bottom: 1336, width: 768, height: 728,
      },
    ],
    ...over,
  };
}

describe('layout regression matrix', () => {
  it('scenarios match SIMULATOR_SCENARIOS', () => {
    expect(LAYOUT_SCENARIOS).toEqual(SIMULATOR_SCENARIOS.map((s) => s.id));
  });

  it('viewports and languages cover the contract', () => {
    expect(LAYOUT_VIEWPORTS).toContainEqual({
      id: 'portrait', width: 768, height: 1336, expectFitMode: true,
    });
    expect(LAYOUT_VIEWPORTS).toContainEqual({
      id: 'compact', width: 480, height: 540, expectFitMode: false,
    });
    expect(LAYOUT_LANGUAGES).toEqual(['zh-TW', 'en']);
  });

  it('matrix yields 20 unique deterministic cases', () => {
    const matrix = buildLayoutMatrix();
    expect(matrix).toHaveLength(20);
    const keys = matrix.map(
      (c) => `${c.viewport.id}|${c.language}|${c.scenario}`,
    );
    expect(new Set(keys).size).toBe(20);
    expect(buildLayoutMatrix()).toEqual(matrix);
  });
});

describe('buildLayoutTestState', () => {
  it('produces valid deterministic AppState for all scenario/language pairs', () => {
    for (const scenario of LAYOUT_SCENARIOS) {
      for (const language of LAYOUT_LANGUAGES) {
        const state = buildLayoutTestState({
          Simulator, defaultSettings, scenario, language,
        });
        expect(state.settings.onboardingDone).toBe(true);
        expect(state.settings.language).toBe(language);
        expect(state.settings.simulatorScenario).toBe(scenario);
        expect(state.settings.voiceEnabled).toBe(false);
        expect(state.snapshot.inShip).toBe(scenario.startsWith('ship_'));
        expect(state.connection).not.toBeNull();
        expect(state.shipData).not.toBeNull();
        expect(state.actionsState).not.toBeNull();
        expect(state.bridge).not.toBeNull();
        expect(state.localization).not.toBeNull();
        expect(state.blackboxSummary).not.toBeNull();
        expect(state.updater).not.toBeNull();
        expect(state.recentAlerts).toEqual([]);
        expect(state.newAlerts).toEqual([]);
        expect(state.sessions).toEqual([]);
        expect(state.currentSession).toBeNull();
        expect(state.activeRun).toBeNull();
        expect(state.websiteImport).toBeNull();
        expect(state.topContract).toBeNull();
        expect(state.topPlaystyle).toBeNull();
        expect(state.blueprintReminder).toBeNull();
        const again = buildLayoutTestState({
          Simulator, defaultSettings, scenario, language,
        });
        expect(again.snapshot).toEqual(state.snapshot);
      }
    }
  });
});

describe('evaluateLayoutMetrics', () => {
  it('valid 768x1336 ship_cruise zh-TW passes', () => {
    expect(evaluateLayoutMetrics({
      viewport: portrait,
      scenario: 'ship_cruise',
      language: 'zh-TW',
      metrics: validPortraitMetrics(),
    })).toEqual({ ok: true, failures: [] });
  });

  it('768x1336 vertical overflow fails with pixel detail', () => {
    const result = evaluateLayoutMetrics({
      viewport: portrait,
      scenario: 'ship_cruise',
      language: 'zh-TW',
      metrics: validPortraitMetrics({ contentScrollHeight: 1340 }),
    });
    expect(result.ok).toBe(false);
    expect(result.failures.join('\n')).toMatch(/vertical overflow.*1340.*1280/);
  });

  it('768x1336 overlapping grid items fail naming both ids', () => {
    const metrics = validPortraitMetrics();
    metrics.gridItems = [
      {
        id: 'flight', left: 0, top: 56, right: 400, bottom: 600, width: 400, height: 544,
      },
      {
        id: 'shield', left: 380, top: 580, right: 768, bottom: 900, width: 388, height: 320,
      },
    ];
    const result = evaluateLayoutMetrics({
      viewport: portrait, scenario: 'ship_cruise', language: 'zh-TW', metrics,
    });
    expect(result.ok).toBe(false);
    expect(result.failures.join('\n')).toMatch(/'flight' overlaps 'shield'/);
  });

  it('480x540 onfoot_hazard en horizontal overflow + topbar collision fail', () => {
    const metrics = validPortraitMetrics({
      innerWidth: 480,
      innerHeight: 540,
      docLang: 'en',
      docScrollWidth: 512,
      docScrollHeight: 900,
      mfdRootHasFitMode: true,
      mfdRootClientWidth: 480,
      mfdRootClientHeight: 540,
      mfdRootScrollWidth: 480,
      mfdRootScrollHeight: 900,
      contentClientWidth: 480,
      contentClientHeight: 484,
      contentScrollWidth: 480,
      contentScrollHeight: 844,
      contentBottom: 540,
      activeViewSelector: '.suit-fit',
      activeViewHeight: 844,
      activeViewScrollHeight: 844,
      activeViewClientHeight: 844,
      activeViewBottom: 900,
      topbarLeftRect: {
        left: 8, top: 6, right: 420, bottom: 40, width: 412, height: 34,
      },
      windowControlsRect: {
        left: 372, top: 6, right: 472, bottom: 40, width: 100, height: 34,
      },
      gridItems: [],
    });
    const result = evaluateLayoutMetrics({
      viewport: compact, scenario: 'onfoot_hazard', language: 'en', metrics,
    });
    expect(result.ok).toBe(false);
    const text = result.failures.join('\n');
    expect(text).toMatch(/horizontal overflow.*512.*480/);
    expect(text).toMatch(/topbar\/window-controls collision/);
  });

  it('clamped viewport fails with dimension mismatch', () => {
    const result = evaluateLayoutMetrics({
      viewport: portrait,
      scenario: 'ship_cruise',
      language: 'zh-TW',
      metrics: validPortraitMetrics({ innerHeight: 1040 }),
    });
    expect(result.ok).toBe(false);
    expect(result.failures.join('\n')).toMatch(/viewport mismatch.*768x1336.*768x1040/);
  });

  it('docLang mismatch fails', () => {
    const result = evaluateLayoutMetrics({
      viewport: portrait,
      scenario: 'ship_cruise',
      language: 'en',
      metrics: validPortraitMetrics(),
    });
    expect(result.ok).toBe(false);
    expect(result.failures.join('\n')).toMatch(/docLang mismatch/);
  });

  it('wrong active view selector fails', () => {
    const result = evaluateLayoutMetrics({
      viewport: portrait,
      scenario: 'onfoot_normal',
      language: 'zh-TW',
      metrics: validPortraitMetrics(),
    });
    expect(result.ok).toBe(false);
    expect(result.failures.join('\n')).toMatch(/active view mismatch.*\.suit-fit/);
  });

  it('collect script is a self-contained expression', () => {
    expect(COLLECT_LAYOUT_METRICS_JS).toContain('gridItems');
    expect(COLLECT_LAYOUT_METRICS_JS).not.toMatch(/\brequire\s*\(/);
  });
});

describe('layout preload sandbox hygiene', () => {
  it('only requires electron', () => {
    const code = fs.readFileSync(
      path.join(ROOT, 'scripts', 'layout-preload.cjs'),
      'utf8',
    ).replace(/\r\n/g, '\n');
    const reqs = [...code.matchAll(/require\((['"])([^'"]+)\1\)/g)]
      .map((m) => m[2]);
    expect(reqs).toEqual(['electron']);
  });
});
