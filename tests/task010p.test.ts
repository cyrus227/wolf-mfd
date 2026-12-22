import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  customClipKeyForCue, previewClipsForCue,
} from '../src/renderer/audio/wolfVoiceEngine';
import { VoiceSection } from '../src/renderer/mfd/settings/VoiceSection';
import {
  CURRENT_CUE_DEFAULTS_VERSION, DEFAULT_OFF_CUES, EXPERIMENTAL_CUES,
  VOICE_CUES, defaultSettings, mergeSettings,
} from '../src/shared/types';

// TASK-010P: experimental descent/approach cues default-OFF (v4 migration)
// + 12 .mp3 filenames renamed to their spoken voice lines.

const read = (p: string) => readFileSync(
  new URL(`../${p}`, import.meta.url), 'utf8',
);

const EXPERIMENTAL = [
  'pull_up', 'terrain', 'sink_rate',
  'braking_margin_low', 'brake_now', 'deploy_landing_gear',
] as const;

describe('TASK-010P experimental cues default-OFF', () => {
  it('EXPERIMENTAL_CUES is exactly the 6 GPWS/approach cues, all default-off', () => {
    expect([...EXPERIMENTAL_CUES].sort()).toEqual([...EXPERIMENTAL].sort());
    const s = defaultSettings();
    for (const key of EXPERIMENTAL) {
      expect(DEFAULT_OFF_CUES.has(key), key).toBe(true);
      expect(s.cueEnabled[key], key).toBe(false);
      expect(VOICE_CUES.some((c) => c.key === key), key).toBe(true);
    }
    expect(CURRENT_CUE_DEFAULTS_VERSION).toBe(4);
    expect(s.cueDefaultsVersion).toBe(4);
  });

  it('v3 settings migrate the 6 OFF once, preserving other user toggles', () => {
    const migrated = mergeSettings({
      cueDefaultsVersion: 3,
      cueEnabled: {
        pull_up: true, terrain: true, sink_rate: true,
        braking_margin_low: true, brake_now: true,
        deploy_landing_gear: true,
        shields_low: false, missile_lock: true, vtol_engaged: false,
      },
    });
    for (const key of EXPERIMENTAL) {
      expect(migrated.cueEnabled[key], key).toBe(false);
    }
    expect(migrated.cueEnabled['shields_low']).toBe(false);
    expect(migrated.cueEnabled['missile_lock']).toBe(true);
    expect(migrated.cueEnabled['vtol_engaged']).toBe(false);
    expect(migrated.cueDefaultsVersion).toBe(4);
  });

  it('user re-enabling an experimental cue at v4 is preserved', () => {
    const kept = mergeSettings({
      cueDefaultsVersion: 4,
      cueEnabled: { pull_up: true, brake_now: true },
    });
    expect(kept.cueEnabled['pull_up']).toBe(true);
    expect(kept.cueEnabled['brake_now']).toBe(true);
    expect(kept.cueEnabled['terrain']).toBe(false);
  });

  it('VoiceSection tooltips mark only the 6 experimental cues', () => {
    const html = renderToStaticMarkup(React.createElement(VoiceSection, {
      settings: defaultSettings(), customAudioDir: '',
      update: () => undefined,
      voicePanel: { open: true, onToggle: () => undefined },
    }));
    for (const key of EXPERIMENTAL) {
      expect(html, key).toContain(
        `title="${key} — Experimental（實驗性功能，可能誤報）"`,
      );
    }
    expect(html.match(/Experimental（實驗性功能，可能誤報）/g)?.length)
      .toBe(EXPERIMENTAL.length * 2); // cue row + label
    expect(html).toContain('title="shields_low"');
    expect(html).not.toContain('shields_low — Experimental');
  });
});

describe('TASK-010P spoken-line clip filenames', () => {
  it('customClipKeyForCue maps renamed phrase cues, identity otherwise', () => {
    const renamed: Record<string, string> = {
      proximity_warning: 'collision_alert',
      blueprint_drop_reminder: 'blueprint_available',
      qt_spool_ready: 'ready',
      qt_traveling: 'estimated_arrival',
      crimestat_gained: 'crime_stat_increased',
      telemetry_connected: 'welcome_back_telemetry_connected',
      doors_open: 'ship_doors_open',
      armistice_left: 'leaving_armistice_zone',
      mode_scm: 'scm_mode',
      mode_nav: 'nav_mode',
      quantum_active: 'quantum_jump_active',
    };
    for (const [key, clip] of Object.entries(renamed)) {
      expect(customClipKeyForCue(key as never), key).toBe(clip);
    }
    for (const key of ['pull_up', 'telemetry_lost', 'systems_online',
      'contract_timeout_low', 'braking_margin_low'] as const) {
      expect(customClipKeyForCue(key), key).toBe(key);
    }
  });

  it('previewClipsForCue resolves all 12 renamed cues to new clip keys', () => {
    expect(previewClipsForCue('qt_spool_ready')).toEqual(['ready']);
    expect(previewClipsForCue('proximity_warning')).toEqual(['collision_alert']);
    expect(previewClipsForCue('blueprint_drop_reminder'))
      .toEqual(['blueprint_available']);
    expect(previewClipsForCue('qt_traveling')).toEqual(['estimated_arrival']);
    expect(previewClipsForCue('crimestat_gained'))
      .toEqual(['crime_stat_increased']);
    expect(previewClipsForCue('contract_timeout_low'))
      .toEqual(['contract_timeout_in', 'num_5', 'minutes']);
    expect(previewClipsForCue('telemetry_connected'))
      .toEqual(['welcome_back_telemetry_connected']);
    expect(previewClipsForCue('doors_open')).toEqual(['ship_doors_open']);
    expect(previewClipsForCue('armistice_left'))
      .toEqual(['leaving_armistice_zone']);
    expect(previewClipsForCue('mode_scm')).toEqual(['scm_mode']);
    expect(previewClipsForCue('mode_nav')).toEqual(['nav_mode']);
    expect(previewClipsForCue('quantum_active'))
      .toEqual(['quantum_jump_active']);
  });

  it('alertEngine + voice engine emit/play the renamed clips', () => {
    const engine = read('src/main/engine/alertEngine.ts');
    expect(engine).toContain("alert.voiceClips = ['ready'];");
    expect(engine).toContain(
      "alert.voiceClips = ['contract_timeout_in', 'num_5', 'minutes'];",
    );
    expect(engine).toContain(
      "alert.voiceClips = ['contract_timeout_in', 'num_2', 'minutes'];",
    );
    const voice = read('src/renderer/audio/wolfVoiceEngine.ts');
    expect(voice).toContain(
      "playEtaClip: () => this.playCustomKey(ctx, input, 'estimated_arrival')",
    );
    expect(voice).toContain('customClipKeyForCue(alert.key)');
    expect(voice).not.toContain("playCustomKey(ctx, input, 'eta')");
    expect(voice).not.toContain("playCustomKey(ctx, input, alert.key)");
  });

  it('VOICE_LIST counts: 68 main (no experimental), 26 optional (with them)', () => {
    const main = read('VOICE_LIST.csv').trim().split('\n').slice(1)
      .map((line) => line.split(',')[0]);
    const optional = read('VOICE_LIST_OPTIONAL.csv').trim().split('\n')
      .slice(1).map((line) => line.split(',')[0]);
    expect(main).toHaveLength(68);
    expect(optional).toHaveLength(26);
    for (const file of [
      'braking_margin.mp3', 'pull_up.mp3', 'terrain.mp3', 'sink_rate.mp3',
      'brake_now.mp3', 'deploy_landing_gear.mp3',
    ]) {
      expect(main, file).not.toContain(file);
      expect(optional, file).toContain(file);
    }
    for (const file of [
      'ready.mp3', 'collision_alert.mp3', 'blueprint_available.mp3',
      'estimated_arrival.mp3', 'crime_stat_increased.mp3',
      'contract_timeout_in.mp3', 'welcome_back_telemetry_connected.mp3',
    ]) expect(main, file).toContain(file);
    for (const file of [
      'ship_doors_open.mp3', 'leaving_armistice_zone.mp3', 'scm_mode.mp3',
      'nav_mode.mp3', 'quantum_jump_active.mp3',
    ]) expect(optional, file).toContain(file);
  });
});
