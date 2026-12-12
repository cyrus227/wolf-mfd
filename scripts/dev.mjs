// npm run dev：先建置 main/preload，再啟動 Vite dev server + Electron。
// 不需要先打包 .exe。Ctrl+C 結束全部。
// 只使用專案本地 node_modules 的 tsc/vite，禁止 npx 下載同名套件（例如錯誤的 tsc@2.0.4）。
import { spawn, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');

for (const [name, bin] of [['typescript', tscBin], ['vite', viteBin]]) {
  if (!existsSync(bin)) {
    console.error(`[dev] 缺少本地 ${name}：${bin}`);
    console.error('[dev] 請先執行：npm install --ignore-scripts');
    process.exit(1);
  }
}

console.log('[dev] 建置 main/preload（tsc）…');
execFileSync(process.execPath, [tscBin, '-p', 'tsconfig.main.json'], { stdio: 'inherit', cwd: root });

const vite = spawn(process.execPath, [viteBin, '--port', '5173', '--strictPort'], { stdio: 'inherit', cwd: root });

// 等 Vite 就緒
const waitForVite = async () => {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch('http://localhost:5173/mfd.html');
      if (res.ok) return;
    } catch { /* 尚未就緒 */ }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('Vite dev server 啟動逾時');
};

await waitForVite();
console.log('[dev] 啟動 Electron…');
const electronPath = require('electron');
const electron = spawn(electronPath, ['.'], {
  stdio: 'inherit',
  cwd: root,
  env: { ...process.env, VITE_DEV_SERVER_URL: 'http://localhost:5173' },
});

let shuttingDown = false;
const shutdown = (code = 0) => { if (shuttingDown) return; shuttingDown = true; vite.kill(); electron.kill(); process.exit(code); };
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
// Electron 結束（關閉 MFD）→ 殺 vite 並以 0 結束，.bat 黑窗隨之關閉不 pause
electron.on('exit', (code) => shutdown(code ?? 0));
