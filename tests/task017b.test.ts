import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { listWolfCssFiles, readWolfCss } from './helpers/readWolfCss';

// TASK-017B: wolf.css is a pure @import manifest over modular stylesheets
// split mechanically from the former monolith, cascade order preserved.

const STYLES_DIR = fileURLToPath(
  new URL('../src/renderer/styles', import.meta.url),
);

const EXPECTED_FILES = [
  'wolf.css',
  'base.css',
  'components.css',
  'layout.css',
  'themes/shared.css',
  'themes/instrument.css',
  'themes/pitwall.css',
  'themes/tactical.css',
  'themes/daylight.css',
  'themes/meters.css',
  'themes/preview.css',
];

function relativeFiles(): string[] {
  return listWolfCssFiles().map((file) =>
    path.relative(STYLES_DIR, file).split(path.sep).join('/'),
  );
}

describe('TASK-017B modular wolf.css manifest', () => {
  it('lists the exact 11 files in cascade order', () => {
    expect(relativeFiles()).toEqual(EXPECTED_FILES);
  });

  it('every listed file exists, is non-empty, LF-only, and clean', () => {
    for (const file of listWolfCssFiles()) {
      expect(existsSync(file)).toBe(true);
      const raw = readFileSync(file, 'utf8');
      expect(raw.length).toBeGreaterThan(0);
      expect(raw.includes('\r')).toBe(false);
      expect(raw).not.toMatch(/https?:\/\//);
      expect(raw).not.toContain('clip-path');
    }
  });

  it('wolf.css is a pure @import manifest with no rule blocks', () => {
    const raw = readFileSync(path.join(STYLES_DIR, 'wolf.css'), 'utf8');
    const lines = raw.split('\n').filter((line) => line.trim() !== '');
    expect(lines).toHaveLength(10);
    for (const line of lines) {
      expect(line).toMatch(/^@import '\.\/[^']+\.css';$/);
    }
    expect(raw).not.toContain('{');
    expect(readWolfCss()).not.toContain('@import');
  });

  it('preserves cascade invariants across the split', () => {
    const css = readWolfCss();
    const lastCompact = css.lastIndexOf('@media (max-width: 639px)');
    expect(lastCompact).toBeGreaterThan(-1);
    expect(css.indexOf('.label-combobox-menu')).toBeGreaterThan(-1);
    expect(css.indexOf('.label-combobox-menu')).toBeLessThan(lastCompact);
    expect(css.indexOf('.ledger-table')).toBeGreaterThan(-1);
    expect(css.indexOf('.ledger-table')).toBeLessThan(lastCompact);

    // Theme selectors start only after all layout.css content: the
    // expanded CSS is the exact concatenation of the imported files.
    const layoutEnd = ['base.css', 'components.css', 'layout.css'].reduce(
      (sum, rel) =>
        sum + readFileSync(path.join(STYLES_DIR, rel), 'utf8').length,
      0,
    );
    for (const theme of ['instrument', 'pitwall', 'tactical', 'daylight']) {
      const index = css.indexOf(`.mfd-root[data-theme="${theme}"]`);
      expect(index).toBeGreaterThan(-1);
      expect(index).toBeGreaterThanOrEqual(layoutEnd);
    }

    const isolation = css.indexOf(
      '.mfd-root .theme-preview-stage[data-theme="',
    );
    expect(isolation).toBeGreaterThan(-1);
    expect(isolation).toBeGreaterThan(
      css.indexOf('PER-THEME ENGINEERED METER STYLES'),
    );
    expect(isolation).toBeGreaterThan(
      css.indexOf('.mfd-root[data-theme="daylight"]'),
    );
    expect(css.lastIndexOf('.theme-preview-stage')).toBeGreaterThan(
      isolation,
    );
  });
});
