import { describe, expect, it } from 'vitest';
import * as net from 'node:net';
import { buildWizardReport, probeTcp } from '../src/main/telemetry/connectionWizard';

describe('連線精靈：TCP 偵測', () => {
  it('開啟中的埠回報可連通', async () => {
    const server = net.createServer();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as net.AddressInfo).port;
    const r = await probeTcp('127.0.0.1', port, 1000);
    expect(r.open).toBe(true);
    expect(r.latencyMs).not.toBeNull();
    await new Promise<void>((res) => server.close(() => res()));
  });
  it('關閉的埠回報不可連通', async () => {
    const server = net.createServer();
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as net.AddressInfo).port;
    await new Promise<void>((res) => server.close(() => res()));
    const r = await probeTcp('127.0.0.1', port, 1000);
    expect(r.open).toBe(false);
  });
  it('無效埠號直接失敗', async () => {
    expect((await probeTcp('127.0.0.1', 0)).open).toBe(false);
    expect((await probeTcp('127.0.0.1', 70000)).open).toBe(false);
  });
});

describe('連線精靈：報告組裝（5.0）', () => {
  const base = {
    tcp: { open: true, detail: '127.0.0.1:2942 可連通', latencyMs: 3 },
    host: '127.0.0.1', port: 2942,
    passphraseSet: true,
    userCfgExternal: false,
    grpcState: 'connected', grpcMessage: '已連線', checkedAt: 123,
  };
  it('四步齊全且全通過', () => {
    const r = buildWizardReport(base);
    expect(r.checkedAt).toBe(123);
    expect(r.checks.map((c) => c.id)).toEqual(['usercfg', 'tcp', 'passphrase', 'grpc']);
    expect(r.checks.every((c) => c.status === 'ok')).toBe(true);
  });
  it('External 模式警告未加密暴露並建議 Local Only', () => {
    const r = buildWizardReport({ ...base, userCfgExternal: true });
    expect(r.checks[0].status).toBe('error');
    expect(r.checks[0].detail).toContain('未加密');
    expect(r.checks[0].detail).toContain('Local Only');
  });
  it('USER.cfg 未知為警告；未設 passphrase 為錯誤', () => {
    expect(buildWizardReport({ ...base, userCfgExternal: null }).checks[0].status).toBe('warn');
    expect(buildWizardReport({ ...base, passphraseSet: false }).checks[2].status).toBe('error');
  });
  it('gRPC connecting 為警告、error/auth-required 為錯誤', () => {
    expect(buildWizardReport({ ...base, grpcState: 'connecting' }).checks[3].status).toBe('warn');
    expect(buildWizardReport({ ...base, grpcState: 'error' }).checks[3].status).toBe('error');
    expect(buildWizardReport({ ...base, grpcState: 'auth-required' }).checks[3].status).toBe('error');
  });
  it('TCP 未開為錯誤', () => {
    const r = buildWizardReport({ ...base, tcp: { open: false, detail: '被拒', latencyMs: null } });
    expect(r.checks[1].status).toBe('error');
  });
});
