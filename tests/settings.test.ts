import { describe, expect, it } from 'vitest';
import {
  DEFAULT_THRESHOLDS, GAME_DUPLICATED_CUES, MARK_MOMENT_HOTKEY_PRESETS,
  defaultSettings, mergeSettings, resolveThresholds,
} from '../src/shared/types';

describe('game-duplicated voice cues', () => {
  it('default to off, other cues default to on', () => {
    const s = defaultSettings();
    for (const key of GAME_DUPLICATED_CUES) expect(s.cueEnabled[key]).toBe(false);
    expect(s.cueEnabled['shields_low']).toBe(true);
    expect(s.cueEnabled['pull_up']).toBe(false);
    expect(s.cueEnabled['oxygen_low']).toBe(true);
  });

  it('old saved settings are migrated to off once', () => {
    const s = mergeSettings({ cueEnabled: { missile_lock: true, shields_low: false } });
    expect(s.cueEnabled['missile_lock']).toBe(false);
    expect(s.cueEnabled['shields_low']).toBe(false);
    expect(s.cueDefaultsVersion).toBe(4);
  });

  it('user re-enabling after migration is preserved', () => {
    const s = mergeSettings({ cueDefaultsVersion: 2, cueEnabled: { missile_lock: true } });
    expect(s.cueEnabled['missile_lock']).toBe(true);
  });

  it('high_g defaults to off and v1 settings are migrated to off once', () => {
    expect(defaultSettings().cueEnabled['high_g']).toBe(false);
    const migrated = mergeSettings({ cueDefaultsVersion: 1, cueEnabled: { high_g: true } });
    expect(migrated.cueEnabled['high_g']).toBe(false);
    expect(migrated.cueDefaultsVersion).toBe(4);
  });

  it('user re-enabling high_g after v2 migration is preserved', () => {
    const s = mergeSettings({ cueDefaultsVersion: 2, cueEnabled: { high_g: true } });
    expect(s.cueEnabled['high_g']).toBe(true);
  });
});

describe('氧氣警告門檻 70/50', () => {
  it('預設不足 70%、危急 50%', () => {
    const s = defaultSettings();
    expect(s.thresholds.oxygenLowPercent).toBe(70);
    expect(s.thresholds.oxygenCriticalPercent).toBe(50);
    expect(s.thresholdsDefaultsVersion).toBe(2);
  });
  it('舊預設 25/10 遷移至 70/50', () => {
    const s = mergeSettings({
      thresholds: { ...defaultSettings().thresholds, oxygenLowPercent: 25, oxygenCriticalPercent: 10 },
    });
    expect(s.thresholds.oxygenLowPercent).toBe(70);
    expect(s.thresholds.oxygenCriticalPercent).toBe(50);
    expect(s.thresholdsDefaultsVersion).toBe(2);
  });
  it('自訂值保留，遷移後改回 25/10 亦保留', () => {
    const custom = mergeSettings({
      thresholds: { ...defaultSettings().thresholds, oxygenLowPercent: 80, oxygenCriticalPercent: 30 },
    });
    expect(custom.thresholds.oxygenLowPercent).toBe(80);
    expect(custom.thresholds.oxygenCriticalPercent).toBe(30);
    const reverted = mergeSettings({
      thresholdsDefaultsVersion: 1,
      thresholds: { ...defaultSettings().thresholds, oxygenLowPercent: 25, oxygenCriticalPercent: 10 },
    });
    expect(reverted.thresholds.oxygenLowPercent).toBe(25);
    expect(reverted.thresholds.oxygenCriticalPercent).toBe(10);
  });
});

describe('Simulator 啟動不載入模擬資料', () => {
  it('預設關閉', () => {
    expect(defaultSettings().simulatorScenario).toBeNull();
    expect(mergeSettings(null).simulatorScenario).toBeNull();
  });
  it('舊設定（無版本）強制關閉一次', () => {
    const s = mergeSettings({ simulatorScenario: 'ship_cruise' });
    expect(s.simulatorScenario).toBeNull();
    expect(s.simulatorDefaultsVersion).toBe(1);
  });
  it('遷移後手動啟用於本次執行保留（main 啟動時另行清除）', () => {
    const s = mergeSettings({ simulatorDefaultsVersion: 1, simulatorScenario: 'ship_gpws' });
    expect(s.simulatorScenario).toBe('ship_gpws');
  });
});

describe('已移除功能的舊設定遺留鍵', () => {
  it('mergeSettings 靜默丟棄遺留鍵，儲存時不再出現', () => {
    // 舊 settings.json 可能仍含已移除 opt-in 送鍵的兩個鍵；以動態鍵名組裝，
    // 避免已刪除的識別符在 code 中殘留。
    const legacy = {
      [`keySend${'Enabled'}`]: true,
      [`keySend${'Mode'}`]: 'focus-sendinput',
      voiceVolume: 0.5,
    };
    const s = mergeSettings(legacy as never);
    expect(s.voiceVolume).toBe(0.5);
    expect(Object.keys(s)).not.toContain(`keySend${'Enabled'}`);
    expect(Object.keys(s)).not.toContain(`keySend${'Mode'}`);
    expect(JSON.stringify(s)).not.toContain('keySend');
  });
});

describe('gearReminderAltitudeM 門檻', () => {
  it('預設 50m；全域與 per-ship profile 皆可覆寫', () => {
    expect(DEFAULT_THRESHOLDS.gearReminderAltitudeM).toBe(50);
    expect(defaultSettings().thresholds.gearReminderAltitudeM).toBe(50);
    const settings = defaultSettings();
    settings.thresholds = { ...settings.thresholds, gearReminderAltitudeM: 80 };
    expect(resolveThresholds(settings, 'Cutlass Black').gearReminderAltitudeM).toBe(80);
    settings.shipProfiles = { 'Cutlass Black': { gearReminderAltitudeM: 120 } };
    expect(resolveThresholds(settings, 'Cutlass Black').gearReminderAltitudeM).toBe(120);
    expect(resolveThresholds(settings, 'Other Ship').gearReminderAltitudeM).toBe(80);
  });
  it('舊設定缺此欄位 → mergeSettings 補預設 50', () => {
    const legacy = defaultSettings() as unknown as Record<string, unknown>;
    const thresholds = { ...(legacy.thresholds as Record<string, unknown>) };
    delete thresholds.gearReminderAltitudeM;
    const s = mergeSettings({ thresholds } as never);
    expect(s.thresholds.gearReminderAltitudeM).toBe(50);
  });
});

describe('TASK-007B VTOL 預設開與 H2 續航移除', () => {
  it('VTOL cue 預設開、不在 game-duplicated', () => {
    const s = defaultSettings();
    expect(s.cueEnabled['vtol_engaged']).toBe(true);
    expect(s.cueEnabled['vtol_disengaged']).toBe(true);
    expect(GAME_DUPLICATED_CUES.has('vtol_engaged')).toBe(false);
    expect(GAME_DUPLICATED_CUES.has('vtol_disengaged')).toBe(false);
    expect(s.cueDefaultsVersion).toBe(4);
  });

  it('v2 設定遷移：VTOL 強制開一次；v3 後手動關保留', () => {
    const migrated = mergeSettings({
      cueDefaultsVersion: 2,
      cueEnabled: { vtol_engaged: false, vtol_disengaged: false },
    });
    expect(migrated.cueEnabled['vtol_engaged']).toBe(true);
    expect(migrated.cueEnabled['vtol_disengaged']).toBe(true);
    const kept = mergeSettings({
      cueDefaultsVersion: 3,
      cueEnabled: { vtol_engaged: false },
    });
    expect(kept.cueEnabled['vtol_engaged']).toBe(false);
  });

  it('player_death 預設關', () => {
    expect(defaultSettings().cueEnabled['player_death']).toBe(false);
  });

  it('遺留 fuel_endurance_low 開關與續航門檻被剝除', () => {
    const legacy = {
      cueDefaultsVersion: 3,
      cueEnabled: { fuel_endurance_low: true, shields_low: true },
      thresholds: { ...defaultSettings().thresholds, fuelEnduranceLowMinutes: 9 },
    } as unknown as Parameters<typeof mergeSettings>[0];
    const s = mergeSettings(legacy);
    expect('fuel_endurance_low' in s.cueEnabled).toBe(false);
    expect('fuelEnduranceLowMinutes' in s.thresholds).toBe(false);
    expect(s.cueEnabled['shields_low']).toBe(true);
  });
});

describe('TASK-007C 體溫門檻與遺留鍵剝除', () => {
  it('體溫門檻預設值', () => {
    const t = defaultSettings().thresholds;
    expect(t.bodyTempLowC).toBe(35.5);
    expect(t.bodyTempCriticalLowC).toBe(33.0);
    expect(t.bodyTempHighC).toBe(38.5);
    expect(t.bodyTempCriticalHighC).toBe(40.5);
    expect(defaultSettings().cueEnabled['overheat_warning']).toBe(true);
    expect(defaultSettings().cueEnabled['hypothermia_warning']).toBe(true);
  });

  it('遺留 extreme_temperature 開關與 tempLowC/tempHighC 被剝除', () => {
    const legacy = {
      cueDefaultsVersion: 3,
      cueEnabled: { extreme_temperature: true, shields_low: true },
      thresholds: { ...defaultSettings().thresholds, tempLowC: -40, tempHighC: 60 },
    } as unknown as Parameters<typeof mergeSettings>[0];
    const s = mergeSettings(legacy);
    expect('extreme_temperature' in s.cueEnabled).toBe(false);
    expect('tempLowC' in s.thresholds).toBe(false);
    expect('tempHighC' in s.thresholds).toBe(false);
    expect(s.thresholds.bodyTempLowC).toBe(35.5);
  });
});

describe('flightSpotlight 設定（TASK-009A）', () => {
  it('預設開；舊設定缺欄位補預設', () => {
    expect(defaultSettings().flightSpotlight).toBe(true);
    expect(mergeSettings({}).flightSpotlight).toBe(true);
    expect(mergeSettings(null).flightSpotlight).toBe(true);
  });

  it('使用者關閉後 merge 保留 false（白名單）', () => {
    expect(mergeSettings({ flightSpotlight: false }).flightSpotlight).toBe(false);
    expect(mergeSettings({ flightSpotlight: true }).flightSpotlight).toBe(true);
  });
});

describe('markMomentHotkey 白名單（TASK-009B）', () => {
  it('預設關閉；presets 不含 Control+Alt+B 與既有快捷鍵', () => {
    expect(defaultSettings().markMomentHotkey).toBe('');
    const values = MARK_MOMENT_HOTKEY_PRESETS.map((p) => p.value);
    expect(values).toEqual(['', 'Control+Shift+B', 'Control+Shift+K', 'Control+Alt+M', 'F9']);
    expect(values).not.toContain('Control+Alt+B');
    expect(values).not.toContain('Control+Shift+M');
    expect(values).not.toContain('Control+Shift+F');
    expect(values).not.toContain('Control+Shift+T');
  });

  it('白名單值保留；未知/衝突值 fallback 關閉', () => {
    expect(mergeSettings({ markMomentHotkey: 'F9' }).markMomentHotkey).toBe('F9');
    expect(mergeSettings({ markMomentHotkey: 'Control+Shift+B' }).markMomentHotkey)
      .toBe('Control+Shift+B');
    expect(mergeSettings({
      markMomentHotkey: 'Control+Alt+B' as never,
    }).markMomentHotkey).toBe('');
    expect(mergeSettings({
      markMomentHotkey: 'Control+Shift+M' as never,
    }).markMomentHotkey).toBe('');
    expect(mergeSettings({}).markMomentHotkey).toBe('');
  });
});
