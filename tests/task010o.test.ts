import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AlertEngine } from '../src/main/engine/alertEngine';
import {
  PERCENT_VALUE_CUES, previewClipsForCue, resolveModularClips,
  valueFragmentKeys, valueSpeechText,
} from '../src/renderer/audio/wolfVoiceEngine';
import {
  TelemetrySnapshot, VOICE_CUES, defaultSettings, emptySnapshot,
} from '../src/shared/types';

// TASK-010O: shortened voice lines, modular critical blocks,
// 2-level directional shields, VOICE_LIST sync.

const read = (p: string) => readFileSync(
  new URL(`../${p}`, import.meta.url), 'utf8',
);
const keys = (alerts: { key: string }[]) => alerts.map((a) => a.key);

function snap(
  faces: number[], now: number,
): TelemetrySnapshot {
  const s = emptySnapshot(now);
  s.source = 'grpc';
  s.connected = true;
  s.inShip = true;
  s.shipName = 'Cutlass Black';
  s.ship.masterMode = 'SCM';
  s.ship.masterModeSpooled = true;
  s.ship.shields = faces;
  s.ship.shieldLevelPercent = Math.min(...faces);
  s.ship.hullPercent = 100;
  s.character.oxygenPercent = 90;
  return s;
}

describe('TASK-010O cue labels and shortened speechEn', () => {
  it('qt_traveling label + exact short lines', () => {
    const cue = (key: string) => VOICE_CUES.find((c) => c.key === key);
    expect(cue('qt_traveling')?.labelZh).toBe('QT 預估到達時間（ETA）');
    expect(cue('shields_low')?.speechEn).toBe('Shields.');
    expect(cue('shields_critical')?.speechEn).toBe('Shields critical!');
    expect(cue('hull_critical')?.speechEn).toBe('Hull critical!');
    expect(cue('oxygen_low')?.speechEn).toBe('Oxygen.');
    expect(cue('hydration_low')?.speechEn).toBe('Hydration.');
    expect(cue('nutrition_low')?.speechEn).toBe('Nutrition.');
    expect(cue('radiation_warning')?.speechEn).toBe('Radiation.');
    expect(cue('overheat_warning')?.speechEn).toBe('Overheat.');
    expect(cue('hypothermia_warning')?.speechEn).toBe('Hypothermia.');
    expect(cue('intoxication_warning')?.speechEn).toBe('Blood drug level.');
    expect(cue('blueprint_drop_reminder')?.speechEn)
      .toBe('Blueprint available.');
  });

  it('resolveModularClips exact shortened arrays', () => {
    const clips = (key: string, level: 'CAUTION' | 'CRITICAL' = 'CAUTION') =>
      resolveModularClips({ key: key as never, level });
    expect(clips('shields_low')).toEqual(['shields']);
    expect(clips('shields_critical', 'CRITICAL')).toEqual(['shields_critical']);
    expect(clips('hull_critical', 'CRITICAL')).toEqual(['hull_critical']);
    expect(clips('oxygen_low')).toEqual(['oxygen']);
    expect(clips('oxygen_critical', 'CRITICAL')).toEqual(['oxygen', 'critical']);
    expect(clips('overheat_warning')).toEqual(['overheat']);
    expect(clips('overheat_warning', 'CRITICAL')).toEqual(['overheat', 'critical']);
    expect(clips('hypothermia_warning')).toEqual(['hypothermia']);
    expect(clips('hypothermia_warning', 'CRITICAL'))
      .toEqual(['hypothermia', 'critical']);
    expect(clips('hydration_low')).toEqual(['hydration']);
    expect(clips('nutrition_low')).toEqual(['nutrition']);
    expect(clips('radiation_warning')).toEqual(['radiation']);
    expect(clips('intoxication_warning')).toEqual(['blood_drug_level']);
    expect(previewClipsForCue('shield_face_down'))
      .toEqual(['front', 'shields_critical']);
  });

  it('percent suffix removed from the six cues, kept for others', () => {
    for (const key of [
      'shields_low', 'shields_critical', 'oxygen_low',
      'oxygen_critical', 'hydration_low', 'nutrition_low',
    ]) {
      expect(PERCENT_VALUE_CUES.has(key), key).toBe(false);
      expect(valueFragmentKeys(key, 42), key).toEqual([]);
      expect(valueSpeechText(key, 42), key).toBe('');
    }
    for (const key of [
      'hull_critical', 'fuel_low', 'quantum_fuel_low', 'health_low',
    ]) {
      expect(PERCENT_VALUE_CUES.has(key), key).toBe(true);
      expect(valueFragmentKeys(key, 42).length, key).toBeGreaterThan(0);
    }
  });
});

describe('TASK-010O 2-level directional shields', () => {
  it('4-face Front 35% (low threshold 50) CAUTION, no shields_low', () => {
    const settings = defaultSettings();
    settings.thresholds = { ...settings.thresholds, shieldLowPercent: 50 };
    const engine = new AlertEngine();
    engine.evaluate(snap([100, 100, 100, 100], 0), settings, 0);
    const out = engine.evaluate(snap([35, 100, 100, 100], 1000), settings, 1000);
    const face = out.filter((a) => a.key === 'shield_face_down');
    expect(face).toHaveLength(1);
    expect(face[0].level).toBe('CAUTION');
    expect(face[0].voiceClips).toEqual(['front', 'shields']);
    expect(face[0].speechEnOverride).toBe('Front shields.');
    expect(face[0].titleZh).toBe('前護盾偏低');
    expect(keys(out)).not.toContain('shields_low');
    // 45s per-face cooldown.
    expect(keys(engine.evaluate(
      snap([35, 100, 100, 100], 2000), settings, 2000,
    ))).not.toContain('shield_face_down');
  });

  it('4-face Front 10%/0% CRITICAL, no shields_critical', () => {
    for (const value of [9, 0]) {
      const engine = new AlertEngine();
      engine.evaluate(snap([100, 100, 100, 100], 0), defaultSettings(), 0);
      const out = engine.evaluate(
        snap([value, 100, 100, 100], 1000), defaultSettings(), 1000,
      );
      const face = out.filter((a) => a.key === 'shield_face_down');
      expect(face, String(value)).toHaveLength(1);
      expect(face[0].level).toBe('CRITICAL');
      expect(face[0].voiceClips).toEqual(['front', 'shields_critical']);
      expect(face[0].speechEnOverride).toBe('Front shields critical!');
      expect(face[0].titleZh).toBe('前護盾危急');
      expect(keys(out)).not.toContain('shields_critical');
    }
  });

  it('2-face Rear low CAUTION; startup 0% face never spams', () => {
    const engine = new AlertEngine();
    engine.evaluate(snap([100, 100], 0), defaultSettings(), 0);
    const out = engine.evaluate(snap([100, 20], 1000), defaultSettings(), 1000);
    const face = out.filter((a) => a.key === 'shield_face_down');
    expect(face).toHaveLength(1);
    expect(face[0].voiceClips).toEqual(['rear', 'shields']);
    expect(keys(out)).not.toContain('shields_low');

    const startup = new AlertEngine();
    expect(keys(startup.evaluate(
      snap([0, 0, 0, 0], 0), defaultSettings(), 0,
    ))).not.toContain('shield_face_down');
    expect(keys(startup.evaluate(
      snap([0, 0, 0, 0], 10000), defaultSettings(), 10000,
    ))).not.toContain('shield_face_down');
  });

  it('steady 0% face fires CRITICAL once, silent until recovery', () => {
    const engine = new AlertEngine();
    engine.evaluate(snap([100, 100, 100, 100], 0), defaultSettings(), 0);
    const first = engine.evaluate(
      snap([0, 100, 100, 100], 1000), defaultSettings(), 1000,
    );
    expect(first.filter((a) => a.key === 'shield_face_down')).toHaveLength(1);
    for (const now of [26000, 51000]) {
      expect(keys(engine.evaluate(
        snap([0, 100, 100, 100], now), defaultSettings(), now,
      )), String(now)).not.toContain('shield_face_down');
    }
    // Recovery > 0% clears zero-mute; dropping again re-warns.
    engine.evaluate(snap([50, 100, 100, 100], 52000), defaultSettings(), 52000);
    expect(keys(engine.evaluate(
      snap([0, 100, 100, 100], 53000), defaultSettings(), 53000,
    ))).toContain('shield_face_down');
  });

  it('leaving ship clears trackers: re-board same ship at 0% silent', () => {
    const engine = new AlertEngine();
    engine.evaluate(snap([100, 100, 100, 100], 0), defaultSettings(), 0);
    const off = snap([100, 100, 100, 100], 1000);
    off.inShip = false;
    engine.evaluate(off, defaultSettings(), 1000);
    for (const now of [2000, 3000, 30000]) {
      expect(keys(engine.evaluate(
        snap([0, 0, 0, 0], now), defaultSettings(), now,
      )), String(now)).not.toContain('shield_face_down');
    }
  });

  it('1-face bubble overall shields_low/critical fire normally', () => {
    const low = new AlertEngine();
    low.evaluate(snap([100], 0), defaultSettings(), 0);
    low.evaluate(snap([20], 1000), defaultSettings(), 1000);
    expect(keys(low.evaluate(snap([20], 2100), defaultSettings(), 2100)))
      .toContain('shields_low');

    const crit = new AlertEngine();
    crit.evaluate(snap([100], 0), defaultSettings(), 0);
    crit.evaluate(snap([5], 1000), defaultSettings(), 1000);
    const out = crit.evaluate(snap([5], 1600), defaultSettings(), 1600);
    expect(keys(out)).toContain('shields_critical');
    expect(keys(out)).not.toContain('shield_face_down');
  });
});

describe('TASK-010O voice list sync', () => {
  it('counts, moved/removed/added clips, every cue preview covered', () => {
    const main = read('VOICE_LIST.csv').trim().split('\n').slice(1)
      .map((line) => line.split(',')[0]);
    const optional = read('VOICE_LIST_OPTIONAL.csv').trim().split('\n')
      .slice(1).map((line) => line.split(',')[0]);
    expect(main).toHaveLength(74);
    expect(optional).toHaveLength(20);
    expect(main).toContain('shields_critical.mp3');
    expect(main).toContain('hull_critical.mp3');
    expect(main).not.toContain('down.mp3');
    expect(main).not.toContain('warning.mp3');
    expect(optional).toContain('warning.mp3');
    // hull.mp3 kept: ship_boarding_status hull+damaged segment uses it.
    expect(main).toContain('hull.mp3');
    expect(read('VOICE_LIST.csv'))
      .toContain('blueprint_drop_reminder.mp3,phrase,Blueprint available.');

    const available = new Set([...main, ...optional]
      .map((file) => file.replace(/\.mp3$/, '')));
    for (const cue of VOICE_CUES) {
      const clips = previewClipsForCue(cue.key);
      expect(clips?.length, cue.key).toBeGreaterThan(0);
      for (const clip of clips ?? []) {
        expect(available.has(clip), `${cue.key} -> ${clip}`).toBe(true);
      }
    }
  });
});
