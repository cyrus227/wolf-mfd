import React, { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { AppSettings, AppState, DEFAULT_THRESHOLDS, Thresholds } from '../../../shared/types';
import { CollapsiblePanel, PanelControl } from './CollapsiblePanel';
import { HelpTip } from './HelpTip';

const THRESHOLD_FIELDS: { key: keyof Thresholds; label: string; step?: number }[] = [
  { key: 'shieldLowPercent', label: '護盾偏低門檻 %' },
  { key: 'shieldCriticalPercent', label: '護盾危急門檻 %' },
  { key: 'hullCriticalPercent', label: '船體危急門檻 %' },
  { key: 'fuelLowPercent', label: 'H2 燃料不足 %' },
  { key: 'qtFuelLowPercent', label: 'QT 燃料不足 %' },
  { key: 'highG', label: '高 G 力門檻 G', step: 0.5 },
  { key: 'gpwsRadarAltitudeM', label: 'GPWS 雷達高度門檻 m' },
  { key: 'gearReminderAltitudeM', label: '起落架提醒高度 m' },
  { key: 'gpwsSinkRateMps', label: 'GPWS 下墜率門檻 m/s（負值）' },
  { key: 'oxygenLowPercent', label: '氧氣不足 %' },
  { key: 'oxygenCriticalPercent', label: '氧氣危急 %' },
  { key: 'hydrationLowPercent', label: '水分不足 %' },
  { key: 'nutritionLowPercent', label: '食物不足 %' },
  { key: 'radiationHigh', label: '輻射警告門檻' },
  { key: 'bodyTempLowC', label: '失溫警告 (°C)', step: 0.1 },
  { key: 'bodyTempCriticalLowC', label: '失溫危急 (°C)', step: 0.1 },
  { key: 'bodyTempHighC', label: '過熱警告 (°C)', step: 0.1 },
  { key: 'bodyTempCriticalHighC', label: '過熱危急 (°C)', step: 0.1 },
  { key: 'healthLowPercent', label: '血量偏低 %' },
];

export function ThresholdsShipSection({ settings, shipName, shipData, update, thresholdsPanel, shipDataPanel }: {
  settings: AppSettings;
  shipName: string | null;
  shipData: AppState['shipData'];
  update: (partial: Partial<AppSettings>) => void;
  thresholdsPanel: PanelControl;
  shipDataPanel: PanelControl;
}) {
  const s = settings;
  const [profileShip, setProfileShip] = useState(shipName ?? '');
  const profile = profileShip ? s.shipProfiles[profileShip] ?? {} : {};
  const setThreshold = (key: keyof Thresholds, value: number) => {
    if (!Number.isFinite(value)) return;
    update({ thresholds: { ...s.thresholds, [key]: value } });
  };
  const setProfileThreshold = (key: keyof Thresholds, value: number) => {
    if (!profileShip || !Number.isFinite(value)) return;
    update({ shipProfiles: { ...s.shipProfiles, [profileShip]: { ...profile, [key]: value } } });
  };
  return (
    <>
      <CollapsiblePanel title="警報門檻 THRESHOLDS（全域預設）" {...thresholdsPanel}>
        <div className="cue-grid">
          {THRESHOLD_FIELDS.map((f) => (
            <div className="setting-row threshold-row" key={f.key}>
              <label>{f.label}</label>
              <input type="number" step={f.step ?? 1} value={s.thresholds[f.key]} className="num-input"
                onChange={(e) => setThreshold(f.key, Number(e.target.value))} />
            </div>
          ))}
        </div>
        <button className="btn section-action"
          onClick={() => update({ thresholds: { ...DEFAULT_THRESHOLDS } })}>
          <RotateCcw size={14} /> 還原全域預設
        </button>

        <h2 className="panel-subhead">跨船型專屬門檻 PER-SHIP PROFILE</h2>
        <div className="setting-row">
          <label>船名 <HelpTip text="無專屬設定時回退全域預設" /><small>目前偵測：{shipName ?? '--'}</small></label>
          <input type="text" value={profileShip} placeholder="例：Cutlass Black"
            onChange={(e) => setProfileShip(e.target.value)} className="text-input-md" />
        </div>
        {profileShip && (
          <>
            <div className="cue-grid">
              {THRESHOLD_FIELDS.slice(0, 9).map((f) => (
                <div className="setting-row threshold-row" key={f.key}>
                  <label>{f.label}</label>
                  <input type="number" step={f.step ?? 1} className="num-input"
                    value={profile[f.key] ?? s.thresholds[f.key]}
                    onChange={(e) => setProfileThreshold(f.key, Number(e.target.value))} />
                </div>
              ))}
            </div>
            <button className="btn section-action" onClick={() => {
              const next = { ...s.shipProfiles };
              delete next[profileShip];
              update({ shipProfiles: next });
            }}>
              <RotateCcw size={14} /> 清除此船專屬門檻
            </button>
          </>
        )}
      </CollapsiblePanel>

      <CollapsiblePanel title="艦船資料集 / 煞車模型 SHIP DATA" {...shipDataPanel}>
        <div className="setting-row">
          <label>船型手動覆寫 <HelpTip text="覆寫後煞車模型固定用所選船型" /><small>自動偵測：{shipName ?? '--'}</small></label>
          <select value={s.shipOverrideName} className="select-wide"
            onChange={(e) => update({ shipOverrideName: e.target.value })}>
            <option value="">自動偵測</option>
            {shipData.shipNames.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </div>
        <div className="setting-row">
          <label>資料集狀態 <HelpTip text="煞車模型：有效減速度 = 資料集加速度 × 70% 安全係數；來源未提供垂直加速度時以 retro 保守估算並在 MFD 標示。估算非保證，貨物質量與實際操作都會影響結果。" /><small>
            patch {shipData.patch ?? '--'} · {shipData.shipCount} 艘（{shipData.withDecelCount} 艘有減速資料）
            · 抓取 {shipData.fetchedAt || '--'}
            {shipData.latestPatch ? ` · SCMDB 最新 LIVE ${shipData.latestPatch}` : ''}
            <br />{shipData.message}
            <br />來源：{shipData.sources.join('；')}
          </small></label>
          <button className="btn" onClick={() => void window.mfdApi?.updateShipData()}>
            檢查更新
          </button>
        </div>
        <div className="setting-row">
          <label>資料集更新 URL <HelpTip text="遠端 JSON（同 schema）；留空只提示有新 patch、沿用內建。以 SCMDB 最新 LIVE patch 觸發，忽略 build 號" /></label>
          <input type="text" value={s.shipDataUpdateUrl} placeholder="https://…/shipData.json" className="text-input-lg mono-input"
            onChange={(e) => update({ shipDataUpdateUrl: e.target.value })} />
        </div>
      </CollapsiblePanel>
    </>
  );
}
