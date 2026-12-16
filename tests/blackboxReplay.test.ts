import { describe, expect, it } from 'vitest';
import {
  REPLAY_SPEEDS, buildReplaySparklinePath, computeBlackBoxTrendSummary,
  eventsUpToTime, formatReplayOffset, sampleAtTime,
} from '../src/shared/blackboxReplay';
import { redactGameLogLine, readRedactedGameLogTail } from '../src/main/debugLog';
import { BlackBoxEvent, BlackBoxSample } from '../src/shared/types';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const sample = (t: number, over: Partial<BlackBoxSample> = {}): BlackBoxSample => ({
  t, speedMps: 100, altitudeM: 5000, radarAltitudeM: 800,
  verticalSpeedMps: -20, gForce: 1.2, inShip: true, healthPercent: 90,
  ...over,
});

describe('computeBlackBoxTrendSummary', () => {
  it('取觸發前 3 分鐘窗，null 跳過', () => {
    const anchor = 600_000;
    const samples = [
      sample(anchor - 240_000, { speedMps: 999 }), // 窗外
      sample(anchor - 180_000, { speedMps: 50, altitudeM: 1000, gForce: 1 }),
      sample(anchor - 60_000, { speedMps: 150, altitudeM: null, gForce: 3 }),
      sample(anchor, { speedMps: 100, altitudeM: 2000, gForce: null }),
      sample(anchor + 60_000, { speedMps: 888 }), // 觸發後不入窗
    ];
    const trend = computeBlackBoxTrendSummary(samples, anchor);
    expect(trend.windowMs).toBe(180_000);
    expect(trend.sampleCount).toBe(3);
    expect(trend.speedMps).toEqual({ min: 50, max: 150, avg: 100, latest: 100 });
    expect(trend.altitudeM).toEqual({ min: 1000, max: 2000, latest: 2000 });
    expect(trend.gForce).toEqual({ max: 3, avg: 2 });
  });

  it('窗內無樣本退回全部；無有效點回 null 欄位', () => {
    const trend = computeBlackBoxTrendSummary(
      [sample(0, { speedMps: null, altitudeM: null, radarAltitudeM: null, gForce: null })],
      600_000,
    );
    expect(trend.sampleCount).toBe(1);
    expect(trend.speedMps).toEqual({ min: null, max: null, avg: null, latest: null });
    expect(computeBlackBoxTrendSummary([], 0).sampleCount).toBe(0);
  });
});

describe('sampleAtTime / eventsUpToTime', () => {
  const samples = [sample(0), sample(1000), sample(2000), sample(3000)];
  it('二分搜尋最新 s.t <= t', () => {
    expect(sampleAtTime(samples, 0)?.t).toBe(0);
    expect(sampleAtTime(samples, 1500)?.t).toBe(1000);
    expect(sampleAtTime(samples, 9999)?.t).toBe(3000);
    expect(sampleAtTime(samples, -500)?.t).toBe(0); // 早於首筆回首筆
    expect(sampleAtTime([], 0)).toBeNull();
  });

  it('eventsUpToTime 夾限最近 limit 筆', () => {
    const events: BlackBoxEvent[] = Array.from({ length: 100 }, (_, i) => ({
      t: i * 1000, kind: 'alert', level: null, title: `e${i}`, detail: null,
    }));
    expect(eventsUpToTime(events, 50_000)).toHaveLength(51);
    const capped = eventsUpToTime(events, 99_000, 80);
    expect(capped).toHaveLength(80);
    expect(capped[0].title).toBe('e20');
    expect(eventsUpToTime(events, -1)).toEqual([]);
  });
});

describe('buildReplaySparklinePath / formatReplayOffset / REPLAY_SPEEDS', () => {
  it('polyline points 縮放；<2 有限點回空字串', () => {
    const pathStr = buildReplaySparklinePath(
      [sample(0, { speedMps: 0 }), sample(1000, { speedMps: 50 }),
        sample(2000, { speedMps: null }), sample(3000, { speedMps: 100 })],
      (s) => s.speedMps, 600, 90,
    );
    expect(pathStr).toBe('0.0,90.0 200.0,45.0 600.0,0.0');
    expect(buildReplaySparklinePath([sample(0)], (s) => s.speedMps, 600, 90)).toBe('');
    expect(buildReplaySparklinePath([], (s) => s.speedMps, 600, 90)).toBe('');
  });

  it('mm:ss 格式', () => {
    expect(formatReplayOffset(0)).toBe('00:00');
    expect(formatReplayOffset(45_000)).toBe('00:45');
    expect(formatReplayOffset(192_000)).toBe('03:12');
    expect(formatReplayOffset(-1000)).toBe('00:00');
  });

  it('速度選項', () => {
    expect([...REPLAY_SPEEDS]).toEqual([0.5, 1, 2, 4]);
  });
});

describe('redactGameLogLine / readRedactedGameLogTail', () => {
  it('遮蔽 IP / email / handle / token / 使用者路徑', () => {
    const line = 'join 192.168.1.20 player=Pilot01 handle=SecretName '
      + 'mail pilot@example.com token=abc123 Bearer xyz789 '
      + 'path C:\\Users\\someone\\Game.log';
    const out = redactGameLogLine(line);
    expect(out).toContain('<ip>');
    expect(out).toContain('player=<redacted>');
    expect(out).toContain('handle=<redacted>');
    expect(out).toContain('<email>');
    expect(out).not.toContain('Pilot01');
    expect(out).not.toContain('SecretName');
    expect(out).not.toContain('abc123');
    expect(out).not.toContain('xyz789');
    expect(out).not.toContain('someone');
  });

  it('尾段讀取：去空行、行數上限、遮蔽；缺檔回 []', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-excerpt-'));
    try {
      const file = path.join(dir, 'Game.log');
      const lines = Array.from({ length: 100 }, (_, i) => `[Notice] line ${i} 10.0.0.${i}`);
      fs.writeFileSync(file, `${lines.join('\n')}\n\n\n`);
      const tail = readRedactedGameLogTail(file, 10);
      expect(tail).toHaveLength(10);
      expect(tail[9]).toContain('line 99');
      expect(tail.join(' ')).not.toContain('10.0.0.');
      expect(readRedactedGameLogTail(path.join(dir, 'nope.log'))).toEqual([]);
      expect(readRedactedGameLogTail('')).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
