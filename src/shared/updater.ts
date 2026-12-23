// Updater 純函式：manifest 解析、版本比較、zip entry 路徑白名單、
// deletions 計畫。無 I/O，main 端 updater.ts 負責下載/解壓/覆寫。
// 安全原則：只接受主 repo GitHub Releases 的 manifest 與 zip，SHA-256 校验，
// 路徑穿越一律拒絕，永不覆寫 node_modules/dist/.git 或使用者資料。

export const UPDATE_MANIFEST_URL =
  'https://github.com/cyrus227/wolf-mfd/releases/latest/download/manifest.json';
export const UPDATE_REPO_URL = 'https://github.com/cyrus227/wolf-mfd';

/** zip 下載 URL 白名單：只允許主 repo GitHub Releases 下載路徑。 */
const ZIP_URL_PREFIXES = [
  'https://github.com/cyrus227/wolf-mfd/releases/download/',
  'https://github.com/cyrus227/wolf-mfd/releases/latest/download/',
];

export interface UpdateManifest {
  version: string;
  /** 完整原始碼 zip 下載 URL（encoding=base64 時為 .zip.b64 文字檔）。 */
  zipUrl: string;
  /** 'raw' = 直接 zip；'base64' = base64 文字，解碼後為 zip。 */
  encoding: 'raw' | 'base64';
  /** 解碼後 zip 的 SHA-256（hex 小寫）。 */
  sha256: string;
  /** 解碼後 zip 大小 bytes；未知為 null。 */
  size: number | null;
  /** 更新時要刪除的舊檔（專案相對路徑）。 */
  deletions: string[];
  /** 相依是否變更；true 時需使用者明確確認才執行 npm install。 */
  dependenciesChanged: boolean;
  notes: string;
  /** TASK-014 portable .exe 下載 URL（主 repo Releases 白名單 + .exe）。 */
  exeUrl?: string;
  /** TASK-014 portable .exe 的 SHA-256（hex 小寫，64 字元）。 */
  exeSha256?: string;
  /** TASK-014 portable .exe 大小 bytes；未知為 null。 */
  exeSize?: number | null;
}

export type UpdateStateKind =
  | 'idle' | 'checking' | 'up-to-date' | 'available' | 'downloading'
  | 'installing' | 'needs-dependency-confirm' | 'restarting' | 'error';

export interface UpdateStatus {
  state: UpdateStateKind;
  currentVersion: string;
  latestVersion: string | null;
  notes: string;
  dependenciesChanged: boolean;
  message: string;
  lastCheckedAt: number | null;
  /** 可回復的上一版版號；無備份為 null。 */
  backupVersion: string | null;
}

export function defaultUpdateStatus(currentVersion: string): UpdateStatus {
  return {
    state: 'idle', currentVersion, latestVersion: null, notes: '',
    dependenciesChanged: false, message: '尚未檢查更新',
    lastCheckedAt: null, backupVersion: null,
  };
}

const VERSION_RE = /^\d+\.\d+\.\d+$/;

export function isValidVersion(v: unknown): v is string {
  return typeof v === 'string' && VERSION_RE.test(v);
}

/** 回傳 -1/0/1；非法版本視為相等（不觸發更新）。 */
export function compareVersions(a: string, b: string): number {
  if (!isValidVersion(a) || !isValidVersion(b)) return 0;
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

export function isNewerVersion(current: string, latest: string): boolean {
  return compareVersions(latest, current) > 0;
}

/**
 * 安全相對路徑檢查：拒絕絕對路徑、磁碟代號、.. 穿越、反斜線穿越、
 * 空段、node_modules/dist/.git、.env、voice-pack-src；*.proto 僅允許
 * 內建官方 CIG SDK 目錄 resources/proto/cig-sc-5.0.0/ 之下。
 * 回傳正規化後路徑（forward slash），不安全回傳 null。
 */
export function safeRelativePath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const p = raw.replace(/\\/g, '/').trim();
  if (!p || p.startsWith('/') || /^[a-zA-Z]:/.test(p)) return null;
  const parts = p.split('/');
  if (parts.some((seg) => seg === '' || seg === '.' || seg === '..')) return null;
  const lower = parts.map((s) => s.toLowerCase());
  if (['node_modules', 'dist', '.git', 'voice-pack-src'].includes(lower[0])) return null;
  const base = lower[lower.length - 1];
  if (base === '.env') return null;
  if (base.endsWith('.proto')) {
    const underBundledSdk = lower.length >= 4
      && lower[0] === 'resources' && lower[1] === 'proto'
      && lower[2] === 'cig-sc-5.0.0';
    if (!underBundledSdk) return null;
  }
  if (lower.some((seg) => seg === 'node_modules' || seg === '.git')) return null;
  return parts.join('/');
}

export function isAllowedZipUrl(url: unknown): url is string {
  return typeof url === 'string' && ZIP_URL_PREFIXES.some((p) => url.startsWith(p));
}

/** 解析並驗證 manifest；任何欄位不合規回傳 null（不編造、不降級）。 */
export function parseUpdateManifest(raw: unknown): UpdateManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (!isValidVersion(m.version)) return null;
  if (!isAllowedZipUrl(m.zipUrl)) return null;
  const encoding = m.encoding === undefined ? 'raw' : m.encoding;
  if (encoding !== 'raw' && encoding !== 'base64') return null;
  if (typeof m.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(m.sha256)) return null;
  const deletionsRaw = m.deletions === undefined ? [] : m.deletions;
  if (!Array.isArray(deletionsRaw) || deletionsRaw.length > 200) return null;
  const deletions: string[] = [];
  for (const d of deletionsRaw) {
    const safe = safeRelativePath(d);
    if (!safe) return null;
    if (!deletions.includes(safe)) deletions.push(safe);
  }
  const size = typeof m.size === 'number' && Number.isFinite(m.size) && m.size > 0
    ? Math.floor(m.size) : null;
  // TASK-014 portable .exe fields: all absent = legacy manifest
  // (fully backward-compatible). Any provided exe* field must be
  // valid as a set: whitelisted .exe URL + 64-hex lowercase SHA-256
  // (+ positive integer size when given), else reject the manifest.
  const hasExe = m.exeUrl !== undefined || m.exeSha256 !== undefined
    || m.exeSize !== undefined;
  let exeFields: Pick<UpdateManifest, 'exeUrl' | 'exeSha256' | 'exeSize'> = {};
  if (hasExe) {
    if (typeof m.exeUrl !== 'string' || m.exeUrl.length === 0
      || !isAllowedZipUrl(m.exeUrl)
      || !m.exeUrl.toLowerCase().endsWith('.exe')) return null;
    if (typeof m.exeSha256 !== 'string'
      || !/^[0-9a-f]{64}$/.test(m.exeSha256)) return null;
    let exeSize: number | null = null;
    if (m.exeSize !== undefined && m.exeSize !== null) {
      if (typeof m.exeSize !== 'number' || !Number.isInteger(m.exeSize)
        || m.exeSize <= 0) return null;
      exeSize = m.exeSize;
    }
    exeFields = { exeUrl: m.exeUrl, exeSha256: m.exeSha256, exeSize };
  }
  return {
    version: m.version,
    zipUrl: m.zipUrl,
    encoding,
    sha256: m.sha256.toLowerCase(),
    size,
    deletions,
    dependenciesChanged: m.dependenciesChanged === true,
    notes: typeof m.notes === 'string' ? m.notes.slice(0, 2000) : '',
    ...exeFields,
  };
}

export interface ZipEntryInfo {
  /** zip 內路徑（forward slash）。 */
  path: string;
  isDirectory: boolean;
  /** Unix symlink（external attrs file type 0o120000）。 */
  isSymlink: boolean;
  uncompressedSize: number;
}

/**
 * 解析 zip central directory 列出 entries（不解壓）。
 * 格式不符回傳 null。只讀 EOCD + central directory，不信任 local header。
 */
export function listZipEntries(buf: Buffer): ZipEntryInfo[] | null {
  if (buf.length < 22) return null;
  // EOCD 在檔尾 64KB 內搜尋 signature PK\x05\x06
  const searchStart = Math.max(0, buf.length - 65557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= searchStart; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (cdOffset + cdSize > buf.length) return null;
  const entries: ZipEntryInfo[] = [];
  let p = cdOffset;
  for (let n = 0; n < total; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) return null;
    const flags = buf.readUInt16LE(p + 8);
    const uncompressedSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const externalAttrs = buf.readUInt32LE(p + 38);
    const nameStart = p + 46;
    if (nameStart + nameLen > buf.length) return null;
    const nameBuf = buf.subarray(nameStart, nameStart + nameLen);
    const name = (flags & 0x800) ? nameBuf.toString('utf8') : nameBuf.toString('latin1');
    const unixMode = externalAttrs >>> 16;
    entries.push({
      path: name,
      isDirectory: name.endsWith('/'),
      isSymlink: (unixMode & 0o170000) === 0o120000,
      uncompressedSize,
    });
    p = nameStart + nameLen + extraLen + commentLen;
  }
  return entries;
}

export interface ZipValidation {
  ok: boolean;
  /** 通過的檔案相對路徑（不含目錄）。 */
  files: string[];
  error: string;
}

const MAX_ZIP_FILES = 2000;
const MAX_ZIP_TOTAL_BYTES = 64 * 1024 * 1024;

/** 驗證 zip entries：路徑穿越/symlink/禁止目錄/數量與總量上限。 */
export function validateZipEntries(entries: ZipEntryInfo[] | null): ZipValidation {
  if (!entries) return { ok: false, files: [], error: 'zip 格式無法解析' };
  const files: string[] = [];
  let totalBytes = 0;
  for (const e of entries) {
    if (e.isSymlink) return { ok: false, files: [], error: `zip 含 symlink，已拒絕：${e.path}` };
    const trimmed = e.path.replace(/\/+$/, '');
    if (!trimmed) continue;
    const safe = safeRelativePath(trimmed);
    if (!safe) return { ok: false, files: [], error: `zip 含不安全路徑，已拒絕：${e.path}` };
    if (e.isDirectory) continue;
    if (files.includes(safe)) return { ok: false, files: [], error: `zip 含重複路徑，已拒絕：${safe}` };
    files.push(safe);
    totalBytes += e.uncompressedSize;
    if (files.length > MAX_ZIP_FILES || totalBytes > MAX_ZIP_TOTAL_BYTES) {
      return { ok: false, files: [], error: 'zip 檔案數量或總量超限，已拒絕' };
    }
  }
  if (!files.includes('package.json') || !files.some((f) => f.startsWith('src/'))) {
    return { ok: false, files: [], error: 'zip 不是 Wolf MFD 原始碼包（缺 package.json/src）' };
  }
  return { ok: true, files, error: '' };
}

/** deletions 計畫：只刪安全路徑且不在新包檔案清單內者。 */
export function planDeletions(deletions: string[], newFiles: string[]): string[] {
  const keep = new Set(newFiles);
  return deletions.filter((d) => safeRelativePath(d) === d && !keep.has(d));
}

export interface BackupRecord {
  fromVersion: string;
  toVersion: string;
  createdAt: number;
  /** 已備份的既有檔案（回復時覆寫回來）。 */
  backedUpFiles: string[];
  /** 更新新增的檔案（回復時刪除）。 */
  addedFiles: string[];
  /** 更新刪除的檔案（已備份，回復時還原）。 */
  deletedFiles: string[];
  dependenciesChanged: boolean;
}

export function parseBackupRecord(raw: unknown): BackupRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  if (!isValidVersion(b.fromVersion) || !isValidVersion(b.toVersion)) return null;
  const list = (v: unknown): string[] | null => {
    if (!Array.isArray(v)) return null;
    const out: string[] = [];
    for (const x of v) {
      const safe = safeRelativePath(x);
      if (!safe) return null;
      out.push(safe);
    }
    return out;
  };
  const backedUpFiles = list(b.backedUpFiles);
  const addedFiles = list(b.addedFiles);
  const deletedFiles = list(b.deletedFiles);
  if (!backedUpFiles || !addedFiles || !deletedFiles) return null;
  return {
    fromVersion: b.fromVersion, toVersion: b.toVersion,
    createdAt: typeof b.createdAt === 'number' ? b.createdAt : 0,
    backedUpFiles, addedFiles, deletedFiles,
    dependenciesChanged: b.dependenciesChanged === true,
  };
}
