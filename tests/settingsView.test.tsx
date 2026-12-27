import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SettingsView } from '../src/renderer/mfd/SettingsView';
import { AppState, defaultSettings, emptySnapshot } from '../src/shared/types';

// TASK-021B (F7): CONNECTION first, DEBUG / SIMULATOR last.
const PANEL_HEADINGS = [
  '連線與日誌 CONNECTION',
  '外觀主題 THEME',
  '語音警告 VOICE',
  '警報門檻 THRESHOLDS（全域預設）',
  '艦船資料集 / 煞車模型 SHIP DATA',
  '視窗 / 疊加層 / 系統列',
  '除錯與模擬器 DEBUG / SIMULATOR',
];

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

const render = (state: AppState) =>
  renderToStaticMarkup(<SettingsView state={state} update={() => undefined} />);

describe('SettingsView 分解後 SSR smoke', () => {
  it('7 個 panel 標題依序渲染（含獨立外觀主題面板）', () => {
    const html = render(makeState());
    const positions = PANEL_HEADINGS.map((h) => html.indexOf(h));
    positions.forEach((p) => {
      expect(p).toBeGreaterThan(-1);
    });
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(html.match(/class="panel"/g)).toHaveLength(7);
    expect(html).not.toContain('更新 UPDATER');
  });

  it('模擬提示僅 simulatorScenario 非 null 時顯示', () => {
    expect(render(makeState())).not.toContain('模擬啟用中');
    const on = makeState();
    on.settings = { ...on.settings, simulatorScenario: 'ship_cruise' };
    expect(render(on)).toContain('模擬啟用中');
  });

  it('updater 不在 Settings：相依確認不渲染（移至頂欄 popup）', () => {
    const available = makeState();
    available.updater = { ...available.updater, dependenciesChanged: true, state: 'available' };
    expect(render(available)).not.toContain('相依變更確認');
    expect(render(available)).not.toContain('檢查更新');
  });
});

describe('SettingsView 可摺疊面板（TASK-008C）', () => {
  it('未連線預設只展開 CONNECTION（TASK-021B F7），其餘摺疊', () => {
    const html = render(makeState());
    expect(html.match(/panel-toggle" aria-expanded="true"/g)).toHaveLength(1);
    expect(html.match(/panel-toggle" aria-expanded="false"/g)).toHaveLength(6);
    expect(html).toContain('全部展開');
    expect(html).toContain('全部摺疊');
    // CONNECTION body 已展開；其餘面板 body 代表字串不出現
    expect(html).toContain('執行檢查');
    expect(html).not.toContain('檢查更新');
    expect(html).not.toContain('主音量');
    expect(html).not.toContain('還原全域預設');
  });

  it('已連線預設 7 面板全摺疊（TASK-021B F7）', () => {
    const s = makeState();
    s.snapshot = { ...s.snapshot, connected: true, source: 'grpc' };
    const html = render(s);
    expect(html.match(/panel-toggle" aria-expanded="false"/g)).toHaveLength(7);
    expect(html).not.toContain('panel-toggle" aria-expanded="true"');
  });

  it('Updater available 不再自動展開任何 Settings 面板', () => {
    const s = makeState();
    s.snapshot = { ...s.snapshot, connected: true, source: 'grpc' };
    s.updater = {
      ...s.updater, state: 'needs-dependency-confirm',
      latestVersion: '9.9.9', dependenciesChanged: true,
    };
    const html = render(s);
    expect(html).not.toContain('panel-toggle" aria-expanded="true"');
    expect(html.match(/panel-toggle" aria-expanded="false"/g)).toHaveLength(7);
  });

  it('Simulator 啟用時自動展開該面板', () => {
    const s = makeState();
    s.settings = { ...s.settings, simulatorScenario: 'ship_cruise' };
    s.snapshot = { ...s.snapshot, source: 'simulator' };
    const html = render(s);
    // panel toggles only (expanded Simulator also renders a HelpTip button)
    expect(html.match(/panel-toggle" aria-expanded="true"/g)).toHaveLength(1);
    expect(html.match(/panel-toggle" aria-expanded="false"/g)).toHaveLength(6);
    expect(html).toContain('模擬啟用中');
  });
});
