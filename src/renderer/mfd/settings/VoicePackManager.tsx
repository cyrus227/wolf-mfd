import React, { useCallback, useEffect, useState } from 'react';
import { Archive, FileAudio, RefreshCw } from 'lucide-react';
import {
  VoicePackImportResponse, VoicePackImportSkipped, VoicePackScanResult,
  VoicePackSkipReason, VoicePackTier, VoicePackTierSummary,
} from '../../../shared/types';
import { I18nKey, UiLanguage, t } from '../../../shared/i18n';

// Custom Voice Pack Manager (TASK-018): coverage scan + file/ZIP import,
// rendered as a compact sub-block inside the existing Voice panel.
// SSR-safe: scanning only happens in useEffect when window.mfdApi exists.

const SKIP_REASON_KEY: Record<VoicePackSkipReason, I18nKey> = {
  unrecognized_key: 'settings.voicePack.skipUnrecognized',
  unsupported_ext: 'settings.voicePack.skipUnsupportedExt',
  too_large: 'settings.voicePack.skipTooLarge',
  invalid_name: 'settings.voicePack.skipInvalidName',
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

export function VoicePackManager({ lang }: { lang?: UiLanguage }) {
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
      setError(t(lang, 'settings.voicePack.scanFailed'));
    } finally {
      setBusy(null);
    }
  }, [lang]);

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
        setStatus(t(lang, 'settings.voicePack.importStatus', {
          imported: result.imported,
          overwritten: result.overwritten,
          skipped: result.skipped.length,
        }));
        setSkipped(result.skipped);
      }
    } catch {
      setError(t(lang, 'settings.voicePack.importFailed'));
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
        <span className="voice-pack-title">{t(lang, 'settings.voicePack.title')}</span>
        <span className="voice-pack-actions">
          <button type="button" className="btn" disabled={busy !== null}
            onClick={() => void runScan()}>
            <RefreshCw size={13} /> {t(lang, 'settings.voicePack.rescan')}
          </button>
          <button type="button" className="btn" disabled={busy !== null}
            onClick={() => void runImport('files')}>
            <FileAudio size={13} /> {busy === 'files' ? t(lang, 'settings.voicePack.importing') : t(lang, 'settings.voicePack.importFiles')}
          </button>
          <button type="button" className="btn" disabled={busy !== null}
            onClick={() => void runImport('zip')}>
            <Archive size={13} /> {busy === 'zip' ? t(lang, 'settings.voicePack.importing') : t(lang, 'settings.voicePack.importZip')}
          </button>
        </span>
      </div>
      <TierRow label={t(lang, 'settings.voicePack.defaultTier', { total: defaultPack.total })} summary={defaultPack} />
      <TierRow label={t(lang, 'settings.voicePack.optionalTier', { total: optionalPack.total })} summary={optionalPack} />
      {!scan && !error && (
        <p className="voice-pack-note">{t(lang, 'settings.voicePack.notScanned')}</p>
      )}
      {scan?.catalogError && (
        <p className="voice-pack-note voice-pack-warn">{scan.catalogError}</p>
      )}
      {status && <p className="voice-pack-note voice-pack-ok" role="status" aria-live="polite">{status}</p>}
      {error && <p className="voice-pack-note voice-pack-error" role="alert" aria-live="assertive">{error}</p>}
      {skipped.length > 0 && (
        <ul className="voice-pack-skipped">
          {skipped.slice(0, 8).map((item, index) => (
            <li key={`${item.name}-${index}`}>
              <span className="voice-pack-key">{item.name}</span>
              <span>{t(lang, SKIP_REASON_KEY[item.reason])}</span>
            </li>
          ))}
          {skipped.length > 8 && <li>{t(lang, 'settings.voicePack.skippedMore', { count: skipped.length - 8 })}</li>}
        </ul>
      )}
      {scan && scan.unknownFiles.length > 0 && (
        <p className="voice-pack-note voice-pack-warn">
          {t(lang, 'settings.voicePack.unknownFiles', {
            files: scan.unknownFiles.slice(0, 8)
              .join(t(lang, 'settings.voicePack.unknownSeparator')),
            more: scan.unknownFiles.length > 8
              ? t(lang, 'settings.voicePack.unknownMore', {
                count: scan.unknownFiles.length - 8,
              }) : '',
          })}
        </p>
      )}
      <button type="button" className="btn voice-pack-missing-toggle"
        aria-expanded={missingOpen} disabled={importing}
        onClick={() => setMissingOpen((open) => !open)}>
        {t(lang, 'settings.voicePack.missingToggle', {
          action: t(lang, missingOpen
            ? 'settings.voicePack.collapse' : 'settings.voicePack.expand'),
          defaultCount: defaultPack.missing.length,
          optionalCount: optionalPack.missing.length,
        })}
      </button>
      {missingOpen && (
        <div className="voice-pack-missing">
          <div className="voice-pack-tabs" role="tablist">
            <button type="button" role="tab"
              aria-selected={missingTier === 'default'}
              className={`btn${missingTier === 'default' ? ' primary' : ''}`}
              onClick={() => setMissingTier('default')}>
              {t(lang, 'settings.voicePack.missingDefaultTab', { count: defaultPack.missing.length })}
            </button>
            <button type="button" role="tab"
              aria-selected={missingTier === 'optional'}
              className={`btn${missingTier === 'optional' ? ' primary' : ''}`}
              onClick={() => setMissingTier('optional')}>
              {t(lang, 'settings.voicePack.missingOptionalTab', { count: optionalPack.missing.length })}
            </button>
          </div>
          {missing.length === 0 ? (
            <p className="voice-pack-note voice-pack-ok">{t(lang, 'settings.voicePack.packComplete')}</p>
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
