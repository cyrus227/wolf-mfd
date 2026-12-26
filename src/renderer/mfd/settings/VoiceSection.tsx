import React, { useEffect, useState } from 'react';
import { FolderOpen, Play } from 'lucide-react';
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
  const visibleCues = VOICE_CUES.filter((cue) => fuzzyMatch(searchQuery, [
    cue.labelZh, voiceCueLabel('en', cue), cue.key,
    cue.categoryZh, voiceCueCategory('en', cue.categoryZh), cue.speechEn,
  ]));
  return (
    <>
      <CollapsiblePanel title={t(lang, 'settings.voice.title')} {...voicePanel}>
        <div className="setting-row">
          <label>{t(lang, 'settings.voice.enable')} <HelpTip lang={lang} text={t(lang, 'settings.voice.enableHelp')} /></label>
          <input type="checkbox" checked={s.voiceEnabled} onChange={(e) => update({ voiceEnabled: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>{t(lang, 'settings.voice.volume', { percent: Math.round(s.voiceVolume * 100) })}</label>
          <input type="range" min={0} max={1} step={0.05} value={s.voiceVolume} className="range-input"
            onChange={(e) => update({ voiceVolume: Number(e.target.value) })} />
        </div>
        <div className="setting-row">
          <label>{t(lang, 'settings.voice.chime')}</label>
          <input type="checkbox" checked={s.chimeEnabled} onChange={(e) => update({ chimeEnabled: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>{t(lang, 'settings.voice.filter', { percent: Math.round(s.filterStrength * 100) })} <HelpTip lang={lang} text={t(lang, 'settings.voice.filterHelp')} /></label>
          <input type="range" min={0} max={1} step={0.05} value={s.filterStrength} className="range-input"
            onChange={(e) => update({ filterStrength: Number(e.target.value) })} />
        </div>
        <div className="setting-row">
          <label>{t(lang, 'settings.voice.fallback')} <HelpTip lang={lang} text={t(lang, 'settings.voice.fallbackHelp')} /></label>
          <input type="checkbox" checked={s.speechSynthesisFallback}
            onChange={(e) => update({ speechSynthesisFallback: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>{t(lang, 'settings.voice.voiceLabel')} <HelpTip lang={lang} text={t(lang, 'settings.voice.voiceHelp')} /></label>
          <select value={s.speechVoiceName} className="select-wide"
            onChange={(e) => update({ speechVoiceName: e.target.value })}>
            <option value="">{t(lang, 'settings.voice.voiceAuto')}</option>
            {enVoices.map((v) => (
              <option key={`${v.name}|${v.lang}`} value={v.name}>{v.name}（{v.lang}）</option>
            ))}
          </select>
          <button className="btn" title={t(lang, 'settings.voice.previewVoiceTitle')} onClick={() => void voiceEngine.previewVoice(s)}>
            <Play size={13} /> {t(lang, 'settings.voice.preview')}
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
          <label>{t(lang, 'settings.voice.combatFocus')} <HelpTip lang={lang} text={t(lang, 'settings.voice.combatFocusHelp')} /></label>
          <input type="checkbox" checked={s.combatFocus} onChange={(e) => update({ combatFocus: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>{t(lang, 'settings.voice.customDir')} <HelpTip lang={lang} text={t(lang, 'settings.voice.customDirHelp')} /><small>{customAudioDir}</small></label>
          <button className="btn" onClick={() => void window.mfdApi?.openCustomAudioDir()}>
            <FolderOpen size={14} /> {t(lang, 'settings.openFolder')}
          </button>
        </div>
        <VoicePackManager lang={lang} />
        {categories
          .filter((cat) => visibleCues.some((c) => c.categoryZh === cat))
          .map((cat) => (
          <div key={cat} className="cue-category">
            <div className="label cue-category-label">{voiceCueCategory(lang, cat)}</div>
            <div className="cue-grid">
              {visibleCues.filter((c) => c.categoryZh === cat).map((cue) => {
                const cueTitle = EXPERIMENTAL_CUES.has(cue.key)
                  ? `${cue.key} — ${t(lang, 'settings.voice.experimental')}`
                  : cue.key;
                return (
                  <div className="setting-row cue-row" key={cue.key} title={cueTitle}>
                    <label title={cueTitle}>{voiceCueLabel(lang, cue)}</label>
                    <button type="button" className="btn cue-play-btn" title={t(lang, 'settings.voice.previewCueTitle', { key: cue.key })} onClick={() => voiceEngine.preview(cue.key, s)}>
                      <Play size={13} />
                    </button>
                    <input type="checkbox" checked={s.cueEnabled[cue.key] !== false}
                      onChange={(e) => update({ cueEnabled: { ...s.cueEnabled, [cue.key]: e.target.checked } })} />
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </CollapsiblePanel>
    </>
  );
}
