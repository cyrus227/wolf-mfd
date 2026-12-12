import * as fs from 'node:fs';
import * as path from 'node:path';
import locCatalog from '../shared/contractLocKeys.json';
import { LocalizationStatus } from '../shared/types';

// 語言包正規化（參考 web js/localization.js 邏輯）：
// 由 Game.log 路徑推導頻道資料夾，唯讀 USER.cfg 的 g_language 與
// data/Localization/<lang>/global.ini，把翻譯合約名對回英文 canonical 名，
// 並偵測翻譯版 HUD 通知前綴（Contract Accepted/Complete/...）。
// locKey → 英文名對照內建（src/shared/contractLocKeys.json，源自 web catalog / scmdb）。
// 找不到語言包時降級現行英文行為，不改任何遊戲檔。

export type MissionStatusKind = 'ACCEPTED' | 'COMPLETED' | 'FAILED';

export interface ContractLocalization {
  lang: string;
  mappedContracts: number;
  totalKeys: number;
  /** 翻譯合約名 → 英文 canonical 名；對不到回傳 null（不編造）。 */
  resolveTitle: (raw: string) => string | null;
  /** 翻譯 HUD 前綴（小寫）→ 任務狀態。 */
  statusPrefixes: Map<string, MissionStatusKind>;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizeLocText(raw: string): string {
  let s = String(raw || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\\n/g, ' ')
    .replace(/\[[^\]]*Rep[^\]]*\]/gi, '')
    .replace(/\[BP\]\*?/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  while (s.endsWith(':') || s.endsWith('：') || s.endsWith(' ')) {
    s = s.slice(0, -1).trimEnd();
  }
  return s;
}

export function parseLanguageFromUserCfg(cfgText: string): string {
  for (const rawLine of String(cfgText || '').split(/\r?\n/)) {
    const line = rawLine.replace(/(--|#|\/\/).*$/, '').trim();
    const m = /^g_language\s*=\s*["']?([^"'\s]+)["']?/i.exec(line);
    if (m?.[1]) return m[1].trim();
  }
  return 'english';
}

export function parseGlobalIni(text: string): Map<string, string> {
  const map = new Map<string, string>();
  const clean = String(text || '').replace(/^﻿/, '');
  for (const raw of clean.split(/\r?\n/)) {
    if (!raw || raw[0] === ';' || raw[0] === '#') continue;
    const eq = raw.indexOf('=');
    if (eq <= 0) continue;
    const k = raw.slice(0, eq).trim().toLowerCase();
    const v = raw.slice(eq + 1).trim();
    if (k && v) map.set(k, v);
  }
  return map;
}

function extractPrefixFromFormat(val: string): string {
  const cleaned = normalizeLocText(val);
  if (!cleaned) return '';
  const m = /^(.*?)(?:\s*[:：]\s*(?:%[a-z0-9]+|\{[^}]+\}|~[a-z]+\([^)]*\)|\[[^\]]+\]).*|[:：]\s*)$/i.exec(cleaned);
  const pfx = (m ? m[1] : cleaned).trim();
  if (!pfx || pfx.length > 48 || /[%~{}]/.test(pfx)) return '';
  return pfx;
}

const TEMPLATE_TOKEN = /(\[[^\]]+\]|~mission\([^)]*\)|%[a-z0-9]+)/i;

export function buildContractLocalization(
  iniText: string,
  lang: string,
  locKeys: Record<string, string> = (locCatalog as { locKeys: Record<string, string> }).locKeys,
): ContractLocalization | null {
  const iniMap = parseGlobalIni(iniText);
  if (!iniMap.size) return null;

  const exact = new Map<string, string>();
  const templates: { re: RegExp; enTitle: string }[] = [];
  let mappedContracts = 0;
  for (const [locKey, enTitle] of Object.entries(locKeys)) {
    const rawLoc = iniMap.get(locKey.toLowerCase());
    if (!rawLoc) continue;
    const normLoc = normalizeLocText(rawLoc);
    if (!normLoc || normLoc.toLowerCase() === enTitle.toLowerCase()) continue;
    if (TEMPLATE_TOKEN.test(normLoc)) {
      const parts = normLoc.split(new RegExp(TEMPLATE_TOKEN.source, 'i'));
      const pat = '^' + parts.map((p) => (new RegExp(`^${TEMPLATE_TOKEN.source}$`, 'i').test(p) ? '.+?' : escapeRe(p))).join('') + '$';
      try { templates.push({ re: new RegExp(pat, 'i'), enTitle }); mappedContracts++; } catch { /* 壞模板跳過 */ }
    } else if (!exact.has(normLoc.toLowerCase())) {
      exact.set(normLoc.toLowerCase(), enTitle);
      mappedContracts++;
    }
  }

  // 翻譯 HUD 通知前綴偵測（同 web 邏輯：contract/mission + accept/complet/fail...）
  const statusPrefixes = new Map<string, MissionStatusKind>();
  const addPrefix = (kind: MissionStatusKind, v: string) => {
    const p = extractPrefixFromFormat(v);
    if (p) statusPrefixes.set(p.toLowerCase(), kind);
  };
  for (const [k, v] of iniMap.entries()) {
    if (!k.includes('contract') && !k.includes('mission')) continue;
    const isNotif = k.includes('notif') || k.includes('hud') || k.includes('toast') || /[:：]\s*%/.test(v);
    if (!isNotif) continue;
    if (k.includes('accept')) addPrefix('ACCEPTED', v);
    else if (k.includes('complet')) addPrefix('COMPLETED', v);
    else if (k.includes('fail') || k.includes('withdraw') || k.includes('abandon')) addPrefix('FAILED', v);
  }

  return {
    lang,
    mappedContracts,
    totalKeys: iniMap.size,
    statusPrefixes,
    resolveTitle(raw: string): string | null {
      const cleaned = normalizeLocText(raw);
      if (!cleaned) return null;
      const hit = exact.get(cleaned.toLowerCase());
      if (hit) return hit;
      for (const tpl of templates) if (tpl.re.test(cleaned)) return tpl.enTitle;
      return null;
    },
  };
}

// ---------- 本機檔案載入（唯讀） ----------

function findEntryCI(dir: string, name: string): string | null {
  try {
    const target = name.toLowerCase();
    for (const entry of fs.readdirSync(dir)) {
      if (entry.toLowerCase() === target) return path.join(dir, entry);
    }
  } catch { /* 不存在/無權限 */ }
  return null;
}

export interface LoadedLocalization {
  status: LocalizationStatus;
  index: ContractLocalization | null;
}

const NOT_FOUND: LocalizationStatus = {
  state: 'not-found', lang: null, mappedContracts: 0,
  message: '找不到語言包（data/Localization），任務名以原文比對',
};

/**
 * 由 Game.log 路徑推導頻道資料夾並載入語言包。
 * USER.cfg g_language 指定語言優先，找不到退 english，再退任一含 global.ini 者。
 */
export function loadLocalization(gameLogPath: string): LoadedLocalization {
  if (!gameLogPath) return { status: NOT_FOUND, index: null };
  const channelDir = path.dirname(gameLogPath);
  let lang = 'english';
  const cfgPath = findEntryCI(channelDir, 'user.cfg');
  if (cfgPath) {
    try { lang = parseLanguageFromUserCfg(fs.readFileSync(cfgPath, 'utf8')); } catch { /* 忽略 */ }
  }
  const dataDir = findEntryCI(channelDir, 'data');
  const locDir = dataDir ? findEntryCI(dataDir, 'Localization') : null;
  if (!locDir) return { status: NOT_FOUND, index: null };

  let langDir = findEntryCI(locDir, lang);
  let actualLang = lang;
  if (!langDir && lang.toLowerCase() !== 'english') {
    langDir = findEntryCI(locDir, 'english');
    actualLang = 'english';
  }
  if (!langDir) {
    try {
      for (const entry of fs.readdirSync(locDir)) {
        const candidate = path.join(locDir, entry);
        if (findEntryCI(candidate, 'global.ini')) { langDir = candidate; actualLang = entry; break; }
      }
    } catch { /* 忽略 */ }
  }
  const iniPath = langDir ? findEntryCI(langDir, 'global.ini') : null;
  if (!iniPath) return { status: NOT_FOUND, index: null };

  try {
    const index = buildContractLocalization(fs.readFileSync(iniPath, 'utf8'), actualLang);
    if (!index) return { status: NOT_FOUND, index: null };
    return {
      index,
      status: {
        state: 'loaded',
        lang: actualLang,
        mappedContracts: index.mappedContracts,
        message: `語言包 ${actualLang} 已載入，對照合約名 ${index.mappedContracts} 筆（唯讀）`,
      },
    };
  } catch {
    return { status: NOT_FOUND, index: null };
  }
}
