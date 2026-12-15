// Shard / region 解析與頂欄顯示。
//
// 實機 shardName 形如 pub_ape1a_13165946_090（2026-12-13 實測）：
//   pub      = 環境（public），不顯示
//   ape1a    = region 代碼（Asia Pacific East 類命名），只顯示短標籤 ASIA（細代碼不顯示，tooltip 保留原始 shardName）
//   13165946 = build / 版號長數字，不顯示
//   090      = shard 號（最右），顯示 Shard 090
// 舊形式 EU-410：EU 為 region、410 為 shard 號。
// 未知格式原樣顯示，不編造 region。

const KNOWN_REGIONS = ['EU', 'AU', 'US', 'APAC', 'ASIA', 'NA', 'SA', 'OC', 'MEA'];

/**
 * region 代碼字母前綴 → 區域名稱（AWS 式命名慣例，如 ape1a = Asia Pacific East）。
 * 只涵蓋常見代碼、不推測城市；未知代碼回傳 null，顯示時原樣大寫。
 */
const REGION_CODE_NAMES: Record<string, string> = {
  USE: 'US',
  USW: 'US',
  USC: 'US',
  EUW: 'EU',
  EUC: 'EU',
  EUN: 'EU',
  APE: 'ASIA',
  APSE: 'AUS',
  APS: 'AUS',
  APNE: 'ASIA',
  APN: 'ASIA',
  APSA: 'ASIA',
  AP: 'ASIA',
  EU: 'EU',
  US: 'US',
  AU: 'AUS',
  SA: 'SA',
};

function regionGroup(codeUpper: string): string | null {
  const prefix = codeUpper.match(/^[A-Z]+/)?.[0];
  return prefix ? REGION_CODE_NAMES[prefix] ?? null : null;
}

export interface ShardDisplay {
  /** region 標籤，如「ASIA」／「EU」／「US」／「AUS」；解析不到為 null。 */
  regionLabel: string | null;
  /** 如「Shard 090」／「Shard 410」；未知格式原樣、無資料「Shard --」。 */
  shardLabel: string;
}

function tryParseShardValue(value: string): ShardDisplay | null {
  const name = value;
  // pub_<region>_<build 長數字>_<shard 號>（環境前綴 pub/ptu/eptu 可有可無）
    const env = name.match(/^(?:pub|ptu|eptu)_([a-z]{2,}\d+[a-z]?)_(\d{5,})_(\d+)$/i)
    ?? name.match(/^([a-z]{2,}\d+[a-z]?)_(\d{5,})_(\d+)$/i);
  if (env) {
      const code = env[1].toUpperCase();
      const group = regionGroup(code);
    return {
      regionLabel: group ?? code, // 已知代碼只顯示短標籤；未知原樣大寫
      shardLabel: `Shard ${env[3]}`,
    };
  }
  // 舊形式 EU-410
    const legacy = name.toUpperCase().match(/^([A-Z]{2,4})[-_ ](\d+)$/);
  if (legacy && KNOWN_REGIONS.includes(legacy[1])) {
      const short = legacy[1] === 'AU' ? 'AUS' : legacy[1] === 'APAC' ? 'ASIA' : legacy[1];
    return { regionLabel: short, shardLabel: `Shard ${legacy[2]}` };
  }
  return null; // 未知格式不編造 region，交由呼叫端原樣顯示
}

export function parseShardDisplay(
  shardName: string | null | undefined,
  shardId?: string | null,
): ShardDisplay {
  const name = shardName?.trim() || null;
  const id = shardId?.trim() || null;
  // shardName 優先；實機 pub_<region>_<build>_<shard> 字串可能出現在 shardId
  // （2026-12-13 實測 pub_ape1a_13165946_100 在 shardId），兩者皆套同格式解析，
  // 取可解析者；皆不可解析才原樣顯示。
  if (name) {
    const parsed = tryParseShardValue(name);
    if (parsed) return parsed;
  }
  if (id) {
    const parsed = tryParseShardValue(id);
    if (parsed) return parsed;
  }
  if (name) return { regionLabel: null, shardLabel: name };
  if (id) return { regionLabel: null, shardLabel: `Shard ${id}` };
  return { regionLabel: null, shardLabel: 'Shard --' };
}

export function parseShardRegion(shardName: string | null | undefined): string | null {
  const { regionLabel } = parseShardDisplay(shardName);
  if (!regionLabel) return null;
  // regionLabel 為短標籤（ASIA/EU/US/AUS）或未知代碼原樣大寫，直接回傳。
  const m = regionLabel.match(/^(.*) [A-Z]+\d+[A-Z]?$/);
  return m ? m[1] : regionLabel;
}

/** 合併 chip 標籤：有 region 時以 region 取代「Shard」字樣（ASIA 090）；無 region 原樣。 */
export function shardChipLabel(shardName: string | null | undefined, shardId?: string | null): string {
  const { regionLabel, shardLabel } = parseShardDisplay(shardName, shardId);
  if (regionLabel && shardLabel.startsWith('Shard ')) {
    return `${regionLabel} ${shardLabel.slice('Shard '.length)}`;
  }
  return shardLabel;
}
