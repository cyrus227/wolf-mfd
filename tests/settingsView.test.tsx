import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SettingsView } from '../src/renderer/mfd/SettingsView';
import { AppState, defaultSettings, emptySnapshot } from '../src/shared/types';

const PANEL_HEADINGS = [
  '更新 UPDATER',
  '除錯 DEBUG LOG',
  '模擬器 SIMULATOR',
  '語音警告 VOICE',
  '警報門檻 THRESHOLDS（全域預設）',
  '艦船資料集 / 煞車模型 SHIP DATA',
  '視窗 / 疊加層 / 系統列',
  '連線與日誌 CONNECTION',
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
  it('8 個 panel 標題依原順序渲染', () => {
    const html = render(makeState());
    const positions = PANEL_HEADINGS.map((h) => html.indexOf(h));
    positions.forEach((p) => expect(p).toBeGreaterThan(-1));
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(html.match(/class="panel"/g)).toHaveLength(8);
  });

  it('模擬提示僅 simulatorScenario 非 null 時顯示', () => {
    expect(render(makeState())).not.toContain('模擬啟用中');
    const on = makeState();
    on.settings = { ...on.settings, simulatorScenario: 'ship_cruise' };
    expect(render(on)).toContain('模擬啟用中');
  });

  it('相依確認勾選僅 dependenciesChanged 且非 up-to-date 時顯示', () => {
    expect(render(makeState())).not.toContain('相依變更確認');
    const upToDate = makeState();
    upToDate.updater = { ...upToDate.updater, dependenciesChanged: true, state: 'up-to-date' };
    expect(render(upToDate)).not.toContain('相依變更確認');
    const available = makeState();
    available.updater = { ...available.updater, dependenciesChanged: true, state: 'available' };
    expect(render(available)).toContain('相依變更確認');
  });
});

describe('SettingsView 可摺疊面板（TASK-008C）', () => {
  it('預設 8 面板全摺疊，內容不渲染，工具列存在', () => {
    const html = render(makeState());
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(8);
    expect(html).not.toContain('aria-expanded="true"');
    expect(html).toContain('全部展開');
    expect(html).toContain('全部摺疊');
    // 各面板 body 代表字串（標題列以外）預設不出現
    expect(html).not.toContain('檢查更新');
    expect(html).not.toContain('主音量');
    expect(html).not.toContain('還原全域預設');
    expect(html).not.toContain('執行檢查');
  });

  it('Updater 非 up-to-date 時自動展開該面板', () => {
    const s = makeState();
    s.updater = { ...s.updater, state: 'available', latestVersion: '9.9.9' };
    const html = render(s);
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(1);
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(7);
    expect(html).toContain('檢查更新');
  });

  it('Updater dependenciesChanged 時自動展開該面板', () => {
    const s = makeState();
    s.updater = { ...s.updater, dependenciesChanged: true, state: 'needs-dependency-confirm' };
    const html = render(s);
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(1);
    expect(html).toContain('相依變更確認');
  });

  it('Simulator 啟用時自動展開該面板', () => {
    const s = makeState();
    s.settings = { ...s.settings, simulatorScenario: 'ship_cruise' };
    const html = render(s);
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(1);
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(7);
    expect(html).toContain('模擬啟用中');
  });
});
