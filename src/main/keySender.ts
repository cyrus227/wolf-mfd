import { execFile } from 'node:child_process';
import {
  CockpitButtonId, CockpitKeyBinding, KeySendMode, KeySendResult, isCockpitButtonId,
} from '../shared/keyBindings';

// opt-in 一按一鍵送鍵（使用者已接受 ToS/帳號風險後啟用；預設關）。
// 硬限制：只接受四按鈕白名單、同時只送一鍵、500ms cooldown、無 queue/序列/
// 自動觸發；不用 TriggerAction、kernel driver、process injection、memory 讀寫。
// Windows 送鍵不加 native dependency：execFile powershell.exe，腳本只含
// 已驗證整數 VK/hold 與模式分支，嚴禁未驗證字串插值。

export const KEY_SEND_COOLDOWN_MS = 500;
const ALLOWED_MODIFIER_VKS = new Set([0x10, 0x11, 0x12, 0xa0, 0xa1, 0xa2, 0xa3, 0xa4, 0xa5]);

export interface CockpitPressGateInput {
  button: unknown;
  enabled: boolean;
  source: string | null | undefined;
  binding: CockpitKeyBinding | null | undefined;
  busy: boolean;
  lastStartedAt: number;
  now: number;
}

export type CockpitPressGateResult =
  | { ok: true; button: CockpitButtonId }
  | { ok: false; button: CockpitButtonId | 'unknown'; message: string };

/** 純函式 gate：白名單 / opt-in / 非 Simulator / 綁定可用 / busy / cooldown。 */
export function validateCockpitPress(input: CockpitPressGateInput): CockpitPressGateResult {
  if (!isCockpitButtonId(input.button)) {
    return { ok: false, button: 'unknown', message: '未知座艙按鈕，已拒絕' };
  }
  const button = input.button;
  if (!input.enabled) {
    return { ok: false, button, message: '一按一鍵未啟用（設定頁 opt-in 開啟）；目前為唯讀模式' };
  }
  if (input.source === 'simulator') {
    return { ok: false, button, message: 'Simulator 啟用中，不送鍵到遊戲' };
  }
  const b = input.binding;
  if (!b || b.button !== button || !b.available || b.vk === null
    || !Number.isInteger(b.vk) || b.vk < 1 || b.vk > 254
    || !b.modifiers.every((v) => ALLOWED_MODIFIER_VKS.has(v))
    || !Number.isInteger(b.holdMs) || b.holdMs < 30 || b.holdMs > 1000) {
    return { ok: false, button, message: b?.reason ?? '此按鈕無可用鍵盤綁定，已禁用' };
  }
  if (input.busy) {
    return { ok: false, button, message: '上一鍵送出中，不排隊（無序列）' };
  }
  if (input.now - input.lastStartedAt < KEY_SEND_COOLDOWN_MS) {
    return { ok: false, button, message: '送鍵冷卻中（500ms），請稍候再按' };
  }
  return { ok: true, button };
}

/** 同時只送一鍵 + cooldown 狀態（無 queue）。 */
export class KeySendGate {
  busy = false;
  lastStartedAt = 0;

  tryAcquire(now: number): boolean {
    if (this.busy || now - this.lastStartedAt < KEY_SEND_COOLDOWN_MS) return false;
    this.busy = true;
    this.lastStartedAt = now;
    return true;
  }

  release(): void { this.busy = false; }
}

export interface ValidatedKeyChord {
  modifiers: number[];
  vk: number;
  holdMs: number;
}

export function validateKeyChord(binding: CockpitKeyBinding): ValidatedKeyChord | null {
  if (!binding.available || binding.vk === null) return null;
  if (!Number.isInteger(binding.vk) || binding.vk < 1 || binding.vk > 254) return null;
  if (!binding.modifiers.every((v) => ALLOWED_MODIFIER_VKS.has(v))) return null;
  if (!Number.isInteger(binding.holdMs) || binding.holdMs < 30 || binding.holdMs > 1000) return null;
  return { modifiers: [...binding.modifiers], vk: binding.vk, holdMs: binding.holdMs };
}

/**
 * 組 PowerShell 腳本。輸入必須先經 validateKeyChord；此處再次驗證整數，
 * 腳本內只出現整數常數與模式分支，不插值任何外部字串。
 */
export function buildKeySendScript(mode: KeySendMode, chord: ValidatedKeyChord): string {
  const ints = [...chord.modifiers, chord.vk, chord.holdMs];
  if (!ints.every((v) => Number.isInteger(v) && v >= 0 && v <= 1000)
    || chord.vk < 1 || chord.vk > 254 || chord.holdMs < 30 || chord.holdMs > 1000
    || !chord.modifiers.every((v) => ALLOWED_MODIFIER_VKS.has(v))) {
    throw new Error('invalid key chord');
  }
  const modArray = chord.modifiers.length ? `@(${chord.modifiers.join(',')})` : '@()';
  const modeFlag = mode === 'postmessage' ? 0 : 1;
  return `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WolfKeySender {
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint uCode, uint uMapType);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  public static bool IsExtended(int vk) {
    switch (vk) {
      case 0x21: case 0x22: case 0x23: case 0x24: case 0x25: case 0x26:
      case 0x27: case 0x28: case 0x2D: case 0x2E: case 0x6F:
      case 0xA3: case 0xA5: return true;
      default: return false;
    }
  }
}
'@
$mode = ${modeFlag}
$modifiers = ${modArray}
$vk = ${chord.vk}
$holdMs = ${chord.holdMs}
$proc = Get-Process -Name 'StarCitizen' -ErrorAction SilentlyContinue |
  Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $proc) { Write-Output 'NO_WINDOW'; exit 2 }
$hwnd = [IntPtr]$proc.MainWindowHandle
$hasAlt = ($modifiers -contains 164) -or ($modifiers -contains 165) -or ($modifiers -contains 18)
function Send-Down([int]$code, [bool]$isMain) {
  if ($mode -eq 0) {
    $scan = [WolfKeySender]::MapVirtualKey([uint32]$code, 0)
    $ext = if ([WolfKeySender]::IsExtended($code)) { 1 } else { 0 }
    $lParam = [Int64](1 -bor ($scan -shl 16) -bor ($ext -shl 24))
    $msg = if ($hasAlt -and ($isMain -or $code -eq 164 -or $code -eq 165 -or $code -eq 18)) { 0x0104 } else { 0x0100 }
    return [WolfKeySender]::PostMessage($hwnd, [uint32]$msg, [IntPtr]$code, [IntPtr]$lParam)
  } else {
    $flags = if ([WolfKeySender]::IsExtended($code)) { 0x0001 } else { 0 }
    [WolfKeySender]::keybd_event([byte]$code, 0, [uint32]$flags, [UIntPtr]::Zero)
    return $true
  }
}
function Send-Up([int]$code, [bool]$isMain) {
  if ($mode -eq 0) {
    $scan = [WolfKeySender]::MapVirtualKey([uint32]$code, 0)
    $ext = if ([WolfKeySender]::IsExtended($code)) { 1 } else { 0 }
    $lParam = [Int64](1 -bor ($scan -shl 16) -bor ($ext -shl 24) -bor (1 -shl 30) -bor (1 -shl 31))
    $msg = if ($hasAlt -and ($isMain -or $code -eq 164 -or $code -eq 165 -or $code -eq 18)) { 0x0105 } else { 0x0101 }
    return [WolfKeySender]::PostMessage($hwnd, [uint32]$msg, [IntPtr]$code, [IntPtr]$lParam)
  } else {
    $flags = 0x0002
    if ([WolfKeySender]::IsExtended($code)) { $flags = $flags -bor 0x0001 }
    [WolfKeySender]::keybd_event([byte]$code, 0, [uint32]$flags, [UIntPtr]::Zero)
    return $true
  }
}
$delivered = $true
try {
  if ($mode -eq 1) {
    if (-not [WolfKeySender]::SetForegroundWindow($hwnd)) {
      Write-Output 'FOCUS_FAILED'; exit 3
    }
    Start-Sleep -Milliseconds 120
  }
  foreach ($m in $modifiers) { if (-not (Send-Down $m $false)) { $delivered = $false } }
  if (-not (Send-Down $vk $true)) { $delivered = $false }
  Start-Sleep -Milliseconds $holdMs
} finally {
  try { if (-not (Send-Up $vk $true)) { $delivered = $false } } catch { $delivered = $false }
  $rev = @($modifiers); [Array]::Reverse($rev)
  foreach ($m in $rev) {
    try { if (-not (Send-Up $m $false)) { $delivered = $false } } catch { $delivered = $false }
  }
}
if (-not $delivered) { Write-Output 'POST_FAILED'; exit 4 }
Write-Output 'OK'
`.trim();
}

const BUTTON_LABEL: Record<CockpitButtonId, string> = {
  gear: 'GEAR', vtol: 'VTOL', masterMode: 'MASTER MODE', qt: 'QT',
};

/** 實際送鍵。非 Windows / 找不到遊戲視窗明確失敗；postmessage 只回報已投遞。 */
export function sendCockpitKey(
  button: CockpitButtonId,
  binding: CockpitKeyBinding,
  mode: KeySendMode,
  platform: string = process.platform,
): Promise<KeySendResult> {
  const at = Date.now();
  const fail = (message: string): KeySendResult => ({ ok: false, message, mode, button, at });
  if (platform !== 'win32') return Promise.resolve(fail('送鍵僅支援 Windows'));
  const chord = validateKeyChord(binding);
  if (!chord) return Promise.resolve(fail(binding.reason ?? '此按鈕無可用鍵盤綁定，已禁用'));
  let script: string;
  try {
    script = buildKeySendScript(mode, chord);
  } catch {
    return Promise.resolve(fail('綁定驗證失敗，已拒絕送鍵'));
  }
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 10000, windowsHide: true },
      (err, stdout) => {
        const out = String(stdout ?? '').trim();
        if (!err && out.endsWith('OK')) {
          resolve({
            ok: true, mode, button, at,
            message: mode === 'postmessage'
              ? `已投遞 ${BUTTON_LABEL[button]}（${binding.label}，PostMessage）；遊戲是否接受未確認`
              : `已切換至遊戲並送出 ${BUTTON_LABEL[button]}（${binding.label}）`,
          });
          return;
        }
        if (out.includes('NO_WINDOW')) resolve(fail('找不到 StarCitizen 遊戲視窗，未送鍵'));
        else if (out.includes('FOCUS_FAILED')) resolve(fail('無法將遊戲視窗切至前景，未送鍵'));
        else if (out.includes('POST_FAILED')) resolve(fail('PostMessage 投遞失敗，未確認遊戲收到'));
        else resolve(fail('送鍵失敗（PowerShell 執行錯誤）'));
      },
    );
  });
}
