import { execFile, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  VoicePackClipEntry, VoicePackImportResult, VoicePackImportSkipped,
  VoicePackScanResult, VoicePackTier, VoicePackTierSummary,
} from '../shared/types';
import { listZipEntries } from '../shared/updater';
import {
  CustomAudioExtension, isValidCustomAudioKey,
  resolveVoiceDocsSourceDir, syncCustomAudioDocs,
} from './customAudio';

// Custom Voice Pack Manager (TASK-018): coverage scan + canonical-only
// file/ZIP import into custom-audio/. Catalog SSOT is the bundled
// VOICE_LIST.csv / VOICE_LIST_OPTIONAL.csv; no clip list is duplicated here.
// Error strings returned to the renderer never contain local absolute paths.

export const VOICE_PACK_MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 500;
const MAX_ZIP_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
const EXT_PRIORITY: Record<CustomAudioExtension, number> = { mp3: 0, wav: 1, ogg: 2 };

export interface VoiceCatalogEntry {
  key: string;
  category: string;
  text: string;
  tier: VoicePackTier;
}

export interface VoiceCatalog {
  entries: VoiceCatalogEntry[];
  error: string | null;
  /** Directory the catalog was read from (null when unavailable). */
  sourceDir: string | null;
}

/**
 * Parse a VOICE_LIST CSV (header `file,category,text`, RFC-4180 quoting,
 * LF/CRLF, optional BOM). The `file` column may carry an audio extension
 * (`low.mp3`); the returned key is the lowercase stem.
 */
export function parseVoiceListCsv(
  raw: string,
): Array<{ key: string; category: string; text: string }> {
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += ch;
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }

  const out: Array<{ key: string; category: string; text: string }> = [];
  for (const cells of rows) {
    if (cells.length === 1 && cells[0].trim() === '') continue; // blank line
    const file = (cells[0] ?? '').trim();
    if (file.toLowerCase() === 'file'
      && (cells[1] ?? '').trim().toLowerCase() === 'category') continue; // header
    const key = file.replace(/\.(mp3|wav|ogg)$/i, '').trim().toLowerCase();
    if (!key) continue;
    out.push({
      key,
      category: (cells[1] ?? '').trim(),
      text: cells.slice(2).join(','),
    });
  }
  return out;
}

function readCatalogFile(
  dir: string, name: string, tier: VoicePackTier,
): VoiceCatalogEntry[] | null {
  try {
    const raw = fs.readFileSync(path.join(dir, name), 'utf8');
    return parseVoiceListCsv(raw).map((e) => ({ ...e, tier }));
  } catch {
    return null;
  }
}

/**
 * Load the bundled voice catalog. `docsDir` defaults to
 * resolveVoiceDocsSourceDir(). Missing files yield a clean error result,
 * never a throw.
 */
export function loadVoiceCatalog(docsDir?: string): VoiceCatalog {
  const dir = docsDir ?? resolveVoiceDocsSourceDir();
  if (!dir) {
    return { entries: [], error: '找不到語音清單 VOICE_LIST.csv', sourceDir: null };
  }
  const defaultEntries = readCatalogFile(dir, 'VOICE_LIST.csv', 'default');
  const optionalEntries = readCatalogFile(dir, 'VOICE_LIST_OPTIONAL.csv', 'optional');
  const entries = [...(defaultEntries ?? []), ...(optionalEntries ?? [])];
  if (!defaultEntries && !optionalEntries) {
    return { entries: [], error: '找不到語音清單 VOICE_LIST.csv', sourceDir: null };
  }
  if (!defaultEntries || !optionalEntries) {
    return {
      entries,
      error: !defaultEntries
        ? '找不到語音清單 VOICE_LIST.csv'
        : '找不到語音清單 VOICE_LIST_OPTIONAL.csv',
      sourceDir: dir,
    };
  }
  return { entries, error: null, sourceDir: dir };
}

/** Catalog with fallback to the copies synced into custom-audio/. */
function loadCatalogFor(customAudioDir: string, docsDir?: string): VoiceCatalog {
  const primary = loadVoiceCatalog(docsDir);
  if (primary.entries.length > 0 && !primary.error) return primary;
  if (docsDir === undefined) {
    const fallback = loadVoiceCatalog(customAudioDir);
    if (fallback.entries.length > primary.entries.length) return fallback;
    if (primary.entries.length === 0 && fallback.entries.length > 0) return fallback;
  }
  return primary;
}

interface InstalledClip {
  ext: CustomAudioExtension;
  sizeBytes: number;
}

function splitAudioName(name: string): { stem: string; ext: CustomAudioExtension } | null {
  const match = /^(.+)\.(mp3|wav|ogg)$/i.exec(name);
  if (!match) return null;
  return {
    stem: match[1].toLowerCase(),
    ext: match[2].toLowerCase() as CustomAudioExtension,
  };
}

/** List audio files directly inside dir (missing dir = empty, never throws). */
function listAudioFiles(dir: string): Array<{ name: string; sizeBytes: number }> {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const out: Array<{ name: string; sizeBytes: number }> = [];
  for (const name of names) {
    if (!splitAudioName(name)) continue;
    try {
      const stat = fs.statSync(path.join(dir, name));
      if (stat.isFile()) out.push({ name, sizeBytes: stat.size });
    } catch {
      // Unreadable entry: ignore, never throw during scan.
    }
  }
  return out;
}

function summarizeTier(
  entries: VoiceCatalogEntry[],
  installed: Map<string, InstalledClip>,
): VoicePackTierSummary {
  const missing: VoicePackClipEntry[] = [];
  let installedCount = 0;
  for (const entry of entries) {
    const clip = installed.get(entry.key);
    if (clip) {
      installedCount++;
    } else {
      missing.push({ ...entry, installedExt: null, sizeBytes: null });
    }
  }
  return { total: entries.length, installed: installedCount, missing };
}

export function scanCustomAudioPack(
  customAudioDir: string, docsDir?: string,
): VoicePackScanResult {
  const catalog = loadCatalogFor(customAudioDir, docsDir);
  const catalogKeys = new Set(catalog.entries.map((e) => e.key));
  const installed = new Map<string, InstalledClip>();
  const unknownFiles: string[] = [];
  for (const file of listAudioFiles(customAudioDir)) {
    const parts = splitAudioName(file.name);
    if (!parts) continue;
    if (!catalogKeys.has(parts.stem)) {
      unknownFiles.push(file.name);
      continue;
    }
    const current = installed.get(parts.stem);
    if (!current || EXT_PRIORITY[parts.ext] < EXT_PRIORITY[current.ext]) {
      installed.set(parts.stem, { ext: parts.ext, sizeBytes: file.sizeBytes });
    }
  }
  unknownFiles.sort();
  return {
    defaultPack: summarizeTier(
      catalog.entries.filter((e) => e.tier === 'default'), installed),
    optionalPack: summarizeTier(
      catalog.entries.filter((e) => e.tier === 'optional'), installed),
    unknownFiles,
    catalogError: catalog.error,
  };
}

export function validateVoiceZipBuffer(
  buf: Buffer,
): { ok: true; entryCount: number } | { ok: false; error: string } {
  const entries = listZipEntries(buf);
  if (!entries || entries.length === 0) {
    return { ok: false, error: 'ZIP 檔案為空或格式無法解析，已拒絕' };
  }
  if (entries.length > MAX_ZIP_ENTRIES) {
    return { ok: false, error: `ZIP 檔案數量超過 ${MAX_ZIP_ENTRIES}，已拒絕` };
  }
  let totalBytes = 0;
  for (const entry of entries) {
    if (entry.isSymlink) {
      return { ok: false, error: 'ZIP 含 symlink，已拒絕' };
    }
    const normalized = entry.path.replace(/\\/g, '/');
    if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)
      || normalized.split('/').some((seg) => seg === '..')) {
      return { ok: false, error: 'ZIP 含不安全路徑，已拒絕' };
    }
    totalBytes += entry.uncompressedSize;
    if (totalBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
      return { ok: false, error: 'ZIP 解壓總量超過 100 MiB，已拒絕' };
    }
  }
  return { ok: true, entryCount: entries.length };
}

interface ImportCandidate {
  sourcePath: string;
  name: string;
  key: string;
  ext: CustomAudioExtension;
}

export function importCustomAudioFiles(
  customAudioDir: string, filePaths: string[], docsDir?: string,
): VoicePackImportResult {
  const skipped: VoicePackImportSkipped[] = [];
  try {
    fs.mkdirSync(customAudioDir, { recursive: true });
  } catch {
    return { imported: 0, overwritten: 0, skipped, error: '無法建立自訂語音資料夾' };
  }
  const catalog = loadCatalogFor(customAudioDir, docsDir);
  if (catalog.entries.length === 0) {
    return {
      imported: 0, overwritten: 0, skipped,
      error: catalog.error ?? '找不到語音清單 VOICE_LIST.csv',
    };
  }
  if (catalog.sourceDir) {
    syncCustomAudioDocs(customAudioDir, catalog.sourceDir);
  }
  const catalogKeys = new Set(catalog.entries.map((e) => e.key));

  // Keys already present before this batch decide imported vs overwritten.
  const preExisting = new Set<string>();
  for (const file of listAudioFiles(customAudioDir)) {
    const parts = splitAudioName(file.name);
    if (parts && catalogKeys.has(parts.stem)) preExisting.add(parts.stem);
  }

  // Validate every file; per key keep one winner (mp3 > wav > ogg,
  // last file wins within the same extension) without double-counting.
  const winners = new Map<string, ImportCandidate>();
  for (const filePath of filePaths) {
    const name = path.basename(filePath);
    const segments = filePath.split(/[\\/]/);
    if (name.startsWith('.') || segments.includes('__MACOSX')) {
      skipped.push({ name, reason: 'invalid_name' });
      continue;
    }
    const parts = splitAudioName(name);
    if (!parts) {
      skipped.push({ name, reason: 'unsupported_ext' });
      continue;
    }
    if (!isValidCustomAudioKey(parts.stem)) {
      skipped.push({ name, reason: 'invalid_name' });
      continue;
    }
    if (!catalogKeys.has(parts.stem)) {
      skipped.push({ name, reason: 'unrecognized_key' });
      continue;
    }
    let size: number;
    try {
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) throw new Error('not a file');
      size = stat.size;
    } catch {
      skipped.push({ name, reason: 'invalid_name' });
      continue;
    }
    if (size > VOICE_PACK_MAX_FILE_BYTES) {
      skipped.push({ name, reason: 'too_large' });
      continue;
    }
    const candidate: ImportCandidate = {
      sourcePath: filePath, name, key: parts.stem, ext: parts.ext,
    };
    const current = winners.get(parts.stem);
    if (!current || EXT_PRIORITY[parts.ext] <= EXT_PRIORITY[current.ext]) {
      winners.set(parts.stem, candidate);
    }
  }

  let imported = 0;
  let overwritten = 0;
  for (const winner of winners.values()) {
    const destName = `${winner.key}.${winner.ext}`;
    const destPath = path.join(customAudioDir, destName);
    try {
      // Read first (bounded by the 5 MiB cap), then remove every existing
      // <key>.* variant and write the lowercase dest cleanly. Copying in
      // place on Windows NTFS preserves an existing LOW.MP3 entry name,
      // and a name-based cleanup would then delete the imported clip;
      // reading first also avoids self-copy truncation when the source
      // already lives in customAudioDir.
      const data = fs.readFileSync(winner.sourcePath);
      for (const file of listAudioFiles(customAudioDir)) {
        const parts = splitAudioName(file.name);
        if (parts && parts.stem === winner.key) {
          fs.unlinkSync(path.join(customAudioDir, file.name));
        }
      }
      fs.writeFileSync(destPath, data);
    } catch {
      skipped.push({ name: winner.name, reason: 'invalid_name' });
      continue;
    }
    if (preExisting.has(winner.key)) overwritten++;
    else imported++;
  }
  return { imported, overwritten, skipped, error: null };
}

/** Extract zip to staging: Windows .NET ZipFile via env-passed paths, else unzip. */
async function extractZipToStaging(zipPath: string, destDir: string): Promise<void> {
  fs.mkdirSync(destDir, { recursive: true });
  if (process.platform === 'win32') {
    const env: NodeJS.ProcessEnv = {
      ...process.env, WOLF_VOICE_ZIP: zipPath, WOLF_VOICE_DEST: destDir,
    };
    delete env.PSModulePath;
    await new Promise<void>((resolve, reject) => {
      const child = spawn('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        "$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($env:WOLF_VOICE_ZIP, $env:WOLF_VOICE_DEST)",
      ], { cwd: destDir, windowsHide: true, env });
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('extract timeout'));
      }, 120000);
      child.on('error', (e) => { clearTimeout(timer); reject(e); });
      child.on('exit', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(`extract failed (${code})`));
      });
    });
  } else {
    await new Promise<void>((resolve, reject) => {
      execFile('unzip', ['-o', '-q', zipPath, '-d', destDir],
        { cwd: destDir, timeout: 120000, windowsHide: true },
        (err) => (err ? reject(err) : resolve()));
    });
  }
}

/**
 * Walk staged files, flattening nested folders by basename at import time.
 * Ignores __MACOSX directories and dotfiles; rejects symlinks.
 */
function collectStagedFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === '__MACOSX' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) throw new Error('symlink in staging');
    if (entry.isDirectory()) collectStagedFiles(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

export async function importCustomAudioZip(
  customAudioDir: string, zipPath: string, docsDir?: string,
): Promise<VoicePackImportResult> {
  let buf: Buffer;
  try {
    buf = fs.readFileSync(zipPath);
  } catch {
    return { imported: 0, overwritten: 0, skipped: [], error: '無法讀取 ZIP 檔案' };
  }
  const validation = validateVoiceZipBuffer(buf);
  if (!validation.ok) {
    return { imported: 0, overwritten: 0, skipped: [], error: validation.error };
  }
  let staging: string | null = null;
  try {
    staging = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-voice-pack-'));
    await extractZipToStaging(zipPath, staging);
    const stagedFiles = collectStagedFiles(staging);
    return importCustomAudioFiles(customAudioDir, stagedFiles, docsDir);
  } catch {
    return {
      imported: 0, overwritten: 0, skipped: [],
      error: 'ZIP 解壓失敗，已拒絕匯入',
    };
  } finally {
    if (staging) {
      try {
        fs.rmSync(staging, { recursive: true, force: true });
      } catch {
        // Temp cleanup is best-effort.
      }
    }
  }
}
