import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { readWolfCss } from './helpers/readWolfCss';
import { AlertEngine } from '../src/main/engine/alertEngine';
import { shortenLocationName } from '../src/shared/location';
import {
  TelemetrySnapshot, VOICE_CUES, defaultSettings, emptySnapshot,
} from '../src/shared/types';
import { App } from '../src/renderer/mfd/App';
import { I18N_DICT } from '../src/shared/i18n';

// TASK-010M2B: topbar/tooltips polish, qt_spool_ready "Ready.",
// engines_still_on 5s latch, player_death priority over health_low.

const read = (p: string) => readFileSync(
  new URL(`../${p}`, import.meta.url), 'utf8',
);
const settings = () => defaultSettings();
const keys = (alerts: { key: string }[]) => alerts.map((a) => a.key);

function snap(
  mutate: (s: TelemetrySnapshot) => void, now: number,
): TelemetrySnapshot {
  const s = emptySnapshot(now);
  s.source = 'grpc';
  s.connected = true;
  s.inShip = true;
  s.shipName = 'Cutlass Black';
  mutate(s);
  return s;
}

describe('TASK-010M2B shortenLocationName', () => {
  it('acceptance examples and truncation edges', () => {
    expect(shortenLocationName("People's Service Station Alpha"))
      .toBe('PSS Alpha');
    expect(shortenLocationName('Shubin Mining Facility SCD-1'))
      .toBe('SMF SCD-1');
    expect(shortenLocationName('Port Tressler')).toBe('Port Tressler');
    expect(shortenLocationName('Orison')).toBe('Orison');
    expect(shortenLocationName('ARC-L1')).toBe('ARC-L1');
    expect(shortenLocationName(null)).toBe('--');
    expect(shortenLocationName('')).toBe('--');
    expect(shortenLocationName('   ')).toBe('--');
    // Two long words: clean truncation to maxLen-1 + ellipsis.
    const two = shortenLocationName('Verylongstationname Prime');
    expect(two).toHaveLength(18);
    expect(two.endsWith('…')).toBe(true);
    // Initials result still too long: truncated with ellipsis.
    const many = shortenLocationName(
      'Alpha Bravo Charlie Delta Echo Foxtrot Golf Hotel India Juliett',
    );
    expect(many).toBe('ABCDEFGHI Juliett');
    const longer = shortenLocationName(
      'Alpha Bravo Charlie Delta Echo Foxtrot Golf Hotel India Longstationname',
    );
    expect(longer.length).toBeLessThanOrEqual(18);
    expect(longer.endsWith('…')).toBe(true);
    expect(shortenLocationName('Port Tressler', 8)).toBe('Port Tr…');
  });
});

describe('TASK-010M2B topbar & tab row', () => {
  const app = read('src/renderer/mfd/App.tsx');

  it('row 1 order: brand/status/location/shard/combat/mute/cluster', () => {
    expect(app).not.toContain('TELEMETRY · STAR CITIZEN');
    expect(app).toContain('className="brand-text"');
    expect(app).toContain('shortenLocationName(snap.location)');
    // Rich multi-line tooltips for status light and shard chip.
    // TASK-019A: tooltip lines resolve through i18n; zh-TW copy
    // preserves the exact legacy prefixes.
    expect(app).toContain("t(lang, 'app.statusLine', { value: connState })");
    expect(app).toContain("t(lang, 'app.sourceLine', { value: sourceLabel })");
    expect(app).toContain(
      "t(lang, 'app.rateLine', { value: snap.hz.toFixed(0) })",
    );
    expect(app).toContain(
      "t(lang, 'app.regionLine', { value: shard.regionLabel ?? '--' })",
    );
    expect(app).toContain("t(lang, 'app.serverFpsLine'");
    expect(app).toContain("t(lang, 'app.packetLossZhLine'");
    expect(I18N_DICT['zh-TW']['app.statusLine']).toBe('狀態：{value}');
    expect(I18N_DICT['zh-TW']['app.sourceLine']).toBe('來源：{value}');
    expect(I18N_DICT['zh-TW']['app.rateLine']).toBe('速率：{value} Hz');
    expect(I18N_DICT['zh-TW']['app.regionLine']).toBe('區域：{value}');
    expect(I18N_DICT['zh-TW']['app.serverFpsLine'])
      .toBe('Server FPS：{value}');
    expect(I18N_DICT['zh-TW']['app.packetLossZhLine'])
      .toBe('封包遺失：{value}');
    // Shard chip hidden while editing so controls stay on one line.
    expect(app).toContain('{!(editMode && layoutEditable) && (() => {');
    const order = [
      'className="brand"', 'conn-dot ok', 'location-chip', 'shard-chip',
      'combat-focus-btn', "t(lang, 'app.muteTitle')", 'topbar-right-cluster',
      '<GridEditTopbarControls', 'grid-lock-btn', 'mark-btn',
      'window-controls', 'nav className="tabs"',
    ].map((needle) => app.indexOf(needle));
    order.forEach((idx, i) => {
      expect(idx, `order[${i}]`).toBeGreaterThan(-1);
      if (i > 0) expect(idx).toBeGreaterThan(order[i - 1]);
    });
  });

  it('bookmark icon-only; tabs left/right groups + aUEC far right', () => {
    expect(app).toContain("aria-label={t(lang, 'app.mark')}");
    expect(I18N_DICT['zh-TW']['app.mark']).toBe('標記');
    expect(app).toContain('<Bookmark size={14} />');
    expect(app).not.toContain(": '標記')}");
    expect(app).toContain("state.blackboxSummary.capturing ? ' capturing' : ''");
    expect(app).toContain('tabs.slice(0, 4).map(tabButton)');
    expect(app).toContain('tabs.slice(4).map(tabButton)');
    expect(app).toContain('className="tabs-left"');
    expect(app).toContain('className="tabs-right"');
    expect(app).toContain('className="topbar-auec"');
    expect(app).toContain('aUEC {formatCompactAuec(snap.walletAuec)}');
    // TASK-010N: aUEC left of controls so right tabs sit flush right.
    expect(app.indexOf('className="topbar-auec"'))
      .toBeLessThan(app.indexOf('tabs.slice(4).map(tabButton)'));
    // Tab definition order: left auto/ship/suit/recorder, then
    // controls/website/settings on the right.
    const tabOrder = [
      "id: 'auto'", "id: 'ship'", "id: 'suit'", "id: 'recorder'",
      "id: 'controls'", "id: 'website'", "id: 'settings'",
    ].map((needle) => app.indexOf(needle));
    tabOrder.forEach((idx, i) => {
      expect(idx).toBeGreaterThan(-1);
      if (i > 0) expect(idx).toBeGreaterThan(tabOrder[i - 1]);
    });
    const suit = read('src/renderer/mfd/SuitHudView.tsx');
    expect(suit).not.toContain('vitals-auec');
    expect(suit).toContain('export function formatCompactAuec');
  });

  it('App SSR renders tab row aUEC and icon-only mark button', () => {
    const html = renderToStaticMarkup(React.createElement(App));
    expect(html).toContain('topbar-auec');
    expect(html).toContain('aUEC --');
    expect(html).toContain('tabs-left');
    expect(html).toContain('tabs-right');
    const mark = html.match(/<button[^>]*mark-btn[^>]*>(.*?)<\/button>/);
    expect(mark).not.toBeNull();
    expect(mark![1]).not.toContain('標記');
    expect(html).toContain('shard-chip');
  });
});

describe('TASK-010M2B unified MFD tooltip', () => {
  it('layer mounted in App; delegation + title move/restore', () => {
    const app = read('src/renderer/mfd/App.tsx');
    expect(app).toContain("import { MfdTooltipLayer } from './MfdTooltip';");
    expect(app).toContain('<MfdTooltipLayer />');
    const src = read('src/renderer/mfd/MfdTooltip.tsx');
    expect(src).toContain("closest('[data-tooltip], [title]')");
    for (const event of [
      'pointerover', 'pointerout', 'focusin', 'focusout',
      'pointerdown', 'keydown',
    ]) {
      expect(src, event).toContain(`'${event}'`);
    }
    expect(src).toContain("setAttribute('data-mfd-title', title)");
    expect(src).toContain("removeAttribute('title')");
    expect(src).toContain("setAttribute('title', current.title)");
    expect(src).toContain('className="mfd-tooltip" role="tooltip"');
  });

  it('dark holographic tooltip styles; CSS hygiene', () => {
    const raw = readWolfCss();
    expect(raw.includes('\r\n') && /(^|[^\r])\n/.test(raw)).toBe(false);
    const css = raw.replace(/\r\n/g, '\n');
    const block = css.slice(css.indexOf('TASK-010M2B'));
    expect(block).toContain('.mfd-tooltip');
    expect(block).toContain('background: rgba(8, 16, 28, 0.96);');
    expect(block).toContain('border: 1px solid var(--cyan);');
    expect(block).toContain(
      'box-shadow: 0 4px 16px rgba(0, 0, 0, 0.65), 0 0 8px rgba(0, 229, 255, 0.2);',
    );
    expect(block).toContain('color: var(--text);');
    expect(block).toContain('font-family: var(--font-mono);');
    expect(block).toContain('font-size: 11px;');
    expect(block).toContain('pointer-events: none;');
    expect(block).toContain('z-index: 9999;');
    expect(block).toContain('white-space: pre-line;');
    expect(block).toContain('flex-wrap: nowrap;');
    expect(block).toContain('prefers-reduced-motion: reduce');
    expect(block).not.toContain('clip-path');
    expect(block).not.toMatch(/https?:\/\//);
    expect(block).not.toContain('@media (max-width: 639px)');
    expect(css).toContain('.tabs { flex-wrap: nowrap;');
  });
});

describe('TASK-010M2B qt_spool_ready "Ready."', () => {
  it('VOICE_LIST, cue table and engine all use Ready.', () => {
    const csv = read('VOICE_LIST.csv');
    expect(csv).toContain('ready.mp3,phrase,Ready.');
    expect(csv.trim().split('\n')).toHaveLength(69); // header + 68 (TASK-010P)
    expect(read('VOICE_LIST.md')).toContain('| `ready.mp3` | Ready. |');
    expect(VOICE_CUES.find((c) => c.key === 'qt_spool_ready')?.speechEn)
      .toBe('Ready.');
    expect(read('src/main/engine/alertEngine.ts'))
      .toContain("alert.speechEnOverride = 'Ready.';");
    expect(csv).not.toContain('Quantum systems ready.');
  });
});

describe('TASK-010M2B engines_still_on 5-second latch', () => {
  const landedOn = (now: number) => snap((s) => {
    s.inShip = true;
    s.ship.isLanded = true;
    s.ship.annunciators.thr = 'nominal';
    s.ship.subsystems = [{ name: '引擎', on: true }];
  }, now);
  const transitionFalse = (now: number) => snap((s) => {
    s.inShip = true;
    s.ship.isLanded = false;
    s.ship.annunciators.thr = 'off';
    s.ship.subsystems = [{ name: '引擎', on: false }];
  }, now);
  const onFoot = (now: number) => snap((s) => {
    s.inShip = false; s.actorLeftSeat = true; // TASK-010S2 leave-seat event
  }, now);

  it('false transition frame within 5s still emits on exit', () => {
    const engine = new AlertEngine();
    engine.evaluate(landedOn(0), settings(), 0);
    engine.evaluate(transitionFalse(4000), settings(), 4000);
    expect(keys(engine.evaluate(onFoot(4500), settings(), 4500)))
      .toContain('engines_still_on');

    const boundary = new AlertEngine();
    boundary.evaluate(landedOn(0), settings(), 0);
    boundary.evaluate(transitionFalse(4000), settings(), 4000);
    expect(keys(boundary.evaluate(onFoot(5000), settings(), 5000)))
      .toContain('engines_still_on');
  });

  it('engines off >5s before exit does not emit', () => {
    const engine = new AlertEngine();
    engine.evaluate(landedOn(0), settings(), 0);
    engine.evaluate(snap((s) => {
      s.inShip = true;
      s.ship.isLanded = true;
      s.ship.annunciators.thr = 'off';
      s.ship.subsystems = [{ name: '引擎', on: false }];
    }, 1000), settings(), 1000);
    expect(keys(engine.evaluate(onFoot(6000), settings(), 6000)))
      .not.toContain('engines_still_on');
  });
});

describe('TASK-010M2B player_death vs health_low', () => {
  const healthFrame = (
    now: number, health: number, actorDead = false,
  ) => snap((s) => {
    s.character.healthPercent = health;
    s.actorDead = actorDead;
  }, now);
  const healthKeys = (engine: AlertEngine, now: number, health: number,
    actorDead = false) => keys(
    engine.evaluate(healthFrame(now, health, actorDead), settings(), now),
  ).filter((k) => k === 'health_low');

  it('health 0% and actorDead never fire health_low', () => {
    const zero = new AlertEngine();
    expect(healthKeys(zero, 0, 0)).toEqual([]);
    expect(healthKeys(zero, 2000, 0)).toEqual([]);
    const dead = new AlertEngine();
    expect(healthKeys(dead, 0, 15, true)).toEqual([]);
    expect(healthKeys(dead, 2000, 15, true)).toEqual([]);
  });

  it('within 10s of notifyPlayerDeath suppressed; normal low fires', () => {
    const engine = new AlertEngine();
    engine.notifyPlayerDeath(0);
    expect(healthKeys(engine, 1000, 15)).toEqual([]);
    expect(healthKeys(engine, 3000, 15)).toEqual([]);
    expect(healthKeys(engine, 9999, 15)).toEqual([]);

    const normal = new AlertEngine();
    expect(healthKeys(normal, 0, 20)).toEqual([]);
    expect(healthKeys(normal, 1000, 20)).toEqual(['health_low']);
  });

  it('runtime emits CRITICAL player_death and notifies engine', () => {
    const runtime = read('src/main/runtime.ts');
    expect(runtime).toContain('this.alertEngine.notifyPlayerDeath(now);');
    expect(runtime).toContain(
      "id: `death-${now}`, key: 'player_death', level: 'CRITICAL',",
    );
    expect(read('src/main/engine/alertEngine.ts'))
      .toContain("'countermeasures_low', 'proximity_warning', 'player_death',");
  });
});
