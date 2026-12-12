import { spawn, ChildProcess } from 'node:child_process';

// Windows SAPI 離線朗讀（renderer 無任何 speechSynthesis voice 時的最後 fallback）。
// 安全：台詞經環境變數傳遞，不拼進 shell 字串；先淨化為英文/數字/基本標點並限長。

export function sanitizeSpeechText(text: string): string {
  return text
    .replace(/[^A-Za-z0-9\s.,'-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

const SAPI_SCRIPT = [
  'Add-Type -AssemblyName System.Speech;',
  '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;',
  '$en = $s.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like "en*" } | Select-Object -First 1;',
  'if ($en) { $s.SelectVoice($en.VoiceInfo.Name) }',
  '$s.Rate = -1;',
  '$s.Volume = [int]$env:WOLF_TTS_VOLUME;',
  '$s.Speak($env:WOLF_TTS_TEXT);',
  '$s.Dispose();',
].join(' ');

let current: ChildProcess | null = null;

export function cancelSystemTts(): void {
  try { current?.kill(); } catch { /* 已結束 */ }
  current = null;
}

/** 以 Windows SAPI 朗讀英文台詞；非 Windows 或失敗回傳 false。 */
export function speakSystemTts(text: string, volume: number): Promise<boolean> {
  const clean = sanitizeSpeechText(text);
  if (process.platform !== 'win32' || !clean) return Promise.resolve(false);
  cancelSystemTts();
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok: boolean) => { if (!done) { done = true; resolve(ok); } };
    try {
      const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SAPI_SCRIPT], {
        windowsHide: true,
        env: {
          ...process.env,
          WOLF_TTS_TEXT: clean,
          WOLF_TTS_VOLUME: String(Math.round(Math.max(0, Math.min(1, volume)) * 100)),
        },
      });
      current = child;
      const timer = setTimeout(() => { try { child.kill(); } catch { /* ignore */ } finish(false); }, 15000);
      child.on('error', () => { clearTimeout(timer); finish(false); });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (current === child) current = null;
        finish(code === 0);
      });
    } catch {
      finish(false);
    }
  });
}
