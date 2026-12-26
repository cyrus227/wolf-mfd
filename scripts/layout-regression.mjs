// Entry point for `npm run test:layout`: verify the build exists,
// then run the offscreen Electron harness and forward its exit code.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const required = [
  path.join(ROOT, 'dist', 'renderer', 'mfd.html'),
  path.join(ROOT, 'dist', 'shared', 'simulator.js'),
  path.join(ROOT, 'dist', 'shared', 'types.js'),
];
const missing = required.filter((file) => !existsSync(file));
if (missing.length > 0) {
  console.error('Layout regression needs a production build first: run `npm run build`.');
  for (const file of missing) {
    console.error(`  missing: ${path.relative(ROOT, file)}`);
  }
  process.exit(1);
}

const child = spawn(
  electronPath,
  [path.join(ROOT, 'scripts', 'layout-electron-main.cjs')],
  { stdio: 'inherit' },
);
child.on('error', (err) => {
  console.error(`failed to launch electron: ${err.message}`);
  process.exit(1);
});
child.on('exit', (code, signal) => {
  if (signal) {
    console.error(`electron exited with signal ${signal}`);
    process.exit(1);
  }
  process.exit(code ?? 1);
});
