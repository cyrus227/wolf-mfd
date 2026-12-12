// 離線整理艦船減速資料集：FleetYards 公開 API（低頻率、2 個請求）+ SCMDB 版本清單。
// 用法：node scripts/build-ship-data.mjs
// 輸出：src/shared/shipData.json（標明 patch、來源、抓取日期；缺值保留 null，不編造）
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const UA = { 'User-Agent': 'WolfMFD/0.1.17 (personal telemetry tool; dataset build)' };

async function getJson(url) {
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.json();
}

function parsePatch(version) {
  const m = String(version).match(/(\d+)\.(\d+)\.(\d+)/);
  return m ? `${m[1]}.${m[2]}.${m[3]}` : null;
}

async function latestLivePatch() {
  const versions = await getJson('https://scmdb.net/data/versions.json');
  const list = Array.isArray(versions) ? versions : versions.versions ?? [];
  const live = list
    .map((v) => (typeof v === 'string' ? v : v.version ?? v.name ?? ''))
    .filter((v) => /-live/i.test(v))
    .map(parsePatch)
    .filter(Boolean)
    .sort((a, b) => a.split('.').map(Number).reduce((acc, n, i) => acc + n * 1000 ** (2 - i), 0)
      - b.split('.').map(Number).reduce((acc, n, i) => acc + n * 1000 ** (2 - i), 0));
  return live[live.length - 1] ?? null;
}

const patch = await latestLivePatch();
const ships = [];
let page = 1;
let totalPages = 1;
while (page <= totalPages) {
  const data = await getJson(`https://api.fleetyards.net/v1/models?perPage=240&page=${page}`);
  totalPages = data.meta?.pagination?.totalPages ?? 1;
  for (const m of data.items ?? []) {
    if (!m.inGame || m.productionStatus !== 'flight-ready') continue;
    if (m.metrics?.isGroundVehicle) continue;
    ships.push({
      name: m.name,
      slug: m.slug,
      scIdentifier: m.scIdentifier ?? null,
      massKg: m.metrics?.mass ?? null,
      mainAccelMps2: m.speeds?.mainAcceleration ?? null,
      retroAccelMps2: m.speeds?.retroAcceleration ?? null,
      // FleetYards API 未提供垂直（up）加速度；保留 null，煞車模型以 retro 保守估算並標示。
      verticalAccelMps2: null,
      scmSpeedMps: m.speeds?.scmSpeed ?? null,
    });
  }
  page += 1;
}
ships.sort((a, b) => a.name.localeCompare(b.name));

const dataset = {
  schemaVersion: 1,
  patch,
  fetchedAt: new Date().toISOString().slice(0, 10),
  sources: [
    'https://api.fleetyards.net/v1/models (FleetYards public API)',
    'https://scmdb.net/data/versions.json (SCMDB version list)',
  ],
  notes: 'retroAccelMps2/mainAccelMps2 from FleetYards speeds (thruster thrust / mass). verticalAccelMps2 not provided by source; null = missing, braking model falls back to retro acceleration as a conservative estimate.',
  ships,
};
writeFileSync(join(root, 'src/shared/shipData.json'), `${JSON.stringify(dataset, null, 1)}\n`);
const withDecel = ships.filter((s) => s.retroAccelMps2 !== null).length;
console.log(`patch=${patch} ships=${ships.length} withRetroAccel=${withDecel}`);
for (const key of ['Cutlass Black', 'Corsair', 'Ironclad', 'RAFT']) {
  console.log(key, ships.filter((s) => s.name.includes(key)).map((s) => `${s.name}:${s.retroAccelMps2}`).join(', ') || 'MISSING');
}
