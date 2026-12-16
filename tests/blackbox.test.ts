import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BLACKBOX_MAX_FILES, BlackBoxRecorder, isValidBlackBoxId, sampleFromSnapshot,
} from '../src/main/blackbox';
import { BlackBoxSample, emptySnapshot } from '../src/shared/types';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-blackbox-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

const sample = (t: number): BlackBoxSample => ({
  t, speedMps: 100, altitudeM: 5000, radarAltitudeM: 800,
  verticalSpeedMps: -20, gForce: 1.2, inShip: true, healthPercent: 90,
});

describe('黑盒子環形緩衝與擷取', () => {
  it('4Hz 降頻：<250ms 樣本丟棄', () => {
    const bb = new BlackBoxRecorder(dir);
    bb.addSample(sample(0));
    bb.addSample(sample(100)); // 太密，丟棄
    bb.addSample(sample(250));
    bb.addSample(sample(499)); // 距上筆 249ms，丟棄
    bb.addSample(sample(500));
    expect(bb.trigger('DEATH', '死亡', 500)).toBe('started');
    const record = bb.finalizeNow(600)!;
    expect(record.samples.map((s) => s.t)).toEqual([0, 250, 500]);
  });

  it('只保留觸發前 5 分鐘', () => {
    const bb = new BlackBoxRecorder(dir);
    bb.addSample(sample(0));
    bb.addSample(sample(59_750)); // 觸發前 5 分鐘窗外（cutoff = 60000）
    bb.addSample(sample(60_000)); // 恰在窗界，保留
    bb.addSample(sample(6 * 60_000));
    bb.trigger('VEHICLE_DESTROY', '載具摧毀', 6 * 60_000);
    const record = bb.finalizeNow(6 * 60_000 + 1000)!;
    expect(record.samples.map((s) => s.t)).toEqual([60_000, 6 * 60_000]);
    expect(record.startedAt).toBe(60_000);
  });

  it('觸發後續收 60 秒再寫檔；poll 到期寫入 userData/blackbox/<id>.json', () => {
    const bb = new BlackBoxRecorder(dir);
    bb.addSample(sample(0));
    bb.recordEvent({ t: 0, kind: 'alert', level: 'CAUTION', title: 'CAUTION 下墜', detail: null });
    expect(bb.trigger('CRITICAL', 'GPWS 拉起', 1000)).toBe('started');
    bb.addSample(sample(30_000));
    bb.poll(60_999);
    expect(bb.capturing).toBe(true);
    expect(bb.count).toBe(0);
    bb.poll(61_000); // 觸發 +60 秒到期
    expect(bb.capturing).toBe(false);
    expect(bb.count).toBe(1);
    const summary = bb.latestSummary()!;
    expect(summary.triggerKind).toBe('CRITICAL');
    expect(summary.title).toBe('GPWS 拉起');
    expect(summary.sampleCount).toBe(2);
    const onDisk = JSON.parse(fs.readFileSync(path.join(dir, `${summary.id}.json`), 'utf8'));
    expect(onDisk.id).toBe(summary.id);
    expect(onDisk.events.some((e: { kind: string }) => e.kind === 'trigger')).toBe(true);
    expect(onDisk.events.some((e: { title: string }) => e.title === 'CAUTION 下墜')).toBe(true);
    expect(bb.getRecord(summary.id)?.samples).toHaveLength(2);
  });

  it('擷取期間新觸發延長/合併，不重複建檔', () => {
    const bb = new BlackBoxRecorder(dir);
    bb.addSample(sample(0));
    expect(bb.trigger('CRITICAL', 'GPWS 拉起', 1000)).toBe('started');
    expect(bb.trigger('DEATH', '死亡', 50_000)).toBe('merged');
    bb.poll(61_000); // 原到期點：已延長至 110 秒，不寫檔
    expect(bb.capturing).toBe(true);
    bb.poll(110_000);
    expect(bb.count).toBe(1);
    const record = bb.getRecord(bb.latestSummary()!.id)!;
    expect(record.triggers.map((t) => t.kind)).toEqual(['CRITICAL', 'DEATH']);
    expect(fs.readdirSync(dir).filter((f) => f.endsWith('.json'))).toHaveLength(1);
  });

  it('同類 CRITICAL 冷卻 120 秒（不觸發、不延長）；不同類不受影響', () => {
    const bb = new BlackBoxRecorder(dir);
    expect(bb.trigger('CRITICAL', 'GPWS 拉起', 0)).toBe('started');
    expect(bb.trigger('CRITICAL', 'GPWS 拉起', 30_000)).toBe('cooldown');
    expect(bb.trigger('CRITICAL', '船體危急', 30_000)).toBe('merged');
    bb.poll(90_000); // 船體危急延長至 90 秒到期
    expect(bb.count).toBe(1);
    // 冷卻內同類不開新擷取；冷卻後可再觸發。
    expect(bb.trigger('CRITICAL', 'GPWS 拉起', 100_000)).toBe('cooldown');
    expect(bb.trigger('CRITICAL', 'GPWS 拉起', 120_000)).toBe('started');
    bb.finalizeNow(121_000);
    expect(bb.count).toBe(2);
  });

  it('檔案上限 50 刪最舊；loadExisting 載入清單、跳過損壞檔', () => {
    const bb = new BlackBoxRecorder(dir);
    for (let i = 0; i < BLACKBOX_MAX_FILES + 3; i++) {
      bb.trigger('DEATH', `死亡 ${i}`, i * 1000);
      bb.finalizeNow(i * 1000 + 1);
    }
    expect(bb.count).toBe(BLACKBOX_MAX_FILES);
    expect(bb.latestSummary()?.title).toBe(`死亡 ${BLACKBOX_MAX_FILES + 2}`);
    expect(fs.readdirSync(dir).filter((f) => f.endsWith('.json')))
      .toHaveLength(BLACKBOX_MAX_FILES);

    fs.writeFileSync(path.join(dir, 'bb-corrupt.json'), 'not json', 'utf8');
    const reloaded = new BlackBoxRecorder(dir);
    const list = reloaded.loadExisting();
    expect(list).toHaveLength(BLACKBOX_MAX_FILES);
    expect(list[0].title).toBe(`死亡 ${BLACKBOX_MAX_FILES + 2}`);
  });

  it('id 白名單防路徑穿越', () => {
    const bb = new BlackBoxRecorder(dir);
    expect(isValidBlackBoxId('bb-123-1')).toBe(true);
    expect(isValidBlackBoxId('../settings')).toBe(false);
    expect(isValidBlackBoxId('..%2Fsettings')).toBe(false);
    expect(isValidBlackBoxId('a/b')).toBe(false);
    expect(bb.getRecord('../../settings')).toBeNull();
    expect(bb.getRecord('bb-not-exist')).toBeNull();
  });

  it('sampleFromSnapshot：null 保留、FLT_MAX 哨兵視為無資料', () => {
    const snap = emptySnapshot(1234);
    snap.inShip = true;
    snap.ship.speedMps = 250;
    snap.ship.altitudeM = 3.4e38; // 太空 FLT_MAX
    snap.character.healthPercent = 75;
    const s = sampleFromSnapshot(snap);
    expect(s).toEqual({
      t: 1234, speedMps: 250, altitudeM: null, radarAltitudeM: null,
      verticalSpeedMps: null, gForce: null, inShip: true, healthPercent: 75,
    });
  });
});

describe('手動標記 ±3 分鐘（TASK-009B）', () => {
  it('前 3 分鐘切片 + 後 3 分鐘續收，trendSummary 與摘錄入檔', () => {
    const bb = new BlackBoxRecorder(dir, () => ['[Notice] redacted line']);
    bb.addSample(sample(0)); // 標記前 4 分鐘，窗外
    bb.addSample(sample(60_000)); // 恰在前 3 分鐘窗界
    bb.addSample(sample(240_000));
    expect(bb.triggerManual('手動標記', 240_000)).toBe('started');
    expect(bb.capturing).toBe(true);
    bb.addSample(sample(300_000));
    bb.poll(240_000 + 180_000 - 1);
    expect(bb.capturing).toBe(true);
    bb.poll(240_000 + 180_000);
    expect(bb.capturing).toBe(false);
    const record = bb.getRecord(bb.listSummaries()[0].id)!;
    expect(record.triggerKind).toBe('MANUAL');
    expect(record.samples.map((x) => x.t)).toEqual([60_000, 240_000, 300_000]);
    expect(record.trendSummary?.sampleCount).toBe(2); // 觸發前 3 分鐘窗
    expect(record.gameLogExcerpt).toEqual(['[Notice] redacted line']);
  });

  it('5 秒冷卻；擷取中再標記合併並延長', () => {
    const bb = new BlackBoxRecorder(dir);
    bb.addSample(sample(0));
    expect(bb.triggerManual('手動標記', 0)).toBe('started');
    expect(bb.triggerManual('手動標記', 3000)).toBe('cooldown');
    expect(bb.triggerManual('快捷鍵標記', 6000)).toBe('merged');
    bb.poll(180_000); // 原到期點：已延長至 186000，仍擷取
    expect(bb.capturing).toBe(true);
    const record = bb.finalizeNow(186_000)!;
    expect(record.triggers.map((t) => t.kind)).toEqual(['MANUAL', 'MANUAL']);
    expect(record.gameLogExcerpt).toBeUndefined(); // 無摘錄來源不填
  });

  it('自動觸發不附摘錄（僅 MANUAL）', () => {
    const bb = new BlackBoxRecorder(dir, () => ['should not attach']);
    bb.addSample(sample(0));
    bb.trigger('DEATH', '死亡', 0);
    const record = bb.finalizeNow(1000)!;
    expect(record.gameLogExcerpt).toBeUndefined();
    expect(record.trendSummary).toBeDefined();
  });
});
