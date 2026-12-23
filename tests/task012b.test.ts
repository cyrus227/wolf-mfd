import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AlertEngine } from '../src/main/engine/alertEngine';
import {
  OVERLAY_SUPPRESSED_ALERT_KEYS, isOverlayAlertVisible,
} from '../src/shared/overlayQt';
import {
  CURRENT_CUE_DEFAULTS_VERSION, DEFAULT_OFF_CUES, EXPERIMENTAL_CUES,
  TelemetrySnapshot, VOICE_CUES, defaultSettings, emptySnapshot,
  mergeSettings,
} from '../src/shared/types';

// TASK-012B: pull_up / brake_now completely removed; terrain,
// sink_rate and braking_margin_low preserved.

const read = (p: string) => readFileSync(
  new URL(`../${p}`, import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');

function snap(
  mutate: (s: TelemetrySnapshot) => void, now: number,
): TelemetrySnapshot {
  const s = emptySnapshot(now);
  s.source = 'simulator';
  s.connected = true;
  s.inShip = true;
  s.shipName = 'Example Ship';
  s.ship.shields = [100];
  s.ship.shieldLevelPercent = 100;
  s.ship.hullPercent = 100;
  s.character.oxygenPercent = 90;
  mutate(s);
  return s;
}
const keys = (engine: AlertEngine, s: TelemetrySnapshot, now: number) =>
  engine.evaluate(s, defaultSettings(), now).map((a) => a.key as string);

describe('TASK-012B cue removal contract', () => {
  it('counts: 48 cues, 18 default-off, 30 default-on, 4 experimental', () => {
    expect(VOICE_CUES).toHaveLength(48);
    expect(DEFAULT_OFF_CUES.size).toBe(18);
    expect(VOICE_CUES.filter((c) => !DEFAULT_OFF_CUES.has(c.key)))
      .toHaveLength(30);
    expect([...EXPERIMENTAL_CUES].sort()).toEqual([
      'braking_margin_low', 'deploy_landing_gear', 'sink_rate', 'terrain',
    ]);
    expect(CURRENT_CUE_DEFAULTS_VERSION).toBe(4);
    for (const removed of ['pull_up', 'brake_now']) {
      expect(VOICE_CUES.some((c) => (c.key as string) === removed)).toBe(false);
      expect([...DEFAULT_OFF_CUES] as string[]).not.toContain(removed);
      expect([...EXPERIMENTAL_CUES] as string[]).not.toContain(removed);
    }
  });

  it('mergeSettings purges stale pull_up/brake_now, keeps other toggles', () => {
    const merged = mergeSettings({
      cueEnabled: {
        pull_up: true, brake_now: true, shields_critical: false,
      } as Record<string, boolean>,
    });
    expect('pull_up' in merged.cueEnabled).toBe(false);
    expect('brake_now' in merged.cueEnabled).toBe(false);
    expect(merged.cueEnabled['shields_critical']).toBe(false);
  });

  it('zero residual references in active code and voice lists', () => {
    for (const file of [
      'src/renderer/mfd/ShipMfdView.tsx',
      'src/renderer/mfd/settings/VoiceSection.tsx',
      'src/renderer/overlay/OverlayApp.tsx',
      'src/renderer/audio/wolfVoiceEngine.ts',
      'src/main/engine/alertEngine.ts',
      'src/main/index.ts',
      'src/shared/overlayQt.ts',
      'VOICE_LIST_OPTIONAL.md',
      'VOICE_LIST_OPTIONAL.csv',
    ]) {
      const src = read(file);
      for (const token of ['pull_up', 'brake_now', 'PULL UP', 'BRAKE NOW']) {
        expect(src, `${file} ${token}`).not.toContain(token);
      }
    }
    expect([...OVERLAY_SUPPRESSED_ALERT_KEYS]).toEqual([]);
  });
});

describe('TASK-012B alert engine behaviour', () => {
  it('high sink + low radar altitude emits sink_rate, never pull_up', () => {
    const engine = new AlertEngine();
    const mk = (now: number) => snap((s) => {
      s.ship.radarAltitudeM = 80;
      s.ship.verticalSpeedMps = -30;
      s.ship.speedMps = 80;
    }, now);
    const all = [...keys(engine, mk(1000), 1000), ...keys(engine, mk(1600), 1600)];
    expect(all).toContain('sink_rate');
    expect(all).not.toContain('pull_up');
  });

  it('fast approach emits terrain, never pull_up', () => {
    const engine = new AlertEngine();
    const all = keys(engine, snap((s) => {
      s.ship.radarAltitudeM = 80;
      s.ship.verticalSpeedMps = -30;
      s.ship.speedMps = 200;
    }, 1000), 1000);
    expect(all).toContain('terrain');
    expect(all).not.toContain('pull_up');
  });

  it('brakingMarginSec = 3 emits braking_margin_low, never brake_now', () => {
    const engine = new AlertEngine();
    const all = keys(engine, snap((s) => {
      s.ship.radarAltitudeM = 600;
      s.ship.verticalSpeedMps = -34;
      s.ship.speedMps = 200;
      s.estimates.brakingMarginSec = 3;
    }, 1000), 1000);
    expect(all).toContain('braking_margin_low');
    expect(all).not.toContain('brake_now');
  });
});

describe('TASK-012B overlay test alert', () => {
  it('isOverlayAlertVisible: CRITICAL incl. test-* shields_critical', () => {
    expect(isOverlayAlertVisible(
      { id: 'a1', level: 'CRITICAL', key: 'shields_critical' },
    )).toBe(true);
    expect(isOverlayAlertVisible(
      { id: 'test-1', level: 'CRITICAL', key: 'shields_critical' },
    )).toBe(true);
    expect(isOverlayAlertVisible(
      { id: 'a2', level: 'CAUTION', key: 'shields_critical' },
    )).toBe(false);
  });

  it('syntheticCritical uses shields_critical', () => {
    const src = read('src/main/index.ts');
    const start = src.indexOf('function syntheticCritical');
    const body = src.slice(start, src.indexOf('\n}', start));
    expect(body).toContain("key: 'shields_critical'");
    expect(body).toContain("titleEn: 'CRITICAL ALERT (TEST)'");
    expect(body).toContain('overlayTestUntil');
    expect(body).toContain('syncOverlayVisibility()');
  });
});
