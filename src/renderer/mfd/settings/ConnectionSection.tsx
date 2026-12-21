import React, { useEffect, useState } from 'react';
import { AppSettings, AppState, UserCfgWriteResult, WizardReport } from '../../../shared/types';
import { CollapsiblePanel, PanelControl } from './CollapsiblePanel';

const USER_CFG_GUIDE = `# Star Citizen 5.0 Game Telemetry 啟用方式
# 1. 遊戲內 Options > Comms, FOIP, VR & Head Tracking > Game Telemetry：
#    啟用 Telemetry、保持 Local Only，複製 passphrase 貼到上方欄位。
#    警告：External 模式會把未加密的 passphrase 與 Telemetry 暴露在
#    區域網路上，請勿啟用（保持 server.game.telemetry.external = 0）。
# 2. USER.cfg 加入（加入後重啟遊戲）：
server.game.telemetry.enabled = 1
server.game.telemetry.debug.displayinfo = 1
grpc.client.server.port = 2942
# displayinfo 供頂欄 Region / Shard 顯示；無此 cvar 時改由 Game.log 解析。

# 主螢幕疊加層需要遊戲顯示模式為 Borderless（無邊框視窗）。`;

export function ConnectionSection({ settings, connection, localization, snapshot, update, actionsState, connectionPanel }: {
  settings: AppSettings;
  connection: AppState['connection'];
  localization: AppState['localization'];
  snapshot: AppState['snapshot'];
  update: (partial: Partial<AppSettings>) => void;
  actionsState?: AppState['actionsState'];
  connectionPanel: PanelControl;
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
  const [passphraseDraft, setPassphraseDraft] = useState(s.telemetryPassphrase);
  const [cfgBusy, setCfgBusy] = useState(false);
  const writeDisplayInfo = async () => {
    setCfgBusy(true);
    try { setCfgResult(await window.mfdApi?.writeDisplayInfo() ?? null); }
    finally { setCfgBusy(false); }
  };
  return (
    <>
      <CollapsiblePanel title="連線與日誌 CONNECTION" {...connectionPanel}>
        <h2 className="panel-subhead panel-subhead-tight">Telemetry 連線精靈</h2>
        <p className="note">
          逐步唯讀檢查：USER.cfg 安全設定 → 埠偵測 → passphrase → gRPC 狀態。
          本程式內建官方 SDK sc-5.0.0 .proto，不需指定路徑，也不讀取遊戲程序。
          passphrase 只保存在本機設定，不會寫入 log 或經橋接傳出。
        </p>
        <div className="action-row action-row-compact">
          <button className="btn primary" disabled={wizardBusy} onClick={() => void runWizard()}>
            {wizardBusy ? '檢查中…' : '執行檢查'}
          </button>
          <button className="btn" disabled={wizardBusy} onClick={() => void reconnectAndCheck()}>
            重新連線並檢查
          </button>
          <button className="btn" disabled={cfgBusy || gameRunning} onClick={() => void writeDisplayInfo()}
            title={gameRunning ? '遊戲執行中，請先關閉遊戲' : '備份 USER.cfg.bak 後加入 5.0 Telemetry 三行（enabled / displayinfo / port 2942）'}>
            {cfgBusy ? '寫入中…' : gameRunning ? '請先關閉遊戲' : '一鍵寫入 USER.cfg（5.0 Telemetry）'}
          </button>
          {wizard && (
            <span className="note action-note">
              上次檢查 {new Date(wizard.checkedAt).toLocaleTimeString()}
            </span>
          )}
        </div>
        {wizard?.checks.map((c) => (
          <div className="setting-row wizard-row" key={c.id}>
            <label>
              <span className={`wizard-status ${c.status}`}>
                {c.status === 'ok' ? '✓ 通過' : c.status === 'warn' ? '! 注意' : '✕ 未通過'}
              </span>
              {c.titleZh}
              <small>{c.detail}<br />{c.hint}</small>
            </label>
          </div>
        ))}
        {cfgResult && (
          <p className={`note cfg-result ${cfgResult.ok ? 'ok' : 'error'}`}>{cfgResult.message}</p>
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
          <input type="text" value={s.grpcHost} className="text-input-host mono-input"
            onChange={(e) => update({ grpcHost: e.target.value })} />
          <input type="number" value={s.grpcPort} className="num-input"
            onChange={(e) => update({ grpcPort: Number(e.target.value) })} />
        </div>
        <div className="setting-row">
          <label>Game Telemetry passphrase<small>Options &gt; Comms, FOIP, VR &amp; Head Tracking &gt; Game Telemetry 複製後貼上；只存本機，重新產生後須重新複製</small></label>
          <input type="password" value={passphraseDraft} placeholder="貼上 passphrase" className="text-input-lg mono-input"
            autoComplete="off" spellCheck={false}
            onChange={(e) => setPassphraseDraft(e.target.value)} />
          <button className="btn" onClick={() => update({ telemetryPassphrase: passphraseDraft.trim() })}>
            儲存並重新連線
          </button>
        </div>
        <div className="setting-row">
          <label>
            啟用駕駛艙控制 TriggerGameAction（opt-in，預設關閉）
            <small>
              雙重 opt-in：除此開關外，須同時在遊戲內 Options &gt; Comms, FOIP, VR &amp;
              Head Tracking &gt; Game Telemetry 啟用 Telemetry Actions，控制按鈕才會送出。
              安全限制：僅限 ListTriggerableActions 實際發現的安全動作；彈射、自毀、拋貨、
              射擊、鎖定、飛行移動等危險動作永久阻擋；1 press = 1 action，無序列/巨集/自動觸發；
              Simulator 與遊戲選單開啟時停用。已發現 {actionsState?.actions.length ?? 0} 個安全動作。
            </small>
          </label>
          <input type="checkbox" checked={s.actionsEnabled === true}
            aria-label="啟用駕駛艙控制"
            onChange={(e) => update({ actionsEnabled: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>Game.log 路徑<small>{connection.gameLogMessage}</small></label>
          <input type="text" value={s.gameLogPath} placeholder="留空自動偵測 LIVE/PTU/EPTU" className="text-input-lg mono-input"
            onChange={(e) => update({ gameLogPath: e.target.value })} />
          <button className="btn" onClick={async () => {
            const p = await window.mfdApi?.pickFile('gamelog');
            if (p) update({ gameLogPath: p });
          }}>選擇檔案</button>
        </div>
        <div className="setting-row">
          <label>紀錄器自動存檔間隔（秒）</label>
          <input type="number" min={5} max={300} value={s.autoFlushSeconds} className="num-input-sm"
            onChange={(e) => update({ autoFlushSeconds: Number(e.target.value) })} />
          <button className="btn" onClick={() => void window.mfdApi?.restartConnections()}>重新連線</button>
        </div>
        <h2 className="panel-subhead">USER.cfg / 啟用指南</h2>
        <pre className="guide">{USER_CFG_GUIDE}</pre>
        <button className="btn" onClick={async () => {
          try { await navigator.clipboard.writeText(USER_CFG_GUIDE); setCopied(true); } catch { setCopied(false); }
        }}>{copied ? '已複製' : '複製指南文字'}</button>
      </CollapsiblePanel>
    </>
  );
}
