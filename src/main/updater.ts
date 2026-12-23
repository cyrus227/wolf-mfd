import { execFile, spawn } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  BackupRecord, UPDATE_MANIFEST_URL, UpdateManifest, UpdateStatus,
  defaultUpdateStatus, isNewerVersion, listZipEntries, parseBackupRecord,
  parseUpdateManifest, planDeletions, safeRelativePath, validateZipEntries,
} from '../shared/updater';

// Updater（v0.1.47）：主 repo GitHub Releases manifest + 原始碼完整 zip。
// 流程：啟動檢查（失敗靜默）→ 使用者點更新 → 下載 → SHA-256 校验 →
// zip entries 路徑白名單 → 備份上一版至 userData/update-backup →
// 解壓 staging → 覆寫專案根目錄（保留 node_modules/dist/userData）→
// manifest deletions → 相依變更且使用者確認才 npm install → 重啟。
// 安全：manifest/zip URL 白名單、SHA 不符拒絕、路徑穿越/symlink 拒絕、
// 不批次殺程序（重啟 helper 只等自身程序樹結束，見 scheduleRestart）。

const FETCH_TIMEOUT_MS = 15000;
const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_ZIP_BYTES = 32 * 1024 * 1024;
/** TASK-014: portable .exe download cap (300 MB) and timeout (3 min). */
export const MAX_EXE_BYTES = 300 * 1024 * 1024;
export const EXE_FETCH_TIMEOUT_MS = 180_000;

export interface UpdaterOptions {
  projectRoot: string;
  userDataDir: string;
  currentVersion: string;
  /** 打包版（portable exe）不支援原始碼更新；TASK-014 起可 portable 自我更新。 */
  packaged: boolean;
  /**
   * TASK-014: 原始 portable .exe 路徑（electron-builder 的
   * PORTABLE_EXECUTABLE_FILE）。絕不用 process.execPath——portable
   * 版會解壓到 %TEMP%，execPath 指向暫存目錄而非使用者啟動的 .exe。
   */
  portableExePath?: string;
  onStatus: (status: UpdateStatus) => void;
  /** 重啟前呼叫（main 退出 Electron）；helper 等 pid 結束後啟動 bat。 */
  quitApp: () => void;
  manifestUrl?: string;
  fetchImpl?: typeof fetch;
  /** TASK-011 閒置自動更新閘門：遊戲執行中（或檢查失敗）一律不自動套用。 */
  isGameRunning?: () => Promise<boolean>;
  isAutoUpdateEnabled?: () => boolean;
  /** 以下僅供測試注入（平台/spawn/pid）；正式執行用 process 實際值。 */
  platform?: string;
  spawnImpl?: typeof spawn;
  pid?: number;
}

/** 重啟診斷 log 檔名（userData 下）；log 內容遮個人路徑。 */
export const RESTART_LOG_NAME = 'update-restart.log';
const RESTART_LOG_MAX_BYTES = 512 * 1024;
/** helper 等舊程序樹退出的上限（秒）；逾時且 Electron 已退仍啟動新版。 */
export const RESTART_WAIT_TIMEOUT_SEC = 45;

/** 遮掉 log 文字中的個人路徑：已知路徑整段替換 + Windows 使用者目錄 regex。 */
export function redactRestartLogText(text: string, knownPaths: string[] = []): string {
  let out = text;
  const sorted = [...knownPaths].filter(Boolean).sort((a, b) => b.length - a.length);
  for (const p of sorted) {
    out = out.split(p).join('<path>');
    out = out.split(p.split('\\').join('/')).join('<path>');
    out = out.split(p.split('/').join('\\')).join('<path>');
  }
  out = out.replace(/[A-Za-z]:\\Users\\[^\\\s"]+/g, 'C:\\Users\\<user>');
  out = out.replace(/\/(?:home|Users)\/[^/\s"]+/g, '/home/<user>');
  return out;
}

/**
 * 重啟 helper PowerShell 腳本（純函式，可測）。
 * 路徑一律經環境變數傳遞（WOLF_RESTART_BAT/DIR/LOG），腳本內不插值任何
 * 路徑字串，只有已驗證的整數 pid/timeout，避免引號注入與個人路徑外洩。
 * 行為：快照舊程序樹（Electron + 子程序 + node/cmd/electron 祖先鏈，
 * 排除 helper 自身）→ 以 pid+CreationDate 等待全部退出（防 pid 重用）
 * → 明確以 cmd.exe /c "<bat>"、WorkingDirectory=專案根目錄、Normal
 * 視窗啟動（不靠 .bat 檔案關聯）→ 啟動後確認未立即退出，失敗重試一次。
 * 全程寫 log 至 userData/update-restart.log（遮個人路徑）；Electron 逾時
 * 未退則不啟動第二個實例並以 exit 2 結束，失敗 exit 3/4，皆可診斷。
 */
export function buildRestartHelperScript(opts: {
  pid: number; timeoutSec?: number;
}): string {
  const pid = opts.pid;
  const timeoutSec = opts.timeoutSec ?? RESTART_WAIT_TIMEOUT_SEC;
  if (!Number.isInteger(pid) || pid <= 0) throw new Error('restart helper: pid 無效');
  if (!Number.isInteger(timeoutSec) || timeoutSec <= 0) throw new Error('restart helper: timeout 無效');
  return [
    "$ErrorActionPreference = 'Continue'",
    '$bat = $env:WOLF_RESTART_BAT',
    '$dir = $env:WOLF_RESTART_DIR',
    '$log = $env:WOLF_RESTART_LOG',
    'function Protect-Text([string]$t) {',
    '  if ($null -eq $t) { return \'\' }',
    '  foreach ($p in @($dir, $bat, $log, $env:USERPROFILE)) {',
    '    if ($p) { $t = $t.Replace($p, \'<path>\') }',
    '  }',
    "  $t = $t -replace '[A-Za-z]:\\\\Users\\\\[^\\\\\\s\"]+', 'C:\\Users\\<user>'",
    '  return $t',
    '}',
    'function Write-Log([string]$m) {',
    '  try {',
    "    $line = '{0} [helper] {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), (Protect-Text $m)",
    '    Add-Content -LiteralPath $log -Value $line -Encoding UTF8 -ErrorAction Stop',
    '  } catch { }',
    '}',
    'try {',
    '  $logDir = Split-Path -Parent $log',
    '  if ($logDir -and -not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }',
    `  if ((Test-Path -LiteralPath $log) -and ((Get-Item -LiteralPath $log).Length -gt ${RESTART_LOG_MAX_BYTES})) { Clear-Content -LiteralPath $log }`,
    '} catch { }',
    "Write-Log 'start: waiting for old process tree to exit'",
    `$rootPid = ${pid}`,
    '$watch = @{}',
    'function Add-Watch($proc) {',
    '  if ($proc -and -not $watch.ContainsKey([int]$proc.ProcessId)) {',
    '    $watch[[int]$proc.ProcessId] = @{ Name = [string]$proc.Name; Created = [string]$proc.CreationDate }',
    '  }',
    '}',
    'try {',
    '  $all = @(Get-CimInstance Win32_Process -ErrorAction Stop)',
    '  $byId = @{}',
    '  foreach ($p in $all) { $byId[[int]$p.ProcessId] = $p }',
    '  if ($byId.ContainsKey($rootPid)) { Add-Watch $byId[$rootPid] }',
    '  $queue = @($rootPid)',
    '  $seen = @{}',
    '  $seen[$rootPid] = $true',
    '  while ($queue.Count -gt 0) {',
    '    $cur = $queue[0]',
    '    if ($queue.Count -gt 1) { $queue = @($queue[1..($queue.Count - 1)]) } else { $queue = @() }',
    '    foreach ($p in $all) {',
    '      if ([int]$p.ParentProcessId -eq $cur -and -not $seen.ContainsKey([int]$p.ProcessId)) {',
    '        $seen[[int]$p.ProcessId] = $true',
    '        Add-Watch $p',
    '        $queue += [int]$p.ProcessId',
    '      }',
    '    }',
    '  }',
    '  $cur = $rootPid',
    '  for ($i = 0; $i -lt 8; $i++) {',
    '    if (-not $byId.ContainsKey($cur)) { break }',
    '    $pp = [int]$byId[$cur].ParentProcessId',
    '    if ($pp -le 0 -or -not $byId.ContainsKey($pp)) { break }',
    '    $name = [string]$byId[$pp].Name',
    "    if ($name -in @('node.exe', 'cmd.exe', 'electron.exe')) { Add-Watch $byId[$pp]; $cur = $pp } else { break }",
    '  }',
    '} catch {',
    "  Write-Log ('process snapshot failed, waiting for Electron pid only: ' + $_.Exception.Message)",
    "  $watch[$rootPid] = @{ Name = 'electron.exe'; Created = '' }",
    '}',
    '$watch.Remove($PID)',
    "Write-Log ('watching ' + $watch.Count + ' process(es): ' + (($watch.GetEnumerator() | ForEach-Object { $_.Value.Name + '(' + $_.Key + ')' }) -join ', '))",
    'function Test-Alive([int]$id, [string]$created) {',
    '  try {',
    "    $p = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $id) -ErrorAction Stop",
    '    if (-not $p) { return $false }',
    '    if ($created -and ([string]$p.CreationDate -ne $created)) { return $false }',
    '    return $true',
    '  } catch { return $false }',
    '}',
    `$deadline = (Get-Date).AddSeconds(${timeoutSec})`,
    '$electronAlive = $true',
    'while ($true) {',
    '  $alive = @()',
    '  foreach ($kv in $watch.GetEnumerator()) {',
    "    if (Test-Alive $kv.Key $kv.Value.Created) { $alive += ($kv.Value.Name + '(' + $kv.Key + ')') }",
    '  }',
    '  $electronAlive = $watch.ContainsKey($rootPid) -and (Test-Alive $rootPid $watch[$rootPid].Created)',
    "  if ($alive.Count -eq 0) { Write-Log 'old process tree exited'; break }",
    '  if ((Get-Date) -ge $deadline) {',
    "    Write-Log ('timeout waiting for: ' + ($alive -join ', '))",
    '    break',
    '  }',
    '  Start-Sleep -Milliseconds 300',
    '}',
    'if ($electronAlive) {',
    "  Write-Log 'ERROR: old Electron still running after timeout; not launching a second instance. Close Wolf MFD manually, then start Start Wolf MFD.bat.'",
    '  exit 2',
    '}',
    'Start-Sleep -Milliseconds 500',
    'if (-not (Test-Path -LiteralPath $bat)) {',
    "  Write-Log 'ERROR: Start Wolf MFD.bat not found in project folder; cannot restart.'",
    '  exit 3',
    '}',
    'if (-not (Test-Path -LiteralPath $dir)) {',
    "  Write-Log 'ERROR: project folder not found; cannot restart.'",
    '  exit 3',
    '}',
    '$comspec = $env:COMSPEC',
    "if (-not $comspec) { $comspec = 'cmd.exe' }",
    '$launched = $false',
    'for ($attempt = 1; $attempt -le 2 -and -not $launched; $attempt++) {',
    '  try {',
    "    Write-Log ('launch attempt ' + $attempt + ': cmd /c Start Wolf MFD.bat (working directory = project folder)')",
    "    $proc = Start-Process -FilePath $comspec -ArgumentList @('/c', ('\"' + $bat + '\"')) -WorkingDirectory $dir -WindowStyle Normal -PassThru -ErrorAction Stop",
    '    Start-Sleep -Milliseconds 1500',
    '    try { $proc.Refresh() } catch { }',
    '    if ($proc.HasExited) {',
    "      Write-Log ('ERROR: launcher exited immediately (exit code ' + $proc.ExitCode + ')')",
    '    } else {',
    "      Write-Log ('launcher running (pid ' + $proc.Id + '); restart handed off')",
    '      $launched = $true',
    '    }',
    '  } catch {',
    "    Write-Log ('ERROR: launch attempt ' + $attempt + ' failed: ' + $_.Exception.Message)",
    '  }',
    '  if (-not $launched -and $attempt -lt 2) { Start-Sleep -Seconds 2 }',
    '}',
    'if (-not $launched) {',
    "  Write-Log 'ERROR: restart failed after 2 attempts. Start Start Wolf MFD.bat manually.'",
    '  exit 4',
    '}',
    'exit 0',
  ].join('\n');
}

/**
 * TASK-014 portable swap helper PowerShell 腳本（純函式，可測）。
 * 路徑一律經環境變數傳遞（WOLF_SWAP_TARGET_EXE / WOLF_SWAP_NEW_EXE /
 * WOLF_SWAP_LOG），腳本內不插值任何路徑，只有已驗證的整數 pid/timeout。
 * 行為：快照舊程序樹（Electron + 子程序 + portable stub 祖先鏈，排除
 * helper 自身）→ 以 pid+CreationDate 等待退出（防 pid 重用；逾時且主
 * pid 仍活 exit 2，不覆寫、不雙啟）→ 新 .exe 不存在 exit 3 → 備份
 * target 為 .old、換入新 .exe（10 次重試、間隔 500ms，失敗回復 .old
 * 並 exit 4）→ Start-Process 重啟新版（1.5 秒立即退出檢查 + 重試
 * 一次，失敗 exit 5）。全程寫 userData/update-restart.log（遮路徑）。
 */
export function buildPortableSwapHelperScript(opts: {
  pid: number; waitTimeoutSec?: number;
}): string {
  const pid = opts.pid;
  if (!Number.isInteger(pid) || pid <= 0) {
    throw new Error('portable swap helper: pid 無效');
  }
  const rawTimeout = opts.waitTimeoutSec ?? RESTART_WAIT_TIMEOUT_SEC;
  if (typeof rawTimeout !== 'number' || !Number.isFinite(rawTimeout)) {
    throw new Error('portable swap helper: timeout 無效');
  }
  const waitTimeoutSec = Math.min(180, Math.max(5, Math.floor(rawTimeout)));
  return [
    "$ErrorActionPreference = 'Continue'",
    '$targetExe = $env:WOLF_SWAP_TARGET_EXE',
    '$newExe = $env:WOLF_SWAP_NEW_EXE',
    '$log = $env:WOLF_SWAP_LOG',
    '$oldExe = $targetExe + \'.old\'',
    'function Protect-Text([string]$t) {',
    '  if ($null -eq $t) { return \'\' }',
    '  foreach ($p in @($targetExe, $newExe, $oldExe, $log, $env:USERPROFILE)) {',
    '    if ($p) { $t = $t.Replace($p, \'<path>\') }',
    '  }',
    "  $t = $t -replace '[A-Za-z]:\\\\Users\\\\[^\\\\\\s\"]+', 'C:\\Users\\<user>'",
    '  return $t',
    '}',
    'function Write-Log([string]$m) {',
    '  try {',
    "    $line = '{0} [swap-helper] {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), (Protect-Text $m)",
    '    Add-Content -LiteralPath $log -Value $line -Encoding UTF8 -ErrorAction Stop',
    '  } catch { }',
    '}',
    'try {',
    '  $logDir = Split-Path -Parent $log',
    '  if ($logDir -and -not (Test-Path -LiteralPath $logDir)) { New-Item -ItemType Directory -Path $logDir -Force | Out-Null }',
    `  if ((Test-Path -LiteralPath $log) -and ((Get-Item -LiteralPath $log).Length -gt ${RESTART_LOG_MAX_BYTES})) { Clear-Content -LiteralPath $log }`,
    '} catch { }',
    "Write-Log 'start: waiting for old process tree to exit'",
    `$rootPid = ${pid}`,
    '$targetLeaf = Split-Path -Leaf $targetExe',
    '$watch = @{}',
    'function Add-Watch($proc) {',
    '  if ($proc -and -not $watch.ContainsKey([int]$proc.ProcessId)) {',
    '    $watch[[int]$proc.ProcessId] = @{ Name = [string]$proc.Name; Created = [string]$proc.CreationDate }',
    '  }',
    '}',
    'try {',
    '  $all = @(Get-CimInstance Win32_Process -ErrorAction Stop)',
    '  $byId = @{}',
    '  foreach ($p in $all) { $byId[[int]$p.ProcessId] = $p }',
    '  if ($byId.ContainsKey($rootPid)) { Add-Watch $byId[$rootPid] }',
    '  $queue = @($rootPid)',
    '  $seen = @{}',
    '  $seen[$rootPid] = $true',
    '  while ($queue.Count -gt 0) {',
    '    $cur = $queue[0]',
    '    if ($queue.Count -gt 1) { $queue = @($queue[1..($queue.Count - 1)]) } else { $queue = @() }',
    '    foreach ($p in $all) {',
    '      if ([int]$p.ParentProcessId -eq $cur -and -not $seen.ContainsKey([int]$p.ProcessId)) {',
    '        $seen[[int]$p.ProcessId] = $true',
    '        Add-Watch $p',
    '        $queue += [int]$p.ProcessId',
    '      }',
    '    }',
    '  }',
    '  $cur = $rootPid',
    '  for ($i = 0; $i -lt 8; $i++) {',
    '    if (-not $byId.ContainsKey($cur)) { break }',
    '    $pp = [int]$byId[$cur].ParentProcessId',
    '    if ($pp -le 0 -or -not $byId.ContainsKey($pp)) { break }',
    '    $name = [string]$byId[$pp].Name',
    "    if ($name -eq $targetLeaf -or $name -in @('node.exe', 'cmd.exe', 'electron.exe')) { Add-Watch $byId[$pp]; $cur = $pp } else { break }",
    '  }',
    '} catch {',
    "  Write-Log ('process snapshot failed, waiting for main pid only: ' + $_.Exception.Message)",
    "  $watch[$rootPid] = @{ Name = 'electron.exe'; Created = '' }",
    '}',
    '$watch.Remove($PID)',
    "Write-Log ('watching ' + $watch.Count + ' process(es): ' + (($watch.GetEnumerator() | ForEach-Object { $_.Value.Name + '(' + $_.Key + ')' }) -join ', '))",
    'function Test-Alive([int]$id, [string]$created) {',
    '  try {',
    "    $p = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $id) -ErrorAction Stop",
    '    if (-not $p) { return $false }',
    '    if ($created -and ([string]$p.CreationDate -ne $created)) { return $false }',
    '    return $true',
    '  } catch { return $false }',
    '}',
    `$deadline = (Get-Date).AddSeconds(${waitTimeoutSec})`,
    '$mainAlive = $true',
    'while ($true) {',
    '  $alive = @()',
    '  foreach ($kv in $watch.GetEnumerator()) {',
    "    if (Test-Alive $kv.Key $kv.Value.Created) { $alive += ($kv.Value.Name + '(' + $kv.Key + ')') }",
    '  }',
    '  $mainAlive = $watch.ContainsKey($rootPid) -and (Test-Alive $rootPid $watch[$rootPid].Created)',
    "  if ($alive.Count -eq 0) { Write-Log 'old process tree exited'; break }",
    '  if ((Get-Date) -ge $deadline) {',
    "    Write-Log ('timeout waiting for: ' + ($alive -join ', '))",
    '    break',
    '  }',
    '  Start-Sleep -Milliseconds 300',
    '}',
    'if ($mainAlive) {',
    "  Write-Log 'ERROR: old app still running after timeout; not overwriting portable exe or launching a second instance.'",
    '  exit 2',
    '}',
    'if (-not (Test-Path -LiteralPath $newExe)) {',
    "  Write-Log 'ERROR: staged new portable exe not found; cannot swap.'",
    '  exit 3',
    '}',
    '$swapped = $false',
    '$lastError = \'\'',
    'for ($attempt = 1; $attempt -le 10 -and -not $swapped; $attempt++) {',
    '  try {',
    '    if ((Test-Path -LiteralPath $targetExe) -and (Test-Path -LiteralPath $oldExe)) {',
    '      Remove-Item -LiteralPath $oldExe -Force -ErrorAction Stop',
    '    }',
    '    if (Test-Path -LiteralPath $targetExe) {',
    '      Move-Item -LiteralPath $targetExe -Destination $oldExe -Force -ErrorAction Stop',
    '    }',
    '    Move-Item -LiteralPath $newExe -Destination $targetExe -Force -ErrorAction Stop',
    '    $swapped = $true',
    "    Write-Log ('swapped new portable exe into place (attempt ' + $attempt + ')')",
    '  } catch {',
    '    $lastError = $_.Exception.Message',
    "    Write-Log ('swap attempt ' + $attempt + ' failed: ' + $lastError)",
    '    try {',
    '      if (-not (Test-Path -LiteralPath $targetExe) -and (Test-Path -LiteralPath $oldExe)) {',
    '        Move-Item -LiteralPath $oldExe -Destination $targetExe -Force -ErrorAction Stop',
    "        Write-Log 'restored previous portable exe from .old backup'",
    '      }',
    '    } catch {',
    "      Write-Log ('restore from .old backup failed: ' + $_.Exception.Message)",
    '    }',
    '    if ($attempt -lt 10) { Start-Sleep -Milliseconds 500 }',
    '  }',
    '}',
    'if (-not $swapped) {',
    '  try {',
    '    if (-not (Test-Path -LiteralPath $targetExe) -and (Test-Path -LiteralPath $oldExe)) {',
    '      Move-Item -LiteralPath $oldExe -Destination $targetExe -Force -ErrorAction Stop',
    "      Write-Log 'restored previous portable exe from .old backup'",
    '    }',
    '  } catch { }',
    "  Write-Log ('ERROR: portable exe swap failed after 10 attempts: ' + $lastError)",
    '  exit 4',
    '}',
    'try {',
    '  if (Test-Path -LiteralPath $oldExe) { Remove-Item -LiteralPath $oldExe -Force -ErrorAction Stop }',
    '} catch {',
    "  Write-Log ('could not remove .old backup (left in place): ' + $_.Exception.Message)",
    '}',
    '$targetDir = Split-Path -Parent $targetExe',
    '$launched = $false',
    'for ($attempt = 1; $attempt -le 2 -and -not $launched; $attempt++) {',
    '  try {',
    "    Write-Log ('launch attempt ' + $attempt + ': starting updated portable exe')",
    '    $proc = Start-Process -FilePath $targetExe -WorkingDirectory $targetDir -PassThru -ErrorAction Stop',
    '    Start-Sleep -Milliseconds 1500',
    '    try { $proc.Refresh() } catch { }',
    '    if ($proc.HasExited) {',
    "      Write-Log ('ERROR: updated portable exe exited immediately (exit code ' + $proc.ExitCode + ')')",
    '    } else {',
    "      Write-Log ('updated portable exe running (pid ' + $proc.Id + '); swap handed off')",
    '      $launched = $true',
    '    }',
    '  } catch {',
    "    Write-Log ('ERROR: launch attempt ' + $attempt + ' failed: ' + $_.Exception.Message)",
    '  }',
    '  if (-not $launched -and $attempt -lt 2) { Start-Sleep -Seconds 2 }',
    '}',
    'if (-not $launched) {',
    "  Write-Log 'ERROR: updated portable exe failed to launch after 2 attempts. Start it manually.'",
    '  exit 5',
    '}',
    'exit 0',
  ].join('\n');
}

function sha256Hex(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch, url: string, maxBytes: number,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<Buffer> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal, redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) throw new Error('下載內容過大，已拒絕');
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

function execFileP(file: string, args: string[], cwd: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { cwd, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) reject(new Error(`${file} 失敗：${String(stderr || err.message).slice(-800)}`));
        else resolve(String(stdout));
      });
  });
}

/** 解壓 zip 至 staging：Windows 用 .NET ZipFile（不依賴 PSModulePath/Expand-Archive），其他平台用 unzip。 */
async function extractZip(zipPath: string, destDir: string): Promise<void> {
  fs.mkdirSync(destDir, { recursive: true });
  if (process.platform === 'win32') {
    // 路徑經環境變數傳遞，不插值進腳本字串，避免引號注入；清除 PSModulePath 避免從 pwsh 7 啟動時載入不相容模組。
    const env: NodeJS.ProcessEnv = { ...process.env, WOLF_UPDATE_ZIP: zipPath, WOLF_UPDATE_DEST: destDir };
    delete env.PSModulePath;
    await new Promise<void>((resolve, reject) => {
      const child = spawn('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        "$ErrorActionPreference = 'Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($env:WOLF_UPDATE_ZIP, $env:WOLF_UPDATE_DEST)",
      ], {
        cwd: destDir, windowsHide: true, env,
      });
      let err = '';
      const timer = setTimeout(() => { child.kill(); reject(new Error('ZipFile 解壓逾時')); }, 120000);
      child.stderr.on('data', (d) => { err += String(d); });
      child.on('error', (e) => { clearTimeout(timer); reject(e); });
      child.on('exit', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(`ZipFile 解壓失敗（${code}）：${err.slice(-500)}`));
      });
    });
  } else {
    await execFileP('unzip', ['-o', '-q', zipPath, '-d', destDir], destDir, 120000);
  }
}

/** 走訪 staging 確認無 symlink 且路徑皆安全，回傳檔案相對路徑。 */
function walkStaging(dir: string, base = dir, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`解壓結果含 symlink，已拒絕：${entry.name}`);
    if (entry.isDirectory()) walkStaging(full, base, out);
    else if (entry.isFile()) {
      const rel = path.relative(base, full).split(path.sep).join('/');
      if (!safeRelativePath(rel)) throw new Error(`解壓結果含不安全路徑，已拒絕：${rel}`);
      out.push(rel);
    }
  }
  return out;
}

export class UpdaterService {
  private status: UpdateStatus;
  private manifest: UpdateManifest | null = null;
  private busy = false;

  constructor(private opts: UpdaterOptions) {
    this.status = defaultUpdateStatus(opts.currentVersion);
    this.status.backupVersion = this.readBackup()?.fromVersion ?? null;
  }

  get currentStatus(): UpdateStatus { return this.status; }

  private setStatus(patch: Partial<UpdateStatus>): UpdateStatus {
    this.status = { ...this.status, ...patch };
    this.opts.onStatus(this.status);
    return this.status;
  }

  private backupDir(): string {
    return path.join(this.opts.userDataDir, 'update-backup');
  }

  private readBackup(): BackupRecord | null {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(this.backupDir(), 'backup.json'), 'utf8'));
      return parseBackupRecord(raw);
    } catch { return null; }
  }

  /** 檢查更新；失敗只記錄狀態，不拋錯、不阻塞啟動。 */
  async check(): Promise<UpdateStatus> {
    if (this.busy) return this.status;
    this.busy = true;
    this.setStatus({ state: 'checking', message: '檢查更新中…' });
    try {
      const fetchImpl = this.opts.fetchImpl ?? fetch;
      const buf = await fetchWithTimeout(
        fetchImpl, this.opts.manifestUrl ?? UPDATE_MANIFEST_URL, MAX_MANIFEST_BYTES);
      const manifest = parseUpdateManifest(JSON.parse(buf.toString('utf8')));
      if (!manifest) throw new Error('manifest 格式不合規，已拒絕');
      this.manifest = manifest;
      const available = isNewerVersion(this.opts.currentVersion, manifest.version);
      const status = this.setStatus({
        state: available ? 'available' : 'up-to-date',
        latestVersion: manifest.version,
        notes: manifest.notes,
        dependenciesChanged: manifest.dependenciesChanged,
        lastCheckedAt: Date.now(),
        backupVersion: this.readBackup()?.fromVersion ?? null,
        message: available
          ? `有新版 v${manifest.version}${manifest.dependenciesChanged ? '（相依有變更）' : ''}`
          : `已是最新版 v${this.opts.currentVersion}`,
      });
      if (!available) return status;
      // TASK-011 閒置自動更新 + TASK-014 portable：啟用、遊戲未執行
      // 才自動套用；原始碼版另需相依未變更，打包版需可 portable
      // 自我更新（相依變更不擋，portable .exe 內含全部相依）。
      // 遊戲狀態檢查失敗視同執行中（fail-safe）。
      let autoEnabled = false;
      try { autoEnabled = this.opts.isAutoUpdateEnabled?.() === true; }
      catch { autoEnabled = false; }
      if (!autoEnabled || typeof this.opts.isGameRunning !== 'function') {
        return status;
      }
      if (this.opts.packaged) {
        if (!this.canPortableSelfUpdate(manifest)) return status;
      } else if (manifest.dependenciesChanged) {
        return status;
      }
      let gameRunning = true;
      try { gameRunning = await this.opts.isGameRunning(); }
      catch { return status; }
      if (gameRunning) {
        return this.setStatus({
          state: 'available',
          message: `發現新版 v${manifest.version}（遊戲執行中，將於閒置時或手動更新）`,
        });
      }
      this.busy = false; // install() 自行管理 busy；避免被本次 check 擋下
      return await this.install(false);
    } catch (e) {
      return this.setStatus({
        state: 'error', lastCheckedAt: Date.now(),
        message: `檢查更新失敗：${e instanceof Error ? e.message : String(e)}`,
      });
    } finally {
      this.busy = false;
    }
  }

  /**
   * TASK-014: 打包版可否 portable 自我更新——win32 + 原始 portable
   * .exe 路徑（PORTABLE_EXECUTABLE_FILE）+ manifest 含 exeUrl/exeSha256。
   */
  private canPortableSelfUpdate(manifest: UpdateManifest | null): boolean {
    return this.opts.packaged === true
      && (this.opts.platform ?? process.platform) === 'win32'
      && typeof this.opts.portableExePath === 'string'
      && this.opts.portableExePath.trim().length > 0
      && Boolean(manifest?.exeUrl && manifest.exeSha256);
  }

  /**
   * TASK-014 打包版更新：下載 portable .exe → 大小/SHA-256 校驗 →
   * 寫入 update-staging → detached helper 換檔並重啟。校驗失敗不寫
   * staging、不碰 target .exe；無法自我更新時指引手動下載。
   */
  private async installPortable(): Promise<UpdateStatus> {
    if (!this.manifest
      || !isNewerVersion(this.opts.currentVersion, this.manifest.version)) {
      await this.check();
      // check() 可能已閒置自動套用並進入 restarting；不可重複安裝。
      if (this.status.state === 'restarting') return this.status;
      if (!this.manifest
        || !isNewerVersion(this.opts.currentVersion, this.manifest.version)) {
        return this.status;
      }
    }
    const manifest = this.manifest;
    if (!this.canPortableSelfUpdate(manifest)) {
      return this.setStatus({
        state: 'error',
        message: '打包版請至 GitHub Releases 下載新版 portable .exe',
      });
    }
    this.busy = true;
    try {
      this.setStatus({
        state: 'downloading',
        message: `下載新版 portable .exe v${manifest.version} 中…`,
      });
      const fetchImpl = this.opts.fetchImpl ?? fetch;
      const exeBuf = await fetchWithTimeout(
        fetchImpl, manifest.exeUrl!, MAX_EXE_BYTES, EXE_FETCH_TIMEOUT_MS,
      );
      if (manifest.exeSize !== null && manifest.exeSize !== undefined
        && exeBuf.length !== manifest.exeSize) {
        throw new Error(
          `portable .exe 大小不符（預期 ${manifest.exeSize}，實際 ${exeBuf.length}），已拒絕`,
        );
      }
      if (sha256Hex(exeBuf) !== manifest.exeSha256) {
        throw new Error('portable .exe SHA-256 校验不符，已拒絕更新');
      }
      // 校驗全過才寫 staging（先清舊 staging，tmp + rename 原子寫入）。
      const stagingRoot = path.join(this.opts.userDataDir, 'update-staging');
      fs.rmSync(stagingRoot, { recursive: true, force: true });
      fs.mkdirSync(stagingRoot, { recursive: true });
      const stagedExePath = path.join(
        stagingRoot, `Wolf.MFD.${manifest.version}.exe`,
      );
      const tmpPath = `${stagedExePath}.tmp-${process.pid}`;
      fs.writeFileSync(tmpPath, exeBuf);
      fs.renameSync(tmpPath, stagedExePath);
      this.setStatus({
        state: 'restarting',
        message: `已驗證 v${manifest.version}，準備替換並重啟…`,
      });
      this.schedulePortableSwapRestart(stagedExePath, manifest.version);
      return this.status;
    } catch (e) {
      return this.setStatus({
        state: 'error',
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      this.busy = false;
    }
  }

  /**
   * 下載並套用更新。dependenciesChanged 時需 confirmDependencies=true
   * （使用者在設定頁明確確認將執行 npm install，含 install scripts）；
   * 未確認回傳 needs-dependency-confirm，不下載不覆寫。
   * 成功後排程重啟並退出（回傳 restarting）。
   */
  async install(confirmDependencies = false): Promise<UpdateStatus> {
    if (this.busy) return this.status;
    if (this.opts.packaged) return this.installPortable();
    if (!this.manifest || !isNewerVersion(this.opts.currentVersion, this.manifest.version)) {
      await this.check();
      // check() 可能已閒置自動套用並進入 restarting；不可重複安裝。
      if (this.status.state === 'restarting') return this.status;
      if (!this.manifest || !isNewerVersion(this.opts.currentVersion, this.manifest.version)) {
        return this.status;
      }
    }
    const manifest = this.manifest;
    if (manifest.dependenciesChanged && !confirmDependencies) {
      return this.setStatus({
        state: 'needs-dependency-confirm',
        message: `v${manifest.version} 相依有變更：更新後將執行 npm install（含 install scripts）。請在設定頁確認後再按更新。`,
      });
    }
    this.busy = true;
    try {
      this.setStatus({ state: 'downloading', message: `下載 v${manifest.version} 中…` });
      const fetchImpl = this.opts.fetchImpl ?? fetch;
      const raw = await fetchWithTimeout(fetchImpl, manifest.zipUrl, MAX_ZIP_BYTES);
      const zipBuf = manifest.encoding === 'base64'
        ? Buffer.from(raw.toString('utf8').replace(/\s+/g, ''), 'base64')
        : raw;
      if (manifest.size !== null && zipBuf.length !== manifest.size) {
        throw new Error(`zip 大小不符（預期 ${manifest.size}，實際 ${zipBuf.length}），已拒絕`);
      }
      const digest = sha256Hex(zipBuf);
      if (digest !== manifest.sha256) {
        throw new Error('SHA-256 校验不符，已拒絕更新');
      }
      const validation = validateZipEntries(listZipEntries(zipBuf));
      if (!validation.ok) throw new Error(validation.error);

      this.setStatus({ state: 'installing', message: `備份上一版並套用 v${manifest.version} 中…` });
      const stagingRoot = path.join(this.opts.userDataDir, 'update-staging');
      fs.rmSync(stagingRoot, { recursive: true, force: true });
      fs.mkdirSync(stagingRoot, { recursive: true });
      const zipPath = path.join(stagingRoot, `wolf-mfd-v${manifest.version}.zip`);
      fs.writeFileSync(zipPath, zipBuf);
      const stagingDir = path.join(stagingRoot, 'extracted');
      await extractZip(zipPath, stagingDir);
      const stagedFiles = walkStaging(stagingDir).sort();
      const expected = [...validation.files].sort();
      if (JSON.stringify(stagedFiles) !== JSON.stringify(expected)) {
        throw new Error('解壓檔案清單與 zip 目錄不一致，已拒絕');
      }

      const deletions = planDeletions(manifest.deletions, stagedFiles);
      const backup = this.createBackup(manifest, stagedFiles, deletions);
      try {
        for (const rel of stagedFiles) {
          const dest = path.join(this.opts.projectRoot, ...rel.split('/'));
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.copyFileSync(path.join(stagingDir, ...rel.split('/')), dest);
        }
        for (const rel of deletions) {
          fs.rmSync(path.join(this.opts.projectRoot, ...rel.split('/')), { force: true });
        }
        if (manifest.dependenciesChanged) {
          this.setStatus({ state: 'installing', message: '執行 npm install 中（相依變更）…' });
          const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
          await execFileP(npmCmd, ['install'], this.opts.projectRoot, 600000);
        }
      } catch (e) {
        // 套用失敗自動回復上一版，不重啟。
        try { this.restoreBackup(backup); } catch { /* 回復失敗保留備份供手動回復 */ }
        throw new Error(`套用失敗已回復上一版：${e instanceof Error ? e.message : String(e)}`);
      }
      fs.rmSync(stagingRoot, { recursive: true, force: true });
      const done = this.setStatus({
        state: 'restarting', backupVersion: backup.fromVersion,
        message: `已更新至 v${manifest.version}，重啟中…`,
      });
      this.scheduleRestart(`updated to v${manifest.version}`);
      return done;
    } catch (e) {
      return this.setStatus({
        state: 'error',
        backupVersion: this.readBackup()?.fromVersion ?? null,
        message: e instanceof Error ? e.message : String(e),
      });
    } finally {
      this.busy = false;
    }
  }

  /** 備份將被覆寫/刪除的既有檔案至 userData/update-backup（只保留上一版）。 */
  private createBackup(
    manifest: UpdateManifest, stagedFiles: string[], deletions: string[],
  ): BackupRecord {
    const dir = this.backupDir();
    fs.rmSync(dir, { recursive: true, force: true });
    const filesDir = path.join(dir, 'files');
    fs.mkdirSync(filesDir, { recursive: true });
    const backedUpFiles: string[] = [];
    const addedFiles: string[] = [];
    for (const rel of stagedFiles) {
      const src = path.join(this.opts.projectRoot, ...rel.split('/'));
      if (fs.existsSync(src) && fs.statSync(src).isFile()) {
        const dest = path.join(filesDir, ...rel.split('/'));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(src, dest);
        backedUpFiles.push(rel);
      } else {
        addedFiles.push(rel);
      }
    }
    const deletedFiles: string[] = [];
    for (const rel of deletions) {
      const src = path.join(this.opts.projectRoot, ...rel.split('/'));
      if (fs.existsSync(src) && fs.statSync(src).isFile()) {
        const dest = path.join(filesDir, ...rel.split('/'));
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(src, dest);
        deletedFiles.push(rel);
        if (!backedUpFiles.includes(rel)) backedUpFiles.push(rel);
      }
    }
    const record: BackupRecord = {
      fromVersion: this.opts.currentVersion,
      toVersion: manifest.version,
      createdAt: Date.now(),
      backedUpFiles, addedFiles, deletedFiles,
      dependenciesChanged: manifest.dependenciesChanged,
    };
    fs.writeFileSync(path.join(dir, 'backup.json'), JSON.stringify(record, null, 2), 'utf8');
    return record;
  }

  private restoreBackup(record: BackupRecord): void {
    const filesDir = path.join(this.backupDir(), 'files');
    for (const rel of record.addedFiles) {
      fs.rmSync(path.join(this.opts.projectRoot, ...rel.split('/')), { force: true });
    }
    for (const rel of record.backedUpFiles) {
      const src = path.join(filesDir, ...rel.split('/'));
      if (!fs.existsSync(src)) continue;
      const dest = path.join(this.opts.projectRoot, ...rel.split('/'));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(src, dest);
    }
  }

  /** 回復上一版並重啟。 */
  async rollback(): Promise<UpdateStatus> {
    if (this.busy) return this.status;
    if (this.opts.packaged) {
      // TASK-014: portable .exe 無程式內回復；不碰任何檔案。
      return this.setStatus({
        state: 'error',
        message: '打包版 portable .exe 不支援程式內回復上一版，請至 GitHub Releases 下載舊版 portable .exe',
      });
    }
    const record = this.readBackup();
    if (!record) {
      return this.setStatus({ state: 'error', message: '無上一版備份可回復' });
    }
    this.busy = true;
    try {
      this.setStatus({ state: 'installing', message: `回復至 v${record.fromVersion} 中…` });
      this.restoreBackup(record);
      const done = this.setStatus({
        state: 'restarting', backupVersion: record.fromVersion,
        message: `已回復至 v${record.fromVersion}，重啟中…${record.dependenciesChanged ? '（相依曾變更，如啟動異常請手動 npm install）' : ''}`,
      });
      this.scheduleRestart(`rolled back to v${record.fromVersion}`);
      return done;
    } catch (e) {
      return this.setStatus({
        state: 'error',
        message: `回復失敗：${e instanceof Error ? e.message : String(e)}`,
      });
    } finally {
      this.busy = false;
    }
  }

  /** 寫重啟診斷 log（userData/update-restart.log，遮個人路徑，失敗不拋錯）。 */
  private appendRestartLog(message: string): void {
    try {
      fs.mkdirSync(this.opts.userDataDir, { recursive: true });
      const logPath = path.join(this.opts.userDataDir, RESTART_LOG_NAME);
      try {
        if (fs.statSync(logPath).size > RESTART_LOG_MAX_BYTES) fs.truncateSync(logPath, 0);
      } catch { /* log 不存在 */ }
      const stamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
      const safe = redactRestartLogText(message, [
        this.opts.projectRoot, this.opts.userDataDir, logPath,
        this.opts.portableExePath ?? '',
        path.join(this.opts.userDataDir, 'update-staging'),
      ]);
      fs.appendFileSync(logPath, `${stamp} [main] ${safe}\n`, 'utf8');
    } catch { /* log 寫入失敗不阻塞重啟 */ }
  }

  /**
   * 重啟：spawn detached PowerShell helper，等舊程序樹（Electron + 子程序
   * + dev.mjs/npm/bat 祖先鏈）全部退出後，以 cmd /c 在專案根目錄啟動
   * Start Wolf MFD.bat。只等待、不批次殺 node/electron。
   *
   * v0.1.49 修「更新後關閉未重啟」：舊版只等 Electron 主 pid、固定 600ms
   * 後退出（未確認 helper 真的 spawn 成功，spawn error 無 handler）、
   * Start-Process 靠 .bat 檔案關聯、stdio ignore + catch 吞錯且無 log，
   * helper 被舊主控台關閉連帶結束或新 bat 與舊程序樹競態時靜默失敗。
   * 現在：確認 helper spawn 後才 quitApp；helper 等完整程序樹；明確
   * cmd /c + WorkingDirectory + Normal 視窗 + 失敗重試；全程寫
   * userData/update-restart.log（遮個人路徑）；helper 啟動失敗則不退出，
   * 狀態列明示手動重開與 log 位置，可診斷。
   */
  private scheduleRestart(reason: string): void {
    const root = this.opts.projectRoot;
    const bat = path.join(root, 'Start Wolf MFD.bat');
    const logPath = path.join(this.opts.userDataDir, RESTART_LOG_NAME);
    const platform = this.opts.platform ?? process.platform;
    this.appendRestartLog(`restart scheduled (${reason})`);
    if (platform !== 'win32') {
      this.appendRestartLog('non-Windows platform: quitting without restart helper');
      setTimeout(() => this.opts.quitApp(), 600);
      return;
    }
    if (!fs.existsSync(bat)) {
      this.appendRestartLog('ERROR: Start Wolf MFD.bat not found in project folder; not quitting');
      this.setStatus({
        state: 'error',
        message: `更新已套用，但找不到 Start Wolf MFD.bat，無法自動重啟。請手動關閉後重新啟動；診斷 log：userData/${RESTART_LOG_NAME}`,
      });
      return;
    }
    let child: ReturnType<typeof spawn>;
    try {
      const script = buildRestartHelperScript({ pid: this.opts.pid ?? process.pid });
      const spawnImpl = this.opts.spawnImpl ?? spawn;
      child = spawnImpl('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script,
      ], {
        detached: true, stdio: 'ignore', windowsHide: true, cwd: root,
        env: {
          ...process.env,
          WOLF_RESTART_BAT: bat, WOLF_RESTART_DIR: root, WOLF_RESTART_LOG: logPath,
        },
      });
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      this.appendRestartLog(`ERROR: restart helper spawn threw: ${detail}`);
      this.setStatus({
        state: 'error',
        message: `更新已套用，但自動重啟 helper 啟動失敗（${redactRestartLogText(detail, [root, this.opts.userDataDir])}）。請手動關閉後以 Start Wolf MFD.bat 重開；診斷 log：userData/${RESTART_LOG_NAME}`,
      });
      return;
    }
    let settled = false;
    const confirmTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      this.appendRestartLog('helper spawn not confirmed within 5s; quitting anyway (helper may still run)');
      try { child.unref(); } catch { /* ignore */ }
      this.opts.quitApp();
    }, 5000);
    child.once('error', (e: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(confirmTimer);
      this.appendRestartLog(`ERROR: restart helper failed to spawn: ${e.message}`);
      this.setStatus({
        state: 'error',
        message: `更新已套用，但自動重啟 helper 啟動失敗（${redactRestartLogText(e.message, [root, this.opts.userDataDir])}）。請手動關閉後以 Start Wolf MFD.bat 重開；診斷 log：userData/${RESTART_LOG_NAME}`,
      });
    });
    child.once('spawn', () => {
      if (settled) return;
      settled = true;
      clearTimeout(confirmTimer);
      this.appendRestartLog(`helper spawned (pid ${child.pid ?? 'unknown'}); quitting app`);
      try { child.unref(); } catch { /* ignore */ }
      setTimeout(() => this.opts.quitApp(), 300);
    });
  }

  /**
   * TASK-014: spawn detached PowerShell swap helper（等舊程序樹退出
   * 後備份 .old、換入新 portable .exe 並重啟）。spawn 確認後才
   * quitApp；target/staged 不存在或 spawn 失敗則不退出、狀態明示
   * 錯誤與診斷 log。路徑經 env 傳遞，清 PSModulePath 防 PS7 污染。
   */
  private schedulePortableSwapRestart(
    stagedExePath: string, version: string,
  ): void {
    const targetExe = (this.opts.portableExePath ?? '').trim();
    const logPath = path.join(this.opts.userDataDir, RESTART_LOG_NAME);
    this.appendRestartLog(`portable swap scheduled (updated to v${version})`);
    if (!targetExe || !fs.existsSync(targetExe)
      || !fs.existsSync(stagedExePath)) {
      this.appendRestartLog(
        'ERROR: portable target exe or staged exe not found; not quitting',
      );
      this.setStatus({
        state: 'error',
        message: `新版 portable .exe 已下載驗證，但找不到目前的 portable .exe 或暫存檔，無法自動替換。請至 GitHub Releases 手動下載；診斷 log：userData/${RESTART_LOG_NAME}`,
      });
      return;
    }
    let child: ReturnType<typeof spawn>;
    try {
      const script = buildPortableSwapHelperScript({
        pid: this.opts.pid ?? process.pid,
      });
      const spawnImpl = this.opts.spawnImpl ?? spawn;
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        WOLF_SWAP_TARGET_EXE: targetExe,
        WOLF_SWAP_NEW_EXE: stagedExePath,
        WOLF_SWAP_LOG: logPath,
      };
      delete env.PSModulePath;
      child = spawnImpl('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script,
      ], {
        detached: true, stdio: 'ignore', windowsHide: true,
        cwd: path.dirname(targetExe), env,
      });
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e);
      this.appendRestartLog(`ERROR: portable swap helper spawn threw: ${detail}`);
      this.setStatus({
        state: 'error',
        message: `新版 portable .exe 已下載驗證，但替換 helper 啟動失敗（${redactRestartLogText(detail, [targetExe, stagedExePath, this.opts.userDataDir,
          path.dirname(targetExe), this.opts.projectRoot])}）。請至 GitHub Releases 手動下載；診斷 log：userData/${RESTART_LOG_NAME}`,
      });
      return;
    }
    let settled = false;
    const confirmTimer = setTimeout(() => {
      if (settled) return;
      settled = true;
      this.appendRestartLog('swap helper spawn not confirmed within 5s; quitting anyway (helper may still run)');
      try { child.unref(); } catch { /* ignore */ }
      this.opts.quitApp();
    }, 5000);
    child.once('error', (e: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(confirmTimer);
      this.appendRestartLog(`ERROR: portable swap helper failed to spawn: ${e.message}`);
      this.setStatus({
        state: 'error',
        message: `新版 portable .exe 已下載驗證，但替換 helper 啟動失敗（${redactRestartLogText(e.message, [targetExe, stagedExePath, this.opts.userDataDir,
          path.dirname(targetExe), this.opts.projectRoot])}）。請至 GitHub Releases 手動下載；診斷 log：userData/${RESTART_LOG_NAME}`,
      });
    });
    child.once('spawn', () => {
      if (settled) return;
      settled = true;
      clearTimeout(confirmTimer);
      this.appendRestartLog(`swap helper spawned (pid ${child.pid ?? 'unknown'}); quitting app`);
      try { child.unref(); } catch { /* ignore */ }
      setTimeout(() => this.opts.quitApp(), 300);
    });
  }
}
