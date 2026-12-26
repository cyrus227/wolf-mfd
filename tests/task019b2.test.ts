import React from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  I18N_DICT, hotkeyPresetLabel, simulatorScenarioLabel, t, themeDesc,
  themeLabel, voiceCueCategory, voiceCueLabel,
} from '../src/shared/i18n';
import {
  AppState, MARK_MOMENT_HOTKEY_PRESETS, MFD_THEMES, SIMULATOR_SCENARIOS,
  UiLanguage, VOICE_CUES, defaultSettings, emptySnapshot,
} from '../src/shared/types';
import {
  SETTINGS_PANEL_KEYWORDS, SettingsView,
} from '../src/renderer/mfd/SettingsView';
import { HelpTip } from '../src/renderer/mfd/settings/HelpTip';
import {
  UpdaterDebugSection, UpdaterPanelContent, UpdaterPopupContent,
} from '../src/renderer/mfd/settings/UpdaterDebugSection';
import { VoiceSection } from '../src/renderer/mfd/settings/VoiceSection';
import { VoicePackManager } from '../src/renderer/mfd/settings/VoicePackManager';
import {
  ThresholdsShipSection,
} from '../src/renderer/mfd/settings/ThresholdsShipSection';
import {
  ConnectionSection,
} from '../src/renderer/mfd/settings/ConnectionSection';

// TASK-019B2: bilingual Settings + all 6 Settings sub-sections.
// zh-TW (or omitted lang) preserves legacy copy; en renders concise
// English with zero stray CJK except the language selector label
// 'Language / 介面語言' and the '繁體中文' option.

const render = (el: React.ReactElement) => renderToStaticMarkup(el);
const CJK = /[\u4e00-\u9fff]/;
const open = { open: true, onToggle: () => undefined };

function expectNoStrayCjk(html: string) {
  const stripped = html
    .split('Language / 介面語言').join('')
    .split('繁體中文').join('');
  expect(stripped).not.toMatch(CJK);
}

function makeState(
  language: UiLanguage,
  mutate?: (state: AppState) => void,
): AppState {
  const snapshot = emptySnapshot(0);
  snapshot.shipName = 'Cutlass Black';
  const state = {
    settings: { ...defaultSettings(), language },
    snapshot,
    updater: {
      state: 'available', currentVersion: '0.1.0', latestVersion: '0.2.0',
      notes: '', dependenciesChanged: true, message: '',
      lastCheckedAt: null, backupVersion: '0.0.9',
    },
    connection: {
      grpcState: 'connected', grpcMessage: '', gameLogState: 'disabled',
      gameLogPath: '', gameLogMessage: '', customAudioDir: 'custom-audio',
      userDataDir: '',
    },
    localization: { state: 'not-found', lang: null, mappedContracts: 0, message: '' },
    shipData: {
      patch: '4.0', fetchedAt: '2026-01-01', sources: ['SCMDB'],
      shipCount: 10, withDecelCount: 8, shipNames: ['Cutlass Black'],
      latestPatch: '4.1', updateState: 'idle', message: '',
    },
    actionsState: {
      available: true, actions: [], discoveredAt: 0, error: null,
      lastResult: null,
    },
  } as unknown as AppState;
  mutate?.(state);
  return state;
}

describe('TASK-019B2 i18n dictionary + catalog helpers', () => {
  it('dictionary parity, non-empty, en values carry no CJK but the selector', () => {
    const zhKeys = Object.keys(I18N_DICT['zh-TW']).sort();
    expect(Object.keys(I18N_DICT.en).sort()).toEqual(zhKeys);
    for (const key of zhKeys) {
      const k = key as keyof typeof I18N_DICT.en;
      expect(I18N_DICT['zh-TW'][k].length, `zh-TW:${key}`).toBeGreaterThan(0);
      expect(I18N_DICT.en[k].length, `en:${key}`).toBeGreaterThan(0);
      if (key !== 'settings.languageLabel') {
        expect(I18N_DICT.en[k], `en:${key}`).not.toMatch(CJK);
      }
    }
    expect(t('en', 'settings.debug.title')).toBe('DEBUG / SIMULATOR');
    expect(t(undefined, 'settings.debug.title'))
      .toBe('除錯與模擬器 DEBUG / SIMULATOR');
    expect(t('en', 'settings.simulator.title')).toBe('SIMULATOR');
  });

  it('every VOICE_CUES category/key covered in English, zh-TW exact', () => {
    const categories = [...new Set(VOICE_CUES.map((c) => c.categoryZh))];
    expect(categories.length).toBeGreaterThan(0);
    for (const category of categories) {
      expect(voiceCueCategory('zh-TW', category)).toBe(category);
      expect(voiceCueCategory(undefined, category)).toBe(category);
      expect(voiceCueCategory('en', category)).not.toMatch(CJK);
      expect(voiceCueCategory('en', category)).not.toBe(category);
    }
    for (const cue of VOICE_CUES) {
      expect(voiceCueLabel('zh-TW', cue)).toBe(cue.labelZh);
      expect(voiceCueLabel(undefined, cue)).toBe(cue.labelZh);
      expect(voiceCueLabel('en', cue), cue.key).not.toMatch(CJK);
      expect(voiceCueLabel('en', cue), cue.key).not.toBe(cue.labelZh);
    }
  });

  it('theme / simulator / hotkey helpers preserve zh-TW, translate en', () => {
    for (const theme of MFD_THEMES) {
      expect(themeLabel('zh-TW', theme)).toBe(theme.labelZh);
      expect(themeLabel('en', theme)).toBe(theme.labelEn);
      expect(themeDesc('zh-TW', theme)).toBe(theme.descZh);
      expect(themeDesc('en', theme)).toBe(theme.descEn);
    }
    for (const scenario of SIMULATOR_SCENARIOS) {
      expect(simulatorScenarioLabel('zh-TW', scenario)).toBe(scenario.labelZh);
      expect(simulatorScenarioLabel(undefined, scenario)).toBe(scenario.labelZh);
      expect(simulatorScenarioLabel('en', scenario)).not.toMatch(CJK);
    }
    for (const preset of MARK_MOMENT_HOTKEY_PRESETS) {
      expect(hotkeyPresetLabel('zh-TW', preset)).toBe(preset.labelZh);
      expect(hotkeyPresetLabel('en', preset)).not.toMatch(CJK);
    }
    expect(hotkeyPresetLabel('en', MARK_MOMENT_HOTKEY_PRESETS[0]))
      .toBe('Off (default)');
  });

  it('Settings search keywords stay bilingual (cue/theme/scenario names)', () => {
    for (const cue of VOICE_CUES) {
      expect(SETTINGS_PANEL_KEYWORDS.voice).toContain(cue.labelZh);
      expect(SETTINGS_PANEL_KEYWORDS.voice).toContain(voiceCueLabel('en', cue));
      expect(SETTINGS_PANEL_KEYWORDS.voice)
        .toContain(voiceCueCategory('en', cue.categoryZh));
    }
    for (const theme of MFD_THEMES) {
      expect(SETTINGS_PANEL_KEYWORDS.theme).toContain(themeLabel('en', theme));
    }
    for (const scenario of SIMULATOR_SCENARIOS) {
      expect(SETTINGS_PANEL_KEYWORDS.debug)
        .toContain(simulatorScenarioLabel('en', scenario));
    }
  });

  it('App passes lang to the title-bar UpdaterPopupContent', () => {
    const app = readFileSync(
      new URL('../src/renderer/mfd/App.tsx', import.meta.url), 'utf8',
    ).replace(/\r\n/g, '\n');
    expect(app).toContain(
      '<UpdaterPopupContent updater={state.updater} lang={lang}',
    );
  });

  it('removed cues never reappear in VoiceSection or i18n', () => {
    for (const path of [
      '../src/renderer/mfd/settings/VoiceSection.tsx',
      '../src/shared/i18n.ts',
    ]) {
      const src = readFileSync(new URL(path, import.meta.url), 'utf8');
      for (const banned of ['pull_up', 'brake_now', 'PULL UP', 'BRAKE NOW']) {
        expect(src, `${path}:${banned}`).not.toContain(banned);
      }
    }
  });
});

describe('TASK-019B2 SettingsView SSR', () => {
  it('zh-TW: 7 panels, legacy headings/placeholder/disclaimer', () => {
    const html = render(React.createElement(SettingsView, {
      state: makeState('zh-TW'), update: () => undefined,
    }));
    expect(html.match(/class="panel"/g)).toHaveLength(7);
    expect(html).toContain('settings-disclaimer');
    for (const heading of [
      '除錯與模擬器 DEBUG / SIMULATOR', '外觀主題 THEME', '語音警告 VOICE',
      '警報門檻 THRESHOLDS（全域預設）', '艦船資料集 / 煞車模型 SHIP DATA',
      '視窗 / 疊加層 / 系統列', '連線與日誌 CONNECTION',
    ]) {
      expect(html).toContain(heading);
    }
    expect(html).toContain('搜尋設定或語音（中/英）...');
    expect(html).toContain('關於與免責聲明');
  });

  it('en: 7 panels, English headings/placeholder/disclaimer, zero stray CJK', () => {
    const html = render(React.createElement(SettingsView, {
      state: makeState('en'), update: () => undefined,
    }));
    expect(html.match(/class="panel"/g)).toHaveLength(7);
    expect(html).toContain('settings-disclaimer');
    for (const heading of [
      'DEBUG / SIMULATOR', 'THEME', 'VOICE', 'THRESHOLDS', 'SHIP DATA',
      'WINDOW / OVERLAY', 'CONNECTION',
    ]) {
      expect(html).toContain(`>${heading}<`);
    }
    expect(html).toContain('Search settings or voice...');
    expect(html).toContain('Expand All');
    expect(html).toContain('About &amp; Disclaimer');
    expectNoStrayCjk(html);
  });

  it('en theme panel: English theme names/descriptions, selector exceptions only', () => {
    const html = render(React.createElement(SettingsView, {
      state: makeState('en'), update: () => undefined, tourPanel: 'theme',
    }));
    expect(html).toContain('Language / 介面語言');
    expect(html).toContain('繁體中文');
    expect(html).toContain('Instrument (Default)');
    expect(html).toContain('Motorsport Pitwall');
    expect(html).toContain('Apply Theme');
    expectNoStrayCjk(html);
  });

  it('en simulator + window panels: English scenario/QT copy, zero CJK', () => {
    const sim = render(React.createElement(SettingsView, {
      state: makeState('en', (s) => {
        s.settings.simulatorScenario = 'ship_cruise';
      }),
      update: () => undefined,
    }));
    expect(sim).toContain('>SIMULATOR<');
    expect(sim).toContain('Ship Cruise');
    expect(sim).toContain('Off (live only)');
    expectNoStrayCjk(sim);

    const win = render(React.createElement(SettingsView, {
      state: makeState('en'), update: () => undefined, tourPanel: 'window',
    }));
    expect(win).toContain('Critical Alert Overlay (Main Display)');
    expect(win).toContain('QT Overlay Customization');
    expect(win).toContain('Off (default)');
    expectNoStrayCjk(win);
  });
});

describe('TASK-019B2 Settings sub-sections SSR', () => {
  it('HelpTip: en Help, default 說明, explicit label wins', () => {
    const en = render(React.createElement(HelpTip, {
      text: 'details', lang: 'en',
    }));
    expect(en).toContain('aria-label="Help"');
    expectNoStrayCjk(en);
    const zh = render(React.createElement(HelpTip, { text: 'details' }));
    expect(zh).toContain('aria-label="說明"');
    const custom = render(React.createElement(HelpTip, {
      text: 'details', label: 'Custom', lang: 'en',
    }));
    expect(custom).toContain('aria-label="Custom"');
  });

  it('UpdaterPopupContent + UpdaterDebugSection en/default, alias intact', () => {
    expect(UpdaterPanelContent).toBe(UpdaterPopupContent);
    const state = makeState('en');
    const en = render(React.createElement(UpdaterPopupContent, {
      updater: state.updater, lang: 'en',
    }));
    expect(en).toContain('Version');
    expect(en).toContain('Restore available v0.0.9');
    expect(en).toContain('Dependency Change Confirmation');
    expect(en).toContain('Check for Updates');
    expect(en).toContain('Update &amp; Restart');
    expect(en).toContain('Restore Previous Version');
    expectNoStrayCjk(en);
    const zh = render(React.createElement(UpdaterPopupContent, {
      updater: state.updater,
    }));
    expect(zh).toContain('可回復 v0.0.9');
    expect(zh).toContain('相依變更確認');
    expect(zh).toContain('檢查更新');

    const debugEn = render(React.createElement(UpdaterDebugSection, {
      snapshot: state.snapshot, debugPanel: open, lang: 'en',
    }, React.createElement('div', null, 'child-slot')));
    expect(debugEn).toContain('DEBUG / SIMULATOR');
    expect(debugEn).toContain('Export Debug Log');
    expect(debugEn).toContain('game.debug Live Diagnostics (5.0)');
    expect(debugEn).toContain('child-slot');
    expectNoStrayCjk(debugEn);
    const debugZh = render(React.createElement(UpdaterDebugSection, {
      snapshot: state.snapshot, debugPanel: open,
    }));
    expect(debugZh).toContain('除錯與模擬器 DEBUG / SIMULATOR');
    expect(debugZh).toContain('匯出除錯 log');
  });

  it('VoiceSection en/default + bilingual cue search', () => {
    const en = render(React.createElement(VoiceSection, {
      settings: makeState('en').settings, customAudioDir: 'custom-audio',
      update: () => undefined, voicePanel: open, lang: 'en',
    }));
    expect(en).toContain('>VOICE<');
    expect(en).toContain('Enable Voice Alerts');
    expect(en).toContain('Auto (English female voice preferred)');
    expect(en).toContain('Ship Alerts');
    expect(en).toContain('Shields Critical');
    expect(en).toContain(
      'title="terrain — Experimental (may false-trigger)"',
    );
    expect(en).toContain('title="Preview shields_critical"');
    expect(en).toContain('VOICE PACK');
    expectNoStrayCjk(en);

    const zh = render(React.createElement(VoiceSection, {
      settings: defaultSettings(), customAudioDir: 'custom-audio',
      update: () => undefined, voicePanel: open,
    }));
    expect(zh).toContain('語音警告 VOICE');
    expect(zh).toContain('護盾危急');
    expect(zh).toContain('title="terrain — Experimental（實驗性功能，可能誤報）"');

    for (const query of ['Shields Critical', '護盾危急', 'Ship Alerts']) {
      const filtered = render(React.createElement(VoiceSection, {
        settings: makeState('en').settings, customAudioDir: '',
        update: () => undefined, voicePanel: open, lang: 'en',
        searchQuery: query,
      }));
      expect(filtered, query).toContain('Shields Critical');
      expect(filtered, query).not.toContain('Blueprint Drop Reminder');
    }
  });

  it('VoicePackManager en/default, no .panel, SSR without mfdApi', () => {
    const en = render(React.createElement(VoicePackManager, { lang: 'en' }));
    expect(en).toContain('VOICE PACK');
    expect(en).toContain('Default Voice Pack (68)');
    expect(en).toContain('Optional Voice Pack (24)');
    expect(en).toContain('Rescan');
    expect(en).toContain('Import Audio Files');
    expect(en).toContain('Import ZIP');
    expect(en).not.toContain('class="panel"');
    expectNoStrayCjk(en);
    const zh = render(React.createElement(VoicePackManager));
    expect(zh).toContain('自訂語音包 VOICE PACK');
    expect(zh).toContain('預設語音包（68）');
    expect(zh).not.toContain('class="panel"');
  });

  it('ThresholdsShipSection en/default', () => {
    const state = makeState('en');
    const en = render(React.createElement(ThresholdsShipSection, {
      settings: state.settings, shipName: 'Cutlass Black',
      shipData: state.shipData, update: () => undefined,
      thresholdsPanel: open, shipDataPanel: open, lang: 'en',
    }));
    expect(en).toContain('>THRESHOLDS<');
    expect(en).toContain('Shield Low Threshold %');
    expect(en).toContain('PER-SHIP PROFILE');
    expect(en).toContain('>SHIP DATA<');
    expect(en).toContain('Auto-detect');
    expect(en).toContain('Dataset Status');
    expectNoStrayCjk(en);
    const zh = render(React.createElement(ThresholdsShipSection, {
      settings: state.settings, shipName: 'Cutlass Black',
      shipData: state.shipData, update: () => undefined,
      thresholdsPanel: open, shipDataPanel: open,
    }));
    expect(zh).toContain('警報門檻 THRESHOLDS（全域預設）');
    expect(zh).toContain('護盾偏低門檻 %');
    expect(zh).toContain('艦船資料集 / 煞車模型 SHIP DATA');
  });

  it('ConnectionSection en/default incl. USER.cfg guide', () => {
    const state = makeState('en');
    const en = render(React.createElement(ConnectionSection, {
      settings: state.settings, connection: state.connection,
      localization: state.localization, snapshot: state.snapshot,
      update: () => undefined, actionsState: state.actionsState,
      connectionPanel: open, lang: 'en',
    }));
    expect(en).toContain('>CONNECTION<');
    expect(en).toContain('Telemetry Connection Wizard');
    expect(en).toContain('Run Check');
    expect(en).toContain('Enable Cockpit Controls');
    expect(en).toContain('USER.cfg / Setup Guide');
    expect(en).toContain('server.game.telemetry.enabled = 1');
    expect(en).toContain('Copy Guide Text');
    expectNoStrayCjk(en);
    const zh = render(React.createElement(ConnectionSection, {
      settings: state.settings, connection: state.connection,
      localization: state.localization, snapshot: state.snapshot,
      update: () => undefined, actionsState: state.actionsState,
      connectionPanel: open,
    }));
    expect(zh).toContain('連線與日誌 CONNECTION');
    expect(zh).toContain('Telemetry 連線精靈');
    expect(zh).toContain('USER.cfg / 啟用指南');
    expect(zh).toContain('server.game.telemetry.enabled = 1');
  });
});
