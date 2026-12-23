import { EventEmitter } from 'node:events';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseUpdateManifest } from '../src/shared/updater';
import {
  EXE_FETCH_TIMEOUT_MS, MAX_EXE_BYTES, RESTART_LOG_NAME,
  UpdaterService, buildPortableSwapHelperScript,
} from '../src/main/updater';

// TASK-014 portable-exe-auto-updater: manifest exe* fields, packaged
// check/install/rollback flows, detached swap helper.

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) {
    fs.rmSync(dirs.pop()!, { recursive: true, force: true });
  }
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sha256 = (buf: Buffer) => crypto.createHash('sha256').update(buf).digest('hex');

const EXE_URL =
  'https://github.com/cyrus227/wolf-mfd/releases/download/v0.3.0/Wolf.MFD.0.3.0.exe';
const EXE_BYTES = Buffer.from('MZ-fake-portable-exe-bytes-v0.3.0');

function baseManifest(extra: Record<string, unknown> = {}) {
  return {
    version: '0.3.0',
    zipUrl: 'https://github.com/cyrus227/wolf-mfd/releases/download/v0.3.0/wolf-mfd-v0.3.0.zip',
    encoding: 'raw',
    sha256: 'a'.repeat(64),
    size: 123,
    deletions: [],
    dependenciesChanged: false,
    notes: 'test',
    ...extra,
  };
}
function exeManifest(extra: Record<string, unknown> = {}) {
  return baseManifest({
    exeUrl: EXE_URL,
    exeSha256: sha256(EXE_BYTES),
    exeSize: EXE_BYTES.length,
    ...extra,
  });
}

describe('TASK-014 parseUpdateManifest exe* fields', () => {
  it('backward compat: no exe* fields -> valid, no exe* keys', () => {
    const m = parseUpdateManifest(baseManifest());
    expect(m).not.toBeNull();
    expect(m!.version).toBe('0.3.0');
    expect('exeUrl' in m!).toBe(false);
    expect('exeSha256' in m!).toBe(false);
    expect('exeSize' in m!).toBe(false);
  });

  it('valid exeUrl + exeSha256 + exeSize accepted', () => {
    const m = parseUpdateManifest(exeManifest());
    expect(m).not.toBeNull();
    expect(m!.exeUrl).toBe(EXE_URL);
    expect(m!.exeSha256).toBe(sha256(EXE_BYTES));
    expect(m!.exeSize).toBe(EXE_BYTES.length);
  });

  it('exeSize absent/null -> exeSize null, still valid', () => {
    const noSize = exeManifest();
    delete (noSize as Record<string, unknown>).exeSize;
    expect(parseUpdateManifest(noSize)?.exeSize).toBeNull();
    expect(parseUpdateManifest(exeManifest({ exeSize: null }))?.exeSize)
      .toBeNull();
  });

  it('rejects non-whitelisted exeUrl', () => {
    expect(parseUpdateManifest(exeManifest({
      exeUrl: 'https://evil.example/Wolf.MFD.0.3.0.exe',
    }))).toBeNull();
    expect(parseUpdateManifest(exeManifest({
      exeUrl: 'https://github.com/cyrus227/wolf-mfd-releases/releases/download/v0.3.0/Wolf.MFD.0.3.0.exe',
    }))).toBeNull();
  });

  it('rejects non-.exe exeUrl', () => {
    expect(parseUpdateManifest(exeManifest({
      exeUrl: 'https://github.com/cyrus227/wolf-mfd/releases/download/v0.3.0/wolf.zip',
    }))).toBeNull();
    expect(parseUpdateManifest(exeManifest({
      exeUrl: `${EXE_URL}?download=1`,
    }))).toBeNull();
  });

  it('rejects invalid exeSha256 (short / uppercase / non-hex)', () => {
    expect(parseUpdateManifest(exeManifest({ exeSha256: 'abc' }))).toBeNull();
    expect(parseUpdateManifest(exeManifest({
      exeSha256: sha256(EXE_BYTES).toUpperCase(),
    }))).toBeNull();
    expect(parseUpdateManifest(exeManifest({
      exeSha256: 'g'.repeat(64),
    }))).toBeNull();
  });

  it('rejects non-positive / non-integer exeSize', () => {
    expect(parseUpdateManifest(exeManifest({ exeSize: 0 }))).toBeNull();
    expect(parseUpdateManifest(exeManifest({ exeSize: -5 }))).toBeNull();
    expect(parseUpdateManifest(exeManifest({ exeSize: 1.5 }))).toBeNull();
    expect(parseUpdateManifest(exeManifest({ exeSize: '123' }))).toBeNull();
  });

  it('rejects exeSha256 / exeSize without exeUrl, exeUrl without sha', () => {
    const noUrl = exeManifest();
    delete (noUrl as Record<string, unknown>).exeUrl;
    expect(parseUpdateManifest(noUrl)).toBeNull();
    const noSha = exeManifest();
    delete (noSha as Record<string, unknown>).exeSha256;
    expect(parseUpdateManifest(noSha)).toBeNull();
    expect(parseUpdateManifest(baseManifest({ exeSize: 10 }))).toBeNull();
    expect(parseUpdateManifest(exeManifest({ exeUrl: '' }))).toBeNull();
  });
});

describe('TASK-014 packaged portable UpdaterService', () => {
  function setup(opts: {
    manifest?: Record<string, unknown>;
    exeBytes?: Buffer;
    auto?: boolean;
    gameRunning?: boolean;
    gameThrows?: boolean;
    portableExePath?: string | null;
    targetExists?: boolean;
    platform?: string;
  } = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-014-root-'));
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-014-data-'));
    dirs.push(root, userData);
    const targetExe = path.join(root, 'Wolf MFD.exe');
    if (opts.targetExists !== false) {
      fs.writeFileSync(targetExe, 'MZ-old-portable');
    }
    const manifest = opts.manifest ?? exeManifest();
    let exeFetches = 0;
    let zipFetches = 0;
    const fetchImpl = (async (url: string) => {
      const u = String(url);
      if (u.endsWith('manifest.json')) {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      if (u.endsWith('.exe')) {
        exeFetches += 1;
        return new Response(
          new Uint8Array(opts.exeBytes ?? EXE_BYTES), { status: 200 },
        );
      }
      zipFetches += 1;
      return new Response(new Uint8Array([1]), { status: 200 });
    }) as typeof fetch;
    const child = new EventEmitter() as EventEmitter & {
      pid: number; unref: () => void;
    };
    child.pid = 888;
    child.unref = () => {};
    const calls: { cmd: string; args: string[]; opts: Record<string, unknown> }[] = [];
    let quit = false;
    const svc = new UpdaterService({
      projectRoot: root, userDataDir: userData, currentVersion: '0.2.0',
      packaged: true, onStatus: () => {}, quitApp: () => { quit = true; },
      fetchImpl,
      platform: opts.platform ?? 'win32',
      pid: 4242,
      portableExePath: opts.portableExePath === null
        ? undefined : (opts.portableExePath ?? targetExe),
      isAutoUpdateEnabled: () => opts.auto ?? true,
      isGameRunning: async () => {
        if (opts.gameThrows) throw new Error('tasklist failed');
        return opts.gameRunning ?? false;
      },
      spawnImpl: ((cmd: string, args: string[], o: Record<string, unknown>) => {
        calls.push({ cmd, args, opts: o });
        return child;
      }) as never,
    });
    const stagedExe = path.join(
      userData, 'update-staging', 'Wolf.MFD.0.3.0.exe',
    );
    return {
      root, userData, targetExe, svc, child, calls, stagedExe,
      exeFetches: () => exeFetches, zipFetches: () => zipFetches,
      quit: () => quit,
    };
  }

  it('constants: 300 MB cap, 3 min timeout', () => {
    expect(MAX_EXE_BYTES).toBe(300 * 1024 * 1024);
    expect(EXE_FETCH_TIMEOUT_MS).toBe(180_000);
  });

  it('idle auto-update (deps changed too): download, verify, stage, spawn helper, quit after spawn', async () => {
    const s = setup({ manifest: exeManifest({ dependenciesChanged: true }) });
    const st = await s.svc.check();
    expect(st.state, st.message).toBe('restarting');
    expect(s.exeFetches()).toBe(1);
    expect(s.zipFetches()).toBe(0);
    expect(fs.readFileSync(s.stagedExe)).toEqual(EXE_BYTES);
    // Target not yet swapped (helper does it after exit).
    expect(fs.readFileSync(s.targetExe, 'utf8')).toBe('MZ-old-portable');
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].cmd).toBe('powershell.exe');
    expect(s.calls[0].opts.detached).toBe(true);
    expect(s.calls[0].opts.windowsHide).toBe(true);
    const env = s.calls[0].opts.env as Record<string, string>;
    expect(env.WOLF_SWAP_TARGET_EXE).toBe(s.targetExe);
    expect(env.WOLF_SWAP_NEW_EXE).toBe(s.stagedExe);
    expect(env.WOLF_SWAP_LOG).toBe(path.join(s.userData, RESTART_LOG_NAME));
    expect('PSModulePath' in env).toBe(false);
    expect(s.quit()).toBe(false); // spawn not confirmed yet
    s.child.emit('spawn');
    await sleep(450);
    expect(s.quit()).toBe(true);
  });

  it('manual install with auto-update off still updates', async () => {
    const s = setup({ auto: false });
    const checked = await s.svc.check();
    expect(checked.state).toBe('available');
    expect(s.exeFetches()).toBe(0);
    const st = await s.svc.install(false);
    expect(st.state, st.message).toBe('restarting');
    expect(s.exeFetches()).toBe(1);
    expect(fs.existsSync(s.stagedExe)).toBe(true);
  });

  it('game running: check stays available, zero exe fetches', async () => {
    const s = setup({ gameRunning: true });
    const st = await s.svc.check();
    expect(st.state).toBe('available');
    expect(st.message).toContain('遊戲執行中');
    expect(s.exeFetches()).toBe(0);
    expect(s.calls).toHaveLength(0);
  });

  it('isGameRunning throws: fail-safe available, zero exe fetches', async () => {
    const s = setup({ gameThrows: true });
    const st = await s.svc.check();
    expect(st.state).toBe('available');
    expect(s.exeFetches()).toBe(0);
  });

  it('SHA-256 mismatch: install error, no staged exe, no helper, no quit', async () => {
    const s = setup({
      auto: false,
      exeBytes: Buffer.from('MZ-tampered-bytes-different-length'),
      manifest: exeManifest({ exeSize: null }),
    });
    await s.svc.check();
    const st = await s.svc.install(false);
    expect(st.state).toBe('error');
    expect(st.message).toContain('SHA-256');
    expect(fs.existsSync(s.stagedExe)).toBe(false);
    expect(fs.readFileSync(s.targetExe, 'utf8')).toBe('MZ-old-portable');
    expect(s.calls).toHaveLength(0);
    expect(s.quit()).toBe(false);
  });

  it('exeSize mismatch: install error, no staged exe', async () => {
    const s = setup({
      auto: false,
      manifest: exeManifest({ exeSize: EXE_BYTES.length + 1 }),
    });
    await s.svc.check();
    const st = await s.svc.install(false);
    expect(st.state).toBe('error');
    expect(st.message).toContain('大小不符');
    expect(fs.existsSync(s.stagedExe)).toBe(false);
    expect(s.calls).toHaveLength(0);
  });

  it('missing targetExe: error, helper not spawned, app stays open', async () => {
    const s = setup({ auto: false, targetExists: false });
    await s.svc.check();
    const st = await s.svc.install(false);
    expect(st.state).toBe('error');
    expect(st.message).toContain(RESTART_LOG_NAME);
    expect(s.calls).toHaveLength(0);
    await sleep(450);
    expect(s.quit()).toBe(false);
  });

  it('helper spawn error: app stays open, status error naming log', async () => {
    const s = setup({ auto: false });
    await s.svc.check();
    const st = await s.svc.install(false);
    expect(st.state).toBe('restarting');
    s.child.emit('error', new Error(`spawn powershell.exe ENOENT at ${s.root}`));
    await sleep(450);
    expect(s.quit()).toBe(false);
    expect(s.svc.currentStatus.state).toBe('error');
    expect(s.svc.currentStatus.message).toContain(RESTART_LOG_NAME);
    expect(s.svc.currentStatus.message).not.toContain(s.root);
  });

  it('missing portableExePath: fallback message, no exe fetch', async () => {
    const s = setup({ portableExePath: null });
    const checked = await s.svc.check();
    expect(checked.state).toBe('available');
    const st = await s.svc.install(false);
    expect(st.state).toBe('error');
    expect(st.message).toBe('打包版請至 GitHub Releases 下載新版 portable .exe');
    expect(s.exeFetches()).toBe(0);
  });

  it('missing exeUrl in manifest: fallback message, no exe fetch', async () => {
    const s = setup({ manifest: baseManifest() });
    const checked = await s.svc.check();
    expect(checked.state).toBe('available');
    const st = await s.svc.install(false);
    expect(st.state).toBe('error');
    expect(st.message).toBe('打包版請至 GitHub Releases 下載新版 portable .exe');
    expect(s.exeFetches()).toBe(0);
    expect(s.zipFetches()).toBe(0);
  });

  it('non-win32 packaged: fallback message', async () => {
    const s = setup({ platform: 'linux' });
    await s.svc.check();
    const st = await s.svc.install(false);
    expect(st.state).toBe('error');
    expect(st.message).toBe('打包版請至 GitHub Releases 下載新版 portable .exe');
    expect(s.exeFetches()).toBe(0);
  });

  it('rollback packaged: error cleanly, files untouched', async () => {
    const s = setup();
    const st = await s.svc.rollback();
    expect(st.state).toBe('error');
    expect(st.message).toContain('portable .exe');
    expect(st.message).toContain('GitHub Releases');
    expect(fs.readFileSync(s.targetExe, 'utf8')).toBe('MZ-old-portable');
    expect(s.calls).toHaveLength(0);
    expect(s.quit()).toBe(false);
  });
});

describe('TASK-014 buildPortableSwapHelperScript', () => {
  const script = buildPortableSwapHelperScript({ pid: 4242 });

  it('waits process tree with CreationDate guard, excludes helper', () => {
    expect(script).toContain('Get-CimInstance Win32_Process');
    expect(script).toContain('CreationDate');
    expect(script).toContain('[string]$p.CreationDate -ne $created');
    expect(script).toContain('$watch.Remove($PID)');
    expect(script).toContain('$rootPid = 4242');
    expect(script).toContain('$name -eq $targetLeaf');
  });

  it('paths only via env vars, Protect-Text redaction, no user paths', () => {
    expect(script).toContain('$targetExe = $env:WOLF_SWAP_TARGET_EXE');
    expect(script).toContain('$newExe = $env:WOLF_SWAP_NEW_EXE');
    expect(script).toContain('$log = $env:WOLF_SWAP_LOG');
    expect(script).toContain('Protect-Text');
    expect(script).not.toMatch(/[A-Za-z]:\\Users\\(?!<user>)/);
    expect(script).not.toContain(os.homedir());
  });

  it('.old backup/restore, retry loop, relaunch with immediate-exit check', () => {
    expect(script).toContain("$oldExe = $targetExe + '.old'");
    expect(script).toContain('Move-Item -LiteralPath $targetExe -Destination $oldExe');
    expect(script).toContain('Move-Item -LiteralPath $newExe -Destination $targetExe');
    expect(script).toContain('Move-Item -LiteralPath $oldExe -Destination $targetExe');
    expect(script).toContain('$attempt -le 10');
    expect(script).toContain('Start-Sleep -Milliseconds 500');
    expect(script).toContain(
      'Start-Process -FilePath $targetExe -WorkingDirectory $targetDir -PassThru',
    );
    expect(script).toContain('Start-Sleep -Milliseconds 1500');
    expect(script).toContain('$proc.HasExited');
  });

  it('exit codes 2/3/4/5', () => {
    expect(script).toContain('exit 2');
    expect(script).toContain('exit 3');
    expect(script).toContain('exit 4');
    expect(script).toContain('exit 5');
  });

  it('waitTimeoutSec clamped [5,180], invalid pid rejected', () => {
    expect(buildPortableSwapHelperScript({ pid: 1, waitTimeoutSec: 1 }))
      .toContain('AddSeconds(5)');
    expect(buildPortableSwapHelperScript({ pid: 1, waitTimeoutSec: 999 }))
      .toContain('AddSeconds(180)');
    expect(buildPortableSwapHelperScript({ pid: 1, waitTimeoutSec: 30 }))
      .toContain('AddSeconds(30)');
    expect(() => buildPortableSwapHelperScript({ pid: 0 })).toThrow();
    expect(() => buildPortableSwapHelperScript({ pid: 1.5 })).toThrow();
    expect(() => buildPortableSwapHelperScript({
      pid: 1, waitTimeoutSec: Number.NaN,
    })).toThrow();
  });
});
