import {
  existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import {
  importCustomAudioFiles, importCustomAudioZip, loadVoiceCatalog,
  parseVoiceListCsv, scanCustomAudioPack, validateVoiceZipBuffer,
} from '../src/main/voicePack';
import { SettingsView } from '../src/renderer/mfd/SettingsView';
import { VoicePackManager } from '../src/renderer/mfd/settings/VoicePackManager';
import { VoiceSection } from '../src/renderer/mfd/settings/VoiceSection';
import { AppState, defaultSettings, emptySnapshot } from '../src/shared/types';

// TASK-018 Custom Voice Pack Manager: catalog parsing, coverage scan,
// canonical-only import with competing-extension cleanup, ZIP security,
// and SSR safety (SettingsView stays at exactly 7 .panel sections).

const repoRoot = path.resolve(__dirname, '..');
const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'wolf-task018-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Small synthetic catalog: default low/shields, optional doors_open. */
function makeCatalogDir(): string {
  const dir = makeTempDir();
  writeFileSync(path.join(dir, 'VOICE_LIST.csv'),
    'file,category,text\nlow.mp3,modular_state,low\nshields.mp3,modular_subject,Shields\n');
  writeFileSync(path.join(dir, 'VOICE_LIST_OPTIONAL.csv'),
    'file,category,text\ndoors_open.mp3,phrase,Warning. Ship doors are open.\n');
  return dir;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buf) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

interface ZipSpec {
  name: string;
  data?: Buffer;
  symlink?: boolean;
  /** Override central-directory uncompressed size (oversized tests). */
  declaredSize?: number;
}

/** Minimal stored (no compression) ZIP builder for synthetic archives. */
function buildZip(specs: ZipSpec[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const spec of specs) {
    const name = Buffer.from(spec.name, 'utf8');
    const data = spec.data ?? Buffer.alloc(0);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(spec.declaredSize ?? data.length, 24);
    central.writeUInt16LE(name.length, 28);
    const mode = spec.symlink ? 0o120777 : 0o100644;
    central.writeUInt32LE((mode << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + data.length;
  }
  const cdSize = centrals.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(specs.length, 8);
  eocd.writeUInt16LE(specs.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, eocd]);
}

describe('parseVoiceListCsv', () => {
  it('parses quoted commas and doubled quotes', () => {
    expect(parseVoiceListCsv(
      'file,category,text\nshields_low,phrase,"Shields, low ""now"""\n',
    )).toEqual([{ key: 'shields_low', category: 'phrase', text: 'Shields, low "now"' }]);
  });

  it('handles CRLF, BOM, blank lines and .mp3 file column', () => {
    const raw = '\uFEFFfile,category,text\r\nlow.mp3,modular_state,low\r\n\r\n'
      + 'shields.mp3,modular_subject,Shields\r\n';
    expect(parseVoiceListCsv(raw)).toEqual([
      { key: 'low', category: 'modular_state', text: 'low' },
      { key: 'shields', category: 'modular_subject', text: 'Shields' },
    ]);
  });
});

describe('loadVoiceCatalog', () => {
  it('loads the real repo catalog: 68 default + 24 optional', () => {
    const catalog = loadVoiceCatalog(repoRoot);
    expect(catalog.error).toBeNull();
    expect(catalog.entries.filter((e) => e.tier === 'default')).toHaveLength(68);
    expect(catalog.entries.filter((e) => e.tier === 'optional')).toHaveLength(24);
    expect(catalog.entries.map((e) => e.key)).toContain('low');
  });

  it('missing catalog files return a clean error without throwing', () => {
    const catalog = loadVoiceCatalog(makeTempDir());
    expect(catalog.entries).toEqual([]);
    expect(catalog.error).toBeTruthy();
    expect(catalog.error).not.toContain(tmpdir());
  });
});

describe('scanCustomAudioPack', () => {
  it('missing dir scans as empty pack with full missing lists', () => {
    const scan = scanCustomAudioPack(
      path.join(makeTempDir(), 'does-not-exist'), makeCatalogDir());
    expect(scan.defaultPack).toMatchObject({ total: 2, installed: 0 });
    expect(scan.defaultPack.missing.map((c) => c.key)).toEqual(['low', 'shields']);
    expect(scan.optionalPack).toMatchObject({ total: 1, installed: 0 });
    expect(scan.unknownFiles).toEqual([]);
    expect(scan.catalogError).toBeNull();
  });

  it('mp3 > wav priority, uppercase extension, unknown detection', () => {
    const dir = makeTempDir();
    writeFileSync(path.join(dir, 'LOW.WAV'), Buffer.alloc(10));
    writeFileSync(path.join(dir, 'low.mp3'), Buffer.alloc(12));
    writeFileSync(path.join(dir, 'typo_clip.mp3'), Buffer.alloc(5));
    writeFileSync(path.join(dir, 'README.txt'), 'ignore me');
    const scan = scanCustomAudioPack(dir, makeCatalogDir());
    expect(scan.defaultPack.installed).toBe(1);
    expect(scan.defaultPack.missing.map((c) => c.key)).toEqual(['shields']);
    expect(scan.unknownFiles).toEqual(['typo_clip.mp3']);
  });

  it('partial pack counts per tier', () => {
    const dir = makeTempDir();
    writeFileSync(path.join(dir, 'doors_open.ogg'), Buffer.alloc(3));
    const scan = scanCustomAudioPack(dir, makeCatalogDir());
    expect(scan.optionalPack).toMatchObject({ total: 1, installed: 1 });
    expect(scan.optionalPack.missing).toEqual([]);
    expect(scan.defaultPack.installed).toBe(0);
  });
});

describe('importCustomAudioFiles', () => {
  it('new import normalizes lowercase destination name', () => {
    const target = makeTempDir();
    const source = makeTempDir();
    const file = path.join(source, 'LOW.MP3');
    writeFileSync(file, Buffer.alloc(1024));
    const result = importCustomAudioFiles(target, [file], makeCatalogDir());
    expect(result).toMatchObject({ imported: 1, overwritten: 0, error: null });
    expect(existsSync(path.join(target, 'low.mp3'))).toBe(true);
  });

  it('overwrite removes competing extension; skips unknown and >5 MiB', () => {
    const target = makeTempDir();
    const source = makeTempDir();
    writeFileSync(path.join(target, 'low.wav'), Buffer.alloc(10));
    const low = path.join(source, 'low.mp3');
    const unknown = path.join(source, 'unknown_foo.mp3');
    const big = path.join(source, 'shields.wav');
    writeFileSync(low, Buffer.alloc(1024));
    writeFileSync(unknown, Buffer.alloc(1024));
    writeFileSync(big, Buffer.alloc(6 * 1024 * 1024));
    const result = importCustomAudioFiles(
      target, [low, unknown, big], makeCatalogDir());
    expect(result.imported).toBe(0);
    expect(result.overwritten).toBe(1);
    expect(existsSync(path.join(target, 'low.wav'))).toBe(false);
    expect(existsSync(path.join(target, 'low.mp3'))).toBe(true);
    expect(result.skipped).toContainEqual(
      { name: 'unknown_foo.mp3', reason: 'unrecognized_key' });
    expect(result.skipped).toContainEqual(
      { name: 'shields.wav', reason: 'too_large' });
  });

  it('unsupported extension and invalid name are skipped with reasons', () => {
    const target = makeTempDir();
    const source = makeTempDir();
    const txt = path.join(source, 'low.txt');
    const hyphen = path.join(source, 'low-clip.mp3');
    writeFileSync(txt, 'x');
    writeFileSync(hyphen, Buffer.alloc(10));
    const result = importCustomAudioFiles(target, [txt, hyphen], makeCatalogDir());
    expect(result.imported).toBe(0);
    expect(result.skipped).toContainEqual({ name: 'low.txt', reason: 'unsupported_ext' });
    expect(result.skipped).toContainEqual({ name: 'low-clip.mp3', reason: 'invalid_name' });
  });

  it('overwriting uppercase LOW.MP3 keeps imported low.mp3 (NTFS case bug)', () => {
    const target = makeTempDir();
    const source = makeTempDir();
    writeFileSync(path.join(target, 'LOW.MP3'), Buffer.from('old-bytes'));
    const file = path.join(source, 'low.mp3');
    writeFileSync(file, Buffer.from('new-bytes'));
    const result = importCustomAudioFiles(target, [file], makeCatalogDir());
    expect(result).toMatchObject({ imported: 0, overwritten: 1, error: null });
    expect(readFileSync(path.join(target, 'low.mp3'), 'utf8')).toBe('new-bytes');
    // On NTFS LOW.MP3 and low.mp3 are the same entry; only POSIX can
    // distinguish the removed uppercase name.
    if (process.platform !== 'win32') {
      expect(existsSync(path.join(target, 'LOW.MP3'))).toBe(false);
    }
  });

  it('re-importing custom-audio/LOW.MP3 directly does not self-delete', () => {
    const target = makeTempDir();
    const existing = path.join(target, 'LOW.MP3');
    writeFileSync(existing, Buffer.from('same-bytes'));
    const result = importCustomAudioFiles(target, [existing], makeCatalogDir());
    expect(result).toMatchObject({ imported: 0, overwritten: 1, error: null });
    expect(readFileSync(path.join(target, 'low.mp3'), 'utf8')).toBe('same-bytes');
  });

  it('duplicate keys in one batch: mp3 wins, counted once', () => {
    const target = makeTempDir();
    const source = makeTempDir();
    const wav = path.join(source, 'low.wav');
    const mp3 = path.join(source, 'low.mp3');
    writeFileSync(wav, Buffer.alloc(10));
    writeFileSync(mp3, Buffer.alloc(10));
    const result = importCustomAudioFiles(target, [wav, mp3], makeCatalogDir());
    expect(result).toMatchObject({ imported: 1, overwritten: 0 });
    expect(existsSync(path.join(target, 'low.mp3'))).toBe(true);
    expect(existsSync(path.join(target, 'low.wav'))).toBe(false);
  });
});

describe('validateVoiceZipBuffer', () => {
  it('accepts a valid synthetic ZIP', () => {
    const buf = buildZip([{ name: 'low.mp3', data: Buffer.alloc(10) }]);
    expect(validateVoiceZipBuffer(buf)).toEqual({ ok: true, entryCount: 1 });
  });

  it('rejects path traversal, absolute and drive-letter paths', () => {
    for (const name of ['../evil.mp3', 'nested/../../evil.mp3', '/evil.mp3', 'C:/evil.mp3']) {
      const result = validateVoiceZipBuffer(buildZip([{ name, data: Buffer.alloc(1) }]));
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toBeTruthy();
    }
  });

  it('rejects symlink entries', () => {
    const buf = buildZip([{ name: 'low.mp3', data: Buffer.from('/etc/passwd'), symlink: true }]);
    expect(validateVoiceZipBuffer(buf).ok).toBe(false);
  });

  it('rejects archives with more than 500 entries', () => {
    const specs = Array.from({ length: 501 }, (_, i) => ({
      name: `clip_${i}.mp3`, data: Buffer.alloc(1),
    }));
    const result = validateVoiceZipBuffer(buildZip(specs));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('500');
    const atLimit = validateVoiceZipBuffer(buildZip(specs.slice(0, 500)));
    expect(atLimit).toEqual({ ok: true, entryCount: 500 });
  });

  it('rejects oversized uncompressed total and empty buffer', () => {
    const buf = buildZip([{
      name: 'low.mp3', data: Buffer.alloc(1),
      declaredSize: 101 * 1024 * 1024,
    }]);
    expect(validateVoiceZipBuffer(buf).ok).toBe(false);
    expect(validateVoiceZipBuffer(Buffer.alloc(0)).ok).toBe(false);
    expect(validateVoiceZipBuffer(buildZip([])).ok).toBe(false);
  });
});

describe('importCustomAudioZip', () => {
  it('imports nested pack flattened by basename, ignores __MACOSX', async () => {
    const target = makeTempDir();
    const source = makeTempDir();
    const zipPath = path.join(source, 'pack.zip');
    writeFileSync(zipPath, buildZip([
      { name: 'voice-pack/low.mp3', data: Buffer.alloc(100) },
      { name: 'voice-pack/nested/shields.wav', data: Buffer.alloc(100) },
      { name: '__MACOSX/._low.mp3', data: Buffer.alloc(10) },
      { name: 'voice-pack/README.txt', data: Buffer.from('hi') },
    ]));
    const result = await importCustomAudioZip(target, zipPath, makeCatalogDir());
    expect(result.error).toBeNull();
    expect(result.imported).toBe(2);
    expect(existsSync(path.join(target, 'low.mp3'))).toBe(true);
    expect(existsSync(path.join(target, 'shields.wav'))).toBe(true);
    expect(result.skipped).toContainEqual(
      { name: 'README.txt', reason: 'unsupported_ext' });
  });

  it('traversal ZIP is rejected before extraction', async () => {
    const target = makeTempDir();
    const source = makeTempDir();
    const zipPath = path.join(source, 'evil.zip');
    writeFileSync(zipPath, buildZip([
      { name: '../low.mp3', data: Buffer.alloc(100) },
    ]));
    const result = await importCustomAudioZip(target, zipPath, makeCatalogDir());
    expect(result.imported).toBe(0);
    expect(result.error).toBeTruthy();
    expect(result.error).not.toContain(source);
    expect(existsSync(path.join(target, 'low.mp3'))).toBe(false);
  });
});

describe('VoicePackManager SSR', () => {
  it('renders without window.mfdApi and shows 68/24 summaries', () => {
    const html = renderToStaticMarkup(React.createElement(VoicePackManager));
    expect(html).toContain('預設語音包（68）');
    expect(html).toContain('選用語音包（24）');
    expect(html).toContain('重新掃描');
    expect(html).toContain('匯入音檔');
    expect(html).toContain('匯入 ZIP');
    expect(html).not.toContain('class="panel"');
  });

  it('VoiceSection renders the manager inside its panel', () => {
    const html = renderToStaticMarkup(React.createElement(VoiceSection, {
      settings: defaultSettings(),
      customAudioDir: 'custom-audio',
      update: () => undefined,
      voicePanel: { open: true, onToggle: () => undefined },
    }));
    expect(html).toContain('自訂語音資料夾');
    expect(html).toContain('voice-pack');
    expect(html.match(/class="panel"/g)).toHaveLength(1);
  });

  it('SettingsView still has exactly 7 .panel sections', () => {
    const state = {
      settings: defaultSettings(),
      snapshot: emptySnapshot(0),
      updater: {
        state: 'up-to-date', currentVersion: '0.0.0', latestVersion: null,
        notes: '', dependenciesChanged: false, message: '',
        lastCheckedAt: null, backupVersion: null,
      },
      connection: {
        grpcState: 'disabled', grpcMessage: '', gameLogState: 'disabled',
        gameLogPath: '', gameLogMessage: '', customAudioDir: '', userDataDir: '',
      },
      localization: { state: 'not-found', lang: null, mappedContracts: 0, message: '' },
      shipData: {
        patch: null, fetchedAt: '', sources: [], shipCount: 0, withDecelCount: 0,
        shipNames: [], latestPatch: null, updateState: 'idle', message: '',
      },
    } as unknown as AppState;
    const html = renderToStaticMarkup(
      React.createElement(SettingsView, { state, update: () => undefined }));
    expect(html.match(/class="panel"/g)).toHaveLength(7);
  });

  it('CSS: voice-pack rules before final 639px block, LF, no clip-path/URLs', () => {
    const css = readFileSync(
      path.join(repoRoot, 'src/renderer/styles/components.css'), 'utf8');
    const start = css.indexOf('.voice-pack {');
    expect(start).toBeGreaterThan(-1);
    expect(start).toBeLessThan(css.lastIndexOf('@media (max-width: 639px)'));
    const block = css.slice(start, css.lastIndexOf('@media (max-width: 639px)'));
    expect(block).not.toContain('clip-path');
    expect(block).not.toMatch(/https?:\/\//);
    expect(css).not.toContain('\r\n');
  });

  it('preload keeps only electron as runtime import', () => {
    const preload = readFileSync(
      path.join(repoRoot, 'src/preload/index.ts'), 'utf8');
    const runtimeImports = preload.split(/\r?\n/)
      .filter((line) => /^import\s/.test(line) && !line.startsWith('import type'));
    expect(runtimeImports).toEqual([
      "import { contextBridge, ipcRenderer } from 'electron';",
    ]);
    expect(preload).toContain('scanVoicePack');
    expect(preload).toContain('importVoiceFiles');
    expect(preload).toContain('importVoiceZip');
  });
});
