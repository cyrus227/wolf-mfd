import React, { useEffect, useState } from 'react';
import { FolderOpen, Play } from 'lucide-react';
import { AppSettings, EXPERIMENTAL_CUES, VOICE_CUES } from '../../../shared/types';
import { voiceEngine } from '../../audio/wolfVoiceEngine';
import { CollapsiblePanel, PanelControl } from './CollapsiblePanel';
import { HelpTip } from './HelpTip';
import { VoicePackManager } from './VoicePackManager';
import { fuzzyMatch } from '../../../shared/fuzzySearch';

export function VoiceSection({
  settings, customAudioDir, update, voicePanel, searchQuery = '',
}: {
  settings: AppSettings;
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
    cue.labelZh, cue.key, cue.categoryZh, cue.speechEn,
  ]));
  return (
    <>
      <CollapsiblePanel title="語音警告 VOICE" {...voicePanel}>
        <div className="setting-row">
          <label>啟用語音警告 <HelpTip text="全域快捷鍵 Ctrl+Shift+M 靜音／取消靜音" /></label>
          <input type="checkbox" checked={s.voiceEnabled} onChange={(e) => update({ voiceEnabled: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>主音量 {Math.round(s.voiceVolume * 100)}%</label>
          <input type="range" min={0} max={1} step={0.05} value={s.voiceVolume} className="range-input"
            onChange={(e) => update({ voiceVolume: Number(e.target.value) })} />
        </div>
        <div className="setting-row">
          <label>提示音 Chime</label>
          <input type="checkbox" checked={s.chimeEnabled} onChange={(e) => update({ chimeEnabled: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>艙內濾波強度 {Math.round(s.filterStrength * 100)}% <HelpTip text="帶通濾波 320Hz–4200Hz，僅作用於提示音與自訂音檔；系統 TTS 無法經此濾波" /></label>
          <input type="range" min={0} max={1} step={0.05} value={s.filterStrength} className="range-input"
            onChange={(e) => update({ filterStrength: Number(e.target.value) })} />
        </div>
        <div className="setting-row">
          <label>系統語音 fallback <HelpTip text="無自訂音檔時以系統語音播報（英文 voice 優先，無則系統 voice／Windows SAPI）；關閉後無自訂檔將無聲。放入自訂檔即自動優先改用" /></label>
          <input type="checkbox" checked={s.speechSynthesisFallback}
            onChange={(e) => update({ speechSynthesisFallback: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>英文語音 Voice <HelpTip text="自動 = 優先 en-US/en-GB 女聲；選最接近艦船播報的聲音。系統 TTS 無法完全複製 Wolf MFD 原聲，最接近需自訂錄音放入下方資料夾" /></label>
          <select value={s.speechVoiceName} className="select-wide"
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
          <label>戰鬥專注模式 <HelpTip text="過濾 INFO 與非戰鬥 CAUTION，僅放行致命警報；Ctrl+Shift+F 切換" /></label>
          <input type="checkbox" checked={s.combatFocus} onChange={(e) => update({ combatFocus: e.target.checked })} />
        </div>
        <div className="setting-row">
          <label>自訂語音資料夾 <HelpTip text="放入 <cue>.mp3 或 <cue>.wav 覆寫（.ogg 亦可；同名多格式優先序 mp3 > wav > ogg），例 shields_critical.mp3 / shields_critical.wav。本程式不產生語音檔；可使用合法離線 TTS（如 Piper、Windows SAPI）自行合成英文台詞，以 cue 名稱命名放入資料夾即可覆寫。" /><small>{customAudioDir}</small></label>
          <button className="btn" onClick={() => void window.mfdApi?.openCustomAudioDir()}>
            <FolderOpen size={14} /> 開啟資料夾
          </button>
        </div>
        <VoicePackManager />
        {categories
          .filter((cat) => visibleCues.some((c) => c.categoryZh === cat))
          .map((cat) => (
          <div key={cat} className="cue-category">
            <div className="label cue-category-label">{cat}</div>
            <div className="cue-grid">
              {visibleCues.filter((c) => c.categoryZh === cat).map((cue) => {
                const cueTitle = EXPERIMENTAL_CUES.has(cue.key)
                  ? `${cue.key} — Experimental（實驗性功能，可能誤報）`
                  : cue.key;
                return (
                  <div className="setting-row cue-row" key={cue.key} title={cueTitle}>
                    <label title={cueTitle}>{cue.labelZh}</label>
                    <button type="button" className="btn cue-play-btn" title={`試聽 ${cue.key}`} onClick={() => voiceEngine.preview(cue.key, s)}>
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
