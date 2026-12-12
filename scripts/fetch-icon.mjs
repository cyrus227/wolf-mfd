// 下載使用者 GitHub 頭像作 Wolf MFD 圖示（repo 不含 binary 時執行一次）。
import { writeFileSync, mkdirSync } from 'node:fs';
const url = 'https://github.com/cyrus227.png?size=512';
const res = await fetch(url);
if (!res.ok) throw new Error(`下載失敗 ${res.status}`);
mkdirSync('resources', { recursive: true });
writeFileSync('resources/icon.png', Buffer.from(await res.arrayBuffer()));
writeFileSync('resources/tray.png', Buffer.from(await (await fetch(url)).arrayBuffer()));
console.log('icon 已寫入 resources/icon.png / tray.png');
