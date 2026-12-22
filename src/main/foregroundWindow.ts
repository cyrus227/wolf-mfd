import { ChildProcess, spawn } from 'node:child_process';

// Windows foreground-window monitor (TASK-010R): one long-lived hidden
// PowerShell helper polls GetForegroundWindow every ~500 ms and prints
// 1/0 when whether StarCitizen.exe is foreground changes. Fail closed
// (false) off-Windows, before start, or if the helper dies; never
// throws and never restarts in a tight loop. The script is a fixed
// literal — no interpolated user paths or strings.

/** Parse one helper stdout line: '1' -> true, '0' -> false, else null. */
export function parseForegroundLine(line: string): boolean | null {
  const trimmed = line.trim();
  if (trimmed === '1') return true;
  if (trimmed === '0') return false;
  return null;
}

const FOREGROUND_SCRIPT = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  'Add-Type -TypeDefinition @"',
  'using System;',
  'using System.Runtime.InteropServices;',
  'public static class WolfForeground {',
  '  [DllImport("user32.dll")]',
  '  public static extern IntPtr GetForegroundWindow();',
  '  [DllImport("user32.dll")]',
  '  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);',
  '}',
  '"@',
  '$last = $null',
  'while ($true) {',
  '  $value = 0',
  '  try {',
  '    $hwnd = [WolfForeground]::GetForegroundWindow()',
  '    if ($hwnd -ne [IntPtr]::Zero) {',
  '      $procId = [uint32]0',
  '      [void][WolfForeground]::GetWindowThreadProcessId($hwnd, [ref]$procId)',
  '      if ($procId -ne 0) {',
  '        $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue',
  "        if ($null -ne $proc -and $proc.ProcessName -ieq 'StarCitizen') { $value = 1 }",
  '      }',
  '    }',
  '  } catch { $value = 0 }',
  '  if ($null -eq $last -or $value -ne $last) {',
  '    [Console]::Out.WriteLine($value)',
  '    [Console]::Out.Flush()',
  '    $last = $value',
  '  }',
  '  Start-Sleep -Milliseconds 500',
  '}',
].join('\n');

export class ForegroundWindowMonitor {
  private child: ChildProcess | null = null;
  private foreground = false;
  private buffer = '';

  constructor(private onChange: (foreground: boolean) => void) {}

  isForeground(): boolean {
    return this.foreground;
  }

  start(): void {
    if (this.child || process.platform !== 'win32') return;
    try {
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', FOREGROUND_SCRIPT],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] },
      );
      this.child = child;
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => this.onData(chunk));
      child.on('error', () => this.onHelperGone());
      child.on('exit', () => this.onHelperGone());
    } catch {
      // Fail closed; overlay stays hidden in live mode.
      this.child = null;
      this.setForeground(false);
    }
  }

  stop(): void {
    const child = this.child;
    this.child = null;
    this.foreground = false;
    this.buffer = '';
    if (child && !child.killed) {
      try { child.kill(); } catch { /* already gone */ }
    }
  }

  private onData(chunk: string): void {
    this.buffer += chunk;
    let newline = this.buffer.indexOf('\n');
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline);
      this.buffer = this.buffer.slice(newline + 1);
      const parsed = parseForegroundLine(line);
      if (parsed !== null) this.setForeground(parsed);
      newline = this.buffer.indexOf('\n');
    }
  }

  private onHelperGone(): void {
    // No restart loop: a dead helper leaves the gate closed until the
    // app restarts; Simulator/test bypasses still work.
    this.child = null;
    this.buffer = '';
    this.setForeground(false);
  }

  private setForeground(value: boolean): void {
    if (value === this.foreground) return;
    this.foreground = value;
    try { this.onChange(value); } catch { /* broadcast must not crash */ }
  }
}
