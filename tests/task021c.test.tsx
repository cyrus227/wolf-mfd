import React from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { I18N_DICT } from '../src/shared/i18n';
import {
  DEFAULT_THRESHOLDS, EXPERIMENTAL_CUES, defaultSettings, emptySnapshot,
} from '../src/shared/types';
import {
  THRESHOLD_BOUNDS, clampNumericInput, isValidOptionalHttpUrl,
  validateHost, validateThresholdRelations,
} from '../src/renderer/mfd/settings/settingsValidation';
import { ShipCombobox } from '../src/renderer/mfd/settings/ShipCombobox';
import { ConnectionSection } from '../src/renderer/mfd/settings/ConnectionSection';
import { ThresholdsShipSection } from '../src/renderer/mfd/settings/ThresholdsShipSection';
import { VoiceSection } from '../src/renderer/mfd/settings/VoiceSection';

// TASK-021C: settings validation, ship combobox + chips, voice
// collapsible categories / bulk toggle / EXP badge, bilingual fixes.

const render = (el: React.ReactElement) => renderToStaticMarkup(el);
const open = { open: true, onToggle: () => undefined };
const CJK = /[\u4e00-\u9fff]/;

describe('TASK-021C settingsValidation', () => {
  it('clampNumericInput edge cases never snap to 0', () => {
    expect(clampNumericInput('', 50051, { min: 1, max: 65535, step: 1 }))
      .toBe(50051);
    expect(clampNumericInput('99999', 50051, { min: 1, max: 65535, step: 1 }))
      .toBe(65535);
    expect(clampNumericInput('-250', -18, THRESHOLD_BOUNDS.gpwsSinkRateMps))
      .toBe(-200);
    expect(clampNumericInput('35.67', 35.5, THRESHOLD_BOUNDS.bodyTempLowC))
      .toBe(35.7);
    expect(clampNumericInput('-', -18, THRESHOLD_BOUNDS.gpwsSinkRateMps))
      .toBe(-18);
    expect(clampNumericInput('abc', 25, THRESHOLD_BOUNDS.shieldLowPercent))
      .toBe(25);
    expect(clampNumericInput('6.3', 6, THRESHOLD_BOUNDS.highG)).toBe(6.5);
    expect(clampNumericInput(' 42 ', 25, THRESHOLD_BOUNDS.shieldLowPercent))
      .toBe(42);
  });

  it('THRESHOLD_BOUNDS covers every threshold field', () => {
    expect(Object.keys(THRESHOLD_BOUNDS).sort())
      .toEqual(Object.keys(DEFAULT_THRESHOLDS).sort());
    expect(THRESHOLD_BOUNDS.shieldLowPercent)
      .toEqual({ min: 0, max: 100, step: 1 });
    expect(THRESHOLD_BOUNDS.highG).toEqual({ min: 1, max: 30, step: 0.5 });
    expect(THRESHOLD_BOUNDS.gpwsRadarAltitudeM)
      .toEqual({ min: 10, max: 2000, step: 1 });
    expect(THRESHOLD_BOUNDS.gearReminderAltitudeM)
      .toEqual({ min: 5, max: 500, step: 1 });
    expect(THRESHOLD_BOUNDS.gpwsSinkRateMps)
      .toEqual({ min: -200, max: -1, step: 1 });
    expect(THRESHOLD_BOUNDS.radiationHigh)
      .toEqual({ min: 1, max: 1000, step: 1 });
    expect(THRESHOLD_BOUNDS.bodyTempHighC)
      .toEqual({ min: 20, max: 60, step: 0.1 });
  });

  it('validateHost + isValidOptionalHttpUrl', () => {
    expect(validateHost('  example.local ')).toBe('example.local');
    expect(validateHost('')).toBe('127.0.0.1');
    expect(validateHost('  ', '10.0.0.2')).toBe('10.0.0.2');
    expect(isValidOptionalHttpUrl('')).toBe(true);
    expect(isValidOptionalHttpUrl('ftp://bad')).toBe(false);
    expect(isValidOptionalHttpUrl('https://example.com/ships.json'))
      .toBe(true);
    expect(isValidOptionalHttpUrl('example.com/ships.json')).toBe(false);
  });

  it('validateThresholdRelations flags inverted pairs only', () => {
    expect(validateThresholdRelations(DEFAULT_THRESHOLDS)).toEqual([]);
    const shield = validateThresholdRelations({
      ...DEFAULT_THRESHOLDS, shieldCriticalPercent: 30, shieldLowPercent: 25,
    });
    expect(shield).toHaveLength(1);
    expect(shield[0].fields)
      .toEqual(['shieldCriticalPercent', 'shieldLowPercent']);
    const all = validateThresholdRelations({
      ...DEFAULT_THRESHOLDS,
      oxygenCriticalPercent: 80,
      bodyTempCriticalLowC: 36,
      bodyTempHighC: 41,
    });
    expect(all.map((w) => w.id)).toEqual([
      'oxygen', 'bodyTempCriticalLow', 'bodyTempCriticalHigh',
    ]);
    const range = validateThresholdRelations({
      ...DEFAULT_THRESHOLDS, bodyTempLowC: 39, bodyTempHighC: 38.5,
      bodyTempCriticalHighC: 41,
    });
    expect(range.map((w) => w.id)).toContain('bodyTempRange');
  });
});

describe('TASK-021C ConnectionSection', () => {
  const html = (lang?: 'en') => render(React.createElement(ConnectionSection, {
    settings: defaultSettings(),
    connection: {
      grpcState: 'disabled', grpcMessage: '', gameLogState: 'disabled',
      gameLogPath: '', gameLogMessage: '', customAudioDir: '', userDataDir: '',
    },
    localization: { state: 'not-found', lang: null, mappedContracts: 0, message: '' },
    snapshot: emptySnapshot(0),
    update: () => undefined,
    connectionPanel: open,
    lang,
  } as never));

  it('Reconnect sits with host/port, autosave row is clean (en)', () => {
    const en = html('en');
    const portIdx = en.indexOf('aria-label="gRPC Port"');
    const reconnectIdx = en.indexOf('>Reconnect<');
    const autosaveIdx = en.indexOf('Recorder Autosave Interval');
    expect(portIdx).toBeGreaterThan(-1);
    expect(reconnectIdx).toBeGreaterThan(portIdx);
    expect(reconnectIdx).toBeLessThan(autosaveIdx);
    expect(en).toContain('Game Telemetry passphrase');
    expect(en).toContain('min="1"');
    expect(en).toContain('max="65535"');
    expect(en).not.toMatch(CJK);
  });

  it('zh labels localized', () => {
    const zh = html();
    expect(zh).toContain('aria-label="gRPC 埠號"');
    expect(zh).toContain('遊戲 Telemetry passphrase');
  });
});

describe('TASK-021C ThresholdsShipSection', () => {
  const shipData = {
    patch: '4.0', fetchedAt: '2026-01-01', sources: ['SCMDB'],
    shipCount: 10, withDecelCount: 8,
    shipNames: ['Gladius', 'Cutlass Black'],
    latestPatch: '4.1', updateState: 'idle', message: '',
  };
  const html = (mutate?: (s: ReturnType<typeof defaultSettings>) => void) => {
    const settings = defaultSettings();
    settings.shipProfiles = {
      Gladius: { shieldLowPercent: 30, shieldCriticalPercent: 35 },
    };
    mutate?.(settings);
    return render(React.createElement(ThresholdsShipSection, {
      settings, shipName: 'Gladius', shipData,
      update: () => undefined,
      thresholdsPanel: open, shipDataPanel: open, lang: 'en',
    } as never));
  };

  it('combobox replaces datalist; chips + profile warning render', () => {
    const en = html();
    expect(en).not.toContain('<datalist');
    expect(en).toContain('role="combobox"');
    expect(en).toContain('label-combobox-wrap');
    expect(en).toContain('Configured Ships');
    expect(en).toContain('Gladius (2)');
    expect(en).toContain('ship-profile-chip selected');
    expect(en).toContain('aria-label="Remove profile for Gladius"');
    // Profile shield critical (35) >= low (30): warning + aria-invalid.
    expect(en).toContain('validation-warn-list');
    expect(en).toContain('Shield critical should be below shield low');
    expect(en).toContain('aria-invalid="true"');
    expect(en).not.toMatch(CJK);
  });

  it('invalid ship data URL is marked with inline warning', () => {
    const en = html((s) => { s.shipDataUpdateUrl = 'ftp://bad'; });
    expect(en).toContain('validation-warn');
    expect(en).toContain('Enter a valid http(s) URL or leave empty');
    const ok = html((s) => { s.shipDataUpdateUrl = ''; });
    expect(ok).not.toContain('Enter a valid http(s) URL');
  });

  it('ShipCombobox SSR: closed, labelled, no menu', () => {
    const combo = render(React.createElement(ShipCombobox, {
      id: 'ship', value: 'Gladius', options: ['Gladius', 'Cutlass Black'],
      placeholder: 'e.g. Cutlass Black', ariaLabel: 'Ship Name',
      emptyText: 'No matching ships', toggleAriaLabel: 'Show ship names',
      onChange: () => undefined,
    }));
    expect(combo).toContain('role="combobox"');
    expect(combo).toContain('aria-expanded="false"');
    expect(combo).toContain('aria-controls="ship-listbox"');
    expect(combo).toContain('aria-autocomplete="list"');
    expect(combo).toContain('label-combobox-toggle');
    expect(combo).not.toContain('role="listbox"');
  });
});

describe('TASK-021C VoiceSection', () => {
  const html = (searchQuery = '') => render(React.createElement(VoiceSection, {
    settings: defaultSettings(), customAudioDir: '',
    update: () => undefined, voicePanel: open, lang: 'en', searchQuery,
  }));

  it('categories expanded by default with counts + bulk toggle', () => {
    const en = html();
    expect(en).toContain('cue-category-head');
    expect(en).toContain('cue-category-toggle');
    expect(en).toContain('cue-category-bulk');
    expect(en).toMatch(/cue-category-count">\d+\/\d+</);
    expect(en).toMatch(/Enable All|Disable All/);
    // No collapsed category on first render.
    const toggles = en.match(/cue-category-toggle" aria-expanded="(true|false)"/g) ?? [];
    expect(toggles.length).toBeGreaterThan(0);
    expect(toggles.every((x) => x.includes('"true"'))).toBe(true);
    expect(en).toContain('cue-row');
    expect(en).not.toMatch(CJK);
  });

  it('search keeps matching categories expanded', () => {
    const en = html('shields');
    expect(en).toContain('Shields Low');
    const toggles = en.match(/cue-category-toggle" aria-expanded="(true|false)"/g) ?? [];
    expect(toggles.every((x) => x.includes('"true"'))).toBe(true);
  });

  it('EXP badge on experimental cues only', () => {
    const en = html();
    const badges = en.match(/cue-exp-badge/g) ?? [];
    expect(badges).toHaveLength(EXPERIMENTAL_CUES.size);
    expect(en).toContain('>EXP<');
  });
});

describe('TASK-021C round 2 review fixes', () => {
  const src = (rel: string) => readFileSync(
    new URL(`../${rel}`, import.meta.url), 'utf8',
  ).replace(/\r\n/g, '\n');

  it('threshold blur only commits an actual changed draft', () => {
    const thr = src('src/renderer/mfd/settings/ThresholdsShipSection.tsx');
    expect(thr).toContain('if (draft !== undefined)');
    expect(thr).toContain('if (clamped !== current) commit(clamped);');
    expect(thr).not.toContain('clampNumericInput(draft ??');
    expect(thr).toMatch(/title=\{removeArming\s+\? t\(lang, 'app\.confirmArmingTitle'\)/);
  });

  it('ship combobox closes on blur leaving the wrap', () => {
    const combo = src('src/renderer/mfd/settings/ShipCombobox.tsx');
    expect(combo).toContain('onBlur={(e) => {');
    expect(combo).toContain('wrapRef.current?.contains(e.relatedTarget as Node)');
  });
});

describe('TASK-021C i18n + CSS contracts', () => {
  it('key parity, EN zero CJK in new keys, no banned strings', () => {
    expect(Object.keys(I18N_DICT.en).sort())
      .toEqual(Object.keys(I18N_DICT['zh-TW']).sort());
    const newKeys = [
      'settings.voice.enableAll', 'settings.voice.disableAll',
      'settings.thresholds.configuredShips',
      'settings.validation.shieldRelation',
      'settings.shipData.updateUrlInvalid',
      'settings.connection.portAria',
      'settings.connection.passphraseLabel',
    ] as const;
    for (const key of newKeys) {
      expect(I18N_DICT.en[key], key).not.toMatch(CJK);
    }
    const all = JSON.stringify(I18N_DICT);
    for (const banned of ['PULL UP', 'BRAKE NOW', 'pull_up', 'brake_now']) {
      expect(all).not.toContain(banned);
    }
  });

  it('new CSS before final compact media block; missing list scrolls', () => {
    const css = readFileSync(
      new URL('../src/renderer/styles/components.css', import.meta.url), 'utf8',
    ).replace(/\r\n/g, '\n');
    const lastMedia = css.lastIndexOf('@media (max-width: 639px)');
    for (const sel of [
      '.settings-page input[type="text"].label-combobox',
      '.ship-profile-chips', '.validation-warn-list',
      '.cue-category-head', '.cue-exp-badge',
    ]) {
      const idx = css.indexOf(sel);
      expect(idx, sel).toBeGreaterThan(-1);
      expect(idx, sel).toBeLessThan(lastMedia);
    }
    expect(css).toMatch(
      /\.voice-pack-missing-list \{[^}]*max-height: 240px;[^}]*overflow-y: auto;[^}]*overscroll-behavior: contain;[^}]*padding-right: 4px;/,
    );
    expect(css).not.toContain('clip-path');
    expect(css).not.toMatch(/https?:\/\//);
  });
});
