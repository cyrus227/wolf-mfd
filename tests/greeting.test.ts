import { describe, expect, it } from 'vitest';
import { GREETING_DELAY_MS, GreetingGate } from '../src/main/greeting';
import { GAME_DUPLICATED_CUES, defaultSettings } from '../src/shared/types';

describe('GreetingGate', () => {
  it('連上滿 2 秒且 renderer 就緒才送出，只播一次', () => {
    const g = new GreetingGate();
    g.onGrpcState('connecting', 0);
    expect(g.poll(10_000)).toBe(false);
    g.onGrpcState('connected', 1000);
    g.onRendererReady();
    expect(g.poll(1000 + GREETING_DELAY_MS - 1)).toBe(false);
    expect(g.poll(1000 + GREETING_DELAY_MS)).toBe(true);
    expect(g.poll(1000 + GREETING_DELAY_MS + 1)).toBe(false);
    g.onGrpcState('error', 5000);
    g.onGrpcState('connected', 6000);
    expect(g.poll(20_000)).toBe(false); // 斷線重連不重播
  });

  it('renderer 未就緒時保留待送，就緒後補送（競態防護）', () => {
    const g = new GreetingGate();
    g.onGrpcState('connected', 0);
    expect(g.poll(60_000)).toBe(false); // 連上很久但 renderer 未就緒，不遺失
    g.onRendererReady();
    expect(g.poll(60_000)).toBe(true);
    expect(g.poll(60_001)).toBe(false);
  });

  it('冷啟動（新 process）再播', () => {
    const g = new GreetingGate();
    g.onRendererReady();
    g.onGrpcState('connected', 0);
    expect(g.poll(GREETING_DELAY_MS)).toBe(true);
  });

  it('telemetry_connected 預設開啟且不在遊戲重複 cue 清單', () => {
    expect(defaultSettings().cueEnabled['telemetry_connected']).toBe(true);
    expect(GAME_DUPLICATED_CUES.has('telemetry_connected')).toBe(false);
  });
});
