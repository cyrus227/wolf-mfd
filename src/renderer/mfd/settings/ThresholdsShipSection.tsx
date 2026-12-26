import React, { useId, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { AppSettings, AppState, DEFAULT_THRESHOLDS, Thresholds } from '../../../shared/types';
import { I18nKey, UiLanguage, t } from '../../../shared/i18n';
import { CollapsiblePanel, PanelControl } from './CollapsiblePanel';
import { HelpTip } from './HelpTip';
import { useConfirmGuard } from '../useConfirmGuard';

const SHIP_THRESHOLD_FIELDS: { key: keyof Thresholds; labelKey: I18nKey; helpKey?: I18nKey; step?: number }[] = [
  { key: 'shieldLowPercent', labelKey: 'settings.thresholds.field.shieldLowPercent' },
  { key: 'shieldCriticalPercent', labelKey: 'settings.thresholds.field.shieldCriticalPercent' },
  { key: 'hullCriticalPercent', labelKey: 'settings.thresholds.field.hullCriticalPercent' },
  { key: 'fuelLowPercent', labelKey: 'settings.thresholds.field.fuelLowPercent' },
  { key: 'qtFuelLowPercent', labelKey: 'settings.thresholds.field.qtFuelLowPercent' },
  { key: 'highG', labelKey: 'settings.thresholds.field.highG', helpKey: 'settings.thresholds.field.highGHelp', step: 0.5 },
  { key: 'gpwsRadarAltitudeM', labelKey: 'settings.thresholds.field.gpwsRadarAltitudeM' },
  { key: 'gearReminderAltitudeM', labelKey: 'settings.thresholds.field.gearReminderAltitudeM' },
  { key: 'gpwsSinkRateMps', labelKey: 'settings.thresholds.field.gpwsSinkRateMps' },
];

const SUIT_THRESHOLD_FIELDS: { key: keyof Thresholds; labelKey: I18nKey; helpKey?: I18nKey; step?: number }[] = [
  { key: 'oxygenLowPercent', labelKey: 'settings.thresholds.field.oxygenLowPercent' },
  { key: 'oxygenCriticalPercent', labelKey: 'settings.thresholds.field.oxygenCriticalPercent' },
  { key: 'hydrationLowPercent', labelKey: 'settings.thresholds.field.hydrationLowPercent' },
  { key: 'nutritionLowPercent', labelKey: 'settings.thresholds.field.nutritionLowPercent' },
  { key: 'radiationHigh', labelKey: 'settings.thresholds.field.radiationHigh' },
  { key: 'bodyTempLowC', labelKey: 'settings.thresholds.field.bodyTempLowC', step: 0.1 },
  { key: 'bodyTempCriticalLowC', labelKey: 'settings.thresholds.field.bodyTempCriticalLowC', step: 0.1 },
  { key: 'bodyTempHighC', labelKey: 'settings.thresholds.field.bodyTempHighC', step: 0.1 },
  { key: 'bodyTempCriticalHighC', labelKey: 'settings.thresholds.field.bodyTempCriticalHighC', step: 0.1 },
  { key: 'healthLowPercent', labelKey: 'settings.thresholds.field.healthLowPercent' },
];

export function ThresholdsShipSection({ settings, shipName, shipData, update, thresholdsPanel, shipDataPanel, lang }: {
  settings: AppSettings;
  lang?: UiLanguage;
  shipName: string | null;
  shipData: AppState['shipData'];
  update: (partial: Partial<AppSettings>) => void;
  thresholdsPanel: PanelControl;
  shipDataPanel: PanelControl;
}) {
  const s = settings;
  const idPrefix = useId();
  const [profileShip, setProfileShip] = useState(shipName ?? '');
  const guard = useConfirmGuard<'reset-global' | 'clear-profile'>({ attrName: 'data-threshold-confirm' });
  const profile = profileShip ? s.shipProfiles[profileShip] ?? {} : {};
  const shipList = shipName && !shipData.shipNames.includes(shipName)
    ? [shipName, ...shipData.shipNames]
    : shipData.shipNames;
  const shipListId = `${idPrefix}-ship-names`;
  const setThreshold = (key: keyof Thresholds, value: number) => {
    if (!Number.isFinite(value)) return;
    update({ thresholds: { ...s.thresholds, [key]: value } });
  };
  const setProfileThreshold = (key: keyof Thresholds, value: number) => {
    if (!profileShip || !Number.isFinite(value)) return;
    update({ shipProfiles: { ...s.shipProfiles, [profileShip]: { ...profile, [key]: value } } });
  };
  const renderThresholdRow = (f: { key: keyof Thresholds; labelKey: I18nKey; helpKey?: I18nKey; step?: number }) => {
    const fid = `${idPrefix}-thr-${f.key}`;
    return (
      <div className="setting-row threshold-row" key={f.key}>
        <label htmlFor={fid}>
          {t(lang, f.labelKey)}
          {f.helpKey && <HelpTip lang={lang} text={t(lang, f.helpKey)} />}
        </label>
        <input id={fid} type="number" step={f.step ?? 1} value={s.thresholds[f.key]} className="num-input"
          onChange={(e) => setThreshold(f.key, Number(e.target.value))} />
      </div>
    );
  };
  const resetConfirming = guard.isPending('reset-global');
  const resetArming = guard.isArming('reset-global');
  const clearConfirming = guard.isPending('clear-profile');
  const clearArming = guard.isArming('clear-profile');
  return (
    <>
      <CollapsiblePanel title={t(lang, 'settings.thresholds.title')} {...thresholdsPanel}>
        <h3 className="settings-subheading">{t(lang, 'settings.thresholds.groupShip')}</h3>
        <div className="cue-grid">{SHIP_THRESHOLD_FIELDS.map(renderThresholdRow)}</div>
        <h3 className="settings-subheading">{t(lang, 'settings.thresholds.groupSuit')}</h3>
        <div className="cue-grid">{SUIT_THRESHOLD_FIELDS.map(renderThresholdRow)}</div>
        <button type="button"
          data-threshold-confirm={resetConfirming ? 'reset-global' : undefined}
          aria-disabled={resetArming || undefined}
          title={resetArming ? t(lang, 'app.confirmArmingTitle') : undefined}
          className={`btn section-action${resetConfirming ? ' danger' : ''}${resetArming ? ' is-arming' : ''}`}
          onClick={() => guard.handleClick('reset-global', () => update({ thresholds: { ...DEFAULT_THRESHOLDS } }))}>
          <RotateCcw size={14} aria-hidden="true" />{' '}
          {resetConfirming ? t(lang, 'settings.thresholds.resetGlobalConfirm') : t(lang, 'settings.thresholds.resetGlobal')}
        </button>

        <h2 className="panel-subhead">{t(lang, 'settings.thresholds.perShipTitle')}</h2>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-profile-ship`}>{t(lang, 'settings.thresholds.shipName')} <HelpTip lang={lang} text={t(lang, 'settings.thresholds.shipNameHelp')} /><small>{t(lang, 'settings.thresholds.detected', { name: shipName ?? '--' })}</small></label>
          <input id={`${idPrefix}-profile-ship`} type="text" list={shipListId}
            value={profileShip} placeholder={t(lang, 'settings.thresholds.shipNamePlaceholder')}
            onChange={(e) => setProfileShip(e.target.value)} className="text-input-md" />
          <datalist id={shipListId}>
            {shipList.map((name) => <option key={name} value={name} />)}
          </datalist>
        </div>
        {profileShip && (
          <>
            <div className="cue-grid">
              {SHIP_THRESHOLD_FIELDS.map((f) => {
                const pid = `${idPrefix}-prof-${f.key}`;
                return (
                  <div className="setting-row threshold-row" key={f.key}>
                    <label htmlFor={pid}>
                      {t(lang, f.labelKey)}
                      {f.helpKey && <HelpTip lang={lang} text={t(lang, f.helpKey)} />}
                    </label>
                    <input id={pid} type="number" step={f.step ?? 1} className="num-input"
                      value={profile[f.key] ?? s.thresholds[f.key]}
                      onChange={(e) => setProfileThreshold(f.key, Number(e.target.value))} />
                  </div>
                );
              })}
            </div>
            <button type="button"
              data-threshold-confirm={clearConfirming ? 'clear-profile' : undefined}
              aria-disabled={clearArming || undefined}
              title={clearArming ? t(lang, 'app.confirmArmingTitle') : undefined}
              className={`btn section-action${clearConfirming ? ' danger' : ''}${clearArming ? ' is-arming' : ''}`}
              onClick={() => guard.handleClick('clear-profile', () => {
                const next = { ...s.shipProfiles };
                delete next[profileShip];
                update({ shipProfiles: next });
              })}>
              <RotateCcw size={14} aria-hidden="true" />{' '}
              {clearConfirming ? t(lang, 'settings.thresholds.clearProfileConfirm') : t(lang, 'settings.thresholds.clearProfile')}
            </button>
          </>
        )}
      </CollapsiblePanel>

      <CollapsiblePanel title={t(lang, 'settings.shipData.title')} {...shipDataPanel}>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-ship-override`}>{t(lang, 'settings.shipData.override')} <HelpTip lang={lang} text={t(lang, 'settings.shipData.overrideHelp')} /><small>{t(lang, 'settings.shipData.autoDetected', { name: shipName ?? '--' })}</small></label>
          <select id={`${idPrefix}-ship-override`} value={s.shipOverrideName} className="select-wide"
            onChange={(e) => update({ shipOverrideName: e.target.value })}>
            <option value="">{t(lang, 'settings.shipData.autoDetect')}</option>
            {shipData.shipNames.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </div>
        <div className="setting-row">
          <label>{t(lang, 'settings.shipData.status')} <HelpTip lang={lang} text={t(lang, 'settings.shipData.statusHelp')} /><small>
            {t(lang, 'settings.shipData.statusSummary', {
              patch: shipData.patch ?? '--',
              shipCount: shipData.shipCount,
              withDecelCount: shipData.withDecelCount,
              fetchedAt: shipData.fetchedAt || '--',
              latest: shipData.latestPatch
                ? t(lang, 'settings.shipData.latestPatch', { patch: shipData.latestPatch }) : '',
            })}
            <br />{shipData.message}
            <br />{t(lang, 'settings.shipData.sources', {
              sources: shipData.sources.join(t(lang, 'settings.shipData.sourceSeparator')),
            })}
          </small></label>
          <button type="button" className="btn" onClick={() => void window.mfdApi?.updateShipData()}>
            {t(lang, 'settings.shipData.checkUpdate')}
          </button>
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-ship-url`}>{t(lang, 'settings.shipData.updateUrl')} <HelpTip lang={lang} text={t(lang, 'settings.shipData.updateUrlHelp')} /></label>
          <input id={`${idPrefix}-ship-url`} type="text" value={s.shipDataUpdateUrl} placeholder="https://…/shipData.json" className="text-input-lg mono-input"
            onChange={(e) => update({ shipDataUpdateUrl: e.target.value })} />
        </div>
      </CollapsiblePanel>
    </>
  );
}
