import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ENTRY_PATH = fileURLToPath(
  new URL('../../src/renderer/styles/wolf.css', import.meta.url),
);

// Full-line local @import statements only, e.g.:
//   @import './foo.css';
//   @import "./foo.css";
//   @import url('./foo.css');
//   @import url("./foo.css");
// Non-local targets and commented-out lines do not match.
const IMPORT_LINE =
  /^[ \t]*@import[ \t]+(?:url\([ \t]*(['"])(\.\.?\/[^'"]+)\1[ \t]*\)|(['"])(\.\.?\/[^'"]+)\3)[ \t]*;[ \t]*(\r\n|\n|\r)?$/;

interface CssLine {
  text: string;
  ending: string;
}

function splitLines(raw: string): CssLine[] {
  const lines: CssLine[] = [];
  let start = 0;
  for (let i = 0; i < raw.length; i += 1) {
    if (raw[i] === '\n') {
      const ending = i > start && raw[i - 1] === '\r' ? '\r\n' : '\n';
      lines.push({ text: raw.slice(start, i + 1 - ending.length), ending });
      start = i + 1;
    } else if (raw[i] === '\r' && raw[i + 1] !== '\n') {
      lines.push({ text: raw.slice(start, i), ending: '\r' });
      start = i + 1;
    }
  }
  if (start < raw.length) {
    lines.push({ text: raw.slice(start), ending: '' });
  }
  return lines;
}

function importTarget(line: string): string | null {
  const match = IMPORT_LINE.exec(line);
  if (!match) return null;
  return match[2] ?? match[4] ?? null;
}

function readCssFile(filePath: string): string {
  try {
    return readFileSync(filePath, 'utf8');
  } catch (error) {
    throw new Error(
      `readWolfCss: cannot read CSS file ${filePath}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

function expand(filePath: string, stack: Set<string>): string {
  if (stack.has(filePath)) {
    throw new Error(`readWolfCss: circular @import involving ${filePath}`);
  }
  const raw = readCssFile(filePath);
  stack.add(filePath);
  try {
    let out = '';
    for (const line of splitLines(raw)) {
      const target = importTarget(line.text);
      if (target === null) {
        out += line.text + line.ending;
        continue;
      }
      const resolved = path.resolve(path.dirname(filePath), target);
      const imported = expand(resolved, stack);
      out += imported;
      // Keep the imported content on its own line(s) without inventing a
      // new line-ending style: reuse the @import line's own ending only
      // when the imported file does not already end with one.
      if (imported.length > 0 && !/[\r\n]$/.test(imported)) {
        out += line.ending;
      }
    }
    return out;
  } finally {
    stack.delete(filePath);
  }
}

function collect(
  filePath: string,
  stack: Set<string>,
  visited: Set<string>,
  ordered: string[],
): void {
  if (stack.has(filePath)) {
    throw new Error(`readWolfCss: circular @import involving ${filePath}`);
  }
  const raw = readCssFile(filePath);
  if (!visited.has(filePath)) {
    visited.add(filePath);
    ordered.push(filePath);
  }
  stack.add(filePath);
  try {
    for (const line of splitLines(raw)) {
      const target = importTarget(line.text);
      if (target === null) continue;
      collect(
        path.resolve(path.dirname(filePath), target),
        stack,
        visited,
        ordered,
      );
    }
  } finally {
    stack.delete(filePath);
  }
}

export function readWolfCss(entryPath?: string): string {
  const resolved = entryPath
    ? path.resolve(entryPath)
    : DEFAULT_ENTRY_PATH;
  return expand(resolved, new Set<string>());
}

export function listWolfCssFiles(entryPath?: string): string[] {
  const resolved = entryPath
    ? path.resolve(entryPath)
    : DEFAULT_ENTRY_PATH;
  const ordered: string[] = [];
  collect(resolved, new Set<string>(), new Set<string>(), ordered);
  return ordered;
}
