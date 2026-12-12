import { describe, expect, it } from 'vitest';
import {
  BUNDLED_SHIP_DATA, comparePatch, findShip, latestLivePatchFromScmdb,
  parsePatchVersion, validateShipDataset,
} from '../src/shared/shipData';

describe('patch 版號解析', () => {
  it('忽略 build 號', () => {
    expect(parsePatchVersion('4.10.3-live.13165946')).toBe('4.10.3');
    expect(parsePatchVersion('4.10.3 (13165946)')).toBe('4.10.3');
    expect(parsePatchVersion('nope')).toBeNull();
  });
  it('版號比較', () => {
    expect(comparePatch('4.10.3', '4.10.2')).toBeGreaterThan(0);
    expect(comparePatch('4.9.9', '4.10.0')).toBeLessThan(0);
    expect(comparePatch(null, '4.10.0')).toBeLessThan(0);
  });
  it('SCMDB 版本清單取最新 LIVE', () => {
    const raw = [
      { version: '4.10.2-live.12881860' },
      { version: '5.0.0-ptu.13416434' },
      { version: '4.10.3-live.13165946' },
    ];
    expect(latestLivePatchFromScmdb(raw)).toBe('4.10.3');
    expect(latestLivePatchFromScmdb([])).toBeNull();
  });
});

describe('資料集 schema', () => {
  it('內建資料集有效且涵蓋常用船', () => {
    const validated = validateShipDataset(BUNDLED_SHIP_DATA);
    expect(validated).not.toBeNull();
    expect(BUNDLED_SHIP_DATA.ships.length).toBeGreaterThan(150);
    for (const name of ['Cutlass Black', 'Corsair', 'Ironclad', 'RAFT']) {
      const found = findShip(BUNDLED_SHIP_DATA, name);
      expect(found, name).not.toBeNull();
      expect(found!.retroAccelMps2).not.toBeNull();
    }
  });
  it('schema 不符回傳 null', () => {
    expect(validateShipDataset(null)).toBeNull();
    expect(validateShipDataset({ schemaVersion: 2, ships: [] })).toBeNull();
    expect(validateShipDataset({ schemaVersion: 1, ships: [{ name: 3 }] })).toBeNull();
  });
  it('缺值保留 null 不編造', () => {
    const d = validateShipDataset({
      schemaVersion: 1, patch: '4.10.3-live.1', fetchedAt: '2026-12-12', sources: [],
      ships: [{ name: 'X', slug: 'x', retroAccelMps2: 'fast' }],
    });
    expect(d!.patch).toBe('4.10.3');
    expect(d!.ships[0].retroAccelMps2).toBeNull();
  });
});

describe('船名比對', () => {
  it('精確、廠商前綴、SIM 後綴', () => {
    expect(findShip(BUNDLED_SHIP_DATA, 'Cutlass Black')?.name).toBe('Cutlass Black');
    expect(findShip(BUNDLED_SHIP_DATA, 'Drake Cutlass Black')?.name).toBe('Cutlass Black');
    expect(findShip(BUNDLED_SHIP_DATA, 'Cutlass Black (SIM)')?.name).toBe('Cutlass Black');
    expect(findShip(BUNDLED_SHIP_DATA, 'No Such Ship')).toBeNull();
    expect(findShip(BUNDLED_SHIP_DATA, null)).toBeNull();
  });
  it('實機 class_name：去製造商前綴/尾綴、忽略 Mk 代號', () => {
    // 2026-12-13 實機截圖：RSI_Constellation_Taurus_GS，資料集為 Constellation Mk IV Taurus
    expect(findShip(BUNDLED_SHIP_DATA, 'RSI_Constellation_Taurus_GS')?.name)
      .toBe('Constellation Mk IV Taurus');
    expect(findShip(BUNDLED_SHIP_DATA, 'rsi_constellation_andromeda_gs')?.name)
      .toBe('Constellation Mk IV Andromeda');
    expect(findShip(BUNDLED_SHIP_DATA, 'DRAK_Cutlass_Black')?.name).toBe('Cutlass Black');
    expect(findShip(BUNDLED_SHIP_DATA, 'ANVL_Asgard')?.name).toBe('Asgard');
    expect(findShip(BUNDLED_SHIP_DATA, 'Constellation Taurus')?.name)
      .toBe('Constellation Mk IV Taurus');
  });
  it('模糊名稱不誤配：多候選平手回 null', () => {
    expect(findShip(BUNDLED_SHIP_DATA, 'Constellation')).toBeNull();
    expect(findShip(BUNDLED_SHIP_DATA, 'Cutlass')).toBeNull();
    expect(findShip(BUNDLED_SHIP_DATA, 'RSI_Constellation_GS')).toBeNull();
  });
});
