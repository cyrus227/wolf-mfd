import { describe, expect, it } from 'vitest';
import { parseShardDisplay, parseShardRegion, shardChipLabel } from '../src/shared/shard';
import { mapGrpcMessage } from '../src/main/telemetry/grpcClient';
import { parseShardLogLine } from '../src/main/telemetry/gameLogWatcher';

describe('shard region 解析', () => {
  it('已知前綴', () => {
    expect(parseShardRegion('EU-410')).toBe('EU');
    expect(parseShardRegion('au_20')).toBe('AUS');
    expect(parseShardRegion('APAC-3')).toBe('ASIA');
  });
  it('未知前綴不編造', () => {
    expect(parseShardRegion('XYZ-1')).toBeNull();
    expect(parseShardRegion('local_shard')).toBeNull();
    expect(parseShardRegion(null)).toBeNull();
  });
  it('chip 文字', () => {
    expect(shardChipLabel('EU-410')).toBe('EU 410');
    expect(shardChipLabel('XYZ-1')).toBe('XYZ-1');
    expect(shardChipLabel(null, 'abc123')).toBe('Shard abc123');
    expect(shardChipLabel(null)).toBe('Shard --');
  });
  it('實機樣本 pub_ape1a_13165946_090：去 pub 與 build 長數字', () => {
    expect(parseShardDisplay('pub_ape1a_13165946_090')).toEqual({
      regionLabel: 'ASIA', shardLabel: 'Shard 090',
    });
    expect(parseShardRegion('pub_ape1a_13165946_090')).toBe('ASIA');
  });
  it('多區 AWS 式代碼對照', () => {
    const cases: Array<[string, string]> = [
      ['pub_use1a_13165946_001', 'US'],
      ['pub_usw2b_13165946_002', 'US'],
      ['pub_euw1a_13165946_003', 'EU'],
      ['pub_euc1a_13165946_004', 'EU'],
      ['pub_apse2a_13165946_005', 'AUS'],
      ['pub_aps2a_13165946_006', 'AUS'],
      ['pub_apne1a_13165946_007', 'ASIA'],
      ['ptu_ape1a_13165946_008', 'ASIA'],
    ];
    for (const [name, region] of cases) {
      expect(parseShardDisplay(name).regionLabel).toBe(region);
      expect(parseShardDisplay(name).shardLabel).toMatch(/^Shard \d{3}$/);
    }
  });
  it('未知 region 代碼原樣大寫，不編造區域名稱', () => {
    expect(parseShardDisplay('pub_xyz9z_13165946_042')).toEqual({
      regionLabel: 'XYZ9Z', shardLabel: 'Shard 042',
    });
  });
  it('實機樣本在 shardId：pub_ape1a_13165946_100 → [ASIA][Shard 100]', () => {
    expect(parseShardDisplay(null, 'pub_ape1a_13165946_100')).toEqual({
      regionLabel: 'ASIA', shardLabel: 'Shard 100',
    });
    expect(shardChipLabel(null, 'pub_ape1a_13165946_100')).toBe('ASIA 100');
  });
  it('shardName 優先，name 不可解析時取可解析的 shardId', () => {
    expect(parseShardDisplay('EU-410', 'pub_ape1a_13165946_100')).toEqual({
      regionLabel: 'EU', shardLabel: 'Shard 410',
    });
    expect(parseShardDisplay('XYZ-1', 'pub_euw1a_13165946_007')).toEqual({
      regionLabel: 'EU', shardLabel: 'Shard 007',
    });
    expect(parseShardDisplay('XYZ-1', 'abc123')).toEqual({
      regionLabel: null, shardLabel: 'XYZ-1',
    });
  });
  it('舊形式與未知格式', () => {
    expect(parseShardDisplay('EU-410')).toEqual({ regionLabel: 'EU', shardLabel: 'Shard 410' });
    expect(parseShardDisplay('AU-20')).toEqual({ regionLabel: 'AUS', shardLabel: 'Shard 20' });
    expect(parseShardDisplay('XYZ-1')).toEqual({ regionLabel: null, shardLabel: 'XYZ-1' });
    expect(parseShardDisplay('local_shard')).toEqual({ regionLabel: null, shardLabel: 'local_shard' });
    expect(parseShardDisplay(null)).toEqual({ regionLabel: null, shardLabel: 'Shard --' });
  });
});

describe('Telemetry shard 映射', () => {
  it('game.debug 巢狀 camelCase', () => {
    const snap = mapGrpcMessage({ game: { debug: { shardId: 'id-1', shardName: 'EU-410' } } });
    expect(snap.shardId).toBe('id-1');
    expect(snap.shardName).toBe('EU-410');
  });
  it('snake_case 變體', () => {
    const snap = mapGrpcMessage({ debug: { shard_id: 'id-2', shard_name: 'AU-20' } });
    expect(snap.shardId).toBe('id-2');
    expect(snap.shardName).toBe('AU-20');
  });
  it('無欄位為 null', () => {
    const snap = mapGrpcMessage({ actor: {} });
    expect(snap.shardId).toBeNull();
    expect(snap.shardName).toBeNull();
    expect(snap.shardSource).toBeNull();
  });
  it('shard 來源標記 telemetry', () => {
    const snap = mapGrpcMessage({ game: { debug: { shardId: 'pub_ape1a_13165946_100' } } });
    expect(snap.shardSource).toBe('telemetry');
  });
});

describe('Game.log shard 解析', () => {
  it('shard id / name 行', () => {
    expect(parseShardLogLine("[Notice] shard id: abc-123")).toEqual({ shardId: 'abc-123', shardName: null });
    expect(parseShardLogLine("shardName = 'EU-410'")).toEqual({ shardId: null, shardName: 'EU-410' });
  });
  it('joined / transition 行更新', () => {
    expect(parseShardLogLine('Joined shard AU-20')?.shardName).toBe('AU-20');
    expect(parseShardLogLine('Transitioning to shard US-7')?.shardName).toBe('US-7');
  });
  it('local_shard 與無關行不編造', () => {
    expect(parseShardLogLine('[SessionIDManager] shard id: local_shard')).toBeNull();
    expect(parseShardLogLine('some unrelated line')).toBeNull();
  });
});

describe('shardChipLabel 合併格式（TASK-007A）', () => {
  it('region 取代 Shard 字樣', () => {
    expect(shardChipLabel('pub_ape1a_13165946_090')).toBe('ASIA 090');
    expect(shardChipLabel('EU-410')).toBe('EU 410');
    expect(shardChipLabel('pub_xyz9z_13165946_042')).toBe('XYZ9Z 042');
  });
  it('無 region 原樣顯示', () => {
    expect(shardChipLabel(null, 'abc123')).toBe('Shard abc123');
    expect(shardChipLabel('XYZ-1')).toBe('XYZ-1');
    expect(shardChipLabel(null)).toBe('Shard --');
  });
  it('4.10.3 Game.log shard 格式', () => {
    expect(parseShardLogLine(
      '<Join PU> address[1.2.3.4] port[64308] shard[pub_ape1a_13165946_090] locationId[123]',
    )).toEqual({ shardId: null, shardName: 'pub_ape1a_13165946_090' });
    expect(parseShardLogLine(
      '<Update Shard Id> New Shard Id: pub_ape1a_13165946_090. Old Shard Id: local_shard',
    )?.shardName).toBe('pub_ape1a_13165946_090');
    expect(parseShardLogLine(
      '<Update Shard Id> New Shard Id: local_shard. Old Shard Id: pub_ape1a_13165946_090',
    )).toBeNull();
  });
});
