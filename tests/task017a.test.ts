import {
  mkdirSync, mkdtempSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { listWolfCssFiles, readWolfCss } from './helpers/readWolfCss';

// TASK-017A: shared CSS test loader resolving local @import statements
// recursively in exact cascade order, ahead of modularizing wolf.css.

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'wolf-css-'));
  tempDirs.push(dir);
  return dir;
}

function writeCss(dir: string, rel: string, content: string): string {
  const filePath = path.join(dir, rel);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
  return filePath;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop() as string, { recursive: true, force: true });
  }
});

describe('TASK-017A readWolfCss / listWolfCssFiles', () => {
  it('single monolithic file returns exact raw contents', () => {
    const dir = makeTempDir();
    const raw = '.a { color: red; }\r\n.b { color: blue; }\r\n';
    const entry = writeCss(dir, 'a.css', raw);
    expect(readWolfCss(entry)).toBe(raw);
    expect(listWolfCssFiles(entry)).toEqual([entry]);
  });

  it('nested @import expands in exact cascade order', () => {
    const dir = makeTempDir();
    const d = writeCss(dir, 'd.css', '.d { order: 1; }\n');
    const b = writeCss(
      dir,
      'b.css',
      "@import './d.css';\n.b { order: 2; }\n",
    );
    const c = writeCss(dir, 'sub/c.css', '.c { order: 3; }\n');
    const a = writeCss(
      dir,
      'a.css',
      "@import './b.css';\n@import url(\"./sub/c.css\");\n.a { order: 4; }\n",
    );
    expect(readWolfCss(a)).toBe(
      '.d { order: 1; }\n' +
        '.b { order: 2; }\n' +
        '.c { order: 3; }\n' +
        '.a { order: 4; }\n',
    );
    expect(listWolfCssFiles(a)).toEqual([a, b, d, c]);
  });

  it('commented-out @import is ignored', () => {
    const dir = makeTempDir();
    const raw = "/* @import './nope.css'; */\n.a { color: red; }\n";
    const entry = writeCss(dir, 'a.css', raw);
    expect(readWolfCss(entry)).toBe(raw);
    expect(listWolfCssFiles(entry)).toEqual([entry]);
  });

  it('circular @import throws', () => {
    const dir = makeTempDir();
    const a = writeCss(dir, 'a.css', "@import './b.css';\n.a {}\n");
    writeCss(dir, 'b.css', "@import './a.css';\n.b {}\n");
    expect(() => readWolfCss(a)).toThrow(/circular/i);
    expect(() => listWolfCssFiles(a)).toThrow(/circular/i);
  });

  it('missing @import target throws', () => {
    const dir = makeTempDir();
    const entry = writeCss(
      dir,
      'a.css',
      "@import './missing.css';\n.a {}\n",
    );
    expect(() => readWolfCss(entry)).toThrow(Error);
    expect(() => listWolfCssFiles(entry)).toThrow(Error);
  });

  it('real repo entry expands the modular @import manifest', () => {
    const files = listWolfCssFiles();
    expect(files.length).toBeGreaterThan(1);
    expect(files[0].endsWith('wolf.css')).toBe(true);
    const css = readWolfCss();
    expect(css).not.toContain("@import './");
    expect(css).toContain(':root');
    expect(css).toContain('[data-theme="instrument"]');
  });
});
