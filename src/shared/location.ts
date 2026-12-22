// 目前位置解析（Game.log -> 顯示名）。純函數、保守：
// 解析不到回傳 null，不編造位置；不擷取玩家 handle 或其他 PII。

const LEO_STATIONS: Record<string, string> = {
  RR_MIC_LEO: 'Port Tressler',
  RR_ARC_LEO: 'Baijini Point',
  RR_HUR_LEO: 'Everus Harbor',
  RR_CRU_LEO: 'Seraphim Station',
};

const KNOWN_NAMES = [
  'Orison', 'Area18', 'Lorville', 'New Babbage', 'Grim HEX',
  'Checkmate', 'Orbituary', 'Ruin Station', 'Bloom', 'Monox',
  'Hurston', 'Crusader', 'ArcCorp', 'microTech',
  'Daymar', 'Cellin', 'Yela', 'Aberdeen', 'Arial', 'Ita', 'Magda',
  'Lyria', 'Wala', 'Calliope', 'Clio', 'Euterpe',
  'Pyro', 'Stanton',
];

/** 小寫（去空白/底線）-> canonical 顯示名。 */
const KNOWN_BY_KEY = new Map(
  KNOWN_NAMES.map((n) => [n.toLowerCase().replace(/[\s_]+/g, ''), n]),
);

const SENTINELS = new Set([
  '', 'local_shard', 'defaultsolarsystem', 'megamap', 'armistice', 'monitored space',
]);

/**
 * 內部位置 ID -> 人類可讀顯示名；sentinel/空值回傳 null。
 * 未知 ID 以保守清理 fallback（去前綴/後綴、底線轉空白、上限 40 字）。
 */
export function formatLocationName(raw: string): string | null {
  const value = raw.trim();
  if (SENTINELS.has(value.toLowerCase())) return null;

  const leo = LEO_STATIONS[value.toUpperCase()];
  if (leo) return leo;

  const lagrange = value.match(/^RR_(ARC|CRU|HUR|MIC)_L(\d[A-Z]?)$/i);
  if (lagrange) return `${lagrange[1].toUpperCase()}-L${lagrange[2].toUpperCase()}`;

  const known = KNOWN_BY_KEY.get(value.toLowerCase().replace(/[\s_]+/g, ''));
  if (known) return known;

  const cleaned = value
    .replace(/^OOC_/i, '')
    .replace(/^RR_/i, '')
    .replace(/^(?:Stanton|Pyro)\d[a-z]?_/i, '')
    .replace(/_LandingZone$/i, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || SENTINELS.has(cleaned.toLowerCase())) return null;

  // 清理後再對一次已知名稱（如 Stanton4_NewBabbage -> New Babbage）。
  const knownCleaned = KNOWN_BY_KEY.get(cleaned.toLowerCase().replace(/[\s_]+/g, ''));
  if (knownCleaned) return knownCleaned;

  return cleaned.slice(0, 40).trim() || null;
}

/**
 * 純函數：單行 Game.log -> 目前位置顯示名（無法辨識回傳 null）。
 * 只認已驗證的 4.10.3 pattern，不擷取玩家 handle。
 */
export function parseLocationLogLine(line: string): string | null {
  if (!line) return null;

  // <RequestLocationInventory> ... Location[CODE]
  // <Spawn Flow> ... Location[CODE]
  if (/<RequestLocationInventory>|<Spawn Flow>/i.test(line)) {
    const m = line.match(/Location\[([^\]]+)\]/i);
    if (m) return formatLocationName(m[1]);
    return null;
  }

  // Added notification "Entered <Name> Jurisdiction"（SHUDEvent / UpdateNotificationItem）
  if (/<SHUDEvent_OnNotification>|<UpdateNotificationItem>/i.test(line)) {
    const m = line.match(/Entered\s+(.+?)\s+Jurisdiction\b/i);
    if (m) return formatLocationName(m[1].replace(/^["']|["']$/g, ''));
    return null;
  }

  return null;
}

/** 區域狀態增量（單行 Game.log 只更新其中一項）。 */
export interface ZoneStatusPatch {
  armistice?: boolean;
  monitored?: boolean;
}

/**
 * 純函數：單行 Game.log -> 停火區 / 監控空域增量（無法辨識回傳 null）。
 * 只認 Entered/Left Armistice Zone 與 Entered/Left Monitored Space，
 * 保守 regex、不擷取玩家 handle 或其他 PII。
 */
export function parseZoneStatusLogLine(line: string): ZoneStatusPatch | null {
  if (!line) return null;
  if (/\bEntered\s+(?:the\s+)?Armistice\s+Zone\b/i.test(line)) return { armistice: true };
  if (/\bLeft\s+(?:the\s+)?Armistice\s+Zone\b/i.test(line)) return { armistice: false };
  if (/\bEntered\s+(?:the\s+)?Monitored\s+Space\b/i.test(line)) return { monitored: true };
  if (/\bLeft\s+(?:the\s+)?Monitored\s+Space\b/i.test(line)) return { monitored: false };
  return null;
}

/**
 * Short location display name for the topbar chip (TASK-010M2B).
 * Long multi-word names collapse to initials + last word:
 * "People's Service Station Alpha" -> "PSS Alpha",
 * "Shubin Mining Facility SCD-1" -> "SMF SCD-1".
 * Blank/null -> '--'; still-too-long results truncate with '…'.
 */
export function shortenLocationName(
  name: string | null, maxLen = 18,
): string {
  if (!name || !name.trim()) return '--';
  const trimmed = name.trim();
  if (trimmed.length <= maxLen) return trimmed;
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length >= 3) {
    const initials = words.slice(0, -1).map((word) => {
      const cleaned = word.replace(/['’]s$/i, '').replace(/[^A-Za-z0-9]/g, '');
      return cleaned ? cleaned[0].toUpperCase() : '';
    }).join('');
    const shortened = `${initials} ${words[words.length - 1]}`.trim();
    if (shortened.length <= maxLen) return shortened;
    return `${shortened.slice(0, Math.max(0, maxLen - 1))}…`;
  }
  return `${trimmed.slice(0, Math.max(0, maxLen - 1))}…`;
}
