// 艦船減速資料集：型別、schema 驗證、patch 版號解析、船名比對。
// 內建資料由 scripts/build-ship-data.mjs 離線整理（FleetYards 公開 API + SCMDB 版本清單）。
// 缺值保留 null，不編造；verticalAccelMps2 來源未提供時為 null。
import bundled from './shipData.json';

export interface ShipDataEntry {
  name: string;
  slug: string;
  scIdentifier: string | null;
  massKg: number | null;
  mainAccelMps2: number | null;
  retroAccelMps2: number | null;
  verticalAccelMps2: number | null;
  scmSpeedMps: number | null;
}

export interface ShipDataset {
  schemaVersion: number;
  patch: string | null;
  fetchedAt: string;
  sources: string[];
  notes?: string;
  ships: ShipDataEntry[];
}

export const BUNDLED_SHIP_DATA = bundled as unknown as ShipDataset;

/** 偵測失敗時的保守預設減速度（m/s²），UI 必須標示為預設值。 */
export const CONSERVATIVE_DECEL_MPS2 = 10;

const numOrNull = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;

/** 驗證遠端/快取資料集 schema；不符回傳 null（沿用舊版）。 */
export function validateShipDataset(raw: unknown): ShipDataset | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  if (d.schemaVersion !== 1 || !Array.isArray(d.ships) || d.ships.length === 0) return null;
  const ships: ShipDataEntry[] = [];
  for (const item of d.ships) {
    if (!item || typeof item !== 'object') return null;
    const s = item as Record<string, unknown>;
    if (typeof s.name !== 'string' || !s.name.trim()) return null;
    ships.push({
      name: s.name,
      slug: typeof s.slug === 'string' ? s.slug : '',
      scIdentifier: typeof s.scIdentifier === 'string' ? s.scIdentifier : null,
      massKg: numOrNull(s.massKg),
      mainAccelMps2: numOrNull(s.mainAccelMps2),
      retroAccelMps2: numOrNull(s.retroAccelMps2),
      verticalAccelMps2: numOrNull(s.verticalAccelMps2),
      scmSpeedMps: numOrNull(s.scmSpeedMps),
    });
  }
  return {
    schemaVersion: 1,
    patch: typeof d.patch === 'string' ? parsePatchVersion(d.patch) : null,
    fetchedAt: typeof d.fetchedAt === 'string' ? d.fetchedAt : '',
    sources: Array.isArray(d.sources) ? d.sources.filter((x): x is string => typeof x === 'string') : [],
    notes: typeof d.notes === 'string' ? d.notes : undefined,
    ships,
  };
}

/** 解析 patch 版號：'4.10.3-live.13165946' / '4.10.3 (13165946)' → '4.10.3'（忽略 build 號）。 */
export function parsePatchVersion(version: string): string | null {
  const m = String(version).match(/(\d+)\.(\d+)\.(\d+)/);
  return m ? `${m[1]}.${m[2]}.${m[3]}` : null;
}

export function comparePatch(a: string | null, b: string | null): number {
  if (!a && !b) return 0;
  if (!a) return -1;
  if (!b) return 1;
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

/** 從 SCMDB versions.json 內容取最新 LIVE patch（忽略 build 號）。 */
export function latestLivePatchFromScmdb(raw: unknown): string | null {
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as { versions?: unknown })?.versions)
      ? ((raw as { versions: unknown[] }).versions)
      : [];
  let best: string | null = null;
  for (const item of list) {
    const v = typeof item === 'string'
      ? item
      : typeof (item as { version?: unknown })?.version === 'string'
        ? (item as { version: string }).version
        : '';
    if (!/-live/i.test(v)) continue;
    const patch = parsePatchVersion(v);
    if (patch && comparePatch(patch, best) > 0) best = patch;
  }
  return best;
}

export function normalizeShipName(name: string): string {
  return name
    .replace(/\(SIM\)/gi, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const ROMAN = new Set(['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x']);
const TRAILING_TAGS = new Set(['gs', 'pu', 'sim']);

/**
 * 船名 token 化：去製造商底線前綴（RSI_/DRAK_/AEGS_ 等 3–4 字母）、
 * 尾綴標籤（_GS/_PU）、Mk 代號（Mk IV / Mk5 / mkiv），底線轉空格後拆詞。
 * 例：RSI_Constellation_Taurus_GS → [constellation, taurus]；
 *     Constellation Mk IV Taurus → [constellation, taurus]。
 */
export function shipNameTokens(raw: string): string[] {
  let name = raw.trim();
  // 製造商前綴只認底線形式，避免誤刪 F7C 等型號詞
  name = name.replace(/^[a-z]{3,4}_/i, '');
  const parts = normalizeShipName(name).split(' ').filter(Boolean);
  const tokens: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const t = parts[i];
    if (TRAILING_TAGS.has(t) && i === parts.length - 1) continue;
    if (t === 'mk') {
      if (i + 1 < parts.length && (ROMAN.has(parts[i + 1]) || /^\d+$/.test(parts[i + 1]))) i++;
      continue;
    }
    if (/^mk(?:\d+|i{1,3}|iv|v|vi{0,3}|ix|x)$/.test(t)) continue;
    tokens.push(t);
  }
  return tokens;
}

/**
 * 船名比對：精確 → scIdentifier 精確 → token 子集比對。
 * 子集比對要求一邊 token 全被另一邊涵蓋（涵蓋率最高者勝），
 * 平手（多候選同分）回傳 null 避免誤配；單 token 只接受精確同名。
 */
export function findShip(dataset: ShipDataset, shipName: string | null | undefined): ShipDataEntry | null {
  if (!shipName) return null;
  const needle = normalizeShipName(shipName);
  if (!needle) return null;
  const exact = dataset.ships.find((s) => normalizeShipName(s.name) === needle);
  if (exact) return exact;
  const byId = dataset.ships.find(
    (s) => s.scIdentifier && normalizeShipName(s.scIdentifier) === needle,
  );
  if (byId) return byId;

  const needleTokens = shipNameTokens(shipName);
  if (needleTokens.length === 0) return null;
  const needleSet = new Set(needleTokens);

  let best: ShipDataEntry | null = null;
  let bestScore = -1;
  let tied = false;
  for (const ship of dataset.ships) {
    const candSets = [shipNameTokens(ship.name)];
    if (ship.scIdentifier) candSets.push(shipNameTokens(ship.scIdentifier));
    for (const cand of candSets) {
      if (cand.length === 0) continue;
      const candSet = new Set(cand);
      const matched = [...candSet].filter((t) => needleSet.has(t)).length;
      if (matched === 0) continue;
      const candCovered = matched === candSet.size;
      const needleCovered = matched === needleSet.size;
      if (!candCovered && !needleCovered) continue;
      if (matched < 2 && !(candSet.size === 1 && needleSet.size === 1)) continue;
      // 分數：涵蓋 token 數優先，其次雙方涵蓋率，避免短名搶配長名
      const score = matched * 100 + (matched / candSet.size) * 10 + matched / needleSet.size;
      if (score > bestScore) {
        bestScore = score;
        best = ship;
        tied = false;
      } else if (score === bestScore && best !== ship) {
        tied = true;
      }
    }
  }
  return tied ? null : best;
}
