import React, { useEffect, useState } from 'react';
import { AppSettings, AppState, UserCfgWriteResult, WizardReport } from '../../../shared/types';

const USER_CFG_GUIDE = `# Star Citizen Telemetry 啟用方式（依版本不同，未文件化 API 可能變動）
# 4.10 LIVE：設定環境變數後啟動遊戲
GRPC_CLIENT_SERVER_ENABLED=true
# 預設 port 2942（本程式設定頁可調整 host/port）

# 5.0 PTU：在 USER.cfg 加入
server.game.telemetry.enabled = 1

# 頂欄 Region / Shard 顯示（USER.cfg 加入後重啟遊戲）：
server.game.telemetry.debug.displayinfo = 1
# 無此 cvar 時改由 Game.log 解析 shard，解析不到顯示 Shard --。

# 主螢幕疊加層需要遊戲顯示模式為 Borderless（無邊框視窗）。
# 本程式預設唯讀；座艙一按一鍵為 opt-in（預設關），啟用後點擊座艙磚送出鍵盤綁定。`;

export function ConnectionSection({ settings, connection, localization, snapshot, update }: {
  settings: AppSettings;
  connection: AppState['connection'];
  localization: AppState['localization'];
  snapshot: AppState['snapshot'];
  update: (partial: Partial<AppSettings>) => void;
}) {
  const s = settings;
  const [copied, setCopied] = useState(false);
  const [wizard, setWizard] = useState<WizardReport | null>(null);
  const [wizardBusy, setWizardBusy] = useState(false);
  const runWizard = async () => {
    setWizardBusy(true);
    try { setWizard(await window.mfdApi?.wizardCheck() ?? null); }
    finally { setWizardBusy(false); }
  };
  const reconnectAndCheck = async () => {
    setWizardBusy(true);
    try {
      await window.mfdApi?.restartConnections();
      await new Promise((r) => setTimeout(r, 1500));
      setWizard(await window.mfdApi?.wizardCheck() ?? null);
    } finally { setWizardBusy(false); }
  };
  const [cfgResult, setCfgResult] = useState<UserCfgWriteResult | null>(null);
  const [gameRunning, setGameRunning] = useState(false);
  useEffect(() => {
    let alive = true;
    const check = () => { void window.mfdApi?.gameRunning().then((r) => { if (alive) setGameRunning(!!r); }); };
    check();
    const t = setInterval(check, 5000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  const [cfgBusy, setCfgBusy] = useState(false);
  const writeDisplayInfo = async () => {
    setCfgBusy(true);
    try { setCfgResult(await window.mfdApi?.writeDisplayInfo() ?? null); }
    finally { setCfgBusy(false); }
  };
  return (
    <>
      <section className="panel">
        <h2>連線與日誌 CONNECTION</h2>
        <h2 style={{ marginTop: 6 }}>Telemetry 連線精靈</h2>
        <p className="note">
          逐步唯讀檢查：環境變數 → 埠偵測 → 外部 .proto 格式 → gRPC 狀態。
          本程式不內建、不產生 .proto，也不讀取遊戲程序；.proto 請在本機自行準備後於下方指定路徑。
          步驟 1 只檢查 Wolf MFD 的啟動環境，不等於遊戲程序的環境。
        </p>
        <div style={{ display: 'flex', gap: 8, margin: '8px 0' }}>
          <button className="btn primary" disabled={wizardBusy} onClick={() => void runWizard()}>
            {wizardBusy ? '檢查中…' : '執行檢查'}
          </button>
          <button className="btn" disabled={wizardBusy} onClick={() => void reconnectAndCheck()}>
            重新連線並檢查
          </button>
          <button className="btn" disabled={cfgBusy || gameRunning} onClick={() => void writeDisplayInfo()}
            title={gameRunning ? '遊戲執行中，請先關閉遊戲' : '備份 USER.cfg.bak 後加入 server.game.telemetry.debug.displayinfo = 1，頂欄才會顯示 Region / Shard'}>
            {cfgBusy ? '寫入中…' : gameRunning ? '請先關閉遊戲' : '一鍵寫入 USER.cfg（Shard 顯示）'}
          </button>
          {wizard && (
            <span className="note" style={{ alignSelf: 'center' }}>
              上次檢查 {new Date(wizard.checkedAt).toLocaleTimeString()}
            </span>
          )}
        </div>
        {wizard?.checks.map((c) => (
          <div className="setting-row" key={c.id} style={{ alignItems: 'flex-start' }}>
            <label>
              <span style={{
                color: c.status === 'ok' ? '#3ddc84' : c.status === 'warn' ? '#ffb020' : '#ff3b30',
                fontWeight: 700, marginRight: 6,
              }}>
                {c.status === 'ok' ? '✓ 通過' : c.status === 'warn' ? '! 注意' : '✕ 未通過'}
              </span>
              {c.titleZh}
              <small>{c.detail}<br />{c.hint}</small>
            </label>
          </div>
        ))}
        {cfgResult && (
          <p className="note" style={{ color: cfgResult.ok ? '#3ddc84' : '#ff3b30' }}>{cfgResult.message}</p>
        )}
        <p className="note">
          目前 gRPC 狀態：{connection.grpcState} — {connection.grpcMessage}
        </p>
        <p className="note">
          語言包：{localization.message}
        </p>
        <p className="note">
          Shard 診斷：shardName={snapshot.shardName ?? '（無）'} · shardId={snapshot.shardId ?? '（無）'}
          {' '}· 來源={snapshot.shardSource === 'telemetry' ? 'Telemetry' : snapshot.shardSource === 'gamelog' ? 'Game.log' : '無'}
        </p>
        <div className="setting-row">
          <label>gRPC 主機 / 埠號<small>{connection.grpcMessage}</small></label>
          <input type="text" value={s.grpcHost} style={{ width: 140 }}
            onChange={(e) => update({ grpcHost: e.target.value })} />
          <input type="number" value={s.grpcPort} style={{ width: 96 }}
            onChange={(e) => update({ grpcPort: Number(e.target.value) })} />
        </div>
        <div className="setting-row">
          <label>外部 .proto 路徑（使用者自備，熱載入）<small>本程式不內建 CIG .proto；未設定或不符時降級 Simulator</small></label>
          <input type="text" value={s.protoPath} placeholder="C:\path\to\telemetry.proto" style={{ width: 320 }}
            onChange={(e) => update({ protoPath: e.target.value })} />
          <button className="btn" onClick={async () => {
            const p = await window.mfdApi?.pickFile('proto');
            if (p) update({ protoPath: p });
          }}>選擇檔案</button>
        </div>
        <div className="setting-row">
          <label>Game.log 路徑<small>{connection.gameLogMessage}</small></label>
          <input type="text" value={s.gameLogPath} placeholder="留空自動偵測 LIVE/PTU/EPTU" style={{ width: 320 }}
            onChange={(e) => update({ gameLogPath: e.target.value })} />
          <button className="btn" onClick={async () => {
            const p = await window.mfdApi?.pickFile('gamelog');
            if (p) update({ gameLogPath: p });
          }}>選擇檔案</button>
        </div>
        <div className="setting-row">
          <label>紀錄器自動存檔間隔（秒）</label>
          <input type="number" min={5} max={300} value={s.autoFlushSeconds} style={{ width: 80 }}
            onChange={(e) => update({ autoFlushSeconds: Number(e.target.value) })} />
          <button className="btn" onClick={() => void window.mfdApi?.restartConnections()}>重新連線</button>
        </div>
        <h2 style={{ marginTop: 18 }}>USER.cfg / 啟用指南</h2>
        <pre className="guide">{USER_CFG_GUIDE}</pre>
        <button className="btn" onClick={async () => {
          try { await navigator.clipboard.writeText(USER_CFG_GUIDE); setCopied(true); } catch { setCopied(false); }
        }}>{copied ? '已複製' : '複製指南文字'}</button>
      </section>
    </>
  );
}
