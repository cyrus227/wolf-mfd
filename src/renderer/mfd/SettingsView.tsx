import React, { useEffect, useState } from 'react';
import { Copy, Download, FolderOpen, Play, RefreshCw, RotateCcw } from 'lucide-react';
import {
  AppSettings, AppState, CockpitButtonId, DEFAULT_OFF_CUES, DEFAULT_THRESHOLDS, GAME_DUPLICATED_CUES,
  KeySendMode, SIMULATOR_SCENARIOS, SimulatorScenario, Thresholds, VOICE_CUES,
  UserCfgWriteResult, WizardReport,
} from '../../shared/types';
import { voiceEngine } from '../audio/wolfVoiceEngine';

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

const THRESHOLD_FIELDS: { key: keyof Thresholds; label: string; step?: number }[] = [
  { key: 'shieldLowPercent', label: '護盾偏低門檻 %' },
  { key: 'shieldCriticalPercent', label: '護盾危急門檻 %' },
  { key: 'hullCriticalPercent', label: '船體危急門檻 %' },
  { key: 'fuelLowPercent', label: 'H2 燃料不足 %' },
  { key: 'fuelEnduranceLowMinutes', label: '燃料續航低門檻 分鐘' },
  { key: 'qtFuelLowPercent', label: 'QT 燃料不足 %' },
  { key: 'highG', label: '高 G 力門檻 G', step: 0.5 },
  { key: 'gpwsRadarAltitudeM', label: 'GPWS 雷達高度門檻 m' },
  { key: 'gpwsSinkRateMps', label: 'GPWS 下墜率門檻 m/s（負值）' },
  { key: 'oxygenLowPercent', label: '氧氣不足 %' },
  { key: 'oxygenCriticalPercent', label: '氧氣危急 %' },
  { key: 'hydrationLowPercent', label: '水分不足 %' },
  { key: 'nutritionLowPercent', label: '食物不足 %' },
  { key: 'radiationHigh', label: '輻射警告門檻' },
  { key: 'tempLowC', label: '極端低溫 °C' },
  { key: 'tempHighC', label: '極端高溫 °C' },
  { key: 'healthLowPercent', label: '血量偏低 %' },
];

export function SettingsView({ state, update }: {
  state: AppState;
  update: (partial: Partial<AppSettings>) => void;
}) {
  const s = state.settings;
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
  const [profileShip, setProfileShip] = useState(state.snapshot.shipName ?? '');
  const [enVoices, setEnVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceTotal, setVoiceTotal] = useState(0);
  const [voicesLoaded, setVoicesLoaded] = useState(false);
  useEffect(() => {
    let alive = true;
    void Promise.all([voiceEngine.listEnglishVoices(), voiceEngine.voiceStatus()]).then(([v, st]) => {
      if (alive) { setEnVoices(v); setVoiceTotal(st.total); setVoicesLoaded(true); }
    });
    return () => { alive = false; };
  }, []);
  const categories = [...new Set(VOICE_CUES.map((c) => c.categoryZh))];
  const profile = profileShip ? s.shipProfiles[profileShip] ?? {} : {};

  const setThreshold = (key: keyof Thresholds, value: number) => {
    if (!Number.isFinite(value)) return;
    update({ thresholds: { ...s.thresholds, [key]: value } });
  };
  const setProfileThreshold = (key: keyof Thresholds, value: number) => {
    if (!profileShip || !Number.isFinite(value)) return;
    update({ shipProfiles: { ...s.shipProfiles, [profileShip]: { ...profile, [key]: value } } });
  };

  const [debugMsg, setDebugMsg] = useState('');
  const [updateBusy, setUpdateBusy] = useState(false);
  const [confirmDeps, setConfirmDeps] = useState(false);
  const runUpdate = async (fn: (() => Promise<unknown>) | undefined) => {
    if (!fn) return;
    setUpdateBusy(true);
    try { await fn(); } finally { setUpdateBusy(false); }
  };
  const exportDebug = async () => {
    const r = await window.mfdApi?.exportDebugLog();
    setDebugMsg(r ? `已匯出：${r.file}` : '匯出失敗（非 Electron 環境）');
  };
  return (
    <div>
      <section className="panel">
        <h2>更新 UPDATER</h2>
        <p className="note">
          公開 release repo 原始碼更新：啟動自動檢查，點更新後下載、SHA-256 校验、
          備份上一版、覆寫並重啟；保留 node_modules、設定與紀錄。
          相依變更時需先勾選確認，才會執行 npm install（含 install scripts）。
        </p>
        <div className="setting-row">
          <label>版本<small>
            目前 v{state.updater.currentVersion}
            {state.updater.latestVersion ? ` · 最新 v${state.updater.latestVersion}` : ''}
            {state.updater.backupVersion ? ` · 可回復 v${state.updater.backupVersion}` : ''}
          </small></label>
          <span>{state.updater.message}</span>
        </div>
        {state.updater.notes && <p className="note">{state.updater.notes}</p>}
        {state.updater.dependenciesChanged && state.updater.state !== 'up-to-date' && (
          <div className="setting-row">
            <label>相依變更確認<small>勾選後按更新將執行 npm install（含 install scripts）；未勾選不會下載或覆寫</small></label>
            <input type="checkbox" checked={confirmDeps}
              onChange={(e) => setConfirmDeps(e.target.checked)} />
          </div>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn" disabled={updateBusy}
            onClick={() => void runUpdate(() => window.mfdApi!.updateCheck())}>
            <RefreshCw size={13} /> 檢查更新
          </button>
          <button className="btn primary" disabled={updateBusy
            || (state.updater.state !== 'available' && state.updater.state !== 'needs-dependency-confirm')}
            onClick={() => void runUpdate(() => window.mfdApi!.updateInstall(confirmDeps))}>
            <Download size={13} /> 更新並重啟
          </button>
          <button className="btn" disabled={updateBusy || !state.updater.backupVersion}
            onClick={() => void runUpdate(() => window.mfdApi!.updateRollback())}>
            <RotateCcw size={13} /> 回復上一版
          </button>
        </div>
      </section>

      <section className="panel">
        <h2>除錯 DEBUG LOG</h2>
        <p className="note">匯出版本、視窗/bounds、網站載入狀態與 console、橋接與 gRPC 狀態；token 與個人路徑自動遮蔽。</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn primary" onClick={() => void exportDebug()}>匯出除錯 log</button>
          <button className="btn" onClick={() => void window.mfdApi?.openExportsDir()}>
            <FolderOpen size={13} /> 開啟資料夾
          </button>
          <button className="btn" onClick={() => void window.mfdApi?.copyDebugSummary().then(() => setDebugMsg('摘要已複製'))}>
            <Copy size={13} /> 複製摘要
          </button>
        </div>
        {debugMsg && <p className="note">{debugMsg}</p>}
      </section>

      <section className="panel">
        <h2>模擬器 SIMULATOR</h2>
        <div className="setting-row">
          <label>模擬情境<small>啟動預設關閉、不自動恢復；手動啟用僅本次執行有效，模擬資料不寫入紀錄、不經橋接外送</small></label>
          <select
            value={s.simulatorScenario ?? ''}
            onChange={(e) => {
              const v = e.target.value as SimulatorScenario | '';
              void window.mfdApi?.setSimulator(v === '' ? null : v);
              update({ simulatorScenario: v === '' ? null : v });
            }}
          >
            <option value="">關閉（僅 live）</option>
            {SIMULATOR_SCENARIOS.map((sc) => (
              <option key={sc.id} value={sc.id}>{sc.labelZh}</option>
            ))}
          </select>
        </div>
        {s.simulatorScenario && (
          <p className="note">模擬啟用中：飛行紀錄頁顯示模擬事件按鈕；橋接 /api/state 與 /api/sessions 回空並標記 simulated。</p>
        )}
      </section>


      <section className="panel">
        <h2>座艙一按一鍵 COCKPIT KEY SEND（opt-in）</h2>
        <p className="note" style={{ color: '#ffb020' }}>
          風險警告：啟用後點擊座艙磚會向遊戲送出模擬鍵盤輸入，屬 macro／simulated input 灰區；
          官方 ToS 禁止 “auto”／“macro” software，可能導致帳號處罰直至終止。預設關閉（唯讀），
          僅在你接受風險後開啟。限制：一按一鍵、無序列、無自動觸發、Simulator 中禁用，
          不使用 TriggerAction／驅動注入／程序注入。
        </p>
        <div className="setting-row">
          <label>啟用一按一鍵<small>關閉即回復唯讀模式；座艙磚僅顯示狀態與綁定鍵</small></label>
          <input type="checkbox" checked={s.keySendEnabled}
            onChange={(e) => update({ keySendEnabled: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>送鍵模式<small>PostMessage 未聚焦優先（只回報已投遞，遊戲是否接受未確認）；切前景模式會先把遊戲切至前景再送鍵</small></label>
          <select value={s.keySendMode} style={{ maxWidth: 300 }}
            onChange={(e) => update({ keySendMode: e.target.value as KeySendMode })}>
            <option value="postmessage">PostMessage（未聚焦優先）</option>
            <option value="focus-sendinput">切前景後送鍵（focus-sendinput）</option>
          </select>
        </div>
        <p className="note">
          綁定來源：{state.keyBindings.message}
          {state.keyBindings.path ? <><br />{state.keyBindings.path}</> : null}
          {state.keyBindings.checkedAt
            ? <><br />上次讀取 {new Date(state.keyBindings.checkedAt).toLocaleTimeString()}（重新連線或變更設定後重讀）</>
            : null}
        </p>
        {([
          ['gear', '起落架 GEAR'], ['vtol', 'VTOL'],
          ['masterMode', 'MASTER MODE'], ['qt', '量子 QT'],
        ] as [CockpitButtonId, string][]).map(([id, label]) => {
          const b = state.keyBindings.buttons[id];
          return (
            <div className="setting-row" key={id}>
              <label>{label}<small>{b.action} · 來源 {b.source} · 按住 {b.holdMs}ms{b.reason ? ` · ${b.reason}` : ''}</small></label>
              <b style={{ color: b.available ? 'var(--cyan)' : '#ff3b30' }}>[{b.label}]</b>
            </div>
          );
        })}
        <p className="note">
          最後送鍵結果：{state.lastKeySend
            ? `${new Date(state.lastKeySend.at).toLocaleTimeString()} · ${state.lastKeySend.ok ? '成功' : '失敗'} · ${state.lastKeySend.message}`
            : '尚未送鍵'}
        </p>
      </section>

      <section className="panel">
        <h2>語音警告 VOICE</h2>
        <div className="setting-row">
          <label>啟用語音警告<small>全域快捷鍵 Ctrl+Shift+M 靜音／取消靜音</small></label>
          <input type="checkbox" checked={s.voiceEnabled} onChange={(e) => update({ voiceEnabled: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>主音量 {Math.round(s.voiceVolume * 100)}%</label>
          <input type="range" min={0} max={1} step={0.05} value={s.voiceVolume}
            onChange={(e) => update({ voiceVolume: Number(e.target.value) })} />
        </div>
        <div className="setting-row">
          <label>提示音 Chime</label>
          <input type="checkbox" checked={s.chimeEnabled} onChange={(e) => update({ chimeEnabled: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>艙內濾波強度 {Math.round(s.filterStrength * 100)}%<small>帶通濾波 320Hz–4200Hz，僅作用於提示音與自訂音檔；系統 TTS 無法經此濾波</small></label>
          <input type="range" min={0} max={1} step={0.05} value={s.filterStrength}
            onChange={(e) => update({ filterStrength: Number(e.target.value) })} />
        </div>
        <div className="setting-row">
          <label>系統語音 fallback<small>無自訂音檔時以系統語音播報（英文 voice 優先，無則系統 voice／Windows SAPI）；關閉後無自訂檔將無聲。放入自訂檔即自動優先改用</small></label>
          <input type="checkbox" checked={s.speechSynthesisFallback}
            onChange={(e) => update({ speechSynthesisFallback: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>英文語音 Voice<small>自動 = 優先 en-US/en-GB 女聲；選最接近艦船播報的聲音。系統 TTS 無法完全複製 Wolf MFD 原聲，最接近需自訂錄音放入下方資料夾</small></label>
          <select value={s.speechVoiceName} style={{ maxWidth: 300 }}
            onChange={(e) => update({ speechVoiceName: e.target.value })}>
            <option value="">自動（英文女聲優先）</option>
            {enVoices.map((v) => (
              <option key={`${v.name}|${v.lang}`} value={v.name}>{v.name}（{v.lang}）</option>
            ))}
          </select>
          <button className="btn" title="試聽英文語音" onClick={() => void voiceEngine.previewVoice(s)}>
            <Play size={13} /> 試聽
          </button>
        </div>
        {voicesLoaded && (
          <p className="note">
            目前語音來源：自訂音檔（優先）→ {enVoices.length > 0
              ? `系統英文 TTS（${enVoices.length} 個英文 voice）`
              : voiceTotal > 0
                ? '系統 TTS（無英文 voice，改用系統 voice 唸英文台詞）'
                : 'Windows SAPI（未偵測到系統 voice）'}。
          </p>
        )}
        <div className="setting-row">
          <label>戰鬥專注模式<small>過濾 INFO 與非戰鬥 CAUTION，僅放行致命警報；Ctrl+Shift+F 切換</small></label>
          <input type="checkbox" checked={s.combatFocus} onChange={(e) => update({ combatFocus: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>自訂語音資料夾<small>{state.connection.customAudioDir}（放入 &lt;cue&gt;.mp3 或 &lt;cue&gt;.wav 覆寫（.ogg 亦可；同名多格式優先序 mp3 &gt; wav &gt; ogg），例 pull_up.mp3 / pull_up.wav）</small></label>
          <button className="btn" onClick={() => void window.mfdApi?.openCustomAudioDir()}>
            <FolderOpen size={14} /> 開啟資料夾
          </button>
        </div>
        <p className="note">
          本程式不產生語音檔。可使用合法離線 TTS（如 Piper、Windows SAPI）自行合成英文台詞，
          以 cue 名稱命名放入上方資料夾即可覆寫。
        </p>
        {categories.map((cat) => (
          <div key={cat} style={{ marginTop: 14 }}>
            <div className="label" style={{ marginBottom: 6 }}>{cat}</div>
            <div className="cue-grid">
              {VOICE_CUES.filter((c) => c.categoryZh === cat).map((cue) => (
                <div className="setting-row" key={cue.key} style={{ borderBottom: 'none', padding: '3px 0' }}>
                  <label style={{ flex: '1 1 auto' }}>{cue.labelZh} <small>{cue.key}{GAME_DUPLICATED_CUES.has(cue.key) ? ' · 遊戲已有音效，預設關' : DEFAULT_OFF_CUES.has(cue.key) ? ' · 預設關' : ''}</small></label>
                  <button className="btn" title="試聽" onClick={() => voiceEngine.preview(cue.key, s)}>
                    <Play size={13} />
                  </button>
                  <input type="checkbox" checked={s.cueEnabled[cue.key] !== false}
                    onChange={(e) => update({ cueEnabled: { ...s.cueEnabled, [cue.key]: e.target.checked } })} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </section>

      <section className="panel">
        <h2>警報門檻 THRESHOLDS（全域預設）</h2>
        <div className="cue-grid">
          {THRESHOLD_FIELDS.map((f) => (
            <div className="setting-row" key={f.key} style={{ borderBottom: 'none' }}>
              <label>{f.label}</label>
              <input type="number" step={f.step ?? 1} value={s.thresholds[f.key]} style={{ width: 96 }}
                onChange={(e) => setThreshold(f.key, Number(e.target.value))} />
            </div>
          ))}
        </div>
        <button className="btn" style={{ marginTop: 10 }}
          onClick={() => update({ thresholds: { ...DEFAULT_THRESHOLDS } })}>
          <RotateCcw size={14} /> 還原全域預設
        </button>

        <h2 style={{ marginTop: 22 }}>跨船型專屬門檻 PER-SHIP PROFILE</h2>
        <div className="setting-row">
          <label>船名<small>目前偵測：{state.snapshot.shipName ?? '--'}；無專屬設定時回退全域預設</small></label>
          <input type="text" value={profileShip} placeholder="例：Cutlass Black"
            onChange={(e) => setProfileShip(e.target.value)} style={{ width: 220 }} />
        </div>
        {profileShip && (
          <>
            <div className="cue-grid">
              {THRESHOLD_FIELDS.slice(0, 8).map((f) => (
                <div className="setting-row" key={f.key} style={{ borderBottom: 'none' }}>
                  <label>{f.label}</label>
                  <input type="number" step={f.step ?? 1} style={{ width: 96 }}
                    value={profile[f.key] ?? s.thresholds[f.key]}
                    onChange={(e) => setProfileThreshold(f.key, Number(e.target.value))} />
                </div>
              ))}
            </div>
            <button className="btn" style={{ marginTop: 10 }} onClick={() => {
              const next = { ...s.shipProfiles };
              delete next[profileShip];
              update({ shipProfiles: next });
            }}>
              <RotateCcw size={14} /> 清除此船專屬門檻
            </button>
          </>
        )}
      </section>

      <section className="panel">
        <h2>艦船資料集 / 煞車模型 SHIP DATA</h2>
        <div className="setting-row">
          <label>船型手動覆寫<small>自動偵測：{state.snapshot.shipName ?? '--'}；覆寫後煞車模型固定用所選船型</small></label>
          <select value={s.shipOverrideName} style={{ maxWidth: 300 }}
            onChange={(e) => update({ shipOverrideName: e.target.value })}>
            <option value="">自動偵測</option>
            {state.shipData.shipNames.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </div>
        <div className="setting-row">
          <label>資料集狀態<small>
            patch {state.shipData.patch ?? '--'} · {state.shipData.shipCount} 艘（{state.shipData.withDecelCount} 艘有減速資料）
            · 抓取 {state.shipData.fetchedAt || '--'}
            {state.shipData.latestPatch ? ` · SCMDB 最新 LIVE ${state.shipData.latestPatch}` : ''}
            <br />{state.shipData.message}
            <br />來源：{state.shipData.sources.join('；')}
          </small></label>
          <button className="btn" onClick={() => void window.mfdApi?.updateShipData()}>
            檢查更新
          </button>
        </div>
        <div className="setting-row">
          <label>資料集更新 URL<small>遠端 JSON（同 schema）；留空只提示有新 patch、沿用內建。以 SCMDB 最新 LIVE patch 觸發，忽略 build 號</small></label>
          <input type="text" value={s.shipDataUpdateUrl} placeholder="https://…/shipData.json" style={{ width: 320 }}
            onChange={(e) => update({ shipDataUpdateUrl: e.target.value })} />
        </div>
        <p className="note">
          煞車模型：有效減速度 = 資料集加速度 × 70% 安全係數；來源未提供垂直加速度時以 retro 保守估算並在 MFD 標示。
          估算非保證，貨物質量與實際操作都會影響結果。
        </p>
      </section>

      <section className="panel">
        <h2>視窗 / 疊加層 / 系統列</h2>
        <div className="setting-row">
          <label>主螢幕關鍵警告疊加層<small>僅 CRITICAL 顯示、點擊穿透、不搶焦點；需遊戲 Borderless。Ctrl+Shift+T 測試</small></label>
          <input type="checkbox" checked={s.overlayEnabled} onChange={(e) => update({ overlayEnabled: e.target.checked })} />
          <button className="btn" onClick={() => void window.mfdApi?.testOverlay()}>測試警報</button>
        </div>
        <div className="setting-row">
          <label>疊加層顯示秒數</label>
          <input type="number" min={2} max={30} value={s.overlaySeconds} style={{ width: 80 }}
            onChange={(e) => update({ overlaySeconds: Number(e.target.value) })} />
        </div>
        <div className="setting-row">
          <label>邊緣光暈 Vignette</label>
          <input type="checkbox" checked={s.overlayVignette} onChange={(e) => update({ overlayVignette: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>關閉視窗時最小化至系統列（頂欄 X 一律結束程式並關閉啟動器）</label>
          <input type="checkbox" checked={s.minimizeToTray} onChange={(e) => update({ minimizeToTray: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>偵測到 Telemetry 連線時自動喚醒 MFD</label>
          <input type="checkbox" checked={s.autoWakeOnTelemetry}
            onChange={(e) => update({ autoWakeOnTelemetry: e.target.checked })} />
        </div>
        <p className="note">副螢幕定位：啟動時自動選非主螢幕（單螢幕則開在主螢幕）。全域快捷鍵：Ctrl+Shift+M 靜音、Ctrl+Shift+F 戰鬥專注、Ctrl+Shift+T 測試疊加層。</p>
      </section>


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
          目前 gRPC 狀態：{state.connection.grpcState} — {state.connection.grpcMessage}
        </p>
        <p className="note">
          語言包：{state.localization.message}
        </p>
        <p className="note">
          Shard 診斷：shardName={state.snapshot.shardName ?? '（無）'} · shardId={state.snapshot.shardId ?? '（無）'}
          {' '}· 來源={state.snapshot.shardSource === 'telemetry' ? 'Telemetry' : state.snapshot.shardSource === 'gamelog' ? 'Game.log' : '無'}
        </p>
        <div className="setting-row">
          <label>gRPC 主機 / 埠號<small>{state.connection.grpcMessage}</small></label>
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
          <label>Game.log 路徑<small>{state.connection.gameLogMessage}</small></label>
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
    </div>
  );
}
