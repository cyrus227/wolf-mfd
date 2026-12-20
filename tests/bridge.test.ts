import { describe, expect, it } from 'vitest';
import {
  BRIDGE_MAX_EVENTS_PER_SESSION, BRIDGE_MAX_SESSIONS,
  BridgeDataSource, BridgeServer, buildBridgeState, handleBridgeRequest, isAllowedOrigin,
  sanitizeSession, sanitizeWebsiteImport, tokenMatches,
} from '../src/main/bridge';
import { isSafeExternalUrl } from '../src/main/externalUrl';
import { emptySnapshot, mergeSettings, FlightSession, WebsiteImportSummary } from '../src/shared/types';

const TOKEN = 'test-token-1234567890';
const ORIGIN = 'https://cyrus227.github.io';

function session(): FlightSession {
  return {
    id: 's1', startedAt: 1000, endedAt: null, shipName: 'Cutlass Black',
    startAuec: 100000, endAuec: 145000, netAuec: 45000, auecPerHour: null,
    hourlyEarnings: [{
      index: 1, startedAt: 1000, endedAt: 3601000,
      startAuec: 100000, endAuec: 145000, netAuec: 45000,
    }],
    maxSpeedMps: 200, maxG: 4, alertCount: 1,
    events: [
      {
        id: 'e1', timestamp: 2000, type: 'MISSION_COMPLETED',
        title: '任務完成：貨運', detail: 'C:\\Users\\someone\\Game.log secret path',
        missionName: '貨運', missionId: 'm1', rewardAuec: 45000,
      },
      { id: 'e2', timestamp: 3000, type: 'AUEC_CHANGE', title: '收入', auecDelta: 45000, label: '貨運' },
    ],
    runs: [],
  };
}

function dataSource(): BridgeDataSource & { imported: WebsiteImportSummary | null } {
  const snap = emptySnapshot(5000);
  snap.connected = true; snap.source = 'grpc'; snap.hz = 19;
  snap.inShip = true; snap.shipName = 'Cutlass Black'; snap.walletAuec = 145000;
  snap.shardId = 'pub_ape1a_13165946_100'; snap.shardSource = 'telemetry';
  const ds = {
    imported: null as WebsiteImportSummary | null,
    snapshot: () => snap,
    currentSession: () => session(),
    history: () => [],
    websiteImport: () => ds.imported,
    onImport: (s: WebsiteImportSummary) => { ds.imported = s; },
  };
  return ds;
}

describe('橋接安全邊界', () => {
  it('CORS 只允許網站 origin', () => {
    expect(isAllowedOrigin(ORIGIN)).toBe(true);
    expect(isAllowedOrigin('https://evil.example')).toBe(false);
    expect(isAllowedOrigin(undefined)).toBe(false);
  });

  it('token 比對', () => {
    expect(tokenMatches(TOKEN, TOKEN)).toBe(true);
    expect(tokenMatches('wrong', TOKEN)).toBe(false);
    expect(tokenMatches('', TOKEN)).toBe(false);
    expect(tokenMatches(TOKEN, '')).toBe(false);
  });

  it('橋接預設關、埠預設 2943、非法埠回退', () => {
    const s = mergeSettings(null);
    expect(s.bridgeEnabled).toBe(false);
    expect(s.bridgePort).toBe(2943);
    expect(mergeSettings({ bridgePort: 80 }).bridgePort).toBe(2943);
    expect(mergeSettings({ bridgePort: 4000 }).bridgePort).toBe(4000);
  });
});

describe('handleBridgeRequest', () => {
  it('非允許 origin 直接 403 且無 CORS 標頭', () => {
    const out = handleBridgeRequest(
      { method: 'GET', url: '/api/state', headers: { origin: 'https://evil.example', authorization: `Bearer ${TOKEN}` } },
      { token: TOKEN, data: dataSource() },
    );
    expect(out.status).toBe(403);
    expect(out.headers['Access-Control-Allow-Origin']).toBeUndefined();
  });

  it('preflight 允許 origin 回 204 + CORS', () => {
    const out = handleBridgeRequest(
      { method: 'OPTIONS', url: '/api/state', headers: { origin: ORIGIN } },
      { token: TOKEN, data: dataSource() },
    );
    expect(out.status).toBe(204);
    expect(out.headers['Access-Control-Allow-Origin']).toBe(ORIGIN);
  });

  it('無 token / 錯 token 回 401', () => {
    for (const headers of [{ origin: ORIGIN }, { origin: ORIGIN, authorization: 'Bearer nope' }]) {
      const out = handleBridgeRequest(
        { method: 'GET', url: '/api/state', headers },
        { token: TOKEN, data: dataSource() },
      );
      expect(out.status).toBe(401);
    }
  });

  it('GET /api/state 形狀：shard/region、hourly、aUEC、合約事件，且不含路徑/token', () => {
    const out = handleBridgeRequest(
      { method: 'GET', url: '/api/state', headers: { origin: ORIGIN, authorization: `Bearer ${TOKEN}` } },
      { token: TOKEN, data: dataSource(), now: 10000 },
    );
    expect(out.status).toBe(200);
    const body = JSON.parse(out.body);
    expect(body.ok).toBe(true);
    expect(body.state.shard.region).toBe('ASIA');
    expect(body.state.shard.label).toBe('Shard 100');
    expect(body.state.hourlyEarnings).toHaveLength(1);
    expect(body.state.auec.balance).toBe(145000);
    expect(body.state.contractEvents).toHaveLength(1);
    expect(body.state.contractEvents[0].missionName).toBe('貨運');
    expect(out.body).not.toContain('Game.log secret');
    expect(out.body).not.toContain(TOKEN);
    expect(out.body).not.toContain('protoPath');
    expect(out.body).not.toContain('telemetryPassphrase');
  });

  it('GET /api/sessions 與未知端點 404', () => {
    const ds = dataSource();
    const ok = handleBridgeRequest(
      { method: 'GET', url: '/api/sessions', headers: { 'x-wolf-token': TOKEN } },
      { token: TOKEN, data: ds },
    );
    expect(ok.status).toBe(200);
    expect(JSON.parse(ok.body).sessions).toHaveLength(1);
    const nf = handleBridgeRequest(
      { method: 'GET', url: '/api/nope', headers: { authorization: `Bearer ${TOKEN}` } },
      { token: TOKEN, data: ds },
    );
    expect(nf.status).toBe(404);
  });

  it('POST /api/import 淨化白名單並回存', () => {
    const ds = dataSource();
    const out = handleBridgeRequest(
      {
        method: 'POST', url: '/api/import',
        headers: { origin: ORIGIN, authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({
          blueprintsObtained: 12, blueprintsTotal: 40, trackedItems: 3,
          contractsCompleted: 9, estimatedIncomeAuec: 123456,
          blueprintNames: ['A', { name: 'B' }, 42, ''],
          evil: 'drop me', token: 'drop',
        }),
      },
      { token: TOKEN, data: ds, now: 777 },
    );
    expect(out.status).toBe(200);
    expect(ds.imported?.blueprintsObtained).toBe(12);
    expect(ds.imported?.blueprintNames).toEqual(['A', 'B']);
    expect(ds.imported?.updatedAt).toBe(777);
    expect(out.body).not.toContain('drop me');
  });

  it('POST /api/import 非 JSON 回 400', () => {
    const out = handleBridgeRequest(
      { method: 'POST', url: '/api/import', headers: { authorization: `Bearer ${TOKEN}` }, body: 'not json' },
      { token: TOKEN, data: dataSource() },
    );
    expect(out.status).toBe(400);
  });
});

describe('sanitizeWebsiteImport / buildBridgeState', () => {
  it('非物件回 null；負數/非數字回 null；名稱夾限', () => {
    expect(sanitizeWebsiteImport(null)).toBeNull();
    expect(sanitizeWebsiteImport([1])).toBeNull();
    const s = sanitizeWebsiteImport({
      blueprintsObtained: -5, trackedItems: 'x',
      blueprintNames: Array.from({ length: 300 }, (_, i) => `bp${i}`),
    }, 1);
    expect(s?.blueprintsObtained).toBeNull();
    expect(s?.trackedItems).toBeNull();
    expect(s?.blueprintNames).toHaveLength(200);
  });

  it('buildBridgeState 飛行摘要', () => {
    const state = buildBridgeState(dataSource(), 10000);
    const flight = state.flightSummary as { sessionCount: number; totalNetAuec: number };
    expect(flight.sessionCount).toBe(1);
    expect(flight.totalNetAuec).toBe(45000);
  });
});

describe('v0.1.35 橋接 bug 修復', () => {
  it('PNA preflight 回 Access-Control-Allow-Private-Network', () => {
    const out = handleBridgeRequest(
      { method: 'OPTIONS', url: '/api/state', headers: { origin: ORIGIN, 'access-control-request-private-network': 'true' } },
      { token: TOKEN, data: dataSource() },
    );
    expect(out.status).toBe(204);
    expect(out.headers['Access-Control-Allow-Private-Network']).toBe('true');
    const evil = handleBridgeRequest(
      { method: 'OPTIONS', url: '/api/state', headers: { origin: 'https://evil.example', 'access-control-request-private-network': 'true' } },
      { token: TOKEN, data: dataSource() },
    );
    expect(evil.status).toBe(403);
    expect(evil.headers['Access-Control-Allow-Private-Network']).toBeUndefined();
  });

  it('sessions/events 上限', () => {
    const big = session();
    big.events = Array.from({ length: BRIDGE_MAX_EVENTS_PER_SESSION + 50 }, (_, i) => ({
      id: `e${i}`, timestamp: i, type: 'AUEC_CHANGE' as const, title: 'x',
    }));
    const clean = sanitizeSession(big) as { events: unknown[] };
    expect(clean.events).toHaveLength(BRIDGE_MAX_EVENTS_PER_SESSION);
    const ds = dataSource();
    ds.history = () => Array.from({ length: BRIDGE_MAX_SESSIONS + 20 }, () => session());
    const out = handleBridgeRequest(
      { method: 'GET', url: '/api/sessions', headers: { authorization: `Bearer ${TOKEN}` } },
      { token: TOKEN, data: ds },
    );
    expect(JSON.parse(out.body).sessions).toHaveLength(BRIDGE_MAX_SESSIONS);
  });

  it('numOrNull 夾限與整數化', () => {
    const s = sanitizeWebsiteImport({
      blueprintsObtained: 12.9, estimatedIncomeAuec: 1e30, playtimeHours: 123.5,
    }, 1);
    expect(s?.blueprintsObtained).toBe(12);
    expect(s?.estimatedIncomeAuec).toBe(1e12);
    expect(s?.playtimeHours).toBe(123.5);
  });

  it('openExternal 只允許 http/https', () => {
    expect(isSafeExternalUrl('https://example.com')).toBe(true);
    expect(isSafeExternalUrl('http://example.com')).toBe(true);
    expect(isSafeExternalUrl('file:///C:/Windows/System32/calc.exe')).toBe(false);
    expect(isSafeExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeExternalUrl('ms-msdt:/id')).toBe(false);
    expect(isSafeExternalUrl('not a url')).toBe(false);
  });
});

describe('模擬資料絕不外送', () => {
  function simulatorDataSource(): BridgeDataSource {
    const ds = dataSource();
    const snap = emptySnapshot(5000);
    snap.connected = true; snap.source = 'simulator'; snap.hz = 20;
    snap.inShip = true; snap.shipName = '模擬船'; snap.walletAuec = 999999;
    return { ...ds, snapshot: () => snap };
  }

  it('source=simulator 時 /api/state 回標記與空值，合約統計為空', () => {
    const state = buildBridgeState(simulatorDataSource(), 10000) as {
      simulated: boolean; session: unknown; hourlyEarnings: unknown[];
      contractEvents: unknown[];
      auec: { balance: unknown };
      telemetry: { source: string; walletAuec: unknown; shipName: unknown };
      contractStats: { contracts: unknown[]; totals: { completions: number } };
      flightSummary: { sessionCount: number; totalNetAuec: number };
    };
    expect(state.simulated).toBe(true);
    expect(state.session).toBeNull();
    expect(state.hourlyEarnings).toEqual([]);
    expect(state.contractEvents).toEqual([]);
    expect(state.auec.balance).toBeNull();
    expect(state.telemetry).toMatchObject({ source: 'simulator', walletAuec: null, shipName: null });
    expect(state.contractStats.contracts).toEqual([]);
    expect(state.contractStats.totals.completions).toBe(0);
    expect(state.flightSummary).toMatchObject({ sessionCount: 0, totalNetAuec: 0 });
  });

  it('source=simulator 時 /api/sessions 回空並標記', () => {
    const out = handleBridgeRequest(
      { method: 'GET', url: '/api/sessions', headers: { authorization: `Bearer ${TOKEN}` } },
      { token: TOKEN, data: simulatorDataSource() },
    );
    const body = JSON.parse(out.body) as { simulated: boolean; sessions: unknown[] };
    expect(body.simulated).toBe(true);
    expect(body.sessions).toEqual([]);
  });

  it('實機來源時模擬事件仍排除於 state/統計/session', () => {
    const ds = dataSource();
    const s = session();
    s.events.push(
      {
        id: 'sim-1', timestamp: 4000, type: 'MISSION_COMPLETED',
        title: '任務完成：模擬合約（SIM）', missionName: '模擬合約（SIM）',
        missionId: 'sim-mission', rewardAuec: 45000,
      },
      {
        id: 'e3', timestamp: 4500, type: 'AUEC_CHANGE', title: '收入',
        auecDelta: 45000, label: '模擬合約（SIM）', missionName: '模擬合約（SIM）',
      },
    );
    ds.currentSession = () => s;
    const state = buildBridgeState(ds, 10000) as {
      simulated: boolean;
      contractEvents: { id: string }[];
      contractStats: { contracts: { name: string }[] };
      session: { events: { id: string }[] };
    };
    expect(state.simulated).toBe(false);
    expect(state.contractEvents.map((e) => e.id)).not.toContain('sim-1');
    expect(state.contractStats.contracts.map((c) => c.name)).not.toContain('模擬合約（SIM）');
    expect(state.session.events.map((e) => e.id)).not.toContain('sim-1');
  });
});

describe('v0.1.45 玩法時薪窗 + 黑盒子端點', () => {
  const D = 86400000;
  const now = 100 * D;

  function richDataSource(): BridgeDataSource {
    const ds = dataSource();
    const s = session();
    s.events = [
      { id: 'a1', timestamp: now - 40 * D, type: 'MISSION_ACCEPTED', title: '', missionName: 'Cargo Old', missionId: 'o1' },
      { id: 'c1', timestamp: now - 40 * D + 3600000, type: 'MISSION_COMPLETED', title: '', missionName: 'Cargo Old', missionId: 'o1' },
      { id: 'i1', timestamp: now - 40 * D + 3600000, type: 'AUEC_CHANGE', title: '', auecDelta: 50000, label: 'Cargo Old', missionName: 'Cargo Old' },
      { id: 'a2', timestamp: now - D, type: 'MISSION_ACCEPTED', title: '', missionName: 'Bounty New', missionId: 'n1' },
      { id: 'c2', timestamp: now - D + 3600000, type: 'MISSION_COMPLETED', title: '', missionName: 'Bounty New', missionId: 'n1' },
      { id: 'i2', timestamp: now - D + 3600000, type: 'AUEC_CHANGE', title: '', auecDelta: 120000, label: 'Bounty New', missionName: 'Bounty New' },
    ];
    const summary = {
      id: 'bb-1-1', triggerKind: 'DEATH' as const, title: '死亡',
      triggeredAt: now - 1000, startedAt: now - 301000, endedAt: now + 59000,
      sampleCount: 3, eventCount: 1,
    };
    return {
      ...ds,
      currentSession: () => s,
      blackboxList: () => [summary],
      blackboxRecord: (id) => (id === 'bb-1-1' ? {
        ...summary,
        triggers: [{ kind: 'DEATH' as const, title: '死亡', at: now - 1000 }],
        samples: Array.from({ length: 2500 }, (_, i) => ({
          t: i * 250, speedMps: 1, altitudeM: null, radarAltitudeM: null,
          verticalSpeedMps: null, gForce: null, inShip: true, healthPercent: null,
        })),
        events: [],
        gameLogExcerpt: ['[Notice] local only'],
      } : null),
    };
  }

  it('/api/state playstyleStats 三窗 + category + blackbox 摘要；contractStats=all', () => {
    const state = buildBridgeState(richDataSource(), now) as {
      contractStats: { contracts: { name: string; category: string }[] };
      playstyleStats: { windows: Record<string, {
        contractStats: { totals: { completions: number }; contracts: { name: string; category: string }[] };
        categories: { category: string; labelZh: string; perHourAuec: number | null }[];
      }> };
      blackbox: { count: number; latest: { id: string } | null };
    };
    const { windows } = state.playstyleStats;
    expect(windows.all.contractStats.totals.completions).toBe(2);
    expect(windows.d30.contractStats.totals.completions).toBe(1);
    expect(windows.d7.contractStats.totals.completions).toBe(1);
    expect(windows.d7.contractStats.contracts[0]).toMatchObject({ name: 'Bounty New', category: 'bounty' });
    expect(windows.all.categories.map((c) => c.category)).toEqual(['bounty', 'cargo']);
    expect(windows.all.categories[0]).toMatchObject({ labelZh: '賞金', perHourAuec: 120000 });
    expect(state.contractStats.contracts).toHaveLength(2); // = all 窗
    expect(state.blackbox).toMatchObject({ count: 1, latest: { id: 'bb-1-1' } });
  });

  it('GET /api/blackbox 清單、/<id> 完整紀錄樣本夾限、未知 id 404', () => {
    const ds = richDataSource();
    const list = handleBridgeRequest(
      { method: 'GET', url: '/api/blackbox', headers: { authorization: `Bearer ${TOKEN}` } },
      { token: TOKEN, data: ds, now },
    );
    expect(list.status).toBe(200);
    expect(JSON.parse(list.body).records).toHaveLength(1);

    const one = handleBridgeRequest(
      { method: 'GET', url: '/api/blackbox/bb-1-1', headers: { authorization: `Bearer ${TOKEN}` } },
      { token: TOKEN, data: ds, now },
    );
    const body = JSON.parse(one.body);
    expect(one.status).toBe(200);
    expect(body.record.samples).toHaveLength(2000); // BRIDGE_MAX_BLACKBOX_SAMPLES
    expect(body.truncated).toBe(true);
    expect(body.record.gameLogExcerpt).toBeUndefined(); // 摘錄本機限定，bridge 剝除

    const nf = handleBridgeRequest(
      { method: 'GET', url: '/api/blackbox/bb-nope', headers: { authorization: `Bearer ${TOKEN}` } },
      { token: TOKEN, data: ds, now },
    );
    expect(nf.status).toBe(404);
    const traversal = handleBridgeRequest(
      { method: 'GET', url: '/api/blackbox/..%2F..%2Fsettings', headers: { authorization: `Bearer ${TOKEN}` } },
      { token: TOKEN, data: ds, now },
    );
    expect(traversal.status).toBe(404); // id 白名單在 blackbox 模組；mock 回 null
  });

  it('模擬時 playstyleStats 全空、blackbox 回空、端點回空', () => {
    const ds = richDataSource();
    const snap = emptySnapshot(now);
    snap.source = 'simulator';
    const simDs: BridgeDataSource = { ...ds, snapshot: () => snap };
    const state = buildBridgeState(simDs, now) as {
      playstyleStats: { windows: Record<string, { categories: unknown[]; contractStats: { contracts: unknown[] } }> };
      blackbox: { count: number; latest: unknown };
    };
    for (const w of Object.values(state.playstyleStats.windows)) {
      expect(w.categories).toEqual([]);
      expect(w.contractStats.contracts).toEqual([]);
    }
    expect(state.blackbox).toEqual({ count: 0, latest: null });

    const list = handleBridgeRequest(
      { method: 'GET', url: '/api/blackbox', headers: { authorization: `Bearer ${TOKEN}` } },
      { token: TOKEN, data: simDs, now },
    );
    expect(JSON.parse(list.body)).toMatchObject({ simulated: true, records: [] });
    const one = handleBridgeRequest(
      { method: 'GET', url: '/api/blackbox/bb-1-1', headers: { authorization: `Bearer ${TOKEN}` } },
      { token: TOKEN, data: simDs, now },
    );
    expect(JSON.parse(one.body)).toMatchObject({ simulated: true, record: null });
  });

  it('無 blackbox 資料源（舊 mock）不破壞 state/端點', () => {
    const state = buildBridgeState(dataSource(), 10000) as {
      blackbox: { count: number; latest: unknown };
    };
    expect(state.blackbox).toEqual({ count: 0, latest: null });
    const list = handleBridgeRequest(
      { method: 'GET', url: '/api/blackbox', headers: { authorization: `Bearer ${TOKEN}` } },
      { token: TOKEN, data: dataSource() },
    );
    expect(JSON.parse(list.body).records).toEqual([]);
  });
});

describe('BridgeServer 最近成功請求（v0.1.48 面板摺疊依據）', () => {
  it('失敗/未授權請求不更新 lastRequestAt，成功才更新', async () => {
    const port = 12943;
    const server = new BridgeServer(() => TOKEN, dataSource(), () => {});
    server.start(port);
    try {
      // 等 listen 就緒
      for (let i = 0; i < 50 && !server.running; i++) {
        await new Promise((r) => setTimeout(r, 20));
      }
      expect(server.running).toBe(true);
      const bad = await fetch(`http://127.0.0.1:${port}/api/state`, {
        headers: { origin: ORIGIN, authorization: 'Bearer wrong' },
      });
      expect(bad.status).toBe(401);
      expect(server.lastRequestAt).toBeNull();
      const preflight = await fetch(`http://127.0.0.1:${port}/api/state`, {
        method: 'OPTIONS', headers: { origin: ORIGIN },
      });
      expect(preflight.status).toBe(204);
      expect(server.lastRequestAt).toBeNull();
      const ok = await fetch(`http://127.0.0.1:${port}/api/state`, {
        headers: { origin: ORIGIN, authorization: `Bearer ${TOKEN}` },
      });
      expect(ok.status).toBe(200);
      expect(server.lastRequestAt).not.toBeNull();
    } finally {
      server.stop();
    }
  });
});
