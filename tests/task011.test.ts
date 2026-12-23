import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  UPDATE_MANIFEST_URL, UPDATE_REPO_URL, isAllowedZipUrl, safeRelativePath,
} from '../src/shared/updater';
import { UpdaterService } from '../src/main/updater';
import {
  AppState, defaultSettings, emptySnapshot, mergeSettings,
} from '../src/shared/types';
import { SettingsView } from '../src/renderer/mfd/SettingsView';
import { UpdaterPopupContent } from '../src/renderer/mfd/settings/UpdaterDebugSection';

const readRepo = (rel: string): string => fs.readFileSync(
  new URL(`../${rel}`, import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');

// ---- 最小 stored zip builder（測試用，含正確 CRC32） ----
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function buildZip(files: { name: string; data: string }[]): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const data = Buffer.from(f.data, 'utf8');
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
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

describe('TASK-011 GitHub Releases URL 白名單', () => {
  it('主 repo Releases download / latest download 允許', () => {
    expect(isAllowedZipUrl(
      'https://github.com/cyrus227/wolf-mfd/releases/download/v0.2.0/wolf-mfd-v0.2.0.zip',
    )).toBe(true);
    expect(isAllowedZipUrl(
      'https://github.com/cyrus227/wolf-mfd/releases/latest/download/wolf-mfd-v0.2.0.zip',
    )).toBe(true);
    expect(UPDATE_REPO_URL).toBe('https://github.com/cyrus227/wolf-mfd');
    expect(UPDATE_MANIFEST_URL).toBe(
      'https://github.com/cyrus227/wolf-mfd/releases/latest/download/manifest.json',
    );
  });
  it('舊 release repo / raw / 外部站拒絕', () => {
    expect(isAllowedZipUrl(
      'https://raw.githubusercontent.com/cyrus227/wolf-mfd-releases/main/releases/wolf-mfd-v0.1.48.zip.b64',
    )).toBe(false);
    expect(isAllowedZipUrl(
      'https://github.com/cyrus227/wolf-mfd-releases/releases/download/v0.2.0/a.zip',
    )).toBe(false);
    expect(isAllowedZipUrl(
      'https://evil.example/wolf-mfd/releases/download/v0.2.0/a.zip',
    )).toBe(false);
  });
});

describe('TASK-011 safeRelativePath 官方 proto allowlist', () => {
  it('內建官方 SDK 目錄下 .proto 允許', () => {
    expect(safeRelativePath('resources/proto/cig-sc-5.0.0/sc/game/telemetry/v1/api.proto'))
      .toBe('resources/proto/cig-sc-5.0.0/sc/game/telemetry/v1/api.proto');
    expect(safeRelativePath('resources/proto/cig-sc-5.0.0/sc/game/telemetry/v1/types.proto'))
      .toBe('resources/proto/cig-sc-5.0.0/sc/game/telemetry/v1/types.proto');
  });
  it('其他位置 .proto 與穿越拒絕', () => {
    expect(safeRelativePath('resources/proto/other/api.proto')).toBeNull();
    expect(safeRelativePath('resources/proto/cig-sc-5.0.0/../../evil.proto')).toBeNull();
    expect(safeRelativePath('secret.proto')).toBeNull();
    expect(safeRelativePath('src/x.proto')).toBeNull();
    expect(safeRelativePath('resources/x.proto')).toBeNull();
    expect(safeRelativePath('resources/proto/cig-sc-5.0.0/node_modules/x.proto')).toBeNull();
  });
});

describe('TASK-011 autoUpdateWhenIdle 設定', () => {
  it('預設 true；明確 false 保留；非 boolean 回預設', () => {
    expect(defaultSettings().autoUpdateWhenIdle).toBe(true);
    expect(mergeSettings({ autoUpdateWhenIdle: false }).autoUpdateWhenIdle).toBe(false);
    expect(mergeSettings({ autoUpdateWhenIdle: true }).autoUpdateWhenIdle).toBe(true);
    expect(mergeSettings(
      { autoUpdateWhenIdle: 'yes' as never },
    ).autoUpdateWhenIdle).toBe(true);
    expect(mergeSettings(null).autoUpdateWhenIdle).toBe(true);
  });
});

describe('TASK-011 UpdaterService 閒置自動更新', () => {
  function setup(opts: {
    auto?: boolean;
    dependenciesChanged?: boolean;
    packaged?: boolean;
    isGameRunning?: () => Promise<boolean>;
  } = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-011-root-'));
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-011-data-'));
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'package.json'), '{"version":"0.1.49"}');
    fs.writeFileSync(path.join(root, 'src', 'keep.ts'), 'keep-v1');
    const zip = buildZip([
      { name: 'package.json', data: '{"version":"0.2.0"}' },
      { name: 'src/keep.ts', data: 'keep-v2' },
      {
        name: 'resources/proto/cig-sc-5.0.0/sc/game/telemetry/v1/api.proto',
        data: 'syntax = "proto3";',
      },
    ]);
    const manifest = {
      version: '0.2.0',
      zipUrl: 'https://github.com/cyrus227/wolf-mfd/releases/download/v0.2.0/wolf-mfd-v0.2.0.zip',
      encoding: 'raw',
      sha256: crypto.createHash('sha256').update(zip).digest('hex'),
      size: zip.length,
      deletions: [],
      dependenciesChanged: opts.dependenciesChanged ?? false,
      notes: 'test',
    };
    let zipFetches = 0;
    const fetchImpl = (async (url: string) => {
      if (String(url).endsWith('manifest.json')) {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      zipFetches += 1;
      return new Response(new Uint8Array(zip), { status: 200 });
    }) as typeof fetch;
    const svc = new UpdaterService({
      projectRoot: root, userDataDir: userData, currentVersion: '0.1.49',
      packaged: opts.packaged ?? false, onStatus: () => {}, quitApp: () => {},
      fetchImpl,
      isAutoUpdateEnabled: () => opts.auto ?? true,
      isGameRunning: opts.isGameRunning ?? (async () => false),
    });
    return { root, svc, zipFetches: () => zipFetches };
  }

  it('閒置 + 相依未變更：check 自動 install 至 restarting', async () => {
    const { root, svc, zipFetches } = setup();
    const st = await svc.check();
    expect(st.state, st.message).toBe('restarting');
    expect(zipFetches()).toBe(1);
    expect(fs.readFileSync(path.join(root, 'src', 'keep.ts'), 'utf8')).toBe('keep-v2');
    expect(fs.existsSync(path.join(
      root, 'resources', 'proto', 'cig-sc-5.0.0', 'sc', 'game',
      'telemetry', 'v1', 'api.proto',
    ))).toBe(true);
  }, 15_000);

  it('遊戲執行中：停在 available 且不下載 zip', async () => {
    const { svc, zipFetches } = setup({ isGameRunning: async () => true });
    const st = await svc.check();
    expect(st.state).toBe('available');
    expect(st.message).toContain('遊戲執行中');
    expect(zipFetches()).toBe(0);
  });

  it('isGameRunning 失敗：fail-safe 停在 available 且不下載 zip', async () => {
    const { svc, zipFetches } = setup({
      isGameRunning: async () => { throw new Error('tasklist failed'); },
    });
    const st = await svc.check();
    expect(st.state).toBe('available');
    expect(zipFetches()).toBe(0);
  });

  it('相依有變更：停在 available 且不下載 zip', async () => {
    const { svc, zipFetches } = setup({ dependenciesChanged: true });
    const st = await svc.check();
    expect(st.state).toBe('available');
    expect(zipFetches()).toBe(0);
  });

  it('autoUpdateWhenIdle 關閉：停在 available 且不下載 zip', async () => {
    const { svc, zipFetches } = setup({ auto: false });
    const st = await svc.check();
    expect(st.state).toBe('available');
    expect(zipFetches()).toBe(0);
  });

  it('打包版（無 autoUpdater）：check 停在 available，install 指引 GitHub Releases 安裝檔', async () => {
    const { svc, zipFetches } = setup({ packaged: true });
    const checked = await svc.check();
    expect(checked.state).toBe('available');
    const st = await svc.install(false);
    expect(st.state).toBe('error');
    expect(st.message).toContain('GitHub Releases');
    expect(st.message).toContain('安裝檔');
    expect(zipFetches()).toBe(0);
  });
});

function makeState(): AppState {
  return {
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
}

describe('TASK-011 Settings / Updater UI', () => {
  it('SettingsView 免責聲明 footer 渲染且仍為 6 個 .panel', () => {
    const html = renderToStaticMarkup(
      React.createElement(SettingsView, { state: makeState(), update: () => undefined }),
    );
    expect(html).toContain('settings-disclaimer');
    expect(html).toContain('關於與免責聲明');
    expect(html).toContain('MIT License');
    expect(html).toContain('sc-5.0.0');
    expect(html).toContain('Cloud Imperium Rights LLC');
    expect(html).toContain('AS IS');
    expect(html.match(/class="panel"/g)).toHaveLength(7);
  });

  it('UpdaterPopupContent 渲染 autoUpdateWhenIdle checkbox', () => {
    const updater = makeState().updater;
    const html = renderToStaticMarkup(React.createElement(UpdaterPopupContent, {
      updater, autoUpdateWhenIdle: true, onToggleAutoUpdateWhenIdle: () => undefined,
    }));
    expect(html).toContain('遊戲未執行時自動更新');
    expect(html).toContain('checked=""');
    // 舊呼叫端不傳新 props 亦可渲染（預設開）
    const legacy = renderToStaticMarkup(
      React.createElement(UpdaterPopupContent, { updater }),
    );
    expect(legacy).toContain('遊戲未執行時自動更新');
  });
});

describe('TASK-011 License 與公開文件', () => {
  it('根 LICENSE 為 MIT 且無個人資料', () => {
    const license = readRepo('LICENSE');
    expect(license).toContain('MIT License');
    expect(license).toContain('Copyright (c) 2026 Wolf MFD Contributors');
    expect(license).not.toMatch(/[A-Za-z]:\\Users\\|\/home\/|@gmail|token/i);
  });

  it('官方 SDK LICENSE / NOTICE 保留', () => {
    expect(readRepo('resources/proto/cig-sc-5.0.0/LICENSE').length).toBeGreaterThan(0);
    expect(readRepo('resources/proto/cig-sc-5.0.0/NOTICE.md').length).toBeGreaterThan(0);
  });

  it('README 雙語免責聲明且無舊引用', () => {
    const readme = readRepo('README.md');
    expect(readme).toContain('Disclaimer / 免責聲明');
    expect(readme).toContain('Unofficial Fan Project');
    expect(readme).toContain('非官方粉絲專案');
    expect(readme).toContain('Cloud Imperium Rights LLC');
    expect(readme).toContain('cig-oss/starcitizen-sdk');
    expect(readme).toContain('AS IS');
    expect(readme).toContain('100% local');
    expect(readme).toContain('autoUpdateWhenIdle');
    expect(readme).toContain('Wolf.MFD.Setup.<版本>.exe');
    expect(readme).not.toContain('wolf-mfd-releases');
    expect(readme).not.toContain('ElevenLabs');
    expect(readme).not.toContain('sc_make_proto');
  });

  it('AGENTS.md Muse segment 無舊引用（Antigravity segment 不動）', () => {
    const agents = readRepo('AGENTS.md');
    const museSegment = agents.split('<!-- AGENT:ANTIGRAVITY:START -->')[0];
    expect(museSegment).not.toContain('wolf-mfd-releases');
    expect(museSegment).not.toContain('ElevenLabs');
    expect(museSegment).not.toContain('scripts/fetch-icon.mjs');
    expect(agents).toContain('<!-- AGENT:ANTIGRAVITY:START -->');
  });

  it('package.json license MIT 且 build.files 含 LICENSE', () => {
    const pkg = JSON.parse(readRepo('package.json')) as {
      license?: string; private?: boolean;
      build?: { files?: string[] };
    };
    expect(pkg.license).toBe('MIT');
    expect(pkg.private).toBe(true);
    expect(pkg.build?.files).toContain('LICENSE');
  });
});
