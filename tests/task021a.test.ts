import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// TASK-021A: CSS specificity / theme-isolation / WCAG AA contrast /
// breakpoint regression locks (F1, F2, F3, F4, F12). Static checks
// over the modular stylesheets; line endings are normalized so the
// suite also passes on a CRLF Windows checkout.

function readCss(rel: string): string {
  return readFileSync(
    new URL(`../src/renderer/styles/${rel}`, import.meta.url),
    'utf8',
  ).replace(/\r\n/g, '\n');
}

const shared = readCss('themes/shared.css');
const instrument = readCss('themes/instrument.css');
const pitwall = readCss('themes/pitwall.css');
const daylight = readCss('themes/daylight.css');
const preview = readCss('themes/preview.css');
const components = readCss('components.css');
const layout = readCss('layout.css');

/** Body of the first rule whose selector list contains `selector`. */
function ruleBody(css: string, selector: string): string {
  const index = css.indexOf(selector);
  expect(index, `selector present: ${selector}`).toBeGreaterThan(-1);
  const open = css.indexOf('{', index);
  const close = css.indexOf('}', open);
  expect(open).toBeGreaterThan(index);
  expect(close).toBeGreaterThan(open);
  return css.slice(open + 1, close);
}

/** Class-level (b) specificity: classes, attributes, pseudo-classes.
 *  `:not(...)` itself adds nothing; its argument counts. */
function specificityB(selector: string): number {
  const withoutNot = selector.replace(/:not\(/g, '(');
  const classes = withoutNot.match(/\.[a-zA-Z][\w-]*/g) ?? [];
  const attrs = withoutNot.match(/\[[^\]]+\]/g) ?? [];
  const pseudos = withoutNot.match(/:[a-z-]+/g) ?? [];
  return classes.length + attrs.length + pseudos.length;
}

function token(css: string, name: string): string {
  const match = new RegExp(`${name}:\\s*([^;]+);`).exec(css);
  expect(match, `token present: ${name}`).not.toBeNull();
  return (match as RegExpExecArray)[1].trim();
}

type Rgb = [number, number, number];

function parseColor(value: string): { rgb: Rgb; alpha: number } {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return { rgb: [(n >> 16) & 255, (n >> 8) & 255, n & 255], alpha: 1 };
  }
  const rgba = /^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)$/.exec(
    value,
  );
  expect(rgba, `parseable color: ${value}`).not.toBeNull();
  const m = rgba as RegExpExecArray;
  return {
    rgb: [Number(m[1]), Number(m[2]), Number(m[3])],
    alpha: Number(m[4]),
  };
}

function compositeOver(fg: string, bgHex: string): Rgb {
  const { rgb, alpha } = parseColor(fg);
  const bg = parseColor(bgHex).rgb;
  return rgb.map((v, i) => alpha * v + (1 - alpha) * bg[i]) as Rgb;
}

function luminance([r, g, b]: Rgb): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(fg: Rgb, bg: Rgb): number {
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

function contrastOf(fgValue: string, bg: Rgb): number {
  return contrast(parseColor(fgValue).rgb, bg);
}

describe('TASK-021A F1 .btn state modifiers survive the theme scope', () => {
  const modifiers: Array<[string, string[]]> = [
    ['.mfd-root[data-theme] .btn.danger', ['var(--crit)', 'var(--crit-soft)']],
    [
      '.mfd-root[data-theme] .btn.replay-speed.selected',
      ['var(--cyan)', 'var(--cyan-soft)'],
    ],
    [
      '.mfd-root[data-theme] .topbar .btn.grid-lock-btn.active',
      ['var(--cyan)', 'var(--cyan-soft)'],
    ],
    [
      '.mfd-root[data-theme] .topbar .btn.grid-reset-btn',
      ['var(--cyan)', 'var(--cyan-soft)'],
    ],
    ['.mfd-root[data-theme] .topbar .btn.mark-btn.capturing', ['var(--warn)']],
    [
      '.mfd-root[data-theme] .btn.onboarding-skip',
      ['var(--cyan)', 'var(--cyan-soft)'],
    ],
  ];

  it('defines all 6 modifiers below .mfd-root[data-theme] .btn at >= (0,4,0)', () => {
    const base = shared.indexOf('.mfd-root[data-theme] .btn,');
    expect(base).toBeGreaterThan(-1);
    for (const [selector, vars] of modifiers) {
      expect(specificityB(selector)).toBeGreaterThanOrEqual(4);
      expect(shared.indexOf(selector)).toBeGreaterThan(base);
      const combined =
        ruleBody(shared, selector) +
        ruleBody(shared, `${selector}:hover:not(:disabled)`);
      for (const v of vars) expect(combined).toContain(v);
      expect(
        specificityB(`${selector}:hover:not(:disabled)`),
      ).toBeGreaterThan(specificityB('.mfd-root[data-theme] .btn:hover:not(:disabled)'));
    }
  });

  it('keeps the .grid-reset-confirm crit override incl. hover', () => {
    const confirmBase =
      '.mfd-root[data-theme] .topbar .btn.grid-reset-btn.grid-reset-confirm';
    const resetBase = '.mfd-root[data-theme] .topbar .btn.grid-reset-btn';
    // Confirm must win on specificity alone, not source order: the
    // (0,4,0) legacy selector lost color/border-color to the (0,5,0)
    // reset rule at rest.
    expect(specificityB(confirmBase)).toBeGreaterThanOrEqual(
      specificityB(resetBase),
    );
    expect(
      specificityB(`${confirmBase}:hover:not(:disabled)`),
    ).toBeGreaterThanOrEqual(
      specificityB(`${resetBase}:hover:not(:disabled)`),
    );
    const body = ruleBody(shared, confirmBase);
    expect(body).toContain('color: var(--crit)');
    expect(body).toContain('border-color: var(--crit)');
    expect(shared).toContain(`${confirmBase}:hover:not(:disabled)`);
    expect(shared.indexOf(confirmBase)).toBeGreaterThan(
      shared.indexOf(resetBase),
    );
  });
});

describe('TASK-021A F2 action states beat per-theme control/bb defaults', () => {
  const states: Array<[string, string]> = [
    ['action-dangerous', 'var(--crit)'],
    ['action-holding', 'var(--crit)'],
    ['action-sent', 'var(--ok)'],
  ];

  it('scopes dangerous/holding/sent over .control-btn and .bb-btn', () => {
    for (const [state, v] of states) {
      for (const host of ['control-btn', 'bb-btn']) {
        const selector = `.mfd-root[data-theme] .${host}.action-btn.${state}`;
        // Beats per-theme defaults (0,3,0) and hover rules (0,5,0).
        expect(specificityB(selector)).toBeGreaterThanOrEqual(5);
        expect(
          specificityB(`${selector}:hover:not(:disabled)`),
        ).toBeGreaterThan(5);
        const combined =
          ruleBody(shared, selector) +
          ruleBody(shared, `${selector}:hover:not(:disabled)`);
        expect(combined).toContain(v);
        expect(combined).not.toContain('!important');
      }
    }
  });
});

describe('TASK-021A F3 preview active-tab isolation', () => {
  it('re-binds preview tab to stage tokens, instrument keeps light tab', () => {
    const body = ruleBody(
      preview,
      '.mfd-root .theme-preview-stage .tab-btn.active',
    );
    expect(body).toContain('background: var(--cyan)');
    expect(body).toContain('color: var(--accent-ink)');
    const instrumentBody = ruleBody(
      preview,
      '.mfd-root .theme-preview-stage[data-theme="instrument"] .tab-btn.active',
    );
    expect(instrumentBody).toContain('#f5f5f2');
    expect(instrumentBody).toContain('#111214');
    // After the per-theme preview re-apply blocks (daylight last).
    expect(
      preview.indexOf('.mfd-root .theme-preview-stage .tab-btn.active'),
    ).toBeGreaterThan(
      preview.indexOf(
        '.mfd-root .theme-preview-stage[data-theme="daylight"] .crit-glow',
      ),
    );
  });
});

describe('TASK-021A F4 WCAG AA contrast pairs', () => {
  it('instrument crit / cold-crit / text-secondary reach >= 4.5:1', () => {
    const elevated = parseColor(token(instrument, '--surface-elevated')).rgb;
    const panel = token(instrument, '--surface-panel');
    expect(contrastOf(token(instrument, '--crit'), elevated))
      .toBeGreaterThanOrEqual(4.5);
    expect(
      contrastOf(
        token(instrument, '--crit'),
        compositeOver(token(shared, '--crit-soft'), panel),
      ),
    ).toBeGreaterThanOrEqual(4.5);
    expect(contrastOf(token(instrument, '--cold-crit'), elevated))
      .toBeGreaterThanOrEqual(4.5);
    expect(
      contrastOf(
        token(instrument, '--text-secondary'),
        compositeOver(token(instrument, '--cyan-soft'), panel),
      ),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('daylight nominal-accent reaches >= 4.5:1 on surface-base', () => {
    expect(
      contrastOf(
        token(daylight, '--nominal-accent'),
        parseColor(token(daylight, '--surface-base')).rgb,
      ),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('overlay banner brand uses --text-secondary, not --text-dim', () => {
    const body = ruleBody(components, '.overlay-banner .banner-brand');
    expect(body).toContain('var(--text-secondary)');
    expect(body).not.toContain('var(--text-dim)');
  });
});

describe('TASK-021A F12 pitwall ok, breakpoint gap, theme-aware shadows', () => {
  it('pitwall --ok is distinct from nominal --cyan', () => {
    expect(token(pitwall, '--ok')).toBe('#22c55e');
    expect(token(pitwall, '--cyan')).toBe('#a3e635');
    expect(token(pitwall, '--ok')).not.toBe(token(pitwall, '--cyan'));
  });

  it('shared.css closes the 639px gap without a literal 639px block', () => {
    expect(shared).not.toContain('@media (max-width: 639px)');
    expect(shared).not.toContain('max-width: 638px');
    expect(shared.split('max-width: 639.5px')).toHaveLength(3);
  });

  it('popups use --tooltip-shadow and replay readout the inset token', () => {
    expect(ruleBody(layout, '.emote-popup {')).toContain(
      'box-shadow: var(--tooltip-shadow)',
    );
    expect(ruleBody(layout, '.help-tip-popover {')).toContain(
      'box-shadow: var(--tooltip-shadow)',
    );
    expect(ruleBody(components, '.replay-readout {')).toContain(
      'var(--replay-inset-shadow',
    );
    expect(token(daylight, '--replay-inset-shadow')).toContain('rgba(15, 23, 42');
  });

  it('status glows/borders derive from semantic tokens via color-mix', () => {
    expect(ruleBody(components, '.status-dot.ok')).toContain(
      'color-mix(in srgb, var(--ok)',
    );
    expect(ruleBody(components, '.status-dot.warn')).toContain(
      'color-mix(in srgb, var(--warn)',
    );
    expect(ruleBody(components, '.website-page .blueprint-chip {')).toContain(
      'color-mix(in srgb, var(--warn)',
    );
    expect(ruleBody(layout, '.breathable-lamp.lamp-ok {')).toContain(
      'color-mix(in srgb, var(--ok)',
    );
    expect(ruleBody(layout, '.breathable-lamp.lamp-toxic {')).toContain(
      'color-mix(in srgb, var(--crit)',
    );
    expect(ruleBody(layout, '.app-version-btn.has-update:hover')).toContain(
      'color-mix(in srgb, var(--warn)',
    );
  });
});
