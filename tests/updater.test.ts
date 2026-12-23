import { describe, expect, it } from 'vitest';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  compareVersions, isNewerVersion, listZipEntries, parseUpdateManifest,
  planDeletions, safeRelativePath, validateZipEntries,
} from '../src/shared/updater';
import { EventEmitter } from 'node:events';
import {
  RESTART_LOG_NAME, RESTART_WAIT_TIMEOUT_SEC, UpdaterService,
  buildRestartHelperScript, redactRestartLogText,
} from '../src/main/updater';

const SHA = 'a'.repeat(64);
const goodManifest = {
  version: '0.1.48',
  zipUrl: 'https://github.com/cyrus227/wolf-mfd/releases/download/v0.1.48/wolf-mfd-v0.1.48.zip.b64',
  encoding: 'base64', sha256: SHA, size: 123,
  deletions: ['src/old.ts'], dependenciesChanged: false, notes: 'test',
};

describe('updater manifest 解析', () => {
  it('接受合規 manifest', () => {
    const m = parseUpdateManifest(goodManifest);
    expect(m?.version).toBe('0.1.48');
    expect(m?.encoding).toBe('base64');
    expect(m?.deletions).toEqual(['src/old.ts']);
  });
  it('拒絕非白名單 zip URL / 壞 SHA / 壞版號 / 穿越 deletions', () => {
    expect(parseUpdateManifest({ ...goodManifest, zipUrl: 'https://evil.example/x.zip' })).toBeNull();
    expect(parseUpdateManifest({ ...goodManifest, sha256: 'xyz' })).toBeNull();
    expect(parseUpdateManifest({ ...goodManifest, version: 'v1' })).toBeNull();
    expect(parseUpdateManifest({ ...goodManifest, deletions: ['../secret'] })).toBeNull();
    expect(parseUpdateManifest({ ...goodManifest, deletions: ['node_modules/x'] })).toBeNull();
    expect(parseUpdateManifest(null)).toBeNull();
  });
  it('encoding 缺省為 raw', () => {
    const { encoding, ...rest } = goodManifest;
    void encoding;
    expect(parseUpdateManifest(rest)?.encoding).toBe('raw');
  });
});

describe('版本比較', () => {
  it('semver 三段比較', () => {
    expect(compareVersions('0.1.47', '0.1.46')).toBe(1);
    expect(compareVersions('0.1.46', '0.1.47')).toBe(-1);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(isNewerVersion('0.1.47', '0.1.47')).toBe(false);
    expect(isNewerVersion('0.1.47', '0.2.0')).toBe(true);
    expect(isNewerVersion('bad', '9.9.9')).toBe(false);
  });
});

describe('安全相對路徑', () => {
  it('拒絕穿越/絕對/禁止目錄/.env/.proto', () => {
    for (const p of ['../x', 'a/../../x', '/etc/passwd', 'C:\\x', 'a\\..\\x',
      'node_modules/x', 'dist/x', '.git/config', '.env', 'x.proto', '', 'a//b']) {
      expect(safeRelativePath(p), p).toBeNull();
    }
    expect(safeRelativePath('src/main/index.ts')).toBe('src/main/index.ts');
    expect(safeRelativePath('Start Wolf MFD.bat')).toBe('Start Wolf MFD.bat');
  });
});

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
function buildZip(files: { name: string; data: string; symlink?: boolean }[]): Buffer {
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
    local.writeUInt16LE(0, 8); // stored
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
    central.writeUInt32LE(((f.symlink ? 0o120777 : 0o100644) << 16) >>> 0, 38);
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

describe('zip entries 驗證', () => {
  const good = buildZip([
    { name: 'package.json', data: '{}' },
    { name: 'src/main/index.ts', data: 'x' },
  ]);
  it('合規 zip 通過', () => {
    const v = validateZipEntries(listZipEntries(good));
    expect(v.ok).toBe(true);
    expect(v.files).toContain('package.json');
  });
  it('路徑穿越拒絕', () => {
    const zip = buildZip([
      { name: 'package.json', data: '{}' },
      { name: '../evil.txt', data: 'x' },
    ]);
    expect(validateZipEntries(listZipEntries(zip)).ok).toBe(false);
  });
  it('symlink / node_modules / .proto 拒絕', () => {
    for (const bad of [
      { name: 'src/link', data: 'x', symlink: true },
      { name: 'node_modules/x.js', data: 'x' },
      { name: 'secret.proto', data: 'x' },
    ]) {
      const zip = buildZip([{ name: 'package.json', data: '{}' }, bad]);
      expect(validateZipEntries(listZipEntries(zip)).ok).toBe(false);
    }
  });
  it('非 zip 回傳 null', () => {
    expect(listZipEntries(Buffer.from('not a zip'))).toBeNull();
  });
});

describe('deletions 計畫', () => {
  it('不刪新包內檔案與不安全路徑', () => {
    expect(planDeletions(['src/old.ts', 'src/new.ts', '../x'], ['src/new.ts']))
      .toEqual(['src/old.ts']);
  });
});

describe('UpdaterService 套用/備份/回復', () => {
  function setup(manifestOverrides: Record<string, unknown> = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-upd-root-'));
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-upd-data-'));
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'package.json'), '{"version":"0.1.47"}');
    fs.writeFileSync(path.join(root, 'src', 'old.ts'), 'old');
    fs.writeFileSync(path.join(root, 'src', 'keep.ts'), 'keep-v1');
    const zip = buildZip([
      { name: 'package.json', data: '{"version":"0.1.48"}' },
      { name: 'src/keep.ts', data: 'keep-v2' },
      { name: 'src/added.ts', data: 'added' },
    ]);
    const sha = crypto.createHash('sha256').update(zip).digest('hex');
    const manifest = {
      ...goodManifest, sha256: sha, size: zip.length,
      deletions: ['src/old.ts'], ...manifestOverrides,
    };
    let quit = false;
    const fetchImpl = (async (url: string) => {
      if (String(url).endsWith('manifest.json')) {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      return new Response(zip.toString('base64'), { status: 200 });
    }) as typeof fetch;
    const svc = new UpdaterService({
      projectRoot: root, userDataDir: userData, currentVersion: '0.1.47',
      packaged: false, onStatus: () => {}, quitApp: () => { quit = true; },
      fetchImpl,
    });
    return { root, userData, svc, quit: () => quit };
  }

  it('check 顯示新版，install 覆寫/刪除/備份，rollback 回復', async () => {
    const { root, svc } = setup();
    const checked = await svc.check();
    expect(checked.state).toBe('available');
    expect(checked.latestVersion).toBe('0.1.48');
    const installed = await svc.install(false);
    expect(installed.state, installed.message).toBe('restarting');
    expect(fs.readFileSync(path.join(root, 'src', 'keep.ts'), 'utf8')).toBe('keep-v2');
    expect(fs.existsSync(path.join(root, 'src', 'added.ts'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'src', 'old.ts'))).toBe(false);
    expect(installed.backupVersion).toBe('0.1.47');
    const rolled = await svc.rollback();
    expect(rolled.state).toBe('restarting');
    expect(fs.readFileSync(path.join(root, 'src', 'keep.ts'), 'utf8')).toBe('keep-v1');
    expect(fs.existsSync(path.join(root, 'src', 'added.ts'))).toBe(false);
    expect(fs.readFileSync(path.join(root, 'src', 'old.ts'), 'utf8')).toBe('old');
  }, 15_000);

  it('SHA 不符拒絕且不覆寫', async () => {
    const { root, svc } = setup({ sha256: SHA });
    await svc.check();
    const st = await svc.install(false);
    expect(st.state).toBe('error');
    expect(st.message).toContain('SHA-256');
    expect(fs.readFileSync(path.join(root, 'src', 'keep.ts'), 'utf8')).toBe('keep-v1');
  });

  it('相依變更未確認不下載不覆寫', async () => {
    const { root, svc } = setup({ dependenciesChanged: true });
    await svc.check();
    const st = await svc.install(false);
    expect(st.state).toBe('needs-dependency-confirm');
    expect(fs.readFileSync(path.join(root, 'src', 'keep.ts'), 'utf8')).toBe('keep-v1');
  });

  it('check 失敗靜默記錄 error 不拋錯', async () => {
    const svc = new UpdaterService({
      projectRoot: os.tmpdir(), userDataDir: os.tmpdir(), currentVersion: '0.1.47',
      packaged: false, onStatus: () => {}, quitApp: () => {},
      fetchImpl: (async () => { throw new Error('offline'); }) as typeof fetch,
    });
    const st = await svc.check();
    expect(st.state).toBe('error');
  });
});

describe('restart helper 腳本（v0.1.49 修更新後未重啟）', () => {
  const script = buildRestartHelperScript({ pid: 4242 });

  it('等完整程序樹：Electron + 子程序 + node/cmd 祖先，排除 helper 自身', () => {
    expect(script).toContain('Get-CimInstance Win32_Process');
    expect(script).toContain('ParentProcessId');
    expect(script).toContain("$name -in @('node.exe', 'cmd.exe', 'electron.exe')");
    expect(script).toContain('$watch.Remove($PID)');
    expect(script).toContain('$rootPid = 4242');
  });

  it('pid 重用防護：以 CreationDate 比對，不只看 pid', () => {
    expect(script).toContain('CreationDate');
    expect(script).toContain('[string]$p.CreationDate -ne $created');
  });

  it('逾時有上限；Electron 未退不啟第二實例（exit 2）', () => {
    expect(script).toContain(`AddSeconds(${RESTART_WAIT_TIMEOUT_SEC})`);
    expect(script).toContain('if ($electronAlive)');
    expect(script).toContain('exit 2');
  });

  it('明確 cmd /c 啟動 bat：WorkingDirectory=專案根、Normal 視窗、不靠檔案關聯', () => {
    expect(script).toContain('$env:COMSPEC');
    expect(script).toContain("Start-Process -FilePath $comspec -ArgumentList @('/c', ('\"' + $bat + '\"'))");
    expect(script).toContain('-WorkingDirectory $dir');
    expect(script).toContain('-WindowStyle Normal');
    expect(script).toContain('Test-Path -LiteralPath $bat');
    expect(script).not.toContain('Start-Process -FilePath $env:WOLF_RESTART_BAT');
  });

  it('啟動後確認未立即退出、失敗重試一次、最終失敗 exit 4 可診斷', () => {
    expect(script).toContain('$proc.HasExited');
    expect(script).toContain('$attempt -le 2');
    expect(script).toContain('exit 4');
    expect(script).toContain('exit 3');
  });

  it('log 寫入 userData 路徑（env 傳遞）且遮個人路徑；腳本不插值路徑', () => {
    expect(script).toContain('$log = $env:WOLF_RESTART_LOG');
    expect(script).toContain('Add-Content -LiteralPath $log');
    expect(script).toContain('Protect-Text');
    expect(script).toContain('<user>');
    // 腳本只含整數 pid 與 env 變數名，不得出現任何實際路徑/使用者名
    expect(script).not.toMatch(/[A-Za-z]:\\Users\\(?!<user>)/);
    expect(script).not.toContain(os.homedir());
    expect(script).not.toContain('Start Wolf MFD.bat\' -WorkingDirectory');
  });

  it('無效 pid/timeout 直接拒絕產生腳本', () => {
    expect(() => buildRestartHelperScript({ pid: 0 })).toThrow();
    expect(() => buildRestartHelperScript({ pid: 1.5 })).toThrow();
    expect(() => buildRestartHelperScript({ pid: 10, timeoutSec: -1 })).toThrow();
  });

  it('redactRestartLogText 遮 Windows 使用者路徑與已知路徑', () => {
    const known = 'C:\\Users\\someone\\wolf-telemetry-mfd';
    const out = redactRestartLogText(
      `failed at ${known}\\Start Wolf MFD.bat and C:\\Users\\someone\\AppData\\x.log`,
      [known],
    );
    expect(out).not.toContain('someone');
    expect(out).toContain('<path>');
    expect(out).toContain('C:\\Users\\<user>');
  });
});

describe('scheduleRestart spawn 確認（v0.1.49）', () => {
  function setupRestart() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-restart-root-'));
    const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-restart-data-'));
    fs.writeFileSync(path.join(root, 'Start Wolf MFD.bat'), '@echo off\r\n');
    const child = new EventEmitter() as EventEmitter & { pid: number; unref: () => void };
    child.pid = 777;
    child.unref = () => {};
    const calls: { cmd: string; args: string[]; opts: Record<string, unknown> }[] = [];
    let quit = false;
    const svc = new UpdaterService({
      projectRoot: root, userDataDir: userData, currentVersion: '0.1.48',
      packaged: false, onStatus: () => {}, quitApp: () => { quit = true; },
      platform: 'win32', pid: 4242,
      spawnImpl: ((cmd: string, args: string[], opts: Record<string, unknown>) => {
        calls.push({ cmd, args, opts });
        return child;
      }) as never,
    });
    const schedule = () => (svc as unknown as {
      scheduleRestart: (reason: string) => void;
    }).scheduleRestart('updated to v0.1.49');
    const logText = () => fs.readFileSync(path.join(userData, RESTART_LOG_NAME), 'utf8');
    return { root, userData, svc, child, calls, schedule, logText, quit: () => quit };
  }
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('helper spawn 確認後才 quit；env/cwd/detached 正確；log 遮路徑', async () => {
    const s = setupRestart();
    s.schedule();
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].cmd).toBe('powershell.exe');
    expect(s.calls[0].args).toContain('-Command');
    expect(s.calls[0].args.join(' ')).toContain('$rootPid = 4242');
    expect(s.calls[0].opts.detached).toBe(true);
    expect(s.calls[0].opts.windowsHide).toBe(true);
    expect(s.calls[0].opts.cwd).toBe(s.root);
    const env = s.calls[0].opts.env as Record<string, string>;
    expect(env.WOLF_RESTART_BAT).toBe(path.join(s.root, 'Start Wolf MFD.bat'));
    expect(env.WOLF_RESTART_DIR).toBe(s.root);
    expect(env.WOLF_RESTART_LOG).toBe(path.join(s.userData, RESTART_LOG_NAME));
    expect(s.quit()).toBe(false); // 未確認 spawn 前不退出（舊版固定 600ms 競態）
    s.child.emit('spawn');
    await sleep(450);
    expect(s.quit()).toBe(true);
    const log = s.logText();
    expect(log).toContain('restart scheduled (updated to v0.1.49)');
    expect(log).toContain('helper spawned (pid 777)');
    expect(log).not.toContain(s.root);
    expect(log).not.toContain(s.userData);
  });

  it('helper spawn 失敗不退出，狀態明示手動重開與 log 位置', async () => {
    const s = setupRestart();
    s.schedule();
    s.child.emit('error', new Error(`spawn powershell.exe ENOENT at ${s.root}`));
    await sleep(450);
    expect(s.quit()).toBe(false);
    expect(s.svc.currentStatus.state).toBe('error');
    expect(s.svc.currentStatus.message).toContain('Start Wolf MFD.bat');
    expect(s.svc.currentStatus.message).toContain(RESTART_LOG_NAME);
    expect(s.svc.currentStatus.message).not.toContain(s.root);
    const log = s.logText();
    expect(log).toContain('ERROR: restart helper failed to spawn');
    expect(log).not.toContain(s.root);
  });

  it('bat 不存在時不 spawn、不退出，狀態可診斷', async () => {
    const s = setupRestart();
    fs.rmSync(path.join(s.root, 'Start Wolf MFD.bat'));
    s.schedule();
    await sleep(50);
    expect(s.calls).toHaveLength(0);
    expect(s.quit()).toBe(false);
    expect(s.svc.currentStatus.state).toBe('error');
    expect(s.logText()).toContain('Start Wolf MFD.bat not found');
  });
});
