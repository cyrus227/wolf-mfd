import React, { useEffect, useId, useState } from 'react';
import { ChevronDown, ChevronRight, FolderOpen, Play } from 'lucide-react';
import { AppSettings, EXPERIMENTAL_CUES, VOICE_CUES } from '../../../shared/types';
import { voiceEngine } from '../../audio/wolfVoiceEngine';
import { CollapsiblePanel, PanelControl } from './CollapsiblePanel';
import { HelpTip } from './HelpTip';
import { VoicePackManager } from './VoicePackManager';
import { fuzzyMatch } from '../../../shared/fuzzySearch';
import {
  UiLanguage, t, voiceCueCategory, voiceCueLabel,
} from '../../../shared/i18n';

export function VoiceSection({
  settings, customAudioDir, update, voicePanel, searchQuery = '', lang,
}: {
  settings: AppSettings;
  lang?: UiLanguage;
  customAudioDir: string;
  update: (partial: Partial<AppSettings>) => void;
  voicePanel: PanelControl;
  /** Settings fuzzy search (TASK-010Q); empty = show every cue. */
  searchQuery?: string;
}) {
  const s = settings;
  const idPrefix = useId();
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
  // TASK-021C: collapsible cue categories, expanded by default;
  // an active settings search force-expands matching categories.
  const [collapsedCats, setCollapsedCats] = useState<Set<string>>(new Set());
  const searching = searchQuery.trim() !== '';
  const toggleCategory = (cat: string) => {
    setCollapsedCats((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };
  const visibleCues = VOICE_CUES.filter((cue) => fuzzyMatch(searchQuery, [
    cue.labelZh, voiceCueLabel('en', cue), cue.key,
    cue.categoryZh, voiceCueCategory('en', cue.categoryZh), cue.speechEn,
  ]));
  return (
    <>
      <CollapsiblePanel title={t(lang, 'settings.voice.title')} {...voicePanel}>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-enable`}>{t(lang, 'settings.voice.enable')} <HelpTip lang={lang} text={t(lang, 'settings.voice.enableHelp')} /></label>
          <input id={`${idPrefix}-enable`} type="checkbox" checked={s.voiceEnabled} onChange={(e) => update({ voiceEnabled: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-volume`}>{t(lang, 'settings.voice.volume', { percent: Math.round(s.voiceVolume * 100) })}</label>
          <input id={`${idPrefix}-volume`} type="range" min={0} max={1} step={0.05} value={s.voiceVolume} className="range-input"
            onChange={(e) => update({ voiceVolume: Number(e.target.value) })} />
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-chime`}>{t(lang, 'settings.voice.chime')}</label>
          <input id={`${idPrefix}-chime`} type="checkbox" checked={s.chimeEnabled} onChange={(e) => update({ chimeEnabled: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-filter`}>{t(lang, 'settings.voice.filter', { percent: Math.round(s.filterStrength * 100) })} <HelpTip lang={lang} text={t(lang, 'settings.voice.filterHelp')} /></label>
          <input id={`${idPrefix}-filter`} type="range" min={0} max={1} step={0.05} value={s.filterStrength} className="range-input"
            onChange={(e) => update({ filterStrength: Number(e.target.value) })} />
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-fallback`}>{t(lang, 'settings.voice.fallback')} <HelpTip lang={lang} text={t(lang, 'settings.voice.fallbackHelp')} /></label>
          <input id={`${idPrefix}-fallback`} type="checkbox" checked={s.speechSynthesisFallback}
            onChange={(e) => update({ speechSynthesisFallback: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-voice`}>{t(lang, 'settings.voice.voiceLabel')} <HelpTip lang={lang} text={t(lang, 'settings.voice.voiceHelp')} /></label>
          <select id={`${idPrefix}-voice`} value={s.speechVoiceName} className="select-wide"
            onChange={(e) => update({ speechVoiceName: e.target.value })}>
            <option value="">{t(lang, 'settings.voice.voiceAuto')}</option>
            {enVoices.map((v) => (
              <option key={`${v.name}|${v.lang}`} value={v.name}>{lang === 'en' ? `${v.name} (${v.lang})` : `${v.name}（${v.lang}）`}</option>
            ))}
          </select>
          <button type="button" className="btn" title={t(lang, 'settings.voice.previewVoiceTitle')} onClick={() => void voiceEngine.previewVoice(s)}>
            <Play size={13} aria-hidden="true" /> {t(lang, 'settings.voice.preview')}
          </button>
        </div>
        {voicesLoaded && (
          <p className="note">
            {enVoices.length > 0
              ? t(lang, 'settings.voice.sourceCustomTts', { count: enVoices.length })
              : voiceTotal > 0
                ? t(lang, 'settings.voice.sourceSystemTts')
                : t(lang, 'settings.voice.sourceSapi')}
          </p>
        )}
        <div className="setting-row">
          <label htmlFor={`${idPrefix}-combat`}>{t(lang, 'settings.voice.combatFocus')} <HelpTip lang={lang} text={t(lang, 'settings.voice.combatFocusHelp')} /></label>
          <input id={`${idPrefix}-combat`} type="checkbox" checked={s.combatFocus} onChange={(e) => update({ combatFocus: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>{t(lang, 'settings.voice.customDir')} <HelpTip lang={lang} text={t(lang, 'settings.voice.customDirHelp')} /><small>{customAudioDir}</small></label>
          <button type="button" className="btn" onClick={() => void window.mfdApi?.openCustomAudioDir()}>
            <FolderOpen size={14} aria-hidden="true" /> {t(lang, 'settings.openFolder')}
          </button>
        </div>
        <VoicePackManager lang={lang} />
        {categories
          .filter((cat) => visibleCues.some((c) => c.categoryZh === cat))
          .map((cat) => {
          const catCues = VOICE_CUES.filter((c) => c.categoryZh === cat);
          const enabledCount = catCues.filter(
            (c) => s.cueEnabled[c.key] !== false,
          ).length;
          const allEnabled = enabledCount === catCues.length;
          const isOpen = searching || !collapsedCats.has(cat);
          const catLabel = voiceCueCategory(lang, cat);
          return (
          <div key={cat} className="cue-category">
            <div className="cue-category-head">
              <button type="button" className="cue-category-toggle"
                aria-expanded={isOpen}
                onClick={() => toggleCategory(cat)}>
                {isOpen
                  ? <ChevronDown size={14} aria-hidden="true" />
                  : <ChevronRight size={14} aria-hidden="true" />}
                <span className="label cue-category-label">{catLabel}</span>
                <span className="cue-category-count">
                  {enabledCount}/{catCues.length}
                </span>
              </button>
              <button type="button" className="btn cue-category-bulk"
                aria-label={t(lang, allEnabled
                  ? 'settings.voice.disableAllAria'
                  : 'settings.voice.enableAllAria', { category: catLabel })}
                onClick={() => {
                  const patch: Record<string, boolean> = {};
                  for (const cue of catCues) patch[cue.key] = !allEnabled;
                  update({ cueEnabled: { ...s.cueEnabled, ...patch } });
                }}>
                {t(lang, allEnabled
                  ? 'settings.voice.disableAll'
                  : 'settings.voice.enableAll')}
              </button>
            </div>
            {isOpen && (
            <div className="cue-grid">
              {visibleCues.filter((c) => c.categoryZh === cat).map((cue) => {
                const cueTitle = EXPERIMENTAL_CUES.has(cue.key)
                  ? `${cue.key} — ${t(lang, 'settings.voice.experimental')}`
                  : cue.key;
                const cueId = `${idPrefix}-cue-${cue.key}`;
                const previewTitle = t(lang, 'settings.voice.previewCueTitle', { key: cue.key });
                return (
                  <div className="setting-row cue-row" key={cue.key} title={cueTitle}>
                    <label htmlFor={cueId} title={cueTitle}>
                      {voiceCueLabel(lang, cue)}
                      {EXPERIMENTAL_CUES.has(cue.key) && (
                        <span className="cue-exp-badge"
                          aria-label={t(lang, 'settings.voice.experimentalBadgeAria')}>
                          EXP
                        </span>
                      )}
                    </label>
                    <button type="button" className="btn cue-play-btn" title={previewTitle} aria-label={previewTitle} onClick={() => voiceEngine.preview(cue.key, s)}>
                      <Play size={13} aria-hidden="true" />
                    </button>
                    <input id={cueId} type="checkbox" checked={s.cueEnabled[cue.key] !== false}
                      onChange={(e) => update({ cueEnabled: { ...s.cueEnabled, [cue.key]: e.target.checked } })} />
                  </div>
                );
              })}
            </div>
            )}
          </div>
          );
        })}
      </CollapsiblePanel>
    </>
  );
}
