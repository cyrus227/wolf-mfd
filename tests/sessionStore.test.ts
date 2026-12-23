import { describe, expect, it } from 'vitest';
import {
  SessionRecorder, computeHourlyEarnings, computeNet, computePerHour,
  defaultAuecLabel, sessionsToCsv, sessionsToJson,
} from '../src/main/recorder/sessionStore';
import { emptySnapshot } from '../src/shared/types';

function snapAt(now: number, auec: number) {
  const s = emptySnapshot(now);
  s.source = 'grpc';
  s.connected = true;
  s.gameState = 'IN_GAME';
  s.inShip = true;
  s.shipName = 'Cutlass Black';
  s.walletAuec = auec;
  s.ship.speedMps = 200;
  s.ship.gForce = 2.5;
  return s;
}

describe('sessionStore / aUEC 計算', () => {
  it('computeNet / computePerHour', () => {
    expect(computeNet(1000, 1600)).toBe(600);
    expect(computeNet(null, 1600)).toBeNull();
    expect(computePerHour(600, 0, 3600000)).toBe(600);
    expect(computePerHour(600, 1000, 1000)).toBeNull();
    expect(computePerHour(null, 0, 3600000)).toBeNull();
  });

  it('航段統計：淨收支、aUEC/hr、收支時間軸', () => {
    const rec = new SessionRecorder();
    rec.start(0, 'Cutlass Black', 100000);
    rec.update(snapAt(0, 100000));
    rec.update(snapAt(1800000, 145000)); // +45,000
    rec.update(snapAt(3600000, 133000)); // -12,000
    const done = rec.finish(3600000)!;
    expect(done.netAuec).toBe(33000);
    expect(done.auecPerHour).toBeCloseTo(33000, 0); // 第 1 小時結算
    expect(done.hourlyEarnings).toHaveLength(1);
    expect(done.hourlyEarnings[0].netAuec).toBe(33000);
    expect(done.maxSpeedMps).toBe(200);
    const changes = done.events.filter((e) => e.type === 'AUEC_CHANGE');
    expect(changes).toHaveLength(2);
    expect(changes[0].auecDelta).toBe(45000);
    expect(changes[1].auecDelta).toBe(-12000);
    expect(changes[1].auecBalance).toBe(133000);
  });

  it('Run Timer：單趟淨收支與時薪獨立統計', () => {
    const rec = new SessionRecorder();
    rec.start(0, null, 50000);
    rec.update(snapAt(0, 50000));
    rec.startRun('賞金', 0);
    rec.update(snapAt(900000, 80000)); // 15 分鐘 +30,000
    const run = rec.endRun(900000)!;
    expect(run.name).toBe('賞金');
    expect(run.netAuec).toBe(30000);
    expect(run.auecPerHour).toBeCloseTo(120000, 0);
  });

  it('CSV 匯出格式：標頭、航段列、事件列、跳脫', () => {
    const rec = new SessionRecorder();
    rec.start(0, 'Cutlass, Black', 1000);
    rec.update(snapAt(0, 1000));
    rec.update(snapAt(3600000, 2000));
    const done = rec.finish(3600000)!;
    const csv = sessionsToCsv([done]);
    const lines = csv.trim().split('\n');
    expect(lines[0]).toContain('session_id,started_at');
    expect(csv).toContain('net_auec');
    expect(csv).toContain('AUEC_CHANGE');
    expect(csv).toContain('"aUEC 收入 +1,000"'); // 含逗號欄位跳脫
    expect(csv).toContain('label,mission_name,mission_id,reward_auec');
    expect(csv).toContain('販售'); // TASK-010S4: 船上正收入無合約自動標籤
    expect(csv).toContain('hour_index'); // 每小時結算段落
  });

  it('每小時收益：未滿 1 小時不顯示，滿整點才結算且不即時跳動', () => {
    const rec = new SessionRecorder();
    rec.start(0, null, 100000);
    rec.update(snapAt(0, 100000));
    rec.update(snapAt(1800000, 160000)); // 30 分鐘 +60,000
    expect(rec.current!.auecPerHour).toBeNull(); // 不以半小時外推
    expect(rec.current!.hourlyEarnings).toHaveLength(0);
    rec.update(snapAt(3600000, 160000)); // 滿 1 小時
    expect(rec.current!.auecPerHour).toBe(60000);
    rec.update(snapAt(5400000, 200000)); // 第 2 小時進行中 +40,000
    expect(rec.current!.auecPerHour).toBe(60000); // 維持上一個完整小時，不跳動
    rec.update(snapAt(7200000, 190000)); // 第 2 小時結算 +30,000
    expect(rec.current!.auecPerHour).toBe(30000);
    expect(rec.current!.hourlyEarnings.map((h) => h.netAuec)).toEqual([60000, 30000]);
  });

  it('computeHourlyEarnings：多小時一次結算（加速時間）', () => {
    const rec = new SessionRecorder();
    rec.start(0, null, 0);
    rec.update(snapAt(0, 0));
    rec.update(snapAt(1000, 10000));
    rec.update(snapAt(3601000, 25000));
    // TASK-010S3: hourly counts active time; top up to 3 active hours.
    rec.addActiveTime(3 * 3600000 - (rec.current!.activeDurationMs ?? 0));
    const hourly = computeHourlyEarnings(rec.current!, 3 * 3600000);
    expect(hourly.map((h) => h.netAuec)).toEqual([10000, 15000, 0]);
  });

  it('任務關聯：完成後入帳自動標記任務名，無合約船上收入標販售', () => {
    const rec = new SessionRecorder();
    rec.start(0, null, 100000);
    rec.update(snapAt(0, 100000));
    rec.update(snapAt(60000, 110000)); // 無任務、船上收入 → 販售
    rec.addEvent({
      id: 'm1', timestamp: 120000, type: 'MISSION_COMPLETED',
      title: '任務完成：Verified Bounty', missionName: 'Verified Bounty', missionId: 'abc-123',
    });
    rec.update(snapAt(125000, 155000)); // +45,000 入帳
    const changes = rec.current!.events.filter((e) => e.type === 'AUEC_CHANGE');
    expect(changes[0].label).toBe('販售');
    expect(changes[1].label).toBe('Verified Bounty');
    expect(changes[1].missionId).toBe('abc-123');
  });

  it('任務關聯：入帳先於完成通知時回頭標記；手動標籤不被覆寫', () => {
    const rec = new SessionRecorder();
    rec.start(0, null, 100000);
    rec.update(snapAt(0, 100000));
    rec.update(snapAt(60000, 145000)); // 先入帳
    rec.addEvent({
      id: 'm2', timestamp: 65000, type: 'MISSION_REWARD',
      title: '任務獎勵 +45,000 aUEC', rewardAuec: 45000,
    });
    // 獎勵通知本身無任務名 → 不編造，維持自動標籤（船上收入：販售）
    let change = rec.current!.events.find((e) => e.type === 'AUEC_CHANGE')!;
    expect(change.label).toBe('販售');
    rec.addEvent({
      id: 'm3', timestamp: 66000, type: 'MISSION_COMPLETED',
      title: '任務完成：Hauling Run', missionName: 'Hauling Run',
    });
    change = rec.current!.events.find((e) => e.type === 'AUEC_CHANGE')!;
    expect(change.label).toBe('Hauling Run');
    // 手動編輯後不再被覆寫
    expect(rec.updateEventLabel(change.id, '自訂標籤')).toBe(true);
    rec.addEvent({
      id: 'm4', timestamp: 67000, type: 'MISSION_COMPLETED',
      title: '任務完成：Other', missionName: 'Other',
    });
    expect(rec.current!.events.find((e) => e.id === change.id)!.label).toBe('自訂標籤');
    expect(rec.updateEventLabel('不存在', 'x')).toBe(false);
  });

  it('TASK-010S4 defaultAuecLabel 全分支', () => {
    // On foot spending / income.
    expect(defaultAuecLabel(-100, false, null)).toBe('購物');
    expect(defaultAuecLabel(-100, false, true)).toBe('購物');
    expect(defaultAuecLabel(100, false, null)).toBe('販售');
    // In ship income (landed or airborne).
    expect(defaultAuecLabel(100, true, true)).toBe('販售');
    expect(defaultAuecLabel(100, true, false)).toBe('販售');
    expect(defaultAuecLabel(100, true, null)).toBe('販售');
    // In ship landed spending is maintenance, never shopping.
    expect(defaultAuecLabel(-100, true, true)).toBe('船艦維護');
    // Airborne / unknown-landed spending and unknown context.
    expect(defaultAuecLabel(-100, true, false)).toBe('未分類');
    expect(defaultAuecLabel(-100, true, null)).toBe('未分類');
    expect(defaultAuecLabel(100, null, null)).toBe('未分類');
    expect(defaultAuecLabel(-100, null, true)).toBe('未分類');
  });

  it('TASK-010S4 recorder 依情境自動標籤（徒步購物/落地維護）', () => {
    const rec = new SessionRecorder();
    rec.start(0, null, 100000);
    const onFoot = snapAt(0, 100000);
    onFoot.inShip = false;
    rec.update(onFoot);
    const spend = snapAt(60000, 99000);
    spend.inShip = false;
    rec.update(spend);
    const landed = snapAt(180000, 98500);
    landed.ship.isLanded = true;
    rec.update(landed);
    const changes = rec.current!.events.filter((e) => e.type === 'AUEC_CHANGE');
    expect(changes.map((e) => e.label)).toEqual(['購物', '船艦維護']);
  });

  it('JSON 匯出格式可解析且含 sessions', () => {
    const rec = new SessionRecorder();
    rec.start(0, null, 1000);
    const done = rec.finish(60000)!;
    const parsed = JSON.parse(sessionsToJson([done]));
    expect(parsed.exportedAt).toBeTruthy();
    expect(parsed.sessions).toHaveLength(1);
    expect(parsed.sessions[0].id).toBe(done.id);
  });
});
