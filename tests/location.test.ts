import { describe, expect, it } from 'vitest';
import { formatLocationName, parseLocationLogLine, parseZoneStatusLogLine } from '../src/shared/location';

describe('formatLocationName', () => {
  it('LEO stations', () => {
    expect(formatLocationName('RR_MIC_LEO')).toBe('Port Tressler');
    expect(formatLocationName('RR_ARC_LEO')).toBe('Baijini Point');
    expect(formatLocationName('RR_HUR_LEO')).toBe('Everus Harbor');
    expect(formatLocationName('RR_CRU_LEO')).toBe('Seraphim Station');
    expect(formatLocationName('rr_mic_leo')).toBe('Port Tressler');
  });

  it('Lagrange stations', () => {
    expect(formatLocationName('RR_ARC_L1')).toBe('ARC-L1');
    expect(formatLocationName('RR_CRU_L2')).toBe('CRU-L2');
    expect(formatLocationName('rr_hur_l3a')).toBe('HUR-L3A');
    expect(formatLocationName('RR_MIC_L5')).toBe('MIC-L5');
  });

  it('已知地點（case-insensitive）', () => {
    expect(formatLocationName('Orison')).toBe('Orison');
    expect(formatLocationName('area18')).toBe('Area18');
    expect(formatLocationName('NEW BABBAGE')).toBe('New Babbage');
    expect(formatLocationName('grim hex')).toBe('Grim HEX');
    expect(formatLocationName('Checkmate')).toBe('Checkmate');
    expect(formatLocationName('microtech')).toBe('microTech');
    expect(formatLocationName('Daymar')).toBe('Daymar');
    expect(formatLocationName('Pyro')).toBe('Pyro');
  });

  it('sentinel 與空值回傳 null', () => {
    for (const v of ['', '  ', 'local_shard', 'DefaultSolarSystem', 'MegaMap', 'Armistice', 'Monitored Space']) {
      expect(formatLocationName(v)).toBeNull();
    }
  });

  it('未知 ID 保守清理 fallback', () => {
    expect(formatLocationName('OOC_Stanton2_Orison')).toBe('Orison');
    expect(formatLocationName('Stanton4_NewBabbage')).toBe('New Babbage');
    expect(formatLocationName('Pyro1_Checkmate_LandingZone')).toBe('Checkmate');
    expect(formatLocationName('RR_Some_Outpost')).toBe('Some Outpost');
    expect(formatLocationName('Unknown_Place_Name')).toBe('Unknown Place Name');
    const long = formatLocationName('A'.repeat(60));
    expect(long).not.toBeNull();
    expect(long!.length).toBeLessThanOrEqual(40);
  });
});

describe('parseLocationLogLine', () => {
  it('RequestLocationInventory Location[CODE]', () => {
    expect(parseLocationLogLine(
      '<2026-01-01T00:00:00Z> [Notice] <RequestLocationInventory> Player[Pilot01] Location[RR_MIC_LEO] inventory requested',
    )).toBe('Port Tressler');
  });

  it('Spawn Flow Location[CODE]', () => {
    expect(parseLocationLogLine(
      '[Notice] <Spawn Flow> Spawning Player[Pilot01] at Location[Orison]',
    )).toBe('Orison');
  });

  it('Entered Jurisdiction 通知', () => {
    expect(parseLocationLogLine(
      '[Notice] <SHUDEvent_OnNotification> Added notification "Entered Hurston Jurisdiction" [1] to queue.',
    )).toBe('Hurston');
    expect(parseLocationLogLine(
      '[Notice] <UpdateNotificationItem> Notification "Entered New Babbage Jurisdiction" updated',
    )).toBe('New Babbage');
  });

  it('Armistice / Monitored Space 忽略', () => {
    expect(parseLocationLogLine(
      '[Notice] <SHUDEvent_OnNotification> Added notification "Entered Armistice Jurisdiction" [1] to queue.',
    )).toBeNull();
    expect(parseLocationLogLine(
      '[Notice] <SHUDEvent_OnNotification> Added notification "Entered Monitored Space Jurisdiction" [1] to queue.',
    )).toBeNull();
  });

  it('無關行回傳 null，不擷取 handle', () => {
    expect(parseLocationLogLine('[Notice] Player[Pilot01] did something')).toBeNull();
    expect(parseLocationLogLine('')).toBeNull();
    expect(parseLocationLogLine('[Notice] Location[Orison] without known tag')).toBeNull();
  });
});

describe('parseZoneStatusLogLine（TASK-009A）', () => {
  it('Entered/Left Armistice Zone', () => {
    expect(parseZoneStatusLogLine(
      '[Notice] <SHUDEvent_OnNotification> Added notification "Entered Armistice Zone" [1] to queue.',
    )).toEqual({ armistice: true });
    expect(parseZoneStatusLogLine(
      '[Notice] <SHUDEvent_OnNotification> Added notification "Left Armistice Zone" [2] to queue.',
    )).toEqual({ armistice: false });
  });

  it('Entered/Left Monitored Space', () => {
    expect(parseZoneStatusLogLine('Added notification "Entered Monitored Space"'))
      .toEqual({ monitored: true });
    expect(parseZoneStatusLogLine('Added notification "Left Monitored Space"'))
      .toEqual({ monitored: false });
  });

  it('無關行回傳 null（Jurisdiction / sentinel 不誤判）', () => {
    expect(parseZoneStatusLogLine('Added notification "Entered Hurston Jurisdiction"')).toBeNull();
    expect(parseZoneStatusLogLine('Armistice')).toBeNull();
    expect(parseZoneStatusLogLine('Monitored Space')).toBeNull();
    expect(parseZoneStatusLogLine('')).toBeNull();
  });
});
