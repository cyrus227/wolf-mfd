import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_UI_LANGUAGE, I18N_DICT, UI_LANGUAGE_OPTIONS,
  normalizeUiLanguage, t, uiLangFromState,
} from '../src/shared/i18n';
import {
  AppState, UiLanguage, defaultSettings, emptySnapshot, mergeSettings,
} from '../src/shared/types';
import { ShipMfdView } from '../src/renderer/mfd/ShipMfdView';
import { SuitHudView } from '../src/renderer/mfd/SuitHudView';
import {
  SETTINGS_PANEL_KEYWORDS, SettingsView,
} from '../src/renderer/mfd/SettingsView';

// TASK-019A: bilingual UI core (zh-TW default / en), Settings
// language switcher, App shell + Ship/Suit primary views.

const render = (el: React.ReactElement) => renderToStaticMarkup(el);
const CJK = /[\u4e00-\u9fff]/;

function makeState(
  language: UiLanguage,
  mutate?: (state: AppState) => void,
): AppState {
  const snapshot = emptySnapshot(0);
  snapshot.source = 'grpc';
  snapshot.connected = true;
  snapshot.inShip = true;
  snapshot.shipName = 'Cutlass Black';
  snapshot.location = 'Port Tressler';
  const state = {
    settings: { ...defaultSettings(), language },
    snapshot,
    connection: {
      grpcState: 'connected', grpcMessage: '', gameLogState: 'disabled',
      gameLogPath: '', gameLogMessage: '', customAudioDir: '', userDataDir: '',
    },
    localization: { state: 'not-found', lang: null, mappedContracts: 0, message: '' },
    shipData: {
      patch: null, fetchedAt: '', sources: [], shipCount: 0, withDecelCount: 0,
      shipNames: [], latestPatch: null, updateState: 'idle', message: '',
    },
    actionsState: {
      available: true, actions: [], discoveredAt: 0, error: null, lastResult: null,
    },
  } as unknown as AppState;
  mutate?.(state);
  return state;
}

describe('TASK-019A i18n core', () => {
  it('normalizeUiLanguage: only exact en stays en', () => {
    expect(normalizeUiLanguage('en')).toBe('en');
    expect(normalizeUiLanguage('zh-TW')).toBe('zh-TW');
    expect(normalizeUiLanguage('fr')).toBe('zh-TW');
    expect(normalizeUiLanguage(undefined)).toBe('zh-TW');
    expect(normalizeUiLanguage(null)).toBe('zh-TW');
    expect(DEFAULT_UI_LANGUAGE).toBe('zh-TW');
    expect(UI_LANGUAGE_OPTIONS).toEqual([
      { id: 'zh-TW', label: '繁體中文' },
      { id: 'en', label: 'English' },
    ]);
  });

  it('dictionary key parity and non-empty values', () => {
    const zhKeys = Object.keys(I18N_DICT['zh-TW']).sort();
    const enKeys = Object.keys(I18N_DICT.en).sort();
    expect(enKeys).toEqual(zhKeys);
    for (const lang of ['zh-TW', 'en'] as const) {
      for (const key of zhKeys) {
        const value = I18N_DICT[lang][key as keyof typeof I18N_DICT.en];
        expect(value.length, `${lang}:${key}`).toBeGreaterThan(0);
      }
    }
  });

  it('t interpolation and fallback', () => {
    expect(t('en', 'suit.slot', { n: 3 })).toBe('Slot 3');
    expect(t('zh-TW', 'suit.slot', { n: 3 })).toBe('槽位 3');
    expect(t(undefined, 'suit.slot', { n: 3 })).toBe('槽位 3');
    expect(t('en', 'suit.slot')).toBe('Slot {n}');
    expect(t('en', 'suit.slot', { other: 1 })).toBe('Slot {n}');
    expect(uiLangFromState(undefined)).toBe('zh-TW');
    expect(uiLangFromState({})).toBe('zh-TW');
    expect(uiLangFromState({ settings: { language: 'en' } })).toBe('en');
  });

  it('settings persistence and invalid fallback', () => {
    expect(defaultSettings().language).toBe('zh-TW');
    expect(mergeSettings({ language: 'en' }).language).toBe('en');
    expect(mergeSettings({ language: 'zh-TW' }).language).toBe('zh-TW');
    expect(mergeSettings({ language: 'invalid' as never }).language)
      .toBe('zh-TW');
    expect(mergeSettings({}).language).toBe('zh-TW');
    expect(mergeSettings(null).language).toBe('zh-TW');
  });
});

describe('TASK-019A Ship/Suit SSR language', () => {
  it('en ShipMfdView: English labels, zero CJK chrome', () => {
    const overall = render(React.createElement(ShipMfdView, {
      state: makeState('en', (s) => {
        s.snapshot.ship.shields = [];
        s.snapshot.ship.shieldLevelPercent = 82;
        s.snapshot.ship.hullPercent = 90;
        s.snapshot.ship.subsystems = [{ name: '冷卻', on: true }];
      }),
    }));
    expect(overall).toContain('OVERALL');
    expect(overall).toContain('HULL');
    expect(overall).toContain('Coolers');
    expect(overall).not.toMatch(CJK);

    const faces = render(React.createElement(ShipMfdView, {
      state: makeState('en', (s) => {
        s.snapshot.ship.shields = [90, 80, 70, 60];
        s.snapshot.ship.shieldLevelPercent = 75;
      }),
    }));
    for (const label of ['FRONT', 'REAR', 'LEFT', 'RIGHT']) {
      expect(faces).toContain(label);
    }
    expect(faces).not.toMatch(CJK);

    const omni = render(React.createElement(ShipMfdView, {
      state: makeState('en', (s) => {
        s.snapshot.ship.shields = [88];
        s.snapshot.ship.shieldLevelPercent = 88;
      }),
    }));
    expect(omni).not.toMatch(CJK);

    const qt = render(React.createElement(ShipMfdView, {
      state: makeState('en', (s) => {
        s.snapshot.ship.masterMode = 'NAVIGATION';
        s.snapshot.ship.hullPercent = 90;
      }),
    }));
    expect(qt).toContain('QT INFO');
    expect(qt).not.toMatch(CJK);
  });

  it('zh-TW ShipMfdView preserves legacy copy', () => {
    const html = render(React.createElement(ShipMfdView, {
      state: makeState('zh-TW', (s) => {
        s.snapshot.ship.shields = [90, 80, 70, 60];
        s.snapshot.ship.shieldLevelPercent = 75;
        s.snapshot.ship.hullPercent = 90;
        s.snapshot.ship.masterMode = 'NAVIGATION';
      }),
    }));
    expect(html).toContain('量子航行 QT INFO');
    expect(html).toContain('船體 HULL 90%');
    expect(html).toContain('電力核心');
    expect(html).toContain('起落架');
  });

  it('en SuitHudView: Slot labels, zero CJK chrome', () => {
    const html = render(React.createElement(SuitHudView, {
      state: makeState('en', (s) => {
        s.settings.emoteSlots = Array(12).fill(null);
      }),
    }));
    expect(html).toContain('Empty Slot 1');
    expect(html).toContain('Assign Emote (Right-click)');
    expect(html).not.toMatch(CJK);
  });

  it('zh-TW SuitHudView preserves legacy copy', () => {
    const html = render(React.createElement(SuitHudView, {
      state: makeState('zh-TW', (s) => {
        s.settings.emoteSlots = Array(12).fill(null);
      }),
    }));
    expect(html).toContain('空槽位 1');
    expect(html).toContain('指定 Emote（右鍵選單）');
  });
});

describe('TASK-019A Settings language switcher', () => {
  it('keywords include language terms', () => {
    for (const keyword of ['language', 'english', '中文', '語言']) {
      expect(SETTINGS_PANEL_KEYWORDS.theme).toContain(keyword);
    }
  });

  it('exactly 7 panels and language selector in both languages', () => {
    for (const language of ['zh-TW', 'en'] as const) {
      const html = render(React.createElement(SettingsView, {
        state: makeState(language),
        update: () => undefined,
        tourPanel: 'theme',
      }));
      expect(html.match(/class="panel"/g)).toHaveLength(7);
      expect(html).toContain(language === 'en'
        ? 'aria-label="Language / 介面語言"'
        : 'aria-label="介面語言 / Language"');
      expect(html).toContain('value="zh-TW"');
      expect(html).toContain('繁體中文');
      expect(html).toContain('value="en"');
      expect(html).toContain('English');
      if (language === 'zh-TW') {
        // Legacy zh-TW headings / placeholder / disclaimer preserved.
        expect(html).toContain('外觀主題 THEME');
        expect(html).toContain('搜尋設定或語音（中/英）...');
        expect(html).toContain('關於與免責聲明');
      } else {
        // TASK-019B2: Settings headings / placeholder / disclaimer in English.
        expect(html).toContain('>THEME<');
        expect(html).toContain('Search settings or voice...');
        expect(html).toContain('About &amp; Disclaimer');
        expect(html).not.toContain('外觀主題');
        expect(html).not.toContain('搜尋設定或語音');
        expect(html).not.toContain('關於與免責聲明');
      }
    }
    const en = render(React.createElement(SettingsView, {
      state: makeState('en'),
      update: () => undefined,
      tourPanel: 'theme',
    }));
    expect(en).toContain('Language / 介面語言');
    const zh = render(React.createElement(SettingsView, {
      state: makeState('zh-TW'),
      update: () => undefined,
      tourPanel: 'theme',
    }));
    expect(zh).toContain('介面語言 / Language');
  });
});
