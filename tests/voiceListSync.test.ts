import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OFF_CUES, EXPERIMENTAL_CUES, GAME_DUPLICATED_CUES, VOICE_CUES,
} from '../src/shared/types/alerts';
import {
  customClipKeyForCue, previewClipsForCue, resolveModularClips,
} from '../src/renderer/audio/wolfVoiceEngine';
import { isValidCustomAudioKey } from '../src/main/customAudio';

// VOICE_LIST（default-ON）與 VOICE_LIST_OPTIONAL（default-OFF）的 .md/.csv
// 必須與 code 常數（VOICE_CUES / DEFAULT_OFF_CUES / GAME_DUPLICATED_CUES /
// resolveModularClips）完全同步，cue 變更時不可悄悄漂移。

interface VoiceEntry {
  file: string;
  text: string;
}

interface CsvEntry extends VoiceEntry {
  category: string;
}

const read = (name: string): string =>
  readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

/** 解析 .md 檔案表：`| \`xxx.mp3\` | text |` 列（composition/mapping 表首欄為 cue，不命中）。 */
function parseMarkdownEntries(markdown: string): VoiceEntry[] {
  const entries: VoiceEntry[] = [];
  for (const line of markdown.split('\n')) {
    const match = /^\| `([^`]+\.mp3)` \| (.+) \|$/.exec(line.trim());
    if (match) entries.push({ file: match[1], text: match[2] });
  }
  return entries;
}

/** RFC-4180 CSV 解析（支援引號欄位、欄位內逗號與雙引號跳脫、CRLF/LF）。 */
function parseCsv(raw: string): CsvEntry[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === '"') {
        if (raw[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && raw[i + 1] === '\n') i++;
      row.push(field); field = '';
      rows.push(row); row = [];
    } else field += ch;
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  const [header, ...data] = rows.filter((r) => r.length > 1 || r[0] !== '');
  expect(header).toEqual(['file', 'category', 'text']);
  return data.map(([file, category, text]) => ({ file, category, text }));
}

const mainMdRaw = read('VOICE_LIST.md');
const mainCsvRaw = read('VOICE_LIST.csv');
const optionalMdRaw = read('VOICE_LIST_OPTIONAL.md');
const optionalCsvRaw = read('VOICE_LIST_OPTIONAL.csv');

const mainMd = parseMarkdownEntries(mainMdRaw);
const mainCsv = parseCsv(mainCsvRaw);
const optionalMd = parseMarkdownEntries(optionalMdRaw);
const optionalCsv = parseCsv(optionalCsvRaw);

const mainFiles = new Set(mainCsv.map((e) => e.file));
const optionalFiles = new Set(optionalCsv.map((e) => e.file));
const mainByFile = new Map(mainCsv.map((e) => [e.file, e]));
const optionalByFile = new Map(optionalCsv.map((e) => [e.file, e]));

const VALID_CATEGORIES = new Set([
  'modular_state', 'modular_subject', 'phrase', 'number', 'percent',
]);

function categoryCounts(entries: CsvEntry[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const e of entries) counts[e.category] = (counts[e.category] ?? 0) + 1;
  return counts;
}

describe('voice list counts and MD/CSV parity', () => {
  it('VOICE_LIST.md and VOICE_LIST.csv both parse to the same 68 entries in order', () => {
    expect(mainMd).toHaveLength(68);
    expect(mainCsv).toHaveLength(68);
    expect(mainCsv.map(({ file, text }) => ({ file, text }))).toEqual(mainMd);
    expect(mainFiles.size).toBe(68);
  });

  it('VOICE_LIST_OPTIONAL.md and .csv both parse to the same 26 entries in order', () => {
    expect(optionalMd).toHaveLength(26);
    expect(optionalCsv).toHaveLength(26);
    expect(optionalCsv.map(({ file, text }) => ({ file, text }))).toEqual(optionalMd);
    expect(optionalFiles.size).toBe(26);
  });

  it('category partition matches the locked spec', () => {
    expect(categoryCounts(mainCsv)).toEqual({
      modular_state: 6, modular_subject: 24, phrase: 8, number: 29, percent: 1,
    });
    expect(categoryCounts(optionalCsv)).toEqual({
      modular_state: 3, modular_subject: 2, phrase: 21,
    });
    for (const entry of [...mainCsv, ...optionalCsv]) {
      expect(VALID_CATEGORIES.has(entry.category), entry.file).toBe(true);
    }
  });

  it('CSV files are UTF-8 without BOM and use LF line endings', () => {
    for (const raw of [mainCsvRaw, optionalCsvRaw]) {
      expect(raw.charCodeAt(0)).not.toBe(0xfeff);
      expect(raw).not.toContain('\r');
    }
  });

  it('main and optional lists are disjoint (zero overlap)', () => {
    for (const file of mainFiles) expect(optionalFiles.has(file), file).toBe(false);
  });

  it('no redundant monolithic phrase clips remain in either list', () => {
    const banned = [
      /^countdown_\d+\.mp3$/,
      /^shield_(front|rear|left|right|[a-z])_down\.mp3$/,
      /^shields_down\.mp3$/,
      /^qt_t_minus_\d+\.mp3$/,
      /^contract_timeout_\d+m\.mp3$/,
    ];
    for (const file of [...mainFiles, ...optionalFiles]) {
      for (const pattern of banned) expect(pattern.test(file), file).toBe(false);
    }
    // Modular replacements are present in the main list.
    for (const file of [
      'front.mp3', 'rear.mp3', 'left.mp3', 'right.mp3',
      'shields_critical.mp3', 'hull_critical.mp3',
      'arrival.mp3', 'seconds.mp3', 'contract_timeout_in.mp3', 'minutes.mp3',
    ]) {
      expect(mainFiles.has(file), file).toBe(true);
    }
  });

  it('every file is a valid custom-audio key with .mp3 extension', () => {
    for (const entry of [...mainCsv, ...optionalCsv]) {
      expect(entry.file.endsWith('.mp3'), entry.file).toBe(true);
      expect(isValidCustomAudioKey(entry.file.slice(0, -'.mp3'.length)), entry.file).toBe(true);
      expect(entry.text.length, entry.file).toBeGreaterThan(0);
    }
  });
});

describe('voice list sync with code constants', () => {
  it('cue counts: 50 total, 20 default-off, 30 default-on', () => {
    expect(VOICE_CUES).toHaveLength(50);
    expect(DEFAULT_OFF_CUES.size).toBe(20);
    expect(VOICE_CUES.filter((c) => !DEFAULT_OFF_CUES.has(c.key))).toHaveLength(30);
    for (const key of GAME_DUPLICATED_CUES) {
      expect(DEFAULT_OFF_CUES.has(key), key).toBe(true);
    }
    expect(EXPERIMENTAL_CUES.size).toBe(6);
    for (const key of EXPERIMENTAL_CUES) {
      expect(DEFAULT_OFF_CUES.has(key), key).toBe(true);
    }
  });

  it('every default-ON modular cue has its resolveModularClips clips in VOICE_LIST.csv', () => {
    for (const cue of VOICE_CUES) {
      if (DEFAULT_OFF_CUES.has(cue.key)) continue;
      // qt_traveling 例外：播放端以兩段式 ETA（estimated_arrival.mp3 + 即時
      // TTS 時長）攔截，永不落回 resolveModularClips 的 quantum + traveling
      // 組合，故 traveling.mp3 不在清單內；改驗 estimated_arrival.mp3 存在。
      if (cue.key === 'qt_traveling') {
        expect(mainFiles.has('estimated_arrival.mp3')).toBe(true);
        continue;
      }
      for (const level of ['INFO', 'CAUTION', 'CRITICAL'] as const) {
        const clips = resolveModularClips({ key: cue.key, level });
        if (!clips) continue;
        for (const clip of clips) {
          expect(mainFiles.has(`${clip}.mp3`), `${cue.key} -> ${clip}.mp3`).toBe(true);
        }
      }
    }
  });

  it('every default-OFF modular cue is covered by main union optional', () => {
    for (const key of ['high_g', 'qt_aligning', 'qt_cooldown', 'braking_margin_low'] as const) {
      expect(DEFAULT_OFF_CUES.has(key), key).toBe(true);
      const clips = resolveModularClips({ key, level: 'CAUTION' });
      expect(clips, key).not.toBeNull();
      for (const clip of clips ?? []) {
        expect(
          mainFiles.has(`${clip}.mp3`) || optionalFiles.has(`${clip}.mp3`),
          `${key} -> ${clip}.mp3`,
        ).toBe(true);
      }
    }
    // 共享片段只在主清單，不在 optional 重複；warning 只供
    // default-OFF high_g，移至 optional（TASK-010O）。
    expect(mainFiles.has('quantum.mp3')).toBe(true);
    expect(optionalFiles.has('quantum.mp3')).toBe(false);
    expect(optionalFiles.has('warning.mp3')).toBe(true);
    expect(mainFiles.has('warning.mp3')).toBe(false);
    expect(mainFiles.has('down.mp3')).toBe(false);
  });

  it('every GAME_DUPLICATED_CUES clip is in optional with text === speechEn', () => {
    expect(GAME_DUPLICATED_CUES.size).toBe(8);
    for (const key of GAME_DUPLICATED_CUES) {
      const meta = VOICE_CUES.find((c) => c.key === key);
      expect(meta, key).toBeDefined();
      // Renamed phrase cues (mode_scm/mode_nav/quantum_active) use the
      // spoken-line filename via customClipKeyForCue (TASK-010P).
      const file = `${customClipKeyForCue(key)}.mp3`;
      expect(optionalByFile.get(file)?.text, key).toBe(meta?.speechEn);
      expect(mainFiles.has(file), key).toBe(false);
    }
  });

  it('optional cue mapping table covers all 20 DEFAULT_OFF_CUES', () => {
    const mapped = new Set<string>();
    for (const line of optionalMdRaw.split('\n')) {
      const match = /^\| `([a-z0-9_]+)` \|/.exec(line.trim());
      if (match) mapped.add(match[1]);
    }
    for (const key of DEFAULT_OFF_CUES) {
      expect(mapped.has(key), key).toBe(true);
    }
  });

  it('updated/new default-ON entries carry the exact text; traveling.mp3 is gone', () => {
    expect(mainByFile.get('ready.mp3')?.text).toBe('Ready.');
    expect(mainByFile.get('estimated_arrival.mp3')?.text).toBe('Estimated arrival');
    expect(mainByFile.get('engines.mp3')?.text).toBe('Engines.');
    expect(mainByFile.get('shields_critical.mp3')?.text).toBe('Shields critical!');
    expect(mainByFile.get('hull_critical.mp3')?.text).toBe('Hull critical!');
    expect(mainByFile.get('blueprint_available.mp3')?.text)
      .toBe('Blueprint available.');
    expect(mainFiles.has('traveling.mp3')).toBe(false);
    expect(optionalFiles.has('traveling.mp3')).toBe(false);
  });

  it('default-OFF clips live only in optional, never in main', () => {
    const optionalOnly = [
      'ship_doors_open.mp3', 'leaving_armistice_zone.mp3', 'high_g.mp3',
      'aligning.mp3', 'cooldown.mp3',
      // Experimental descent/approach clips (TASK-010P).
      'braking_margin.mp3', 'pull_up.mp3', 'terrain.mp3', 'sink_rate.mp3',
      'brake_now.mp3', 'deploy_landing_gear.mp3',
      'death_onfoot_1.mp3', 'death_onfoot_2.mp3', 'death_onfoot_3.mp3',
      'death_onship_1.mp3', 'death_onship_2.mp3', 'death_onship_3.mp3',
    ];
    for (const file of optionalOnly) {
      expect(optionalFiles.has(file), file).toBe(true);
      expect(mainFiles.has(file), file).toBe(false);
    }
    expect(optionalByFile.get('ship_doors_open.mp3')?.text)
      .toBe('Warning. Ship doors are open.');
    expect(optionalByFile.get('leaving_armistice_zone.mp3')?.text)
      .toBe('Leaving armistice zone.');
  });

  it('every VOICE_CUES cue resolves to clips present in main union optional', () => {
    const union = new Set([...mainFiles, ...optionalFiles]);
    for (const cue of VOICE_CUES) {
      const clips = previewClipsForCue(cue.key);
      expect(clips?.length, cue.key).toBeGreaterThan(0);
      for (const clip of clips ?? []) {
        expect(union.has(`${clip}.mp3`), `${cue.key} -> ${clip}.mp3`).toBe(true);
      }
    }
  });

  it('zero orphan clips: every listed file is reachable from some cue', () => {
    const referenced = new Set<string>();
    for (const cue of VOICE_CUES) {
      for (const clip of previewClipsForCue(cue.key) ?? []) referenced.add(clip);
      for (const level of ['INFO', 'CAUTION', 'CRITICAL'] as const) {
        for (const clip of resolveModularClips({ key: cue.key, level }) ?? []) {
          referenced.add(clip);
        }
      }
    }
    // Alert-attached / value compositions beyond the preview clip set:
    // shield_face_down directions, boarding hull+damaged, death variants,
    // percent + number fragments (any value), ETA duration units.
    for (const clip of [
      'front', 'rear', 'left', 'right', 'shields', 'shields_critical',
      'hydrogen', 'quantum', 'hull', 'damaged', 'percent', 'minutes',
      'seconds', 'arrival',
      'death_onfoot_1', 'death_onfoot_2', 'death_onfoot_3',
      'death_onship_1', 'death_onship_2', 'death_onship_3',
    ]) referenced.add(clip);
    for (const entry of [...mainCsv, ...optionalCsv]) {
      const stem = entry.file.slice(0, -'.mp3'.length);
      const isNumber = /^num_\d+$/.test(stem);
      expect(isNumber || referenced.has(stem), `orphan ${entry.file}`).toBe(true);
    }
  });

  it('zero stale pre-rename filenames remain in either list (TASK-010P)', () => {
    const stale = [
      'qt_spool_ready.mp3', 'proximity_warning.mp3',
      'blueprint_drop_reminder.mp3', 'eta.mp3', 'crimestat_gained.mp3',
      'contract_timeout.mp3', 'telemetry_connected.mp3', 'doors_open.mp3',
      'armistice_left.mp3', 'mode_scm.mp3', 'mode_nav.mp3',
      'quantum_active.mp3',
    ];
    for (const file of stale) {
      expect(mainFiles.has(file), file).toBe(false);
      expect(optionalFiles.has(file), file).toBe(false);
    }
  });
});
