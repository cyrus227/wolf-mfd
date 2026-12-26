import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { readWolfCss } from './helpers/readWolfCss';
import { fuzzyMatch } from '../src/shared/fuzzySearch';
import { ControlsView } from '../src/renderer/mfd/ControlsView';
import {
  ONBOARDING_STEPS, OnboardingGuide,
} from '../src/renderer/mfd/OnboardingGuide';
import {
  SETTINGS_PANEL_KEYWORDS, SettingsView,
} from '../src/renderer/mfd/SettingsView';
import { VoiceSection } from '../src/renderer/mfd/settings/VoiceSection';
import {
  AppState, VOICE_CUES, defaultSettings, emptySnapshot, mergeSettings,
} from '../src/shared/types';

// TASK-010Q: bilingual fuzzy search (Controls + Settings) and the
// skippable 4-step onboarding guide.

const read = (p: string) => readFileSync(
  new URL(`../${p}`, import.meta.url), 'utf8',
);
const render = (el: React.ReactElement) => renderToStaticMarkup(el);

function makeState(): AppState {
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
    actionsState: {
      available: false, actions: [], discoveredAt: null, error: null,
      lastResult: null,
    },
  } as unknown as AppState;
}

describe('TASK-010Q fuzzyMatch', () => {
  it('empty / whitespace query matches everything', () => {
    expect(fuzzyMatch('', ['shields'])).toBe(true);
    expect(fuzzyMatch('   ', [])).toBe(true);
    expect(fuzzyMatch('shields', [])).toBe(false);
    expect(fuzzyMatch('shields', [null, undefined, ''])).toBe(false);
  });

  it('English + Traditional Chinese substring, case-insensitive', () => {
    expect(fuzzyMatch('shield', ['Shields Low', '護盾偏低'])).toBe(true);
    expect(fuzzyMatch('SHIELD', ['shields_low'])).toBe(true);
    expect(fuzzyMatch('護盾', ['護盾偏低', 'shields_low'])).toBe(true);
    expect(fuzzyMatch('語音', ['語音警告 VOICE'])).toBe(true);
  });

  it('multi-token: ALL tokens must match', () => {
    expect(fuzzyMatch('qt eta', ['QT 預估到達時間（ETA）', 'qt_traveling']))
      .toBe(true);
    expect(fuzzyMatch('qt xyzqq', ['QT ETA'])).toBe(false);
    expect(fuzzyMatch('護盾 偏低', ['護盾偏低'])).toBe(true);
  });

  it('ordered subsequence for tokens of length >= 2', () => {
    expect(fuzzyMatch('shld', ['shields'])).toBe(true);
    expect(fuzzyMatch('qtet', ['qt eta'])).toBe(true);
    expect(fuzzyMatch('dlhs', ['shields'])).toBe(false);
  });

  it('bounded Levenshtein typos: <=1 (len>=4), <=2 (len>=7)', () => {
    expect(fuzzyMatch('gimbel', ['gimbal'])).toBe(true);
    expect(fuzzyMatch('proxmity', ['proximity'])).toBe(true);
    expect(fuzzyMatch('volum', ['volume'])).toBe(true);
    expect(fuzzyMatch('threshld', ['threshold'])).toBe(true);
    // Two edits only allowed for longer tokens.
    expect(fuzzyMatch('proxmty', ['proximity'])).toBe(true);
    expect(fuzzyMatch('gimbl', ['gimbal'])).toBe(true); // subsequence
    expect(fuzzyMatch('volx', ['volume'])).toBe(false);
  });

  it('rejects unrelated queries', () => {
    expect(fuzzyMatch('xyzqq', ['shields', '護盾偏低'])).toBe(false);
    expect(fuzzyMatch('banana', ['quantum traveling'])).toBe(false);
    expect(fuzzyMatch('藍圖', ['護盾偏低', 'shields_low'])).toBe(false);
  });
});

describe('TASK-010Q Controls + Settings search UI', () => {
  it('ControlsView renders the bilingual search input', () => {
    const html = render(React.createElement(ControlsView, {
      state: makeState(),
    }));
    expect(html).toContain('search-box');
    expect(html).toContain('search-input');
    expect(html).toContain('placeholder="搜尋控制項目（中/英）..."');
    expect(html).not.toContain('找不到符合的控制項目');
  });

  it('SettingsView: search input + 使用引導, 7 panels when query empty', () => {
    const html = render(React.createElement(SettingsView, {
      state: makeState(), update: () => undefined,
    }));
    expect(html).toContain('search-input');
    expect(html).toContain('placeholder="搜尋設定或語音（中/英）..."');
    expect(html).toContain('使用引導');
    expect(html).toContain('全部展開');
    expect(html).toContain('全部摺疊');
    expect(html.match(/class="panel"/g)).toHaveLength(7);
    expect(html).not.toContain('找不到符合的設定項目');
  });

  it('SETTINGS_PANEL_KEYWORDS covers all 7 panels EN + ZH + voice cues', () => {
    expect(Object.keys(SETTINGS_PANEL_KEYWORDS).sort()).toEqual([
      'connection', 'debug', 'shipData', 'theme', 'thresholds', 'voice', 'window',
    ]);
    for (const keywords of Object.values(SETTINGS_PANEL_KEYWORDS)) {
      expect(keywords.some((k) => /[a-z]/i.test(k))).toBe(true);
      expect(keywords.some((k) => /[\u4e00-\u9fff]/.test(k))).toBe(true);
    }
    for (const cue of VOICE_CUES) {
      expect(SETTINGS_PANEL_KEYWORDS.voice).toContain(cue.key);
      expect(SETTINGS_PANEL_KEYWORDS.voice).toContain(cue.labelZh);
    }
    expect(fuzzyMatch('threshld', SETTINGS_PANEL_KEYWORDS.thresholds))
      .toBe(true);
    expect(fuzzyMatch('護盾', SETTINGS_PANEL_KEYWORDS.voice)).toBe(true);
    expect(fuzzyMatch('telemetry', SETTINGS_PANEL_KEYWORDS.connection))
      .toBe(true);
  });

  it('VoiceSection filters cues by searchQuery (ZH + typo EN)', () => {
    const voicePanel = { open: true, onToggle: () => undefined };
    const zh = render(React.createElement(VoiceSection, {
      settings: defaultSettings(), customAudioDir: '',
      update: () => undefined, voicePanel, searchQuery: '護盾',
    }));
    expect(zh).toContain('護盾偏低');
    expect(zh).not.toContain('藍圖掉落提醒');
    expect(zh).not.toContain('血量偏低');

    const typo = render(React.createElement(VoiceSection, {
      settings: defaultSettings(), customAudioDir: '',
      update: () => undefined, voicePanel, searchQuery: 'shild',
    }));
    expect(typo).toContain('護盾偏低');
    expect(typo).not.toContain('藍圖掉落提醒');

    const all = render(React.createElement(VoiceSection, {
      settings: defaultSettings(), customAudioDir: '',
      update: () => undefined, voicePanel,
    }));
    expect(all).toContain('藍圖掉落提醒');
    expect(all.match(/cue-row/g)?.length).toBe(VOICE_CUES.length);
  });
});

describe('TASK-010Q onboarding guide', () => {
  it('exactly 5 steps: connection, voice, window, focus-mute, edit', () => {
    expect(ONBOARDING_STEPS).toHaveLength(5);
    expect(ONBOARDING_STEPS.map((s) => s.id)).toEqual([
      'connection', 'voice', 'window', 'focus-mute', 'edit',
    ]);
    expect(ONBOARDING_STEPS[0].target).toBe('[data-tour="panel-connection"]');
    expect(ONBOARDING_STEPS[1].target).toBe('[data-tour="panel-voice"]');
    expect(ONBOARDING_STEPS[2].target).toBe('[data-tour="panel-window"]');
    expect(ONBOARDING_STEPS[3].target).toBe('[data-tour="focus-mute"]');
    expect(ONBOARDING_STEPS[4].target).toBe('[data-tour="edit-lock"]');
    for (const step of ONBOARDING_STEPS) {
      expect(step.titleZh.length).toBeGreaterThan(0);
      expect(step.descriptionZh.length).toBeGreaterThan(0);
    }
  });

  it('SSR step 1: counter, title, prominent 略過, 下一步, no 上一步', () => {
    const html = render(React.createElement(OnboardingGuide, {
      onClose: () => undefined,
    }));
    expect(html).toContain('onboarding-card');
    expect(html).toContain('1 / 5');
    expect(html).toContain(ONBOARDING_STEPS[0].titleZh);
    expect(html).toContain('略過');
    expect(html).toContain('onboarding-skip');
    expect(html).toContain('下一步');
    expect(html).not.toContain('上一步');
    expect(html).not.toContain('>完成<');
  });

  it('SSR step 5: 完成 + 上一步, still includes 略過', () => {
    const html = render(React.createElement(OnboardingGuide, {
      onClose: () => undefined, initialStep: 4,
    }));
    expect(html).toContain('5 / 5');
    expect(html).toContain(ONBOARDING_STEPS[4].titleZh);
    expect(html).toContain('>完成<');
    expect(html).toContain('上一步');
    expect(html).toContain('略過');
    expect(html).not.toContain('下一步');
  });

  it('onboardingDone defaults false and is preserved by mergeSettings', () => {
    expect(defaultSettings().onboardingDone).toBe(false);
    expect(mergeSettings({ onboardingDone: true }).onboardingDone).toBe(true);
    expect(mergeSettings({ onboardingDone: false }).onboardingDone).toBe(false);
    expect(mergeSettings({}).onboardingDone).toBe(false);
    expect(mergeSettings(null).onboardingDone).toBe(false);
  });

  it('App mounts guide, passes onStartGuide, carries data-tour targets', () => {
    const app = read('src/renderer/mfd/App.tsx');
    expect(app).toContain('OnboardingGuide');
    expect(app).toContain('onStartGuide={startGuide}');
    expect(app).toContain('onboardingDone: true');
    expect(app).toContain('data-tour="focus-mute"');
    expect(app).toContain('data-tour="edit-lock"');
    expect(app).toContain("'tab-settings'");
    const guide = read('src/renderer/mfd/OnboardingGuide.tsx');
    expect(guide).toContain('onboarding-highlight');
    expect(guide).toContain("e.key === 'Escape'");
    expect(guide).toContain('classList.remove');
  });

  it('Round 1: auto-open gated on settings hydration (no modal flash)', () => {
    const app = read('src/renderer/mfd/App.tsx');
    expect(app).toContain('settingsHydrated');
    expect(app).toContain('!window.mfdApi');
    expect(app).toContain('setSettingsHydrated(true)');
    expect(app).toContain('if (!settingsHydrated) return;');
    // Hydration flips inside the IPC onState callback, before setState.
    expect(app.indexOf('setSettingsHydrated(true)'))
      .toBeLessThan(app.indexOf('setState(next)'));
  });

  it('Round 1: topbar inert mid-tour; Escape listener binds once', () => {
    const css = readWolfCss().replace(/\r\n/g, '\n');
    const block = css.slice(css.indexOf('TASK-010Q'));
    expect(block).toContain('.mfd-root:has(.onboarding-overlay) .topbar');
    expect(block).toContain('pointer-events: none;');
    const guide = read('src/renderer/mfd/OnboardingGuide.tsx');
    expect(guide).toContain('onCloseRef');
    expect(guide).toContain('onCloseRef.current()');
    expect(guide).toContain('}, []);');
    expect(guide).not.toContain('}, [onClose]);');
  });
});

describe('TASK-010Q CSS hygiene (CRLF-normalized)', () => {
  const raw = readWolfCss();
  const css = raw.replace(/\r\n/g, '\n');
  const block = css.slice(css.indexOf('TASK-010Q'));

  it('no mixed line endings; tabs nowrap preserved', () => {
    expect(raw.includes('\r\n') && /(^|[^\r])\n/.test(raw)).toBe(false);
    expect(css).toContain('.tabs { flex-wrap: nowrap;');
  });

  it('TASK-010Q block: search + onboarding selectors, clean CSS', () => {
    expect(block.length).toBeGreaterThan(0);
    for (const selector of [
      '.search-box', '.search-input', '.search-clear', '.search-empty',
      '.onboarding-overlay', '.onboarding-card', '.onboarding-highlight',
      '.onboarding-skip',
    ]) {
      expect(block, selector).toContain(selector);
    }
    expect(block).not.toContain('clip-path');
    expect(block).not.toMatch(/url\(\s*['"]?https?:\/\//);
    expect(block).not.toContain('@media (max-width: 639px)');
    expect(block).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).not.toContain('clip-path');
  });
});
