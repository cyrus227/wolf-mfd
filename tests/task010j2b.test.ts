import {
  existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { readWolfCss } from './helpers/readWolfCss';
import { SettingsView } from '../src/renderer/mfd/SettingsView';
import {
  CUSTOM_AUDIO_DOC_FILES, CUSTOM_AUDIO_README,
  resolveVoiceDocsSourceDir, syncCustomAudioDocs,
} from '../src/main/customAudio';
import { AppState, defaultSettings, emptySnapshot } from '../src/shared/types';

// TASK-010J2B settings / audio docs part B (items 10-11).

const render = (el: React.ReactElement) => renderToStaticMarkup(el);
const repoRoot = path.resolve(__dirname, '..');

function makeState(mutate?: (state: AppState) => void): AppState {
  const state = {
    settings: defaultSettings(),
    snapshot: emptySnapshot(0),
    updater: {
      state: 'up-to-date', currentVersion: '0.0.0', latestVersion: null,
      notes: '', dependenciesChanged: false, message: '',
      lastCheckedAt: null, backupVersion: null,
    },
    connection: {
      grpcState: 'disabled', grpcMessage: '', gameLogState: 'disabled',
      gameLogPath: '', gameLogMessage: '', customAudioDir: '', userDataDir: '',
    },
    localization: { state: 'not-found', lang: null, mappedContracts: 0, message: '' },
    shipData: {
      patch: null, fetchedAt: '', sources: [], shipCount: 0, withDecelCount: 0,
      shipNames: [], latestPatch: null, updateState: 'idle', message: '',
    },
  } as unknown as AppState;
  mutate?.(state);
  return state;
}

describe('item 10: merged Debug + Simulator panel', () => {
  it('renders exactly 7 panels, merged heading, no separate simulator panel', () => {
    const html = render(React.createElement(SettingsView, {
      state: makeState(), update: () => undefined,
    }));
    expect(html.match(/class="panel"/g)).toHaveLength(7);
    // TASK-021B: disconnected default expands CONNECTION (1 true, 6 false).
    expect(html.match(/panel-toggle" aria-expanded="true"/g)).toHaveLength(1);
    expect(html.match(/panel-toggle" aria-expanded="false"/g)).toHaveLength(6);
    expect(html).toContain('除錯與模擬器 DEBUG / SIMULATOR');
    expect(html).not.toContain('<h2>模擬器 SIMULATOR</h2>');
    expect(html).not.toContain('除錯 DEBUG LOG');
  });

  it('simulatorScenario non-null auto-expands debug with dropdown inside', () => {
    const html = render(React.createElement(SettingsView, {
      state: makeState((s) => {
        s.settings = { ...s.settings, simulatorScenario: 'ship_cruise' };
        s.snapshot = { ...s.snapshot, source: 'simulator' };
      }),
      update: () => undefined,
    }));
    expect(html.match(/panel-toggle" aria-expanded="true"/g)).toHaveLength(1);
    expect(html.match(/panel-toggle" aria-expanded="false"/g)).toHaveLength(6);
    // Simulator subsection lives inside the merged panel, after debug log.
    // TASK-021B: merged Debug panel is last; slice to the disclaimer.
    const panel = html.slice(
      html.indexOf('除錯與模擬器 DEBUG / SIMULATOR'),
      html.indexOf('settings-disclaimer'),
    );
    expect(panel).toContain('模擬器 SIMULATOR');
    expect(panel).toContain('模擬情境');
    expect(panel).toContain('ship_cruise');
    expect(panel).toContain('模擬啟用中');
    expect(panel.indexOf('game.debug')).toBeLessThan(panel.indexOf('模擬器 SIMULATOR'));
  });

  it('SettingsView source: 7 panel ids, setAllPanels toggles all 7', () => {
    const src = readFileSync(
      new URL('../src/renderer/mfd/SettingsView.tsx', import.meta.url), 'utf8',
    );
    expect(src).toContain("'debug' | 'theme' | 'voice'");
    // TASK-021B: 'simulator' is a snapshot source, never a panel id.
    expect(src).not.toContain("| 'simulator'");
    expect(src).toContain('SIMULATOR_SCENARIOS');
    expect(src).toContain('setSimulator');
    const section = readFileSync(
      new URL('../src/renderer/mfd/settings/UpdaterDebugSection.tsx', import.meta.url),
      'utf8',
    );
    expect(section).toContain('children?: React.ReactNode');
    expect(section).toContain('settings.debug.title');
    expect(section).toContain('{children}');
  });
});

describe('item 10: dynamic auto-fill settings grid (CSS)', () => {
  const css = readWolfCss().replace(/\r\n/g, '\n');

  it('auto-fill >=640px, 2-column <640px, threshold num-input kept', () => {
    const j2b = css.slice(css.indexOf('TASK-010J2B dynamic auto-fill'));
    expect(j2b).toContain('@media (min-width: 640px)');
    expect(j2b).toContain(
      'grid-template-columns: repeat(auto-fill, minmax(220px, 1fr))',
    );
    expect(css).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))');
    expect(css).toContain(
      '.settings-page .threshold-row input.num-input { width: 60px;',
    );
    expect(css).not.toMatch(/\.cue-grid \{[^}]*repeat\(3,/);
  });

  it('J2A hygiene preserved: last <640 block, no clip-path/external URLs', () => {
    const compact = css.slice(css.lastIndexOf('@media (max-width: 639px)'));
    expect(compact).toContain('grid-template-columns: 1fr !important');
    expect(css).not.toContain('clip-path');
    expect(css).not.toMatch(/url\(\s*['"]?https?:\/\//);
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
    expect(css).toContain('container-type: size');
    // No mixed line endings (blob LF; uniform CRLF checkout is fine).
    const raw = readWolfCss();
    expect(raw.includes('\r\n') && /(^|[^\r])\n/.test(raw)).toBe(false);
  });
});

describe('item 11: custom-audio docs sync', () => {
  const tempDirs: string[] = [];
  const tempDir = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'wolf-j2b-'));
    tempDirs.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fresh target: copies 4 docs, writes README; second call idempotent', () => {
    const target = path.join(tempDir(), 'custom-audio');
    const first = syncCustomAudioDocs(target, repoRoot);
    expect(first.copied).toHaveLength(4);
    expect(first.copied).toEqual([...CUSTOM_AUDIO_DOC_FILES]);
    expect(first.skipped).toHaveLength(0);
    expect(first.readmeWritten).toBe(true);
    for (const file of CUSTOM_AUDIO_DOC_FILES) {
      expect(readFileSync(path.join(target, file)))
        .toEqual(readFileSync(path.join(repoRoot, file)));
    }
    expect(readFileSync(path.join(target, 'README.txt'), 'utf8'))
      .toBe(CUSTOM_AUDIO_README);

    const second = syncCustomAudioDocs(target, repoRoot);
    expect(second.copied).toHaveLength(0);
    expect(second.skipped).toHaveLength(4);
    expect(second.readmeWritten).toBe(false);
  });

  it('stale doc refreshed, user audio byte-identical, other files untouched', () => {
    const target = tempDir();
    writeFileSync(path.join(target, 'VOICE_LIST.csv'), 'stale');
    const audio = Buffer.from([0x49, 0x44, 0x33, 0x00, 0xff, 0x10]);
    writeFileSync(path.join(target, 'shields_critical.mp3'), audio);
    writeFileSync(path.join(target, 'notes.txt'), 'keep me');
    const result = syncCustomAudioDocs(target, repoRoot);
    expect(result.copied).toContain('VOICE_LIST.csv');
    expect(readFileSync(path.join(target, 'VOICE_LIST.csv')))
      .toEqual(readFileSync(path.join(repoRoot, 'VOICE_LIST.csv')));
    expect(readFileSync(path.join(target, 'shields_critical.mp3'))).toEqual(audio);
    expect(readFileSync(path.join(target, 'notes.txt'), 'utf8')).toBe('keep me');
  });

  it('missing/null source: creates dir + README, copied [], no throw', () => {
    for (const source of [null, path.join(tempDir(), 'does-not-exist')]) {
      const target = path.join(tempDir(), 'custom-audio');
      const result = syncCustomAudioDocs(target, source);
      expect(result.copied).toEqual([]);
      expect(result.readmeWritten).toBe(true);
      expect(existsSync(path.join(target, 'README.txt'))).toBe(true);
      expect(existsSync(path.join(target, 'VOICE_LIST.csv'))).toBe(false);
    }
  });

  it('resolveVoiceDocsSourceDir walks parents and checks resourcesPath', () => {
    const nested = path.join(repoRoot, 'src', 'main');
    expect(resolveVoiceDocsSourceDir(nested)).toBe(repoRoot);
    const empty = tempDir();
    expect(resolveVoiceDocsSourceDir(empty, repoRoot)).toBe(repoRoot);
    expect(resolveVoiceDocsSourceDir(empty, empty)).toBeNull();
  });

  it('README: bilingual, ultra-short, references both lists, no paths/URLs', () => {
    const lines = CUSTOM_AUDIO_README.split('\n').filter((l) => l.trim());
    expect(lines.length).toBeLessThanOrEqual(14);
    expect(CUSTOM_AUDIO_README).toContain('VOICE_LIST.csv');
    expect(CUSTOM_AUDIO_README).toContain('VOICE_LIST_OPTIONAL.csv');
    expect(CUSTOM_AUDIO_README).toContain('.mp3');
    expect(CUSTOM_AUDIO_README).toMatch(/[一-鿿]/);
    expect(CUSTOM_AUDIO_README).not.toMatch(/https?:\/\//);
    expect(CUSTOM_AUDIO_README).not.toMatch(/[A-Za-z]:\\/);
    expect(CUSTOM_AUDIO_README).not.toContain('/home/');
    expect(CUSTOM_AUDIO_README).not.toContain('\r');
  });

  it('package.json bundles docs; index/ipcHandlers invoke sync', () => {
    const pkg = JSON.parse(readFileSync(
      new URL('../package.json', import.meta.url), 'utf8',
    )) as { build: { files: string[] } };
    for (const file of CUSTOM_AUDIO_DOC_FILES) {
      expect(pkg.build.files).toContain(file);
    }
    const index = readFileSync(
      new URL('../src/main/index.ts', import.meta.url), 'utf8',
    );
    expect(index).toContain('syncCustomAudioDocs(customAudioDir())');
    const ipc = readFileSync(
      new URL('../src/main/ipcHandlers.ts', import.meta.url), 'utf8',
    );
    expect(ipc).toContain('syncCustomAudioDocs(getCustomAudioDir())');
    expect(ipc.indexOf('syncCustomAudioDocs(getCustomAudioDir())'))
      .toBeLessThan(ipc.indexOf('shell.openPath(getCustomAudioDir())'));
  });
});
