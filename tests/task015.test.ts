import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseUpdateManifest } from '../src/shared/updater';
import {
  ElectronAutoUpdaterLike, UpdaterService,
} from '../src/main/updater';

// TASK-015 nsis-electron-updater: packaged check/install/rollback via
// injected electron-updater, idle guard preserved, portable swap removed.

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) {
    fs.rmSync(dirs.pop()!, { recursive: true, force: true });
  }
});

const readRepo = (rel: string): string => fs.readFileSync(
  new URL(`../${rel}`, import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');

type Listener = (...args: unknown[]) => void;

class MockAutoUpdater implements ElectronAutoUpdaterLike {
  autoDownload = true;
  autoInstallOnAppQuit = true;
  listeners = new Map<string, Set<Listener>>();
  checkCalls = 0;
  downloadCalls = 0;
  quitCalls: [boolean | undefined, boolean | undefined][] = [];
  remoteVersion: string | null = '0.3.0';
  releaseNotes: unknown = '新版說明';
  downloadError: Error | null = null;
  checkError: Error | null = null;
  progressPercents: number[] = [42.4, 42.49, 100];

  on(event: string, listener: Listener): unknown {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(listener);
    return this;
  }
  off(event: string, listener: Listener): unknown {
    this.listeners.get(event)?.delete(listener);
    return this;
  }
  emit(event: string, ...args: unknown[]): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) {
      listener(...args);
    }
  }
  listenerCount(event: string): number {
    return this.listeners.get(event)?.size ?? 0;
  }
  async checkForUpdates() {
    this.checkCalls += 1;
    if (this.checkError) throw this.checkError;
    if (this.remoteVersion === null) return null;
    return {
      updateInfo: {
        version: this.remoteVersion, releaseNotes: this.releaseNotes,
      },
    };
  }
  async downloadUpdate(): Promise<unknown> {
    this.downloadCalls += 1;
    for (const percent of this.progressPercents) {
      this.emit('download-progress', { percent });
    }
    if (this.downloadError) throw this.downloadError;
    return [];
  }
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void {
    this.quitCalls.push([isSilent, isForceRunAfter]);
  }
}

function setup(opts: {
  auto?: boolean;
  gameRunning?: boolean;
  gameThrows?: boolean;
  withAutoUpdater?: boolean;
  manifestVersion?: string;
} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-015-root-'));
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-015-data-'));
  dirs.push(root, userData);
  const mock = new MockAutoUpdater();
  const statuses: { state: string; message: string }[] = [];
  let manifestFetches = 0;
  let zipFetches = 0;
  const manifest = {
    version: opts.manifestVersion ?? '0.3.0',
    zipUrl: 'https://github.com/cyrus227/wolf-mfd/releases/download/v0.3.0/wolf-mfd-v0.3.0.zip',
    encoding: 'raw',
    sha256: 'a'.repeat(64),
    size: 123,
    deletions: [],
    dependenciesChanged: false,
    notes: 'manifest notes',
  };
  const fetchImpl = (async (url: string) => {
    if (String(url).endsWith('manifest.json')) {
      manifestFetches += 1;
      return new Response(JSON.stringify(manifest), { status: 200 });
    }
    zipFetches += 1;
    return new Response(new Uint8Array([1]), { status: 200 });
  }) as typeof fetch;
  const svc = new UpdaterService({
    projectRoot: root, userDataDir: userData, currentVersion: '0.2.2',
    packaged: true,
    onStatus: (s) => statuses.push({ state: s.state, message: s.message }),
    quitApp: () => {},
    fetchImpl,
    autoUpdater: opts.withAutoUpdater === false ? undefined : mock,
    isAutoUpdateEnabled: () => opts.auto ?? true,
    isGameRunning: async () => {
      if (opts.gameThrows) throw new Error('tasklist failed');
      return opts.gameRunning ?? false;
    },
  });
  return {
    root, userData, mock, svc, statuses,
    manifestFetches: () => manifestFetches,
    zipFetches: () => zipFetches,
  };
}

describe('TASK-015 packaged electron-updater flow', () => {
  it('constructor enforces autoDownload/autoInstallOnAppQuit false', () => {
    const { mock } = setup();
    expect(mock.autoDownload).toBe(false);
    expect(mock.autoInstallOnAppQuit).toBe(false);
  });

  it('idle: check downloads with progress, restarting, quitAndInstall(true,true) once, listener cleaned', async () => {
    const s = setup();
    const st = await s.svc.check();
    expect(st.state, st.message).toBe('restarting');
    expect(st.latestVersion).toBe('0.3.0');
    expect(st.notes).toBe('新版說明');
    expect(st.dependenciesChanged).toBe(false);
    expect(s.mock.checkCalls).toBe(1);
    expect(s.mock.downloadCalls).toBe(1);
    expect(s.mock.quitCalls).toEqual([[true, true]]);
    expect(s.mock.listenerCount('download-progress')).toBe(0);
    // Progress percent clamped/rounded, deduped on integer change.
    const progress = s.statuses.filter((x) => x.message.includes('%'));
    expect(progress.map((x) => x.message)).toEqual([
      '下載新版安裝檔 v0.3.0 中（42%）…',
      '下載新版安裝檔 v0.3.0 中（100%）…',
    ]);
    expect(s.manifestFetches()).toBe(0);
    expect(s.zipFetches()).toBe(0);
  });

  it('game running: available with 遊戲執行中, no download/install', async () => {
    const s = setup({ gameRunning: true });
    const st = await s.svc.check();
    expect(st.state).toBe('available');
    expect(st.message).toContain('遊戲執行中');
    expect(s.mock.downloadCalls).toBe(0);
    expect(s.mock.quitCalls).toHaveLength(0);
  });

  it('isGameRunning throws: fail-safe available, no download', async () => {
    const s = setup({ gameThrows: true });
    const st = await s.svc.check();
    expect(st.state).toBe('available');
    expect(s.mock.downloadCalls).toBe(0);
    expect(s.mock.quitCalls).toHaveLength(0);
  });

  it('autoUpdateWhenIdle false: available; manual install downloads and installs', async () => {
    const s = setup({ auto: false });
    const checked = await s.svc.check();
    expect(checked.state).toBe('available');
    expect(s.mock.downloadCalls).toBe(0);
    const st = await s.svc.install(false);
    expect(st.state, st.message).toBe('restarting');
    expect(s.mock.downloadCalls).toBe(1);
    expect(s.mock.quitCalls).toEqual([[true, true]]);
    expect(s.mock.listenerCount('download-progress')).toBe(0);
  });

  it('manual install without prior check: checks first, then installs', async () => {
    const s = setup({ auto: false });
    const st = await s.svc.install(false);
    expect(st.state, st.message).toBe('restarting');
    expect(s.mock.checkCalls).toBe(1);
    expect(s.mock.downloadCalls).toBe(1);
    expect(s.mock.quitCalls).toEqual([[true, true]]);
  });

  it('up-to-date: no download', async () => {
    const s = setup();
    s.mock.remoteVersion = '0.2.2';
    const st = await s.svc.check();
    expect(st.state).toBe('up-to-date');
    expect(s.mock.downloadCalls).toBe(0);
    expect(s.mock.quitCalls).toHaveLength(0);
  });

  it('releaseNotes array of {note} joined; null result up-to-date', async () => {
    const s = setup({ auto: false });
    s.mock.releaseNotes = [{ note: '第一項' }, { note: '第二項' }, {}];
    const st = await s.svc.check();
    expect(st.notes).toBe('第一項\n第二項');
    const s2 = setup();
    s2.mock.remoteVersion = null;
    const st2 = await s2.svc.check();
    expect(st2.state).toBe('up-to-date');
    expect(s2.mock.downloadCalls).toBe(0);
  });

  it('downloadUpdate throws: install error, no quitAndInstall, listener cleaned', async () => {
    const s = setup({ auto: false });
    s.mock.downloadError = new Error('network down');
    await s.svc.check();
    const st = await s.svc.install(false);
    expect(st.state).toBe('error');
    expect(st.message).toContain('network down');
    expect(s.mock.quitCalls).toHaveLength(0);
    expect(s.mock.listenerCount('download-progress')).toBe(0);
  });

  it('checkForUpdates throws: check error, no download', async () => {
    const s = setup();
    s.mock.checkError = new Error('latest.yml 404');
    const st = await s.svc.check();
    expect(st.state).toBe('error');
    expect(st.message).toContain('檢查更新失敗');
    expect(s.mock.downloadCalls).toBe(0);
  });

  it('packaged without autoUpdater: manifest fallback available, install guides to Releases', async () => {
    const s = setup({ withAutoUpdater: false });
    const checked = await s.svc.check();
    expect(checked.state).toBe('available');
    expect(checked.latestVersion).toBe('0.3.0');
    expect(s.manifestFetches()).toBe(1);
    expect(s.zipFetches()).toBe(0);
    const st = await s.svc.install(false);
    expect(st.state).toBe('error');
    expect(st.message).toBe('打包版無法自動更新，請至 GitHub Releases 下載新版安裝檔');
    expect(s.zipFetches()).toBe(0);
  });

  it('packaged rollback: error cleanly, no files touched', async () => {
    const s = setup();
    const st = await s.svc.rollback();
    expect(st.state).toBe('error');
    expect(st.message).toBe(
      '安裝版不支援程式內回復上一版，請至 GitHub Releases 下載舊版安裝檔',
    );
    expect(fs.readdirSync(s.userData)).toEqual([]);
    expect(s.mock.downloadCalls).toBe(0);
    expect(s.mock.quitCalls).toHaveLength(0);
  });

  it('strips GitHub Releases HTML tags from releaseNotes into plain text', async () => {
    const s = setup({ auto: false });
    s.mock.remoteVersion = '0.2.3';
    s.mock.releaseNotes = '<p><strong>Full Changelog</strong>: <a class="commit-link" href="https://github.com/cyrus227/wolf-mfd/compare/v0.2.2...v0.2.3"><tt>v0.2.2...v0.2.3</tt></a></p>';
    const st = await s.svc.check();
    expect(st.notes).toBe('Full Changelog: v0.2.2...v0.2.3');
    expect(st.notes).not.toContain('<p>');
    expect(st.notes).not.toContain('<strong>');
  });
});

describe('TASK-015 portable swap removal / regression', () => {
  it('main/updater.ts: no portable swap code, no top-level electron-updater import', () => {
    const src = readRepo('src/main/updater.ts');
    expect(src).not.toContain('buildPortableSwapHelperScript');
    expect(src).not.toContain('WOLF_SWAP_TARGET_EXE');
    expect(src).not.toContain('installPortable');
    expect(src).not.toContain('canPortableSelfUpdate');
    expect(src).not.toContain('schedulePortableSwapRestart');
    expect(src).not.toContain('MAX_EXE_BYTES');
    expect(src).not.toMatch(/^import[^;]*from 'electron-updater'/m);
    expect(src).toContain('ElectronAutoUpdaterLike');
    // Source updater untouched.
    expect(src).toContain('buildRestartHelperScript');
  });

  it('main/index.ts: no PORTABLE_EXECUTABLE_FILE, autoUpdater only when packaged', () => {
    const src = readRepo('src/main/index.ts');
    expect(src).not.toContain('PORTABLE_EXECUTABLE_FILE');
    expect(src).toContain('if (!app.isPackaged) return undefined');
    expect(src).toContain("require('electron-updater')");
    expect(src).toContain('autoUpdater,');
  });

  it('shared parseUpdateManifest: standard manifest clean, unknown fields ignored', () => {
    const m = parseUpdateManifest({
      version: '0.3.0',
      zipUrl: 'https://github.com/cyrus227/wolf-mfd/releases/download/v0.3.0/wolf-mfd-v0.3.0.zip',
      encoding: 'raw',
      sha256: 'b'.repeat(64),
      size: 456,
      deletions: [],
      dependenciesChanged: true,
      notes: 'notes',
      exeUrl: 'https://evil.example/x.exe',
      somethingElse: { nested: true },
    });
    expect(m).not.toBeNull();
    expect(m!.version).toBe('0.3.0');
    expect(m!.dependenciesChanged).toBe(true);
    expect('exeUrl' in m!).toBe(false);
    expect(Object.keys(m!).sort()).toEqual([
      'deletions', 'dependenciesChanged', 'encoding', 'notes',
      'sha256', 'size', 'version', 'zipUrl',
    ]);
  });
});
