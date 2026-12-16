import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  GameLogWatcher, ShardInfo, parseGameLogLine,
} from '../src/main/telemetry/gameLogWatcher';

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

describe('GameLogWatcher 初始回掃與位置 polling（TASK-007A）', () => {
  const dirs: string[] = [];
  afterEach(() => {
    vi.useRealTimers();
    while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
  });

  function writeLog(lines: string[]): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-gamelog-'));
    dirs.push(dir);
    const file = path.join(dir, 'Game.log');
    fs.writeFileSync(file, lines.join('\n') + '\n');
    return file;
  }

  it('>512KB 日誌：回掃找到登入 shard 與最近位置，不重播事件', () => {
    const filler = '[Notice] filler line padding padding padding padding';
    const lines = [
      '<Join PU> address[1.2.3.4] port[64308] shard[pub_ape1a_13165946_090] locationId[1]',
      '[Notice] <SHUDEvent_OnNotification> Added notification "Entered Hurston Jurisdiction" [1] to queue.',
      ...Array.from({ length: 20000 }, () => filler), // > 1 MB filler
      '[Notice] <RequestLocationInventory> Player[Pilot01] Location[RR_MIC_LEO]',
      ...Array.from({ length: 5000 }, () => filler),
    ];
    const file = writeLog(lines);
    expect(fs.statSync(file).size).toBeGreaterThan(512 * 1024);

    const events: unknown[] = [];
    const shards: ShardInfo[] = [];
    const locations: string[] = [];
    const watcher = new GameLogWatcher(
      (e) => events.push(e),
      undefined,
      (s) => shards.push(s),
      (loc) => locations.push(loc),
    );
    expect(watcher.start(file)).toBe(true);
    watcher.stop();
    expect(shards).toEqual([{ shardId: null, shardName: 'pub_ape1a_13165946_090' }]);
    expect(locations).toEqual(['Port Tressler']); // 最近位置，非舊 Hurston
    expect(events).toEqual([]); // 初始掃描不重播 activity
  });

  it('live poll：新行 shard[...] 與位置即時回報', () => {
    vi.useFakeTimers();
    const file = writeLog(['[Notice] boot']);
    const shards: ShardInfo[] = [];
    const locations: string[] = [];
    const watcher = new GameLogWatcher(
      () => undefined,
      undefined,
      (s) => shards.push(s),
      (loc) => locations.push(loc),
    );
    expect(watcher.start(file)).toBe(true);
    fs.appendFileSync(file,
      '<Join PU> address[1.2.3.4] port[64308] shard[pub_euw1a_13165946_007] locationId[2]\n'
      + '[Notice] <Spawn Flow> Spawning Player[Pilot01] at Location[Orison]\n');
    vi.advanceTimersByTime(1600);
    watcher.stop();
    expect(shards.at(-1)).toEqual({ shardId: null, shardName: 'pub_euw1a_13165946_007' });
    expect(locations.at(-1)).toBe('Orison');
  });

  it('初始回掃：最近的 Armistice / Monitored 狀態（TASK-009A）', () => {
    const file = writeLog([
      '[Notice] <SHUDEvent_OnNotification> Added notification "Entered Armistice Zone" [1] to queue.',
      '[Notice] <SHUDEvent_OnNotification> Added notification "Entered Monitored Space" [2] to queue.',
      '[Notice] <SHUDEvent_OnNotification> Added notification "Left Armistice Zone" [3] to queue.',
    ]);
    const zones: unknown[] = [];
    const watcher = new GameLogWatcher(
      () => undefined, undefined, undefined, undefined,
      (patch) => zones.push(patch),
    );
    expect(watcher.start(file)).toBe(true);
    watcher.stop();
    expect(zones).toEqual([{ armistice: false, monitored: true }]);
  });

  it('live poll：zone 進出即時回報（TASK-009A）', () => {
    vi.useFakeTimers();
    const file = writeLog(['[Notice] boot']);
    const zones: unknown[] = [];
    const watcher = new GameLogWatcher(
      () => undefined, undefined, undefined, undefined,
      (patch) => zones.push(patch),
    );
    expect(watcher.start(file)).toBe(true);
    fs.appendFileSync(file,
      '[Notice] Added notification "Entered Armistice Zone" [1] to queue.\n'
      + '[Notice] Added notification "Left Monitored Space" [2] to queue.\n');
    vi.advanceTimersByTime(1600);
    watcher.stop();
    expect(zones).toEqual([{ armistice: true }, { monitored: false }]);
  });
});
