import { describe, expect, it } from 'vitest';
import * as net from 'node:net';
import {
  buildWizardReport, evaluateEnvVar, probeTcp, validateProto,
} from '../src/main/telemetry/connectionWizard';

describe('連線精靈：環境變數檢查', () => {
  it('true / 1 / yes（不分大小寫）通過', () => {
    for (const v of ['true', 'TRUE', '1', 'yes', ' true ']) {
      expect(evaluateEnvVar(v).status).toBe('ok');
    }
  });
  it('未設定或空值警告', () => {
    expect(evaluateEnvVar(undefined).status).toBe('warn');
    expect(evaluateEnvVar('').status).toBe('warn');
  });
  it('非 true 值警告', () => {
    expect(evaluateEnvVar('false').status).toBe('warn');
  });
});

describe('連線精靈：.proto 基本格式驗證', () => {
  const good = 'syntax = "proto3";\npackage telemetry;\nservice Telemetry { rpc Stream (Req) returns (stream Resp); }';
  it('完整 proto 通過', () => {
    expect(validateProto('C:\\x\\telemetry.proto', good).status).toBe('ok');
  });
  it('未指定路徑錯誤', () => {
    expect(validateProto('', good).status).toBe('error');
    expect(validateProto('  ', good).status).toBe('error');
  });
  it('副檔名錯誤', () => {
    expect(validateProto('C:\\x\\telemetry.txt', good).status).toBe('error');
  });
  it('檔案不存在（content null）錯誤', () => {
    expect(validateProto('C:\\x\\telemetry.proto', null).status).toBe('error');
  });
  it('空檔錯誤', () => {
    expect(validateProto('a.proto', '  \n').status).toBe('error');
  });
  it('缺 service 錯誤', () => {
    expect(validateProto('a.proto', 'syntax = "proto3"; package x;').status).toBe('error');
  });
  it('有 service 缺 syntax/package 警告', () => {
    expect(validateProto('a.proto', 'service Foo {}').status).toBe('warn');
  });
});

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

describe('連線精靈：報告組裝', () => {
  const base = {
    envValue: 'true',
    tcp: { open: true, detail: '127.0.0.1:2942 可連通', latencyMs: 3 },
    host: '127.0.0.1', port: 2942,
    protoPath: 'C:\\x\\telemetry.proto',
    proto: { status: 'ok' as const, detail: '基本格式通過' },
    grpcState: 'connected', grpcMessage: '已連線', checkedAt: 123,
  };
  it('四步齊全且全通過', () => {
    const r = buildWizardReport(base);
    expect(r.checkedAt).toBe(123);
    expect(r.checks.map((c) => c.id)).toEqual(['env', 'tcp', 'proto', 'grpc']);
    expect(r.checks.every((c) => c.status === 'ok')).toBe(true);
  });
  it('環境變數步驟標示僅代表 Wolf MFD 啟動環境', () => {
    const r = buildWizardReport({ ...base, envValue: undefined });
    expect(r.checks[0].status).toBe('warn');
    expect(r.checks[0].hint).toContain('只代表 Wolf MFD 的啟動環境');
  });
  it('gRPC connecting 為警告、error 為錯誤', () => {
    expect(buildWizardReport({ ...base, grpcState: 'connecting' }).checks[3].status).toBe('warn');
    expect(buildWizardReport({ ...base, grpcState: 'error' }).checks[3].status).toBe('error');
    expect(buildWizardReport({ ...base, grpcState: 'no-proto' }).checks[3].status).toBe('error');
  });
  it('TCP 未開為錯誤', () => {
    const r = buildWizardReport({ ...base, tcp: { open: false, detail: '被拒', latencyMs: null } });
    expect(r.checks[1].status).toBe('error');
  });
});
