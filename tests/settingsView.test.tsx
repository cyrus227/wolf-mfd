import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SettingsView } from '../src/renderer/mfd/SettingsView';
import { AppState, defaultSettings, emptySnapshot } from '../src/shared/types';

const PANEL_HEADINGS = [
  '更新 UPDATER',
  '除錯 DEBUG LOG',
  '模擬器 SIMULATOR',
  '座艙一按一鍵 COCKPIT KEY SEND（opt-in）',
  '語音警告 VOICE',
  '警報門檻 THRESHOLDS（全域預設）',
  '艦船資料集 / 煞車模型 SHIP DATA',
  '視窗 / 疊加層 / 系統列',
  '連線與日誌 CONNECTION',
];

function makeState(overrides: Partial<AppState> = {}): AppState {
  const binding = {
    action: 'v_test', source: 'default', holdMs: 0, available: false,
    label: 'NOT BOUND', reason: '',
  };
  return {
    settings: defaultSettings(),
    snapshot: emptySnapshot(0),
    updater: {
      state: 'up-to-date', currentVersion: '0.0.0', latestVersion: null,
      notes: '', dependenciesChanged: false, message: '',
      lastCheckedAt: null, backupVersion: null,
    },
    keyBindings: {
      state: 'not-found', path: null, message: '', checkedAt: null,
      buttons: { gear: binding, vtol: binding, masterMode: binding, qt: binding },
    },
    lastKeySend: null,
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
  it('9 個 panel 標題依原順序渲染', () => {
    const html = render(makeState());
    const positions = PANEL_HEADINGS.map((h) => html.indexOf(h));
    positions.forEach((p) => expect(p).toBeGreaterThan(-1));
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(html.match(/class="panel"/g)).toHaveLength(9);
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
