import * as fs from 'node:fs';
import * as path from 'node:path';

// 使用者自訂語音檔解析：userData/custom-audio/<key>.(mp3|wav|ogg)。
// .mp3 與 .wav 皆接受（.ogg 亦可）；同名多格式優先序 mp3 > wav > ogg。

export const CUSTOM_AUDIO_EXTENSIONS = ['mp3', 'wav', 'ogg'] as const;
export type CustomAudioExtension = (typeof CUSTOM_AUDIO_EXTENSIONS)[number];

export const CUSTOM_AUDIO_MIME: Record<CustomAudioExtension, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
};

export interface ResolvedCustomAudio {
  file: string;
  extension: CustomAudioExtension;
  mime: string;
}

/** cue key 只允許英數字與底線，防止路徑穿越。 */
export function isValidCustomAudioKey(key: string): boolean {
  return /^[a-z0-9_]+$/i.test(key);
}

export function resolveCustomAudioFile(
  dir: string,
  key: string,
  exists: (file: string) => boolean,
): ResolvedCustomAudio | null {
  if (!isValidCustomAudioKey(key)) return null;
  for (const ext of CUSTOM_AUDIO_EXTENSIONS) {
    const file = path.join(dir, `${key}.${ext}`);
    if (exists(file)) return { file, extension: ext, mime: CUSTOM_AUDIO_MIME[ext] };
  }
  return null;
}

// --- Voice docs sync (TASK-010J2B) ---
// VOICE_LIST*.{md,csv} + README.txt are copied into userData/custom-audio
// on startup and when the folder is opened, so the filename spec always
// sits next to the user's audio files. User audio is never touched.

export const CUSTOM_AUDIO_DOC_FILES = [
  'VOICE_LIST.md', 'VOICE_LIST.csv',
  'VOICE_LIST_OPTIONAL.md', 'VOICE_LIST_OPTIONAL.csv',
] as const;

export const CUSTOM_AUDIO_README = [
  'Wolf MFD custom voice pack',
  'Drop .mp3 / .wav / .ogg files into this folder to override the system voice.',
  'Default-ON cue filenames: VOICE_LIST.csv (details: VOICE_LIST.md).',
  'Optional default-OFF cues: VOICE_LIST_OPTIONAL.csv (details: VOICE_LIST_OPTIONAL.md).',
  'Filenames must match the list (extension case-insensitive); changes apply immediately or after reopening MFD.',
  '',
  'Wolf MFD 自訂語音包',
  '把 .mp3 / .wav / .ogg 檔案放進這個資料夾，即可取代系統語音。',
  '預設開啟的 cue 檔名見 VOICE_LIST.csv（詳情見 VOICE_LIST.md）。',
  '預設關閉的選用 cue 見 VOICE_LIST_OPTIONAL.csv（詳情見 VOICE_LIST_OPTIONAL.md）。',
  '檔名必須與清單一致（副檔名不分大小寫）；變更即時生效，或重新開啟 MFD 後生效。',
  '',
].join('\n');

/**
 * Find the directory containing VOICE_LIST.csv: walk up to 8 parents
 * from startDir (dev repo root / packaged app.asar root), then check
 * the Electron resources path and resources/app.asar. Null if absent.
 */
export function resolveVoiceDocsSourceDir(
  startDir?: string,
  resourcesPath?: string,
): string | null {
  const candidates: string[] = [];
  let dir = startDir
    ?? (typeof __dirname !== 'undefined' ? __dirname : process.cwd());
  for (let i = 0; i <= 8; i++) {
    candidates.push(dir);
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const resources = resourcesPath
    ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resources) {
    candidates.push(resources, path.join(resources, 'app.asar'));
  }
  for (const candidate of new Set(candidates)) {
    try {
      if (fs.existsSync(path.join(candidate, 'VOICE_LIST.csv'))) return candidate;
    } catch {
      // Best-effort: unreadable candidate, keep searching.
    }
  }
  return null;
}

export interface CustomAudioDocsSyncResult {
  copied: string[];
  skipped: string[];
  readmeWritten: boolean;
}

/**
 * Sync voice docs + README.txt into targetDir. Copies only when missing
 * or byte-different; never touches user audio or any other file.
 * Best-effort: per-file I/O errors are recorded as skipped, never throw.
 */
export function syncCustomAudioDocs(
  targetDir: string,
  sourceDir?: string | null,
): CustomAudioDocsSyncResult {
  const copied: string[] = [];
  const skipped: string[] = [];
  let readmeWritten = false;
  try {
    fs.mkdirSync(targetDir, { recursive: true });
  } catch {
    return { copied, skipped: [...CUSTOM_AUDIO_DOC_FILES], readmeWritten };
  }
  try {
    const readmePath = path.join(targetDir, 'README.txt');
    const current = fs.existsSync(readmePath)
      ? fs.readFileSync(readmePath, 'utf8') : null;
    if (current !== CUSTOM_AUDIO_README) {
      fs.writeFileSync(readmePath, CUSTOM_AUDIO_README, 'utf8');
      readmeWritten = true;
    }
  } catch {
    readmeWritten = false;
  }
  const source = sourceDir === undefined
    ? resolveVoiceDocsSourceDir() : sourceDir;
  for (const file of CUSTOM_AUDIO_DOC_FILES) {
    try {
      if (!source) {
        skipped.push(file);
        continue;
      }
      const src = path.join(source, file);
      if (!fs.existsSync(src)) {
        skipped.push(file);
        continue;
      }
      const dest = path.join(targetDir, file);
      if (fs.existsSync(dest)
        && fs.readFileSync(dest).equals(fs.readFileSync(src))) {
        skipped.push(file);
        continue;
      }
      fs.copyFileSync(src, dest);
      copied.push(file);
    } catch {
      skipped.push(file);
    }
  }
  return { copied, skipped, readmeWritten };
}
