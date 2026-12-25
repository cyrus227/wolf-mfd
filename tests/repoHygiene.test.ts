import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';

const ROOT = path.resolve(__dirname, '..');
const readRepo = (rel: string): string =>
  fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

describe('Repo hygiene guardrails', () => {
  it('AGENTS.md stays lean (<= 150 lines) with no changelog/history sediment', () => {
    const agents = readRepo('AGENTS.md');
    const lines = agents.split('\n');
    expect(lines.length).toBeLessThanOrEqual(150);
    expect(agents).not.toMatch(/^#{2,3}\s+Changelog\b/mi);
    expect(agents).not.toMatch(/^#{2,3}\s+Current state\b/mi);
  });

  it('single design-system source of truth: DESIGN.md exists, legacy MASTER.md removed', () => {
    expect(fs.existsSync(path.join(ROOT, 'DESIGN.md'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'design-system', 'MASTER.md'))).toBe(false);
  });

  it('compiled dist/preload/index.js (when built) only requires electron', () => {
    const builtPreload = path.join(ROOT, 'dist', 'preload', 'index.js');
    if (!fs.existsSync(builtPreload)) return;
    const code = fs.readFileSync(builtPreload, 'utf8');
    const reqs = [...code.matchAll(/require\((['"])([^'"]+)\1\)/g)].map((m) => m[2]);
    expect(reqs).toEqual(['electron']);
  });
});
