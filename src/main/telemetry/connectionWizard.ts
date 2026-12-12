import * as net from 'node:net';
import type { WizardCheck, WizardReport } from '../../shared/types';

// 合規版 Telemetry 連線精靈：只做唯讀檢查（環境變數、TCP 連通、使用者自備
// .proto 基本格式、目前 gRPC 狀態）。不內建/不產生 .proto、不讀取遊戲程序、
// 不擷取 exe schema、不送任何控制指令。

export interface EnvCheck { status: 'ok' | 'warn'; detail: string }
export interface ProtoCheck { status: 'ok' | 'warn' | 'error'; detail: string }
export interface TcpCheck { open: boolean; detail: string; latencyMs: number | null }

/** 檢查 GRPC_CLIENT_SERVER_ENABLED 值（僅代表 Wolf MFD 啟動環境）。 */
export function evaluateEnvVar(value: string | undefined): EnvCheck {
  if (value === undefined || value.trim() === '') {
    return { status: 'warn', detail: 'Wolf MFD 啟動環境未偵測到 GRPC_CLIENT_SERVER_ENABLED' };
  }
  if (['true', '1', 'yes'].includes(value.trim().toLowerCase())) {
    return { status: 'ok', detail: `GRPC_CLIENT_SERVER_ENABLED=${value.trim()}` };
  }
  return { status: 'warn', detail: `GRPC_CLIENT_SERVER_ENABLED=${value.trim()}（非 true，遊戲可能未啟用 Telemetry）` };
}

/**
 * 使用者自備 .proto 基本格式驗證：只檢查副檔名與 syntax/package/service
 * 關鍵字是否存在，不複製、不散布檔案內容。
 * content 為 null 表示檔案不存在或讀取失敗。
 */
export function validateProto(filePath: string, content: string | null): ProtoCheck {
  const p = (filePath ?? '').trim();
  if (!p) return { status: 'error', detail: '尚未指定 .proto 路徑' };
  if (!/\.proto$/i.test(p)) return { status: 'error', detail: '檔案副檔名不是 .proto' };
  if (content === null) return { status: 'error', detail: '.proto 檔案不存在或無法讀取' };
  if (content.trim() === '') return { status: 'error', detail: '.proto 檔案是空的' };
  const hasSyntax = /\bsyntax\s*=/.test(content);
  const hasPackage = /\bpackage\s+[\w.]+/.test(content);
  const hasService = /\bservice\s+\w+/.test(content);
  const found = [
    hasSyntax ? 'syntax' : null,
    hasPackage ? 'package' : null,
    hasService ? 'service' : null,
  ].filter(Boolean).join(' / ');
  if (hasService && (hasSyntax || hasPackage)) {
    return { status: 'ok', detail: `基本格式通過（偵測到 ${found}）` };
  }
  if (!hasService) {
    return { status: 'error', detail: `找不到 service 定義（偵測到 ${found || '無關鍵字'}），gRPC 無法載入` };
  }
  return { status: 'warn', detail: `有 service 但缺 syntax/package（偵測到 ${found}），載入可能失敗` };
}

/** TCP 連通偵測（唯讀連線後立即關閉），含 timeout。 */
export function probeTcp(host: string, port: number, timeoutMs = 2000): Promise<TcpCheck> {
  const h = (host ?? '').trim() || '127.0.0.1';
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return Promise.resolve({ open: false, detail: `埠號無效：${port}`, latencyMs: null });
  }
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = new net.Socket();
    let settled = false;
    const done = (r: TcpCheck) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(r);
    };
    socket.setTimeout(Math.max(100, timeoutMs));
    socket.once('connect', () => done({
      open: true, detail: `${h}:${port} 可連通`, latencyMs: Date.now() - started,
    }));
    socket.once('timeout', () => done({
      open: false, detail: `${h}:${port} 連線逾時（${timeoutMs}ms）`, latencyMs: null,
    }));
    socket.once('error', (err: NodeJS.ErrnoException) => done({
      open: false,
      detail: err.code === 'ECONNREFUSED'
        ? `${h}:${port} 連線被拒（遊戲未啟動或 Telemetry 未啟用）`
        : `${h}:${port} 連線失敗（${err.code ?? err.message}）`,
      latencyMs: null,
    }));
    socket.connect(port, h);
  });
}

export interface WizardInputs {
  envValue: string | undefined;
  tcp: TcpCheck;
  host: string;
  port: number;
  protoPath: string;
  proto: ProtoCheck;
  grpcState: string;
  grpcMessage: string;
  checkedAt?: number;
}

/** 組裝四步檢查清單（純函式，可測）。 */
export function buildWizardReport(input: WizardInputs): WizardReport {
  const env = evaluateEnvVar(input.envValue);
  const grpcOk = input.grpcState === 'connected';
  const checks: WizardCheck[] = [
    {
      id: 'env',
      titleZh: '步驟 1：啟用 Telemetry 環境變數',
      status: env.status,
      detail: env.detail,
      hint: '此檢查只代表 Wolf MFD 的啟動環境，不等於遊戲程序的環境。4.10 LIVE 請在啟動 RSI Launcher 前設定 GRPC_CLIENT_SERVER_ENABLED=true（或寫入 Windows 使用者環境變數後重開 Launcher 與遊戲）；5.0 PTU 改在 USER.cfg 加入 server.game.telemetry.enabled = 1。頂欄 Region/Shard 另需 USER.cfg 加入 server.game.telemetry.debug.displayinfo = 1。',
    },
    {
      id: 'tcp',
      titleZh: `步驟 2：偵測 Telemetry 埠 ${input.host}:${input.port}`,
      status: input.tcp.open ? 'ok' : 'error',
      detail: input.tcp.latencyMs !== null
        ? `${input.tcp.detail}（${input.tcp.latencyMs}ms）`
        : input.tcp.detail,
      hint: '先啟動遊戲到主選單再檢查；埠未開通常代表遊戲未啟動或 Telemetry 未啟用（見步驟 1）。',
    },
    {
      id: 'proto',
      titleZh: '步驟 3：外部 .proto 檔案',
      status: input.proto.status,
      detail: input.protoPath.trim()
        ? `${input.proto.detail}（${input.protoPath.trim()}）`
        : input.proto.detail,
      hint: '本程式不內建、不產生 .proto。請在本機自行準備後於下方指定路徑；檔案只留在本機。',
    },
    {
      id: 'grpc',
      titleZh: '步驟 4：gRPC 連線狀態',
      status: grpcOk ? 'ok' : input.grpcState === 'connecting' ? 'warn' : 'error',
      detail: `${input.grpcState}：${input.grpcMessage}`,
      hint: '前三步通過後按「重新連線」；連上後頂部顯示 gRPC 與 Hz，並播報 Telemetry connected。',
    },
  ];
  return { checkedAt: input.checkedAt ?? Date.now(), checks };
}
