import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MFD_THEME,
  MFD_THEMES,
  defaultSettings,
  mergeSettings,
  normalizeMfdTheme,
} from '../src/shared/types';

describe('MFD theme registry and settings persistence', () => {
  it('defaults to instrument (Braun / Leica) and exposes all 4 themes', () => {
    expect(DEFAULT_MFD_THEME).toBe('instrument');
    expect(defaultSettings().theme).toBe('instrument');
    expect(MFD_THEMES.map((t) => t.id)).toEqual([
      'instrument', 'pitwall', 'tactical', 'daylight',
    ]);
  });

  it('whitelists valid themes and falls back to default on unknown values', () => {
    expect(normalizeMfdTheme('pitwall')).toBe('pitwall');
    expect(normalizeMfdTheme('tactical')).toBe('tactical');
    expect(normalizeMfdTheme('daylight')).toBe('daylight');
    expect(normalizeMfdTheme('unknown-theme')).toBe('instrument');
    expect(normalizeMfdTheme(null)).toBe('instrument');
    expect(normalizeMfdTheme(123)).toBe('instrument');
  });

  it('preserves valid theme through mergeSettings and rejects invalid ones', () => {
    expect(mergeSettings({ theme: 'daylight' }).theme).toBe('daylight');
    expect(mergeSettings({ theme: 'tactical' }).theme).toBe('tactical');
    expect(mergeSettings({ theme: 'bogus' as never }).theme).toBe('instrument');
    expect(mergeSettings(null).theme).toBe('instrument');
  });
});
