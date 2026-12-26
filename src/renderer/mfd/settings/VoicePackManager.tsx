import React, { useCallback, useEffect, useState } from 'react';
import { Archive, FileAudio, RefreshCw } from 'lucide-react';
import {
  VoicePackImportResponse, VoicePackImportSkipped, VoicePackScanResult,
  VoicePackSkipReason, VoicePackTier, VoicePackTierSummary,
} from '../../../shared/types';

// Custom Voice Pack Manager (TASK-018): coverage scan + file/ZIP import,
// rendered as a compact sub-block inside the existing Voice panel.
// SSR-safe: scanning only happens in useEffect when window.mfdApi exists.

const SKIP_REASON_LABEL: Record<VoicePackSkipReason, string> = {
  unrecognized_key: '未知檔名',
  unsupported_ext: '不支援格式',
  too_large: '超過 5 MiB',
  invalid_name: '檔名無效',
};

function TierRow({ label, summary }: { label: string; summary: VoicePackTierSummary }) {
  const percent = summary.total > 0
    ? Math.round((summary.installed / summary.total) * 100) : 0;
  return (
    <div className="voice-pack-tier">
      <span className="voice-pack-tier-label">{label}</span>
      <span className="voice-pack-bar" aria-hidden="true">
        <span className="voice-pack-bar-fill" style={{ width: `${percent}%` }} />
      </span>
      <span className="voice-pack-count">
        {summary.installed} / {summary.total}
      </span>
    </div>
  );
}

export function VoicePackManager() {
  const [scan, setScan] = useState<VoicePackScanResult | null>(null);
  const [busy, setBusy] = useState<'scan' | 'files' | 'zip' | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<VoicePackImportSkipped[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [missingOpen, setMissingOpen] = useState(false);
  const [missingTier, setMissingTier] = useState<VoicePackTier>('default');

  const runScan = useCallback(async () => {
    if (typeof window === 'undefined' || !window.mfdApi?.scanVoicePack) return;
    setBusy('scan');
    try {
      setScan(await window.mfdApi.scanVoicePack());
      setError(null);
    } catch {
      setError('語音包掃描失敗');
    } finally {
      setBusy(null);
    }
  }, []);

  useEffect(() => { void runScan(); }, [runScan]);

  const runImport = async (kind: 'files' | 'zip') => {
    if (typeof window === 'undefined' || !window.mfdApi) return;
    setBusy(kind);
    setStatus(null);
    setSkipped([]);
    setError(null);
    try {
      const response: VoicePackImportResponse = kind === 'files'
        ? await window.mfdApi.importVoiceFiles()
        : await window.mfdApi.importVoiceZip();
      if (response.cancelled) return;
      if (response.scan) setScan(response.scan);
      const result = response.result;
      if (result?.error) {
        setError(result.error);
      } else if (result) {
        setStatus(
          `已匯入 ${result.imported} 個、覆蓋 ${result.overwritten} 個，`
          + `略過 ${result.skipped.length} 個`,
        );
        setSkipped(result.skipped);
      }
    } catch {
      setError('語音包匯入失敗');
    } finally {
      setBusy(null);
    }
  };

  const defaultPack = scan?.defaultPack ?? { total: 68, installed: 0, missing: [] };
  const optionalPack = scan?.optionalPack ?? { total: 24, installed: 0, missing: [] };
  const missing = missingTier === 'default'
    ? defaultPack.missing : optionalPack.missing;
  const importing = busy === 'files' || busy === 'zip';

  return (
    <div className="voice-pack">
      <div className="voice-pack-head">
        <span className="voice-pack-title">自訂語音包 VOICE PACK</span>
        <span className="voice-pack-actions">
          <button type="button" className="btn" disabled={busy !== null}
            onClick={() => void runScan()}>
            <RefreshCw size={13} /> 重新掃描
          </button>
          <button type="button" className="btn" disabled={busy !== null}
            onClick={() => void runImport('files')}>
            <FileAudio size={13} /> {busy === 'files' ? '匯入中…' : '匯入音檔'}
          </button>
          <button type="button" className="btn" disabled={busy !== null}
            onClick={() => void runImport('zip')}>
            <Archive size={13} /> {busy === 'zip' ? '匯入中…' : '匯入 ZIP'}
          </button>
        </span>
      </div>
      <TierRow label={`預設語音包（${defaultPack.total}）`} summary={defaultPack} />
      <TierRow label={`選用語音包（${optionalPack.total}）`} summary={optionalPack} />
      {!scan && !error && (
        <p className="voice-pack-note">尚未掃描自訂語音資料夾。</p>
      )}
      {scan?.catalogError && (
        <p className="voice-pack-note voice-pack-warn">{scan.catalogError}</p>
      )}
      {status && <p className="voice-pack-note voice-pack-ok">{status}</p>}
      {error && <p className="voice-pack-note voice-pack-error">{error}</p>}
      {skipped.length > 0 && (
        <ul className="voice-pack-skipped">
          {skipped.slice(0, 8).map((item, index) => (
            <li key={`${item.name}-${index}`}>
              <span className="voice-pack-key">{item.name}</span>
              <span>{SKIP_REASON_LABEL[item.reason]}</span>
            </li>
          ))}
          {skipped.length > 8 && <li>…另有 {skipped.length - 8} 個略過</li>}
        </ul>
      )}
      {scan && scan.unknownFiles.length > 0 && (
        <p className="voice-pack-note voice-pack-warn">
          資料夾內有未辨識音檔（不會播放）：
          {scan.unknownFiles.slice(0, 8).join('、')}
          {scan.unknownFiles.length > 8
            ? `…另有 ${scan.unknownFiles.length - 8} 個` : ''}
        </p>
      )}
      <button type="button" className="btn voice-pack-missing-toggle"
        aria-expanded={missingOpen} disabled={importing}
        onClick={() => setMissingOpen((open) => !open)}>
        缺失清單 {missingOpen ? '收起' : '展開'}
        （預設 {defaultPack.missing.length}／選用 {optionalPack.missing.length}）
      </button>
      {missingOpen && (
        <div className="voice-pack-missing">
          <div className="voice-pack-tabs" role="tablist">
            <button type="button" role="tab"
              aria-selected={missingTier === 'default'}
              className={`btn${missingTier === 'default' ? ' voice-pack-tab-active' : ''}`}
              onClick={() => setMissingTier('default')}>
              預設缺失 ({defaultPack.missing.length})
            </button>
            <button type="button" role="tab"
              aria-selected={missingTier === 'optional'}
              className={`btn${missingTier === 'optional' ? ' voice-pack-tab-active' : ''}`}
              onClick={() => setMissingTier('optional')}>
              選用缺失 ({optionalPack.missing.length})
            </button>
          </div>
          {missing.length === 0 ? (
            <p className="voice-pack-note voice-pack-ok">此語音包已齊全。</p>
          ) : (
            <ul className="voice-pack-missing-list">
              {missing.map((clip) => (
                <li key={clip.key}>
                  <span className="voice-pack-key">{clip.key}</span>
                  <span className="voice-pack-text">{clip.text}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
