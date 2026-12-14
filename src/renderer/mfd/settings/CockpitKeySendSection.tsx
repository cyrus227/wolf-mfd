import React from 'react';
import { AppSettings, AppState, CockpitButtonId, KeySendMode } from '../../../shared/types';

export function CockpitKeySendSection({ settings, keyBindings, lastKeySend, update }: {
  settings: AppSettings;
  keyBindings: AppState['keyBindings'];
  lastKeySend: AppState['lastKeySend'];
  update: (partial: Partial<AppSettings>) => void;
}) {
  const s = settings;
  return (
    <>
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
          綁定來源：{keyBindings.message}
          {keyBindings.path ? <><br />{keyBindings.path}</> : null}
          {keyBindings.checkedAt
            ? <><br />上次讀取 {new Date(keyBindings.checkedAt).toLocaleTimeString()}（重新連線或變更設定後重讀）</>
            : null}
        </p>
        {([
          ['gear', '起落架 GEAR'], ['vtol', 'VTOL'],
          ['masterMode', 'MASTER MODE'], ['qt', '量子 QT'],
        ] as [CockpitButtonId, string][]).map(([id, label]) => {
          const b = keyBindings.buttons[id];
          return (
            <div className="setting-row" key={id}>
              <label>{label}<small>{b.action} · 來源 {b.source} · 按住 {b.holdMs}ms{b.reason ? ` · ${b.reason}` : ''}</small></label>
              <b style={{ color: b.available ? 'var(--cyan)' : '#ff3b30' }}>[{b.label}]</b>
            </div>
          );
        })}
        <p className="note">
          最後送鍵結果：{lastKeySend
            ? `${new Date(lastKeySend.at).toLocaleTimeString()} · ${lastKeySend.ok ? '成功' : '失敗'} · ${lastKeySend.message}`
            : '尚未送鍵'}
        </p>
      </section>
    </>
  );
}
