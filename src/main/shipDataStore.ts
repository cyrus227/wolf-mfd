// 艦船資料集管理：內建保底 + userData 快取 + SCMDB patch 檢查 + 遠端 JSON 更新。
// Game.log 版號不可靠（常顯示 4.10.0），禁用；以 SCMDB 版本清單為準，忽略 build 號。
// 更新失敗一律沿用舊版，不影響飛行中功能。
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ShipDataStatus } from '../shared/types';
import {
  BUNDLED_SHIP_DATA, ShipDataset, comparePatch, latestLivePatchFromScmdb, validateShipDataset,
} from '../shared/shipData';

const SCMDB_VERSIONS_URL = 'https://scmdb.net/data/versions.json';
const FETCH_TIMEOUT_MS = 10000;

async function fetchJson(url: string): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'WolfMFD/0.1.17 (personal telemetry tool)' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export class ShipDataStore {
  dataset: ShipDataset = BUNDLED_SHIP_DATA;
  private latestPatch: string | null = null;
  private updateState: ShipDataStatus['updateState'] = 'idle';
  private message = '內建資料集';
  private checking = false;

  constructor(private cacheFile: string) {
    try {
      if (fs.existsSync(cacheFile)) {
        const cached = validateShipDataset(JSON.parse(fs.readFileSync(cacheFile, 'utf8')));
        if (cached && comparePatch(cached.patch, this.dataset.patch) >= 0) {
          this.dataset = cached;
          this.message = '已載入快取資料集';
        }
      }
    } catch { /* 快取損壞沿用內建 */ }
  }

  status(): ShipDataStatus {
    return {
      patch: this.dataset.patch,
      fetchedAt: this.dataset.fetchedAt,
      sources: this.dataset.sources,
      shipCount: this.dataset.ships.length,
      withDecelCount: this.dataset.ships.filter((s) => s.retroAccelMps2 !== null).length,
      shipNames: this.dataset.ships.map((s) => s.name),
      latestPatch: this.latestPatch,
      updateState: this.updateState,
      message: this.message,
    };
  }

  /**
   * 檢查 SCMDB 最新 LIVE patch；新於資料集時：
   * - 有遠端 URL：下載、驗證 schema、快取至 userData 後套用。
   * - 無 URL：只提示有新 patch，沿用現有資料集。
   */
  async checkForUpdate(updateUrl: string): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    this.updateState = 'checking';
    this.message = '檢查 SCMDB 最新 patch…';
    try {
      const versions = await fetchJson(SCMDB_VERSIONS_URL);
      this.latestPatch = latestLivePatchFromScmdb(versions);
      if (!this.latestPatch) throw new Error('SCMDB 版本清單無 LIVE 版號');
      if (comparePatch(this.latestPatch, this.dataset.patch) <= 0) {
        this.updateState = 'up-to-date';
        this.message = `資料集已是最新 patch ${this.dataset.patch ?? '--'}`;
        return;
      }
      if (!updateUrl.trim()) {
        this.updateState = 'update-available';
        this.message = `有新 patch ${this.latestPatch}（資料集 ${this.dataset.patch ?? '--'}）；未設定更新 URL，沿用現有資料集`;
        return;
      }
      const remote = validateShipDataset(await fetchJson(updateUrl.trim()));
      if (!remote) throw new Error('遠端資料集 schema 不符');
      if (comparePatch(remote.patch, this.dataset.patch) < 0) {
        throw new Error(`遠端資料集 patch ${remote.patch ?? '--'} 舊於現有 ${this.dataset.patch ?? '--'}`);
      }
      fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true });
      fs.writeFileSync(this.cacheFile, JSON.stringify(remote), 'utf8');
      this.dataset = remote;
      this.updateState = 'updated';
      this.message = `資料集已更新至 patch ${remote.patch ?? '--'}（${remote.ships.length} 艘）`;
    } catch (err) {
      this.updateState = 'error';
      this.message = `更新檢查失敗，沿用現有資料集：${err instanceof Error ? err.message : String(err)}`;
    } finally {
      this.checking = false;
    }
  }
}
