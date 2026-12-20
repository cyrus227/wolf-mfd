import * as net from 'node:net';
import type { WizardCheck, WizardReport } from '../../shared/types';

// 5.0 Telemetry 連線精靈：唯讀檢查（USER.cfg external 安全檢查、TCP 連通、
// passphrase 是否已設定、目前 gRPC 狀態）。內建官方 SDK .proto，不需使用者
// 指定路徑；不讀取遊戲程序、不送任何控制指令、永不顯示 passphrase 值。

export interface TcpCheck { open: boolean; detail: string; latencyMs: number | null }

export const EXTERNAL_WARNING_ZH =
  '警告：偵測到 server.game.telemetry.external = 1（External 模式）。'
  + '此模式會把未加密的 passphrase 與 Telemetry 暴露在區域網路上，'
  + '同網段任何裝置都可能攔截。建議改回 Local Only（server.game.telemetry.external = 0），'
  + '並在遊戲內重新產生 passphrase。';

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
  tcp: TcpCheck;
  host: string;
  port: number;
  /** passphrase 是否已設定（只傳布林，永不傳值）。 */
  passphraseSet: boolean;
  /** USER.cfg external 唯讀檢查：true=External、false=Local Only、null=未知。 */
  userCfgExternal: boolean | null;
  grpcState: string;
  grpcMessage: string;
  checkedAt?: number;
}

/** 組裝四步檢查清單（純函式，可測）。 */
export function buildWizardReport(input: WizardInputs): WizardReport {
  const grpcOk = input.grpcState === 'connected';
  const checks: WizardCheck[] = [
    {
      id: 'usercfg',
      titleZh: '步驟 1：遊戲內啟用 Game Telemetry + USER.cfg',
      status: input.userCfgExternal === true ? 'error' : input.userCfgExternal === false ? 'ok' : 'warn',
      detail: input.userCfgExternal === true
        ? EXTERNAL_WARNING_ZH
        : input.userCfgExternal === false
          ? 'USER.cfg 未啟用 External（Local Only），符合安全建議。'
          : '找不到可讀的 USER.cfg，無法確認 External 設定（未知）。',
      hint: '在遊戲 Options > Comms, FOIP, VR & Head Tracking > Game Telemetry 啟用 Telemetry 並保持 Local Only；USER.cfg 建議加入 server.game.telemetry.enabled = 1、server.game.telemetry.debug.displayinfo = 1、grpc.client.server.port = 2942 後重啟遊戲。切勿啟用 External（server.game.telemetry.external = 1）：passphrase 與 Telemetry 會以未加密方式暴露在區域網路。',
    },
    {
      id: 'tcp',
      titleZh: `步驟 2：偵測 Telemetry 埠 ${input.host}:${input.port}`,
      status: input.tcp.open ? 'ok' : 'error',
      detail: input.tcp.latencyMs !== null
        ? `${input.tcp.detail}（${input.tcp.latencyMs}ms）`
        : input.tcp.detail,
      hint: '先啟動遊戲並在遊戲內啟用 Game Telemetry 再檢查；埠未開通常代表遊戲未啟動或 Telemetry 未啟用（見步驟 1）。',
    },
    {
      id: 'passphrase',
      titleZh: '步驟 3：Game Telemetry passphrase',
      status: input.passphraseSet ? 'ok' : 'error',
      detail: input.passphraseSet
        ? '已設定 passphrase（只保存在本機設定，不顯示、不寫 log）。'
        : '尚未設定 passphrase，未嘗試連線。',
      hint: '在 Star Citizen Options > Comms, FOIP, VR & Head Tracking > Game Telemetry 複製 passphrase，貼到下方欄位。若在遊戲內重新產生 passphrase，舊值立即失效，必須重新複製。',
    },
    {
      id: 'grpc',
      titleZh: '步驟 4：gRPC 連線狀態',
      status: grpcOk ? 'ok' : input.grpcState === 'connecting' ? 'warn' : 'error',
      detail: `${input.grpcState}：${input.grpcMessage}`,
      hint: '前三步通過後按「重新連線」；連上後頂部顯示 gRPC 與 Hz。認證失敗不會自動重連，請確認 passphrase 後手動重新連線。',
    },
  ];
  return { checkedAt: input.checkedAt ?? Date.now(), checks };
}
