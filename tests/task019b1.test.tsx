import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18N_DICT, UiLanguage } from '../src/shared/i18n';
import {
  AppState, defaultSettings, emptySnapshot, telemetryStandbyLabel,
} from '../src/shared/types';
import { controlDisabledReason } from '../src/shared/actionsCatalog';
import { ControlsView } from '../src/renderer/mfd/ControlsView';
import {
  AUEC_LABEL_PRESETS, LEDGER_LABEL_PRESETS, RecorderView,
} from '../src/renderer/mfd/RecorderView';
import { BlackBoxReplayPanel } from '../src/renderer/mfd/BlackBoxReplayPanel';
import { WebsiteView } from '../src/renderer/mfd/WebsiteView';
import {
  ONBOARDING_STEPS, OnboardingGuide,
} from '../src/renderer/mfd/OnboardingGuide';
import { OverlayApp } from '../src/renderer/overlay/OverlayApp';

// TASK-019B1: bilingual secondary views, overlay, shared helpers.

const render = (el: React.ReactElement) => renderToStaticMarkup(el);
const CJK = /[\u4e00-\u9fff]/;
const TS = Date.UTC(2026, 0, 2, 3, 4, 5);

function makeState(language: UiLanguage): AppState {
  const snapshot = emptySnapshot(TS);
  snapshot.source = 'grpc';
  snapshot.connected = true;
  snapshot.inShip = true;
  const session = {
    id: 's1', startedAt: TS, endedAt: null, shipName: 'Cutlass Black',
    startAuec: 1000, endAuec: 2000, netAuec: 1000, auecPerHour: 5000,
    hourlyEarnings: [{
      index: 1, startedAt: TS, endedAt: TS + 3_600_000,
      startAuec: 1000, endAuec: 6000, netAuec: 5000,
    }],
    activeDurationMs: 3_900_000, paused: true,
    maxSpeedMps: 300, maxG: 5, alertCount: 2,
    lastLocation: 'Port Tressler', lastContractTitle: 'Bounty',
    minServerFps: 12.5, recovered: true,
    events: [{
      id: 'e1', timestamp: TS, type: 'AUEC_CHANGE', title: 'AUEC +5000',
      auecDelta: 5000, label: undefined, missionName: 'Bounty',
    }],
    runs: [{
      id: 'r1', name: 'Run A', startedAt: TS, endedAt: null,
      startAuec: 1000, endAuec: null, netAuec: 500, auecPerHour: null,
    }],
  };
  return {
    settings: {
      ...defaultSettings(), language, actionsEnabled: true,
      simulatorScenario: 'ship_cruise',
    },
    snapshot,
    actionsState: {
      available: true,
      actions: [
        { actionName: 'v_weapon_use_lag_pips_toggle', category: '', holdable: false },
        { actionName: 'v_custom_thing', category: '', holdable: false },
      ],
      discoveredAt: TS, error: null, lastResult: null,
    },
    currentSession: session,
    sessions: [{ ...session, id: 's0', endedAt: TS }],
    activeRun: session.runs[0],
    bridge: {
      enabled: true, running: true, port: 2943,
      apiBase: 'http://127.0.0.1:2943', lastRequestAt: TS,
      lastImportAt: TS, message: '',
    },
    websiteImport: {
      blueprintsObtained: 3, blueprintsTotal: 10, trackedItems: 2,
      contractsCompleted: 4, estimatedIncomeAuec: 9000, updatedAt: TS,
    },
    topContract: { name: 'Bounty', perHourAuec: 7000 },
    topPlaystyle: { labelZh: 'Bounty Hunting', perHourAuec: 8000, completions: 6 },
    blackboxSummary: { count: 1, latest: null, capturing: true },
    blueprintReminder: null,
    overlayEditMode: true,
    gameForeground: true,
    newAlerts: [],
  } as unknown as AppState;
}

describe('TASK-019B1 dictionary', () => {
  it('key parity and no empty values', () => {
    const zhKeys = Object.keys(I18N_DICT['zh-TW']).sort();
    expect(Object.keys(I18N_DICT.en).sort()).toEqual(zhKeys);
    for (const lang of ['zh-TW', 'en'] as const) {
      for (const key of zhKeys) {
        const value = I18N_DICT[lang][key as keyof typeof I18N_DICT.en];
        expect(value.length, `${lang}:${key}`).toBeGreaterThan(0);
      }
    }
    for (const prefix of [
      'controls.', 'recorder.', 'blackbox.', 'website.',
      'onboarding.', 'overlay.', 'telemetry.', 'actions.',
    ]) {
      expect(zhKeys.some((k) => k.startsWith(prefix)), prefix).toBe(true);
    }
  });
});

describe('TASK-019B1 shared helpers', () => {
  it('telemetryStandbyLabel default zh-TW, en localized, ungated null', () => {
    const loading = emptySnapshot(TS);
    loading.source = 'grpc';
    loading.gameState = 'LOADING';
    expect(telemetryStandbyLabel(loading)).toBe('載入中 — MFD 已停用');
    expect(telemetryStandbyLabel(loading, 'zh-TW'))
      .toBe('載入中 — MFD 已停用');
    expect(telemetryStandbyLabel(loading, 'en'))
      .toBe('Loading — MFD Disabled');
    const menu = emptySnapshot(TS);
    menu.source = 'grpc';
    menu.gameState = 'FRONT_END';
    expect(telemetryStandbyLabel(menu)).toBe('主選單 — MFD 已停用');
    expect(telemetryStandbyLabel(menu, 'en'))
      .toBe('Main Menu — MFD Disabled');
    const inGame = emptySnapshot(TS);
    inGame.source = 'grpc';
    inGame.gameState = 'IN_GAME';
    expect(telemetryStandbyLabel(inGame)).toBeNull();
    expect(telemetryStandbyLabel(inGame, 'en')).toBeNull();
  });

  it('controlDisabledReason all branches default zh-TW and en', () => {
    const action = { actionName: 'v_x', category: '', holdable: false };
    const cases: [Parameters<typeof controlDisabledReason>[0], string, string][] = [
      [{ actionsEnabled: true, source: 'grpc', gameMenuBlocked: false, action: null },
        '未在 ListTriggerableActions 發現此動作',
        'Action not found in ListTriggerableActions'],
      [{ actionsEnabled: false, source: 'grpc', gameMenuBlocked: false, action },
        '控制未啟用（設定頁已關閉）',
        'Controls disabled (turned off in Settings)'],
      [{ actionsEnabled: true, source: 'simulator', gameMenuBlocked: false, action },
        'Simulator 模式停用控制',
        'Controls disabled in Simulator mode'],
      [{ actionsEnabled: true, source: 'none', gameMenuBlocked: false, action },
        'Telemetry 未連線', 'Telemetry not connected'],
      [{ actionsEnabled: true, source: 'grpc', gameMenuBlocked: true, action },
        '主選單/載入中，控制停用',
        'Main menu / loading, controls disabled'],
      [{ actionsEnabled: true, source: 'grpc', gameMenuBlocked: false, action },
        '', ''],
    ];
    for (const [input, zh, en] of cases) {
      expect(controlDisabledReason(input)).toBe(zh);
      expect(controlDisabledReason(input, 'zh-TW')).toBe(zh);
      expect(controlDisabledReason(input, 'en')).toBe(en);
    }
  });
});

describe('TASK-019B1 secondary views SSR', () => {
  it('ControlsView zh-TW legacy / en English', () => {
    const zh = render(React.createElement(ControlsView, {
      state: makeState('zh-TW'),
    }));
    expect(zh).toContain('搜尋控制項目（中/英）...');
    expect(zh).toContain('已發現 2 個動作');
    expect(zh).toContain('重新掃描');
    expect(zh).toContain('未分類（1）');
    const en = render(React.createElement(ControlsView, {
      state: makeState('en'),
    }));
    expect(en).toContain('Search controls...');
    expect(en).toContain('2 actions discovered');
    expect(en).toContain('Rescan');
    expect(en).toContain('Uncategorized (1)');
    expect(en).not.toMatch(CJK);
  });

  it('RecorderView zh-TW legacy / en English, presets contract kept', () => {
    expect([...AUEC_LABEL_PRESETS]).toEqual([
      '合約獎勵', '購物', '販售', '船艦維護', '跑商採礦', '罰單費用', '其他',
    ]);
    expect(LEDGER_LABEL_PRESETS).toBe(AUEC_LABEL_PRESETS);
    const zh = render(React.createElement(RecorderView, {
      state: makeState('zh-TW'),
    }));
    for (const copy of [
      '單趟任務／跑商計時器 RUN TIMER', '進行中航段 CURRENT SESSION',
      '結束並開新場次', '本小時累計：', '（已暫停）',
      '收支明細（標籤可編輯）', 'aria-label="展開標籤清單"',
      '事件時間軸 TIMELINE', '歷史航段 HISTORY', '未分類',
    ]) expect(zh).toContain(copy);
    const en = render(React.createElement(RecorderView, {
      state: makeState('en'),
    }));
    for (const copy of [
      'RUN TIMER', 'CURRENT SESSION', 'End &amp; Start New Session',
      'This hour:', '(Paused)', 'Ledger (labels editable)',
      'aria-label="Expand label list"', 'TIMELINE', 'HISTORY',
      'Uncategorized', 'Export JSON', 'Session Runs',
    ]) expect(en).toContain(copy);
    expect(en).not.toMatch(CJK);
  });

  it('BlackBoxReplayPanel zh-TW legacy / en English', () => {
    const zh = render(React.createElement(BlackBoxReplayPanel, {
      state: makeState('zh-TW'),
    }));
    expect(zh).toContain('黑盒子回放與標記 BLACK BOX REPLAY');
    expect(zh).toContain('標記此刻');
    expect(zh).toContain('擷取中');
    expect(zh).toContain('尚無黑盒子紀錄');
    const en = render(React.createElement(BlackBoxReplayPanel, {
      state: makeState('en'),
    }));
    expect(en).toContain('BLACK BOX REPLAY');
    expect(en).toContain('Mark Now');
    expect(en).toContain('Capturing');
    expect(en).toContain('No black box records yet');
    expect(en).not.toMatch(CJK);
  });

  it('WebsiteView zh-TW legacy / en English', () => {
    const zh = render(React.createElement(WebsiteView, {
      state: makeState('zh-TW'), update: () => undefined,
    }));
    for (const copy of [
      '收入 INCOME', '預估收入', '網站 WOLFSC TOOL', '開啟網站',
      '網站橋接 WOLFSC TOOL BRIDGE', '展開設定',
    ]) expect(zh).toContain(copy);
    const en = render(React.createElement(WebsiteView, {
      state: makeState('en'), update: () => undefined,
    }));
    for (const copy of [
      'INCOME', 'Estimated Income', 'WOLFSC TOOL', 'Open Website',
      'WOLFSC TOOL BRIDGE', 'Expand Settings', 'Basis:',
    ]) expect(en).toContain(copy);
    expect(en).not.toMatch(CJK);
  });

  it('WebsiteView expanded bridge panel en CJK-free', () => {
    const state = makeState('en');
    state.bridge = {
      enabled: false, running: false, port: 2943,
      apiBase: 'http://127.0.0.1:2943', lastRequestAt: null,
      lastImportAt: null, message: '',
    };
    const en = render(React.createElement(WebsiteView, {
      state, update: () => undefined,
    }));
    for (const copy of [
      'Enable Bridge API', 'API Address', 'Bridge Port',
      'Copy Address', 'Regenerate token', 'Connection: Off',
      'Saved website summary (blueprints 3/10, tracked items 2)',
    ]) expect(en).toContain(copy);
    expect(en).not.toMatch(CJK);
    const zhState = makeState('zh-TW');
    zhState.bridge = { ...state.bridge };
    const zh = render(React.createElement(WebsiteView, {
      state: zhState, update: () => undefined,
    }));
    expect(zh).toContain('啟用橋接 API');
    expect(zh).toContain('連線狀態：關閉');
  });

  it('OnboardingGuide default zh-TW / en localized, steps contract kept', () => {
    expect(ONBOARDING_STEPS.map((s) => [s.id, s.tab, s.panel ?? null]))
      .toEqual([
        ['connection', 'settings', 'connection'],
        ['voice', 'settings', 'voice'],
        ['window', 'settings', 'window'],
        ['focus-mute', 'auto', null],
        ['edit', 'auto', null],
      ]);
    const zh = render(React.createElement(OnboardingGuide, {
      onClose: () => undefined,
    }));
    expect(zh).toContain(ONBOARDING_STEPS[0].titleZh);
    expect(zh).toContain(ONBOARDING_STEPS[0].descriptionZh);
    expect(zh).toContain('略過');
    expect(zh).toContain('下一步');
    const en = render(React.createElement(OnboardingGuide, {
      onClose: () => undefined, lang: 'en', initialStep: 4,
    }));
    expect(en).toContain('Edit Layout');
    expect(en).toContain('Skip');
    expect(en).toContain('Back');
    expect(en).toContain('Done');
    expect(en).not.toMatch(CJK);
    const enNext = render(React.createElement(OnboardingGuide, {
      onClose: () => undefined, lang: 'en',
    }));
    expect(enNext).toContain('Telemetry Connection');
    expect(enNext).toContain('Next');
    expect(enNext).not.toMatch(CJK);
  });

  it('OverlayApp edit-mode done button zh-TW / en', () => {
    const zh = render(React.createElement(OverlayApp, {
      initialState: makeState('zh-TW'),
    }));
    expect(zh).toContain('overlay-qt-done');
    expect(zh).toContain('完成');
    const en = render(React.createElement(OverlayApp, {
      initialState: makeState('en'),
    }));
    expect(en).toContain('overlay-qt-done');
    expect(en).toContain('Done');
    expect(en).not.toContain('完成');
  });
});
