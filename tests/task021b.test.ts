import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  App, GridEditTopbarControls, resolveOnboardingFinishTarget,
} from '../src/renderer/mfd/App';
import { SettingsView } from '../src/renderer/mfd/SettingsView';
import { AppState, defaultSettings, emptySnapshot } from '../src/shared/types';
import { UiLanguage } from '../src/shared/i18n';

// TASK-021B (Milestone 2): F5 topbar SDK/SRV labels + AUTO mode badge,
// F6 visible Mark Moment toast, F7 Settings order/auto-expand/summary
// badges, F8 onboarding finish redirect, F21 grid-edit Esc/Done,
// F29 single language selector. Source reads normalize CRLF so the
// suite also passes on a CRLF Windows checkout.

const render = (el: React.ReactElement) => renderToStaticMarkup(el);
const read = (rel: string) => readFileSync(
  new URL(`../${rel}`, import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');
const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;

function expectNoStrayCjk(html: string) {
  const stripped = html
    .split('Language / 介面語言').join('')
    .split('繁體中文').join('');
  expect(stripped).not.toMatch(CJK);
}

function makeState(
  language: UiLanguage = 'zh-TW',
  mutate?: (state: AppState) => void,
): AppState {
  const state = {
    settings: { ...defaultSettings(), language },
    snapshot: emptySnapshot(0),
    updater: {
      state: 'up-to-date', currentVersion: '0.0.0', latestVersion: null,
      notes: '', dependenciesChanged: false, message: '',
      lastCheckedAt: null, backupVersion: null,
    },
    connection: {
      grpcState: 'disabled', grpcMessage: '', gameLogState: 'disabled',
      gameLogPath: '', gameLogMessage: '', customAudioDir: '', userDataDir: '',
    },
    localization: { state: 'not-found', lang: null, mappedContracts: 0, message: '' },
    shipData: {
      patch: null, fetchedAt: '', sources: [], shipCount: 0, withDecelCount: 0,
      shipNames: [], latestPatch: null, updateState: 'idle', message: '',
    },
    actionsState: {
      available: false, actions: [], discoveredAt: null, error: null,
      lastResult: null,
    },
  } as unknown as AppState;
  mutate?.(state);
  return state;
}

const renderSettings = (state: AppState, tourPanel?: 'theme') => render(
  React.createElement(SettingsView, {
    state, update: () => undefined, tourPanel: tourPanel ?? null,
  }),
);

/** Class-level (b) specificity; `:not(...)` argument counts. */
function specificityB(selector: string): number {
  const flat = selector.replace(/:not\(/g, '(');
  return (flat.match(/\.[a-zA-Z][\w-]*/g) ?? []).length
    + (flat.match(/\[[^\]]+\]/g) ?? []).length
    + (flat.match(/:[a-z-]+/g) ?? []).length;
}

describe('TASK-021B F5 topbar status labels + AUTO badge', () => {
  it('App SSR renders SDK/SRV tags and SUIT auto-mode badge', () => {
    const html = render(React.createElement(App));
    expect(html).toContain('class="status-tag">SDK<');
    expect(html).toContain('class="status-tag">SRV<');
    expect(html).toContain('class="auto-mode-badge">SUIT<');
    // Server dot still precedes the shard chip in the DOM.
    expect(html.indexOf('server-status-dot'))
      .toBeLessThan(html.indexOf('shard-chip'));
    expect(html.indexOf('>SDK<')).toBeLessThan(html.indexOf('location-chip'));
  });

  it('AUTO badge switches SHIP/SUIT from effectiveTab, tabs stay labelled', () => {
    const app = read('src/renderer/mfd/App.tsx');
    expect(app).toContain(
      "<span className=\"auto-mode-badge\">{effectiveTab === 'ship' ? 'SHIP' : 'SUIT'}</span>",
    );
    expect(app).toContain('title={tabDef.label} aria-label={tabDef.label}');
    expect(app).not.toContain('{tabDef.icon} {tabDef.label}');
    const layout = read('src/renderer/styles/layout.css');
    expect(layout).toContain('.topbar .status-tag');
    expect(layout).toContain('.topbar .tab-btn .auto-mode-badge');
    expect(layout).toContain('@media (max-width: 560px)');
  });
});

describe('TASK-021B F6 visible Mark Moment feedback', () => {
  it('toast renders outside the icon-only mark button', () => {
    const app = read('src/renderer/mfd/App.tsx');
    expect(app).toContain(
      '<span className="mark-feedback-toast" role="status" aria-live="polite">{markFeedback}</span>',
    );
    const markBtn = app.indexOf('btn mark-btn');
    const markClose = app.indexOf('</button>', markBtn);
    const toast = app.indexOf('mark-feedback-toast');
    expect(markBtn).toBeGreaterThan(-1);
    expect(toast).toBeGreaterThan(markClose);
    const html = render(React.createElement(App));
    const mark = html.match(/<button[^>]*mark-btn[^>]*>(.*?)<\/button>/);
    expect(mark).not.toBeNull();
    expect(mark![1]).not.toContain('mark-feedback-toast');
    // No feedback yet in SSR: no toast node.
    expect(html).not.toContain('mark-feedback-toast');
  });

  it('toast is absolutely positioned so icon buttons never shift', () => {
    const layout = read('src/renderer/styles/layout.css');
    const block = layout.slice(layout.indexOf('.mark-feedback-toast {'));
    expect(block).toContain('position: absolute;');
    expect(block).toContain('border: 1px solid var(--ok);');
    expect(block).toContain('color: var(--text-primary);');
  });
});

describe('TASK-021B F7 Settings order, auto-expand, summaries', () => {
  it('7 panels in locked order, CONNECTION first, DEBUG last', () => {
    const html = renderSettings(makeState());
    const headings = [
      '連線與日誌 CONNECTION', '外觀主題 THEME', '語音警告 VOICE',
      '警報門檻 THRESHOLDS（全域預設）', '艦船資料集 / 煞車模型 SHIP DATA',
      '視窗 / 疊加層 / 系統列', '除錯與模擬器 DEBUG / SIMULATOR',
    ];
    const positions = headings.map((h) => html.indexOf(h));
    positions.forEach((p) => { expect(p).toBeGreaterThan(-1); });
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(html.match(/class="panel"/g)).toHaveLength(7);
    expect(html.indexOf('除錯與模擬器 DEBUG / SIMULATOR'))
      .toBeLessThan(html.indexOf('settings-disclaimer'));
  });

  it('connection auto-expands disconnected, collapses connected/simulator', () => {
    const disconnected = renderSettings(makeState());
    expect(disconnected.match(/panel-toggle" aria-expanded="true"/g))
      .toHaveLength(1);
    expect(disconnected.match(/panel-toggle" aria-expanded="false"/g))
      .toHaveLength(6);

    const connected = renderSettings(makeState('zh-TW', (s) => {
      s.snapshot = { ...s.snapshot, connected: true, source: 'grpc' };
    }));
    expect(connected.match(/panel-toggle" aria-expanded="false"/g))
      .toHaveLength(7);
    expect(connected).not.toContain('panel-toggle" aria-expanded="true"');

    const simulator = renderSettings(makeState('zh-TW', (s) => {
      s.snapshot = { ...s.snapshot, source: 'simulator' };
    }));
    expect(simulator).not.toContain('panel-toggle" aria-expanded="true"');
  });

  it('all 7 panels carry summary badges in zh-TW and en (zero stray CJK)', () => {
    const zh = renderSettings(makeState('zh-TW'));
    expect(zh.match(/class="panel-summary/g)).toHaveLength(7);
    expect(zh).toContain('panel-summary tone-warn">未連線<');
    expect(zh).toContain('德系精密儀器（預設）');
    expect(zh).toContain('panel-summary tone-ok">90%<');
    expect(zh).toContain('panel-summary tone-muted">全域<');
    expect(zh).toContain('panel-summary tone-muted">--<');
    expect(zh).toContain('panel-summary tone-ok">ON<');
    expect(zh).toContain('panel-summary tone-muted">OFF<');

    const en = renderSettings(makeState('en'));
    expect(en.match(/class="panel-summary/g)).toHaveLength(7);
    expect(en).toContain('panel-summary tone-warn">OFFLINE<');
    expect(en).toContain('Instrument (Default)');
    expect(en).toContain('panel-summary tone-muted">Global<');
    expectNoStrayCjk(en);

    const connected = renderSettings(makeState('en', (s) => {
      s.snapshot = { ...s.snapshot, connected: true, source: 'grpc' };
      s.settings = { ...s.settings, voiceEnabled: false };
      s.shipData = { ...s.shipData, patch: '4.0', shipCount: 12 };
    }));
    expect(connected).toContain('panel-summary tone-ok">gRPC<');
    expect(connected).toContain('panel-summary tone-muted">Muted<');
    expect(connected).toContain('4.0 · 12 ships');
    expectNoStrayCjk(connected);
  });

  it('panel-summary CSS: margin-left auto, nowrap, tone colors', () => {
    const layout = read('src/renderer/styles/layout.css');
    const block = layout.slice(layout.indexOf('.panel-toggle .panel-summary {'));
    expect(block).toContain('margin-left: auto;');
    expect(block).toContain('white-space: nowrap;');
    expect(layout).toContain('.panel-toggle .panel-summary.tone-ok');
    expect(layout).toContain('.panel-toggle .panel-summary.tone-warn');
    expect(layout).toContain('.panel-toggle .panel-summary.tone-muted');
  });
});

describe('TASK-021B F8 onboarding finish redirect', () => {
  it('finish target: disconnected -> connection, connected/simulator -> auto', () => {
    expect(resolveOnboardingFinishTarget(false, 'none')).toBe('connection');
    expect(resolveOnboardingFinishTarget(false, 'grpc')).toBe('connection');
    expect(resolveOnboardingFinishTarget(true, 'grpc')).toBe('auto');
    expect(resolveOnboardingFinishTarget(false, 'simulator')).toBe('auto');
    expect(resolveOnboardingFinishTarget(true, 'simulator')).toBe('auto');
  });

  it('Done invokes onFinish, Skip/Escape keep onClose, App redirects', () => {
    const guide = read('src/renderer/mfd/OnboardingGuide.tsx');
    expect(guide).toContain('onFinish?: () => void;');
    expect(guide).toContain('onClick={() => (onFinish ?? onClose)()}');
    expect(guide).toContain('onClick={onClose}');
    const app = read('src/renderer/mfd/App.tsx');
    expect(app).toContain('onFinish={finishGuide}');
    expect(app).toContain("setFocusPanel('connection');");
    expect(app).toContain("setTab('settings');");
    expect(app).toContain("setTab('auto');");
  });
});

describe('TASK-021B F21 grid edit Esc exit + Done button', () => {
  it('GridEditTopbarControls renders Done beside Reset (zh-TW/en)', () => {
    const zh = render(React.createElement(GridEditTopbarControls, {
      hidden: [], onRestore: () => undefined, onReset: () => undefined,
      onDone: () => undefined,
    }));
    expect(zh).toContain('class="btn grid-done-btn"');
    expect(zh).toContain('>完成<');
    expect(zh.indexOf('grid-reset-btn')).toBeLessThan(zh.indexOf('grid-done-btn'));
    const en = render(React.createElement(GridEditTopbarControls, {
      hidden: [], onRestore: () => undefined, onReset: () => undefined,
      onDone: () => undefined, lang: 'en' as const,
    }));
    expect(en).toContain('>Done<');
  });

  it('App binds Escape respecting overlays and the confirm guard', () => {
    const app = read('src/renderer/mfd/App.tsx');
    expect(app).toContain("window.addEventListener('keydown', onKeyDown);");
    expect(app).toContain("e.key !== 'Escape' || updaterOpen || guideOpen");
    expect(app).toContain('|| resetConfirmPending) return;');
    expect(app).toContain('onDone={() => setEditMode(false)}');
    expect(app).toContain('onConfirmPendingChange={setResetConfirmPending}');
  });

  it('.grid-done-btn theme specificity >= (0,4,0) with hover state', () => {
    const shared = read('src/renderer/styles/themes/shared.css');
    const base = '.mfd-root[data-theme] .topbar .btn.grid-done-btn';
    const hover = `${base}:hover:not(:disabled)`;
    expect(shared).toContain(`${base} {`);
    expect(shared).toContain(`${hover} {`);
    expect(specificityB(base)).toBeGreaterThanOrEqual(4);
    expect(specificityB(hover)).toBeGreaterThan(specificityB(base));
    const block = shared.slice(shared.indexOf(`${base} {`));
    expect(block).toContain('background: var(--cyan);');
    expect(block).toContain('color: var(--accent-ink);');
  });
});

describe('TASK-021B F29 single language selector', () => {
  it('exactly one language select even with the theme panel expanded', () => {
    const html = renderSettings(makeState(), 'theme');
    expect(html.match(/settings-toolbar-lang/g)).toHaveLength(1);
    expect(html.match(/<select/g)).toHaveLength(1);
    const src = read('src/renderer/mfd/SettingsView.tsx');
    expect(src).not.toContain('${idPrefix}-language');
    expect(src).toContain('className="settings-toolbar-lang"');
  });
});
