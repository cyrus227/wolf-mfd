import React, { useEffect, useId, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { AppSettings, AppState, DEFAULT_THRESHOLDS, Thresholds } from '../../../shared/types';
import { I18nKey, UiLanguage, t } from '../../../shared/i18n';
import { CollapsiblePanel, PanelControl } from './CollapsiblePanel';
import { HelpTip } from './HelpTip';
import { ShipCombobox } from './ShipCombobox';
import {
  THRESHOLD_BOUNDS, ThresholdRelationWarning, clampNumericInput,
  isValidOptionalHttpUrl, validateThresholdRelations,
} from './settingsValidation';
import { useConfirmGuard } from '../useConfirmGuard';

const SHIP_THRESHOLD_FIELDS: { key: keyof Thresholds; labelKey: I18nKey; helpKey?: I18nKey }[] = [
  { key: 'shieldLowPercent', labelKey: 'settings.thresholds.field.shieldLowPercent' },
  { key: 'shieldCriticalPercent', labelKey: 'settings.thresholds.field.shieldCriticalPercent' },
  { key: 'hullCriticalPercent', labelKey: 'settings.thresholds.field.hullCriticalPercent' },
  { key: 'fuelLowPercent', labelKey: 'settings.thresholds.field.fuelLowPercent' },
  { key: 'qtFuelLowPercent', labelKey: 'settings.thresholds.field.qtFuelLowPercent' },
  { key: 'highG', labelKey: 'settings.thresholds.field.highG', helpKey: 'settings.thresholds.field.highGHelp' },
  { key: 'gpwsRadarAltitudeM', labelKey: 'settings.thresholds.field.gpwsRadarAltitudeM' },
  { key: 'gearReminderAltitudeM', labelKey: 'settings.thresholds.field.gearReminderAltitudeM' },
  { key: 'gpwsSinkRateMps', labelKey: 'settings.thresholds.field.gpwsSinkRateMps' },
];

const SUIT_THRESHOLD_FIELDS: { key: keyof Thresholds; labelKey: I18nKey; helpKey?: I18nKey }[] = [
  { key: 'oxygenLowPercent', labelKey: 'settings.thresholds.field.oxygenLowPercent' },
  { key: 'oxygenCriticalPercent', labelKey: 'settings.thresholds.field.oxygenCriticalPercent' },
  { key: 'hydrationLowPercent', labelKey: 'settings.thresholds.field.hydrationLowPercent' },
  { key: 'nutritionLowPercent', labelKey: 'settings.thresholds.field.nutritionLowPercent' },
  { key: 'radiationHigh', labelKey: 'settings.thresholds.field.radiationHigh' },
  { key: 'bodyTempLowC', labelKey: 'settings.thresholds.field.bodyTempLowC' },
  { key: 'bodyTempCriticalLowC', labelKey: 'settings.thresholds.field.bodyTempCriticalLowC' },
  { key: 'bodyTempHighC', labelKey: 'settings.thresholds.field.bodyTempHighC' },
  { key: 'bodyTempCriticalHighC', labelKey: 'settings.thresholds.field.bodyTempCriticalHighC' },
  { key: 'healthLowPercent', labelKey: 'settings.thresholds.field.healthLowPercent' },
];

type ThresholdField = { key: keyof Thresholds; labelKey: I18nKey; helpKey?: I18nKey };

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
  const guard = useConfirmGuard<string>({ attrName: 'data-threshold-confirm' });
  const profile = profileShip ? s.shipProfiles[profileShip] ?? {} : {};
  const shipList = shipName && !shipData.shipNames.includes(shipName)
    ? [shipName, ...shipData.shipNames]
    : shipData.shipNames;
  // TASK-021C: raw string drafts per field so clearing the input,
  // typing "-" (sink rate) or "35." (body temp) never snaps to 0
  // mid-edit. Valid in-range values commit on change; blur clamps.
  const [globalDrafts, setGlobalDrafts] = useState<Partial<Record<keyof Thresholds, string>>>({});
  const [profileDrafts, setProfileDrafts] = useState<Partial<Record<keyof Thresholds, string>>>({});
  useEffect(() => { setProfileDrafts({}); }, [profileShip]);
  const setThreshold = (key: keyof Thresholds, value: number) => {
    if (!Number.isFinite(value)) return;
    update({ thresholds: { ...s.thresholds, [key]: value } });
  };
  const setProfileThreshold = (key: keyof Thresholds, value: number) => {
    if (!profileShip || !Number.isFinite(value)) return;
    update({ shipProfiles: { ...s.shipProfiles, [profileShip]: { ...profile, [key]: value } } });
  };
  const globalWarnings = validateThresholdRelations(s.thresholds);
  const shipFieldKeys = new Set(SHIP_THRESHOLD_FIELDS.map((f) => f.key));
  const profileWarnings = profileShip
    ? validateThresholdRelations({ ...s.thresholds, ...profile })
      .filter((w) => w.fields.every((key) => shipFieldKeys.has(key)))
    : [];
  const invalidKeys = (warnings: ThresholdRelationWarning[]) => new Set(
    warnings.flatMap((w) => w.fields),
  );
  const globalInvalid = invalidKeys(globalWarnings);
  const profileInvalid = invalidKeys(profileWarnings);
  const renderWarnings = (warnings: ThresholdRelationWarning[]) => (
    warnings.length > 0 && (
      <ul className="validation-warn-list" role="status" aria-live="polite">
        {warnings.map((w) => (
          <li key={w.id}>{t(lang, w.messageKey)}</li>
        ))}
      </ul>
    )
  );
  const renderThresholdInput = (
    f: ThresholdField,
    fid: string,
    current: number,
    draft: string | undefined,
    setDraft: (raw: string | undefined) => void,
    commit: (value: number) => void,
    invalid: boolean,
  ) => {
    const bounds = THRESHOLD_BOUNDS[f.key];
    return (
      <input id={fid} type="number"
        min={bounds.min} max={bounds.max} step={bounds.step}
        value={draft ?? String(current)} className="num-input"
        aria-invalid={invalid || undefined}
        onChange={(e) => {
          const raw = e.target.value;
          setDraft(raw);
          const next = Number(raw);
          if (raw.trim() !== '' && Number.isFinite(next)
            && next >= bounds.min && next <= bounds.max) {
            commit(next);
          }
        }}
        onBlur={() => {
          // Only an actual edit commits: tabbing through an
          // un-overridden per-ship field must not write the
          // inherited global value into the ship profile.
          if (draft !== undefined) {
            const clamped = clampNumericInput(draft, current, bounds);
            if (clamped !== current) commit(clamped);
            setDraft(undefined);
          }
        }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
    );
  };
  const renderThresholdRow = (f: ThresholdField) => {
    const fid = `${idPrefix}-thr-${f.key}`;
    return (
      <div className="setting-row threshold-row" key={f.key}>
        <label htmlFor={fid}>
          {t(lang, f.labelKey)}
          {f.helpKey && <HelpTip lang={lang} text={t(lang, f.helpKey)} />}
        </label>
        {renderThresholdInput(
          f, fid, s.thresholds[f.key], globalDrafts[f.key],
          (raw) => setGlobalDrafts((prev) => ({ ...prev, [f.key]: raw })),
          (value) => setThreshold(f.key, value),
          globalInvalid.has(f.key),
        )}
      </div>
    );
  };
  const resetConfirming = guard.isPending('reset-global');
  const resetArming = guard.isArming('reset-global');
  const clearConfirming = guard.isPending('clear-profile');
  const clearArming = guard.isArming('clear-profile');
  const configuredShips = Object.keys(s.shipProfiles);
  const shipUrlInvalid = !isValidOptionalHttpUrl(s.shipDataUpdateUrl);
  return (
    <>
      <CollapsiblePanel title={t(lang, 'settings.thresholds.title')} {...thresholdsPanel}>
        <h3 className="settings-subheading">{t(lang, 'settings.thresholds.groupShip')}</h3>
        <div className="cue-grid">{SHIP_THRESHOLD_FIELDS.map(renderThresholdRow)}</div>
        <h3 className="settings-subheading">{t(lang, 'settings.thresholds.groupSuit')}</h3>
        <div className="cue-grid">{SUIT_THRESHOLD_FIELDS.map(renderThresholdRow)}</div>
        {renderWarnings(globalWarnings)}
        <button type="button"
          data-threshold-confirm={resetConfirming ? 'reset-global' : undefined}
          aria-disabled={resetArming || undefined}
          title={resetArming ? t(lang, 'app.confirmArmingTitle') : undefined}
          className={`btn section-action${resetConfirming ? ' danger' : ''}${resetArming ? ' is-arming' : ''}`}
          onClick={() => guard.handleClick('reset-global', () => {
            setGlobalDrafts({});
            update({ thresholds: { ...DEFAULT_THRESHOLDS } });
          })}>
          <RotateCcw size={14} aria-hidden="true" />{' '}
          {resetConfirming ? t(lang, 'settings.thresholds.resetGlobalConfirm') : t(lang, 'settings.thresholds.resetGlobal')}
        </button>

        <h2 className="panel-subhead">{t(lang, 'settings.thresholds.perShipTitle')}</h2>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-profile-ship`}>{t(lang, 'settings.thresholds.shipName')} <HelpTip lang={lang} text={t(lang, 'settings.thresholds.shipNameHelp')} /><small>{t(lang, 'settings.thresholds.detected', { name: shipName ?? '--' })}</small></label>
          <ShipCombobox
            id={`${idPrefix}-profile-ship`}
            value={profileShip}
            options={shipList}
            placeholder={t(lang, 'settings.thresholds.shipNamePlaceholder')}
            ariaLabel={t(lang, 'settings.thresholds.shipName')}
            emptyText={t(lang, 'settings.thresholds.shipComboboxEmpty')}
            toggleAriaLabel={t(lang, 'settings.thresholds.shipComboboxToggleAria')}
            onChange={setProfileShip} />
        </div>
        {configuredShips.length > 0 && (
          <div className="ship-profile-chips">
            <span className="ship-profile-chips-label">
              {t(lang, 'settings.thresholds.configuredShips')}
            </span>
            {configuredShips.map((name) => {
              const removeKey = `remove-profile:${name}`;
              const removeConfirming = guard.isPending(removeKey);
              const removeArming = guard.isArming(removeKey);
              const count = Object.keys(s.shipProfiles[name] ?? {}).length;
              return (
                <span key={name}
                  className={`ship-profile-chip${name === profileShip ? ' selected' : ''}`}>
                  <button type="button" className="ship-profile-chip-select"
                    aria-pressed={name === profileShip}
                    onClick={() => setProfileShip(name)}>
                    {name} ({count})
                  </button>
                  <button type="button"
                    className={`ship-profile-chip-remove${removeConfirming ? ' danger' : ''}${removeArming ? ' is-arming' : ''}`}
                    data-threshold-confirm={removeConfirming ? removeKey : undefined}
                    aria-disabled={removeArming || undefined}
                    aria-label={t(lang, removeConfirming
                      ? 'settings.thresholds.removeProfileConfirmAria'
                      : 'settings.thresholds.removeProfileAria', { name })}
                    title={removeArming
                      ? t(lang, 'app.confirmArmingTitle')
                      : t(lang, removeConfirming
                        ? 'settings.thresholds.removeProfileConfirmAria'
                        : 'settings.thresholds.removeProfileAria', { name })}
                    onClick={() => guard.handleClick(removeKey, () => {
                      const next = { ...s.shipProfiles };
                      delete next[name];
                      update({ shipProfiles: next });
                    })}>
                    ×
                  </button>
                </span>
              );
            })}
          </div>
        )}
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
                    {renderThresholdInput(
                      f, pid, profile[f.key] ?? s.thresholds[f.key],
                      profileDrafts[f.key],
                      (raw) => setProfileDrafts((prev) => ({ ...prev, [f.key]: raw })),
                      (value) => setProfileThreshold(f.key, value),
                      profileInvalid.has(f.key),
                    )}
                  </div>
                );
              })}
            </div>
            {renderWarnings(profileWarnings)}
            <button type="button"
              data-threshold-confirm={clearConfirming ? 'clear-profile' : undefined}
              aria-disabled={clearArming || undefined}
              title={clearArming ? t(lang, 'app.confirmArmingTitle') : undefined}
              className={`btn section-action${clearConfirming ? ' danger' : ''}${clearArming ? ' is-arming' : ''}`}
              onClick={() => guard.handleClick('clear-profile', () => {
                setProfileDrafts({});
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
            aria-invalid={shipUrlInvalid || undefined}
            onChange={(e) => update({ shipDataUpdateUrl: e.target.value })} />
          {shipUrlInvalid && (
            <span className="validation-warn" role="status" aria-live="polite">
              {t(lang, 'settings.shipData.updateUrlInvalid')}
            </span>
          )}
        </div>
      </CollapsiblePanel>
    </>
  );
}
