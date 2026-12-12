import { describe, expect, it } from 'vitest';
import { debugSummary, formatDebugLog, redactDebugText } from '../src/main/debugLog';
import { cleanSimulatedSessions } from '../src/main/recorder/sessionStore';
import type { FlightSession } from '../src/shared/types';

const input = {
  version: '0.1.41', generatedAt: '2026-12-13T00:00:00Z', platform: 'win32',
  windowBounds: { x: 0, y: 0, width: 768, height: 1336 },
  contentBounds: { width: 768, height: 1336 },
  website: { loadStatus: { state: 'error' }, token: 'secret123' },
  consoleMessages: ['error: token=abc123 at C:\\Users\\someone\\app'],
  bridge: { running: true, token: '<redacted>' },
  grpc: { state: 'connected' },
  devServerUrl: 'http://localhost:5174', port5173Note: 'skipped',
};

describe('debug log', () => {
  it('遮蔽 token 與個人路徑', () => {
    const log = formatDebugLog(input);
    expect(log).not.toContain('abc123');
    expect(log).not.toContain('someone');
    expect(log).toContain('<user>');
    expect(log).toContain('5174');
    expect(debugSummary(input)).toContain('0.1.41');
  });
  it('redact Bearer', () => {
    expect(redactDebugText('Bearer xyz')).not.toContain('xyz');
  });
});

const sess = (id: string, events: FlightSession['events'], startAuec: number | null = null): FlightSession => ({
  id, startedAt: 1, endedAt: 2, shipName: null, startAuec, endAuec: startAuec,
  netAuec: null, auecPerHour: null, hourlyEarnings: [], maxSpeedMps: 0, maxG: 0,
  alertCount: 0, events, runs: [],
});

describe('cleanSimulatedSessions', () => {
  it('全模擬 session 移除、實機 session 只剝模擬事件', () => {
    const sim = sess('a', [{ id: 'sim-1', timestamp: 1, type: 'KILL', title: '擊殺（模擬）' }]);
    const real = sess('b', [
      { id: 'sim-2', timestamp: 1, type: 'MISSION_COMPLETED', title: '任務完成：模擬合約（SIM）' },
      { id: 'e1', timestamp: 2, type: 'AUEC_CHANGE', title: 'aUEC 收入', auecDelta: 100 },
    ], 1000);
    const r = cleanSimulatedSessions([sim, real]);
    expect(r.removedSessions).toBe(1);
    expect(r.removedEvents).toBe(2);
    expect(r.sessions).toHaveLength(1);
    expect(r.sessions[0].events).toHaveLength(1);
  });
});
