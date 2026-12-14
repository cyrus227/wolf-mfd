import { describe, expect, it } from 'vitest';
import * as barrel from '../src/shared/types';
import * as common from '../src/shared/types/common';
import * as telemetry from '../src/shared/types/telemetry';
import * as alerts from '../src/shared/types/alerts';
import * as settings from '../src/shared/types/settings';
import * as recorder from '../src/shared/types/recorder';
import * as bridge from '../src/shared/types/bridge';
import * as appState from '../src/shared/types/appState';

describe('types barrel', () => {
  it('re-exports runtime values by strict reference', () => {
    expect(barrel.SIMULATOR_SCENARIOS).toBe(telemetry.SIMULATOR_SCENARIOS);
    expect(barrel.emptySnapshot).toBe(telemetry.emptySnapshot);
    expect(barrel.GAME_DUPLICATED_CUES).toBe(alerts.GAME_DUPLICATED_CUES);
    expect(barrel.DEFAULT_OFF_CUES).toBe(alerts.DEFAULT_OFF_CUES);
    expect(barrel.VOICE_CUES).toBe(alerts.VOICE_CUES);
    expect(barrel.DEFAULT_THRESHOLDS).toBe(settings.DEFAULT_THRESHOLDS);
    expect(barrel.defaultSettings).toBe(settings.defaultSettings);
    expect(barrel.mergeSettings).toBe(settings.mergeSettings);
    expect(barrel.resolveThresholds).toBe(settings.resolveThresholds);
    expect(barrel.WOLFSC_SITE_URL).toBe(bridge.WOLFSC_SITE_URL);
    expect(barrel.WOLFSC_SITE_ORIGIN).toBe(bridge.WOLFSC_SITE_ORIGIN);
    expect(barrel.fmtNum).toBe(common.fmtNum);
    expect(barrel.fmtAuec).toBe(common.fmtAuec);
    expect(barrel.fmtDuration).toBe(common.fmtDuration);
  });

  it('domain modules expose their runtime surface', () => {
    expect(Object.keys(recorder)).toEqual([]);
    expect(Object.keys(appState)).toEqual([]);
  });
});
