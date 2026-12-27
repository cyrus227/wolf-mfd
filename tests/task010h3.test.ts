import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { readWolfCss } from './helpers/readWolfCss';
import { App, VersionBadge } from '../src/renderer/mfd/App';
import { SettingsView } from '../src/renderer/mfd/SettingsView';
import { HelpTip } from '../src/renderer/mfd/settings/HelpTip';
import {
  UpdaterPanelContent, UpdaterPopupContent,
} from '../src/renderer/mfd/settings/UpdaterDebugSection';
import { VoiceSection } from '../src/renderer/mfd/settings/VoiceSection';
import { APP_VERSION } from '../src/shared/version';
import { AppState, defaultSettings, emptySnapshot } from '../src/shared/types';

const render = (el: React.ReactElement) => renderToStaticMarkup(el);

function makeState(overrides: Partial<AppState> = {}): AppState {
  return {
    settings: defaultSettings(),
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
    ...overrides,
  } as unknown as AppState;
}

const updater = (over: Partial<AppState['updater']> = {}): AppState['updater'] => ({
  state: 'up-to-date', currentVersion: '0.1.49', latestVersion: null,
  notes: '', dependenciesChanged: false, message: '',
  lastCheckedAt: null, backupVersion: null, ...over,
});

describe('TASK-010J2B Settings 7 panels', () => {
  it('renders 7 .panel, no 更新 UPDATER; disconnected expands CONNECTION only (TASK-021B)', () => {
    const html = render(React.createElement(SettingsView, {
      state: makeState(), update: () => undefined,
    }));
    expect(html.match(/class="panel"/g)).toHaveLength(7);
    expect(html).not.toContain('更新 UPDATER');
    expect(html.match(/panel-toggle" aria-expanded="true"/g)).toHaveLength(1);
    expect(html.match(/panel-toggle" aria-expanded="false"/g)).toHaveLength(6);
    const headings = [
      '連線與日誌 CONNECTION', '外觀主題 THEME', '語音警告 VOICE',
      '警報門檻 THRESHOLDS（全域預設）', '艦船資料集 / 煞車模型 SHIP DATA',
      '視窗 / 疊加層 / 系統列', '除錯與模擬器 DEBUG / SIMULATOR',
    ];
    const positions = headings.map((h) => html.indexOf(h));
    positions.forEach((p) => { expect(p).toBeGreaterThan(-1); });
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    // Connected: all 7 collapsed.
    const connected = makeState();
    connected.snapshot = { ...connected.snapshot, connected: true, source: 'grpc' };
    const htmlConnected = render(React.createElement(SettingsView, {
      state: connected, update: () => undefined,
    }));
    expect(htmlConnected.match(/panel-toggle" aria-expanded="false"/g)).toHaveLength(7);
    expect(htmlConnected).not.toContain('panel-toggle" aria-expanded="true"');
  });

  it('simulatorScenario non-null auto-expands merged Debug panel only (1 true, 6 false)', () => {
    const s = makeState();
    s.settings = { ...s.settings, simulatorScenario: 'ship_cruise' };
    s.snapshot = { ...s.snapshot, source: 'simulator' };
    const html = render(React.createElement(SettingsView, {
      state: s, update: () => undefined,
    }));
    // panel toggles only (expanded Simulator also renders a HelpTip button)
    expect(html.match(/panel-toggle" aria-expanded="true"/g)).toHaveLength(1);
    expect(html.match(/panel-toggle" aria-expanded="false"/g)).toHaveLength(6);
  });
});

describe('TASK-010H3 VoiceSection cleanup', () => {
  it('expanded: zero 遊戲已有音效 / 預設關, cue key in title, HelpTip present', () => {
    const html = render(React.createElement(VoiceSection, {
      settings: defaultSettings(), customAudioDir: '/tmp/custom-audio',
      update: () => undefined,
      voicePanel: { open: true, onToggle: () => undefined },
    }));
    expect(html).not.toContain('遊戲已有音效');
    expect(html).not.toContain('預設關');
    expect(html).toContain('cue-row');
    expect(html).toContain('title="terrain — Experimental（實驗性功能，可能誤報）"');
    expect(html).toContain('help-tip-btn');
    // dynamic status stays visible
    expect(html).toContain('/tmp/custom-audio');
  });
});

describe('TASK-010H3 HelpTip', () => {
  it('renders ? button with aria-label/expanded and tooltip popover text', () => {
    const html = render(React.createElement(HelpTip, { text: '詳細說明文字' }));
    expect(html).toContain('class="help-tip"');
    expect(html).toContain('help-tip-btn');
    expect(html).toContain('type="button"');
    expect(html).toContain('aria-label="說明"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('>?<');
    expect(html).toContain('help-tip-popover');
    expect(html).toContain('role="tooltip"');
    expect(html).toContain('詳細說明文字');
  });

  it('custom label overrides aria-label', () => {
    const html = render(React.createElement(HelpTip, {
      text: 'x', label: '自訂說明',
    }));
    expect(html).toContain('aria-label="自訂說明"');
  });
});

describe('TASK-010H3 UpdaterPopupContent', () => {
  it('renders backup info and all three actions without redundant up-to-date text', () => {
    const html = render(React.createElement(UpdaterPopupContent, {
      updater: updater({
        state: 'up-to-date', latestVersion: '0.1.49',
        backupVersion: '0.1.48', message: '已是最新版 v0.1.49',
      }),
    }));
    expect(html).not.toContain('目前 v0.1.49');
    expect(html).not.toContain('最新 v0.1.49');
    expect(html).not.toContain('已是最新版 v0.1.49');
    expect(html).toContain('可回復 v0.1.48');
    expect(html).toContain('檢查更新');
    expect(html).toContain('更新並重啟');
    expect(html).toContain('回復上一版');
    expect(html).not.toContain('相依變更確認');
  });

  it('相依變更確認 only when dependenciesChanged && state !== up-to-date', () => {
    const shown = render(React.createElement(UpdaterPopupContent, {
      updater: updater({ dependenciesChanged: true, state: 'available' }),
    }));
    expect(shown).toContain('相依變更確認');
    const confirmState = render(React.createElement(UpdaterPopupContent, {
      updater: updater({
        dependenciesChanged: true, state: 'needs-dependency-confirm',
      }),
    }));
    expect(confirmState).toContain('相依變更確認');
    const upToDate = render(React.createElement(UpdaterPopupContent, {
      updater: updater({ dependenciesChanged: true, state: 'up-to-date' }),
    }));
    expect(upToDate).not.toContain('相依變更確認');
    const noDeps = render(React.createElement(UpdaterPopupContent, {
      updater: updater({ dependenciesChanged: false, state: 'available' }),
    }));
    expect(noDeps).not.toContain('相依變更確認');
  });

  it('UpdaterPanelContent alias is the same component', () => {
    expect(UpdaterPanelContent).toBe(UpdaterPopupContent);
  });
});

describe('TASK-010H3 title-bar version badge', () => {
  it('App renders clickable .app-version-btn with v{APP_VERSION}', () => {
    const html = render(React.createElement(App));
    expect(html).toContain('app-version-btn');
    expect(html).toContain(`v${APP_VERSION}`);
    expect(html).toContain('aria-haspopup="dialog"');
    expect(html).not.toContain('新版 v');
    expect(html).not.toContain('updater-popup');
  });

  it('has-update class + arrow when update available', () => {
    const html = render(React.createElement(VersionBadge, {
      hasUpdate: true, open: false, onToggle: () => undefined,
    }));
    expect(html).toContain('app-version-btn has-update');
    expect(html).toContain(`v${APP_VERSION} ↑`);
    const plain = render(React.createElement(VersionBadge, {
      hasUpdate: false, open: true, onToggle: () => undefined,
    }));
    expect(plain).not.toContain('has-update');
    expect(plain).toContain('aria-expanded="true"');
  });
});

describe('TASK-010H3 wolf.css', () => {
  const css = readWolfCss();
  const h3 = css.slice(css.indexOf('TASK-010H3'));

  it('auto-fill cue-grid >=640px, 2-column <640px, compact rows', () => {
    expect(h3).toContain('@media (min-width: 640px)');
    expect(h3).toContain('grid-template-columns: repeat(auto-fill, minmax(220px, 1fr))');
    expect(h3).toContain('@media (max-width: 639px)');
    expect(h3).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))');
    expect(h3).toContain('gap: 5px 6px');
    expect(h3).toContain('padding: 4px 6px');
    expect(h3).toContain('font-size: 12px');
    expect(h3).toContain('min-width: 0');
  });

  it('thinner threshold .num-input (60px, 3px 5px padding) + topbar z-index', () => {
    expect(h3).toContain('.settings-page .threshold-row input.num-input { width: 60px; padding: 3px 5px;');
    expect(h3).toContain('.mfd-root .topbar { z-index: 30; }');
  });

  it('help-tip popover hover/focus/open reveal + updater popup styles', () => {
    expect(h3).toContain('.help-tip-popover');
    expect(h3).toContain('.help-tip:hover .help-tip-popover');
    expect(h3).toContain('.help-tip:focus-within .help-tip-popover');
    expect(h3).toContain('.help-tip.open .help-tip-popover');
    expect(h3).toContain('.updater-popup');
    expect(h3).toContain('.app-version-btn.has-update');
    expect(h3).toContain(':focus-visible');
    expect(h3).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('zero clip-path, zero external URLs in whole stylesheet', () => {
    expect(css).not.toContain('clip-path');
    expect(css).not.toMatch(/https?:\/\//);
    expect(h3).not.toContain('clip-path');
  });
});
