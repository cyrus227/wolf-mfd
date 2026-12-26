// Pure layout-regression metrics shared by the Vitest suite (Node) and
// the offscreen Electron harness. No imports: callers inject Simulator
// and defaultSettings so this module stays environment-agnostic.

export const LAYOUT_VIEWPORTS = [
  { id: 'portrait', width: 768, height: 1336, expectFitMode: true },
  { id: 'compact', width: 480, height: 540, expectFitMode: false },
];

export const LAYOUT_LANGUAGES = ['zh-TW', 'en'];

export const LAYOUT_SCENARIOS = [
  'ship_cruise',
  'ship_gpws',
  'ship_combat',
  'onfoot_normal',
  'onfoot_hazard',
];

export function buildLayoutMatrix() {
  const cases = [];
  for (const viewport of LAYOUT_VIEWPORTS) {
    for (const language of LAYOUT_LANGUAGES) {
      for (const scenario of LAYOUT_SCENARIOS) {
        cases.push({ viewport, language, scenario });
      }
    }
  }
  return cases;
}

export function buildLayoutTestState({
  Simulator,
  defaultSettings,
  scenario,
  language,
  baseTimeMs = 1_700_000_000_000,
}) {
  const sim = new Simulator();
  sim.setScenario(scenario);
  // Simulator.setScenario stamps startedAt with Date.now(); pin it so
  // tick(baseTimeMs + n) is deterministic across runs and machines.
  if ('startedAt' in sim) sim.startedAt = baseTimeMs;
  let snapshot = null;
  for (let i = 0; i < 3; i += 1) {
    snapshot = sim.tick(baseTimeMs + i * 500);
  }
  return {
    snapshot,
    settings: {
      ...defaultSettings(),
      onboardingDone: true,
      language,
      simulatorScenario: scenario,
      voiceEnabled: false,
    },
    connection: {
      grpcState: 'disabled',
      grpcMessage: 'layout regression harness',
      gameLogState: 'disabled',
      gameLogPath: '',
      gameLogMessage: 'layout regression harness',
      customAudioDir: '',
      userDataDir: '',
    },
    shipData: {
      patch: null,
      fetchedAt: '',
      sources: [],
      shipCount: 0,
      withDecelCount: 0,
      shipNames: [],
      latestPatch: null,
      updateState: 'idle',
      message: '',
    },
    recentAlerts: [],
    newAlerts: [],
    currentSession: null,
    sessions: [],
    activeRun: null,
    bridge: {
      enabled: false,
      running: false,
      port: 2943,
      apiBase: 'http://127.0.0.1:2943',
      lastRequestAt: null,
      lastImportAt: null,
      message: '',
    },
    websiteImport: null,
    localization: {
      state: 'not-found',
      lang: null,
      mappedContracts: 0,
      message: '',
    },
    topContract: null,
    topPlaystyle: null,
    blackboxSummary: { count: 0, latest: null, capturing: false },
    blueprintReminder: null,
    updater: {
      state: 'idle',
      currentVersion: '0.0.0',
      latestVersion: null,
      notes: '',
      dependenciesChanged: false,
      message: '',
      lastCheckedAt: null,
      backupVersion: null,
    },
    actionsState: {
      available: false,
      actions: [],
      discoveredAt: null,
      error: null,
      lastResult: null,
    },
  };
}

// Evaluated in the renderer via webContents.executeJavaScript. Must be
// a single self-contained expression returning plain JSON-able data.
export const COLLECT_LAYOUT_METRICS_JS = `(() => {
  const rectOf = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      left: r.left, top: r.top, right: r.right, bottom: r.bottom,
      width: r.width, height: r.height,
    };
  };
  const root = document.querySelector('.mfd-root');
  const content = document.querySelector('.content');
  const ship = document.querySelector('.ship-fit');
  const suit = document.querySelector('.suit-fit');
  const active = ship || suit;
  const topbar = document.querySelector('.topbar');
  const brand = document.querySelector('.topbar .brand');
  const controls = document.querySelector('.window-controls');
  const gridItems = [];
  if (active) {
    // Direct children only: nested inner-deck items live inside an
    // outer item and would always "overlap" their parent.
    for (const el of active.querySelectorAll(':scope > .grid-item')) {
      const style = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (style.display === 'none' || r.width === 0 || r.height === 0) continue;
      gridItems.push({
        id: el.getAttribute('data-grid-id') || '',
        left: r.left, top: r.top, right: r.right, bottom: r.bottom,
        width: r.width, height: r.height,
      });
    }
  }
  const contentRect = rectOf(content);
  const activeRect = rectOf(active);
  return {
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    docLang: document.documentElement.lang,
    docScrollWidth: document.documentElement.scrollWidth,
    docScrollHeight: document.documentElement.scrollHeight,
    mfdRootHasFitMode: root ? root.classList.contains('fit-mode') : false,
    mfdRootClientWidth: root ? root.clientWidth : 0,
    mfdRootClientHeight: root ? root.clientHeight : 0,
    mfdRootScrollWidth: root ? root.scrollWidth : 0,
    mfdRootScrollHeight: root ? root.scrollHeight : 0,
    contentHasFitClass: content ? content.classList.contains('content-fit') : false,
    contentClientWidth: content ? content.clientWidth : 0,
    contentClientHeight: content ? content.clientHeight : 0,
    contentScrollWidth: content ? content.scrollWidth : 0,
    contentScrollHeight: content ? content.scrollHeight : 0,
    contentBottom: contentRect ? contentRect.bottom : 0,
    activeViewSelector: ship ? '.ship-fit' : suit ? '.suit-fit' : null,
    activeViewHeight: activeRect ? activeRect.height : 0,
    activeViewScrollHeight: active ? active.scrollHeight : 0,
    activeViewClientHeight: active ? active.clientHeight : 0,
    activeViewBottom: activeRect ? activeRect.bottom : 0,
    topbarPaddingRight: topbar
      ? Number.parseFloat(getComputedStyle(topbar).paddingRight) || 0
      : 0,
    topbarLeftRect: rectOf(brand),
    windowControlsRect: rectOf(controls),
    gridItems,
  };
})()`;

function intersection(a, b) {
  return {
    width: Math.min(a.right, b.right) - Math.max(a.left, b.left),
    height: Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top),
  };
}

export function evaluateLayoutMetrics({
  viewport,
  scenario,
  language,
  metrics,
  tolerancePx = 1,
}) {
  const failures = [];
  const tol = tolerancePx;
  const m = metrics;

  if (m.innerWidth !== viewport.width || m.innerHeight !== viewport.height) {
    failures.push(
      `viewport mismatch: expected ${viewport.width}x${viewport.height}, `
      + `got inner ${m.innerWidth}x${m.innerHeight}`,
    );
  }

  const expectedLang = language === 'en' ? 'en' : 'zh-Hant';
  if (m.docLang !== expectedLang) {
    failures.push(
      `docLang mismatch: expected '${expectedLang}' for ${language}, got '${m.docLang}'`,
    );
  }

  const expectedView = scenario.startsWith('ship_') ? '.ship-fit' : '.suit-fit';
  if (m.activeViewSelector !== expectedView) {
    failures.push(
      `active view mismatch: expected ${expectedView} for ${scenario}, `
      + `got ${m.activeViewSelector ?? 'none'}`,
    );
  } else if (!(m.activeViewHeight > 0)) {
    failures.push(`active view ${expectedView} has zero height (${m.activeViewHeight}px)`);
  }

  if (m.docScrollWidth > m.innerWidth + tol) {
    failures.push(
      `horizontal overflow: docScrollWidth ${m.docScrollWidth}px > innerWidth ${m.innerWidth}px`,
    );
  }
  if (m.mfdRootScrollWidth > m.mfdRootClientWidth + tol) {
    failures.push(
      `horizontal overflow: mfdRootScrollWidth ${m.mfdRootScrollWidth}px `
      + `> mfdRootClientWidth ${m.mfdRootClientWidth}px`,
    );
  }
  if (m.contentScrollWidth > m.contentClientWidth + tol) {
    failures.push(
      `horizontal overflow: contentScrollWidth ${m.contentScrollWidth}px `
      + `> contentClientWidth ${m.contentClientWidth}px`,
    );
  }
  for (const item of m.gridItems) {
    if (item.right > m.innerWidth + tol) {
      failures.push(
        `horizontal overflow: grid item '${item.id}' right ${item.right}px `
        + `> innerWidth ${m.innerWidth}px`,
      );
    }
  }

  if (viewport.expectFitMode) {
    if (!m.mfdRootHasFitMode) {
      failures.push('fit mode missing: .mfd-root has no fit-mode class');
    }
    if (!m.contentHasFitClass) {
      failures.push('fit mode missing: .content has no content-fit class');
    }
    if (m.docScrollHeight > m.innerHeight + tol) {
      failures.push(
        `vertical overflow: docScrollHeight ${m.docScrollHeight}px `
        + `> innerHeight ${m.innerHeight}px`,
      );
    }
    if (m.mfdRootScrollHeight > m.mfdRootClientHeight + tol) {
      failures.push(
        `vertical overflow: mfdRootScrollHeight ${m.mfdRootScrollHeight}px `
        + `> mfdRootClientHeight ${m.mfdRootClientHeight}px`,
      );
    }
    if (m.contentScrollHeight > m.contentClientHeight + tol) {
      failures.push(
        `vertical overflow: contentScrollHeight ${m.contentScrollHeight}px `
        + `> contentClientHeight ${m.contentClientHeight}px`,
      );
    }
    if (m.activeViewScrollHeight > m.activeViewClientHeight + tol) {
      failures.push(
        `vertical overflow: activeViewScrollHeight ${m.activeViewScrollHeight}px `
        + `> activeViewClientHeight ${m.activeViewClientHeight}px`,
      );
    }
    if (m.activeViewBottom > m.contentBottom + tol) {
      failures.push(
        `vertical overflow: activeViewBottom ${m.activeViewBottom}px `
        + `> contentBottom ${m.contentBottom}px`,
      );
    }
    for (let i = 0; i < m.gridItems.length; i += 1) {
      for (let j = i + 1; j < m.gridItems.length; j += 1) {
        const a = m.gridItems[i];
        const b = m.gridItems[j];
        const hit = intersection(a, b);
        if (hit.width > tol && hit.height > tol) {
          failures.push(
            `grid overlap: '${a.id}' overlaps '${b.id}' `
            + `by ${hit.width}x${hit.height}px`,
          );
        }
      }
    }
  } else {
    if (m.topbarPaddingRight < 120) {
      failures.push(
        `narrow topbar clearance: topbarPaddingRight ${m.topbarPaddingRight}px < 120px`,
      );
    }
    if (m.topbarLeftRect && m.windowControlsRect) {
      const hit = intersection(m.topbarLeftRect, m.windowControlsRect);
      if (hit.width > tol && hit.height > tol) {
        failures.push(
          `topbar/window-controls collision: brand overlaps .window-controls `
          + `by ${hit.width}x${hit.height}px`,
        );
      }
    }
  }

  return { ok: failures.length === 0, failures };
}
