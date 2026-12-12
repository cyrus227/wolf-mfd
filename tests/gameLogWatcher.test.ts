import { describe, expect, it } from 'vitest';
import { parseGameLogLine } from '../src/main/telemetry/gameLogWatcher';

describe('parseGameLogLine', () => {
  it('擊殺 CActor::Kill', () => {
    const ev = parseGameLogLine(
      "<2026-01-01T00:00:00Z> [Notice] <CActor::Kill> 'PlayerOne' killed 'PirateNPC' with weapon",
      1000,
    );
    expect(ev?.type).toBe('KILL');
    expect(ev?.detail).toContain('PlayerOne');
  });

  it('載具軟死 CVehicle::OnAdvanceDestroyLevel', () => {
    const ev = parseGameLogLine(
      "[Notice] <CVehicle::OnAdvanceDestroyLevel> Vehicle 'Cutlass_Black_123' destroy level 1 -> 2",
      1000,
    );
    expect(ev?.type).toBe('VEHICLE_DESTROY');
  });

  it('載具進出', () => {
    expect(parseGameLogLine('[Notice] Player EnterVehicle Cutlass', 0)?.type).toBe('VEHICLE_ENTER');
    expect(parseGameLogLine('[Notice] Player ExitVehicle Cutlass', 0)?.type).toBe('VEHICLE_EXIT');
  });

  it('區域切換', () => {
    expect(parseGameLogLine("[Notice] Entering zone 'Lorville'", 0)?.type).toBe('ZONE');
  });

  it('任務接取通知（SHUDEvent_OnNotification 格式）', () => {
    const ev = parseGameLogLine(
      '<2026-12-12T00:00:00Z> [Notice] <SHUDEvent_OnNotification> Added notification "Contract Accepted:  Verified Bounty: Larry" [6] to queue. New queue size: 1, MissionId: [11111111-2222-3333-4444-555555555555], ObjectiveId: [aaaaaaaa]',
      1000,
    );
    expect(ev?.type).toBe('MISSION_ACCEPTED');
    expect(ev?.missionName).toBe('Verified Bounty: Larry');
    expect(ev?.missionId).toBe('11111111-2222-3333-4444-555555555555');
  });

  it('任務接取通知標題為空時不編造任務名', () => {
    const ev = parseGameLogLine(
      '[Notice] <SHUDEvent_OnNotification> Added notification "Contract Accepted:  TITLE: " [6] to queue. New queue size: 1, MissionId: [abc-def], ObjectiveId: [x]',
      1000,
    );
    expect(ev?.type).toBe('MISSION_ACCEPTED');
    expect(ev?.missionName).toBeUndefined();
    expect(ev?.missionId).toBe('abc-def');
  });

  it('任務完成 / 失敗通知', () => {
    const done = parseGameLogLine(
      '[Notice] <SHUDEvent_OnNotification> Added notification "Contract Complete: Claim #50591 Salvage" [6] to queue. MissionId: [m-1]',
      1000,
    );
    expect(done?.type).toBe('MISSION_COMPLETED');
    expect(done?.missionName).toBe('Claim #50591 Salvage');
    const failed = parseGameLogLine(
      '[Notice] <SHUDEvent_OnNotification> Added notification "Contract Failed: Hauling Run" [6] to queue. MissionId: [m-2]',
      1000,
    );
    expect(failed?.type).toBe('MISSION_FAILED');
  });

  it('獎勵通知 Awarded N aUEC', () => {
    const ev = parseGameLogLine(
      '[Notice] <SHUDEvent_OnNotification> Added notification "Awarded 45,000 aUEC" [6] to queue. MissionId: [m-3]',
      1000,
    );
    expect(ev?.type).toBe('MISSION_REWARD');
    expect(ev?.rewardAuec).toBe(45000);
    expect(ev?.missionId).toBe('m-3');
  });

  it('missionId 任務結束行（無任務名不猜測）', () => {
    const ev = parseGameLogLine('[Notice] Mission ended missionId [deadbeef-1234] outcome complete', 1000);
    expect(ev?.type).toBe('MISSION_COMPLETED');
    expect(ev?.missionName).toBeUndefined();
    expect(ev?.missionId).toBe('deadbeef-1234');
  });

  it('無法辨識的行回傳 null（不猜測）', () => {
    expect(parseGameLogLine('[Notice] Some unrelated log line', 0)).toBeNull();
    expect(parseGameLogLine('', 0)).toBeNull();
  });
});
