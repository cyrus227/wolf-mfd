import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { readWolfCss } from './helpers/readWolfCss';
import {
  AlertEngine, normalizeShipClassName,
} from '../src/main/engine/alertEngine';
import { mapGrpcMessage } from '../src/main/telemetry/grpcClient';
import {
  DIAG_TTL_MS, DiagRingBuffer, clearDiagRingBuffer, getDiagEntries,
  recordDiag,
} from '../src/main/debugLog';
import {
  AUEC_LABEL_PRESETS, LEDGER_LABEL_PRESETS,
} from '../src/renderer/mfd/RecorderView';
import {
  DEFAULT_OFF_CUES, TelemetrySnapshot, defaultSettings, emptySnapshot,
} from '../src/shared/types';

// TASK-010S4B: live-diag fixes (engines_still_on reliability,
// ACTOR_DOWNED death, DiagRingBuffer 10-minute TTL) and the
// RecorderView ledger dark combobox.

const read = (p: string) => readFileSync(
  new URL(`../${p}`, import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');
const keys = (alerts: { key: string }[]) => alerts.map((a) => a.key);

beforeEach(() => clearDiagRingBuffer());

function snap(
  mutate?: (s: TelemetrySnapshot) => void, now = 0,
): TelemetrySnapshot {
  const s = emptySnapshot(now);
  s.source = 'grpc';
  s.connected = true;
  s.inShip = true;
  s.shipName = 'CNOU_Mustang_Beta';
  s.ship.masterMode = 'SCM';
  s.ship.masterModeSpooled = true;
  s.ship.shields = [100, 100, 100, 100];
  s.ship.shieldLevelPercent = 100;
  s.ship.hullPercent = 100;
  s.character.oxygenPercent = 90;
  mutate?.(s);
  return s;
}

const seated = (
  now: number, role: string | null = 'pilot',
  shipName = 'CNOU_Mustang_Beta',
) => snap((s) => {
  s.inShip = true;
  s.shipName = shipName;
  s.character.crewRole = role;
  s.ship.isLanded = true;
  s.ship.annunciators.thr = 'nominal';
  s.ship.subsystems = [{ name: '引擎', on: true }];
}, now);

// Transition frame: ship fields already null/defaulted, entity-ID
// shipName flip, role already gone.
const transition = (
  now: number, mutate?: (s: TelemetrySnapshot) => void,
) => snap((s) => {
  s.shipName = 'CNOU_Mustang_Beta_1020264126165';
  s.character.crewRole = null;
  s.ship.isLanded = null;
  s.ship.annunciators.thr = null;
  s.ship.subsystems = [];
  mutate?.(s);
}, now);

describe('TASK-010S4B normalizeShipClassName', () => {
  it('strips trailing entity-ID suffix, keeps class names intact', () => {
    expect(normalizeShipClassName('CNOU_Mustang_Beta_1020264126165'))
      .toBe('CNOU_Mustang_Beta');
    expect(normalizeShipClassName('CNOU_Mustang_Beta'))
      .toBe('CNOU_Mustang_Beta');
    expect(normalizeShipClassName('ANVL_F7C_Mk2')).toBe('ANVL_F7C_Mk2');
    expect(normalizeShipClassName('Example_2')).toBe('Example_2');
    expect(normalizeShipClassName('Example_12345')).toBe('Example_12345');
    expect(normalizeShipClassName('Example_123456')).toBe('Example');
    expect(normalizeShipClassName('  CNOU_Mustang_Beta_1020264126165  '))
      .toBe('CNOU_Mustang_Beta');
    expect(normalizeShipClassName(null)).toBeNull();
  });
});

describe('TASK-010S4B engines_still_on dual trigger', () => {
  it('edge 1: entity-ID flip on leave-seat frame does not wipe cache', () => {
    const engine = new AlertEngine();
    engine.evaluate(seated(0), defaultSettings(), 0);
    const out = engine.evaluate(transition(1000, (s) => {
      s.inShip = true;
      s.actorLeftSeat = true;
    }), defaultSettings(), 1000);
    expect(keys(out)).toContain('engines_still_on');
    expect(out.find((a) => a.key === 'engines_still_on')
      ?.speechEnOverride).toBe('Engines.');
  });

  it('edge 2: omitted ACTOR_LEAVE_SEAT, inShip true->false fallback fires', () => {
    const engine = new AlertEngine();
    engine.evaluate(seated(0), defaultSettings(), 0);
    // Intermediate frames: flipped name, null fields, still inShip.
    for (const now of [1000, 5000]) {
      const out = engine.evaluate(
        transition(now, (s) => { s.inShip = true; }),
        defaultSettings(), now,
      );
      expect(keys(out)).not.toContain('engines_still_on');
    }
    const out = engine.evaluate(transition(9500, (s) => {
      s.inShip = false;
      s.actorLeftSeat = false;
    }), defaultSettings(), 9500);
    expect(keys(out)).toContain('engines_still_on');
    const diag = getDiagEntries()
      .filter((e) => e.kind === 'engines-still-on');
    expect(diag.some((e) => e.detail.startsWith('fired'))).toBe(true);
  });

  it('edge 3: leave-seat then inShip false seconds later never double-fires', () => {
    const engine = new AlertEngine();
    engine.evaluate(seated(0), defaultSettings(), 0);
    const first = engine.evaluate(transition(10_000, (s) => {
      s.inShip = true;
      s.actorLeftSeat = true;
    }), defaultSettings(), 10_000);
    expect(keys(first).filter((k) => k === 'engines_still_on'))
      .toHaveLength(1);
    const second = engine.evaluate(transition(15_000, (s) => {
      s.inShip = false;
      s.actorLeftSeat = false;
    }), defaultSettings(), 15_000);
    expect(keys(second)).not.toContain('engines_still_on');
  });

  it('edge 4: gunner/crew stay silent via both triggers', () => {
    for (const role of ['gunner', 'crew']) {
      for (const trigger of ['leave-seat', 'inShip-edge'] as const) {
        const engine = new AlertEngine();
        engine.evaluate(seated(0, role), defaultSettings(), 0);
        const out = engine.evaluate(transition(1000, (s) => {
          if (trigger === 'leave-seat') {
            s.inShip = true;
            s.actorLeftSeat = true;
          } else {
            s.inShip = false;
            s.actorLeftSeat = false;
          }
        }), defaultSettings(), 1000);
        expect(keys(out), `${role}/${trigger}`)
          .not.toContain('engines_still_on');
      }
    }
  });

  it('edge 5: real ship change still clears ship caches', () => {
    const engine = new AlertEngine();
    engine.evaluate(seated(0, 'pilot', 'Example Bike'),
      defaultSettings(), 0);
    // Real change with null fields: cache cleared, not repopulated.
    engine.evaluate(snap((s) => {
      s.inShip = true;
      s.shipName = 'Constellation Taurus';
      s.character.crewRole = null;
      s.ship.isLanded = null;
      s.ship.annunciators.thr = null;
      s.ship.subsystems = [];
    }, 1000), defaultSettings(), 1000);
    const out = engine.evaluate(snap((s) => {
      s.inShip = false;
      s.shipName = 'Constellation Taurus';
      s.actorLeftSeat = true;
      s.character.crewRole = null;
      s.ship.isLanded = null;
      s.ship.annunciators.thr = null;
      s.ship.subsystems = [];
    }, 2000), defaultSettings(), 2000);
    expect(keys(out)).not.toContain('engines_still_on');
  });

  it('combatFocus filters fallback INFO and logs skipped:combat-focus', () => {
    const engine = new AlertEngine();
    const settings = { ...defaultSettings(), combatFocus: true };
    engine.evaluate(seated(0), settings, 0);
    const out = engine.evaluate(transition(1000, (s) => {
      s.inShip = false;
    }), settings, 1000);
    expect(keys(out)).not.toContain('engines_still_on');
    const diag = getDiagEntries()
      .filter((e) => e.kind === 'engines-still-on');
    expect(diag).toHaveLength(1);
    expect(diag[0].detail).toContain('skipped:combat-focus');
  });

  it('startup on foot (prevInShip null) does not fire', () => {
    const engine = new AlertEngine();
    const out = engine.evaluate(transition(0, (s) => {
      s.inShip = false;
    }), defaultSettings(), 0);
    expect(keys(out)).not.toContain('engines_still_on');
  });
});

describe('TASK-010S4B ACTOR_DOWNED -> actorDead', () => {
  it('code 6 and string form set actorDead; DEAD unchanged', () => {
    expect(mapGrpcMessage(
      { events: { events: [{ type: 6 }] } }, 0, 19,
    ).actorDead).toBe(true);
    expect(mapGrpcMessage(
      { events: { events: [{ type: 'GAME_EVENT_TYPE_ACTOR_DOWNED' }] } },
      0, 19,
    ).actorDead).toBe(true);
    expect(mapGrpcMessage(
      { events: { events: [{ type: 2 }] } }, 0, 19,
    ).actorDead).toBe(true);
    expect(mapGrpcMessage(
      { events: { events: [{ type: 3 }] } }, 0, 19,
    ).actorDead).toBe(false);
    expect(DEFAULT_OFF_CUES.has('player_death')).toBe(true);
    const grpc = read('src/main/telemetry/grpcClient.ts');
    expect(grpc).toContain(
      "snap.actorDead = hasEvent(2, 'ACTOR_DEAD')"
      + " || hasEvent(6, 'ACTOR_DOWNED');",
    );
  });
});

describe('TASK-010S4B DiagRingBuffer 10-minute TTL', () => {
  it('DIAG_TTL_MS is 600000', () => {
    expect(DIAG_TTL_MS).toBe(600_000);
    expect(DIAG_TTL_MS).toBe(10 * 60 * 1000);
  });

  it('push prunes entries older than TTL, keeps boundary entry', () => {
    const ring = new DiagRingBuffer();
    ring.push('k', 'old', 0);
    ring.push('k', 'boundary', 600_000);
    expect(ring.entries().map((e) => e.detail))
      .toEqual(['old', 'boundary']);
    ring.push('k', 'new', 600_001);
    expect(ring.entries().map((e) => e.detail))
      .toEqual(['boundary', 'new']);
  });

  it('entries(now) prunes; entries() without now does not wall-clock prune', () => {
    const ring = new DiagRingBuffer();
    ring.push('k', 'a', 0);
    ring.push('k', 'b', 1000);
    // Synthetic timestamps far from Date.now(): no-now keeps all.
    expect(ring.entries()).toHaveLength(2);
    expect(ring.entries(600_000)).toHaveLength(2);
    expect(ring.entries(600_001).map((e) => e.detail)).toEqual(['b']);
    expect(ring.entries(601_001)).toHaveLength(0);
  });

  it('getDiagEntries(now) prunes shared ring; no-now keeps entries', () => {
    recordDiag('k', 'a', 0);
    recordDiag('k', 'b', 5000);
    expect(getDiagEntries()).toHaveLength(2);
    expect(getDiagEntries(600_001).map((e) => e.detail)).toEqual(['b']);
    expect(getDiagEntries()).toHaveLength(1);
  });

  it('ipcHandlers collectDebug passes Date.now()', () => {
    const ipc = read('src/main/ipcHandlers.ts');
    expect(ipc).toContain('entries: getDiagEntries(Date.now()),');
  });
});

describe('TASK-010S4B RecorderView dark combobox', () => {
  it('custom combobox replaces datalist; 7 presets via menu options', () => {
    expect([...AUEC_LABEL_PRESETS]).toEqual([
      '合約獎勵', '購物', '販售', '船艦維護', '跑商採礦', '罰單費用', '其他',
    ]);
    expect(LEDGER_LABEL_PRESETS).toBe(AUEC_LABEL_PRESETS);
    const view = read('src/renderer/mfd/RecorderView.tsx');
    expect(view).not.toContain('<datalist');
    expect(view).toContain('label-combobox-wrap');
    expect(view).toContain(
      'className="label-editor-input label-combobox"',
    );
    expect(view).toContain('autoComplete="off"');
    expect(view).toContain('label-combobox-toggle');
    expect(view).toContain("aria-label={t(lang, 'recorder.expandLabelsAria')}");
    expect(view).toContain('aria-expanded={open}');
    expect(view).toContain('label-combobox-menu');
    expect(view).toContain('role="listbox"');
    expect(view).toContain('label-combobox-option');
    expect(view).toContain('role="option"');
    expect(view).toContain('AUEC_LABEL_PRESETS.map');
    // Selecting commits immediately; Escape/outside-click close;
    // blur-vs-option-click race guarded by preventDefault +
    // relatedTarget check; listener cleaned up.
    expect(view).toContain('save(preset)');
    expect(view).toContain("e.key === 'Escape'");
    expect(view).toContain("document.addEventListener('mousedown'");
    expect(view).toContain("document.removeEventListener('mousedown'");
    // Review Round 1: Escape at document level while open, so it
    // still closes when toggle-open left focus outside the wrap.
    expect(view).toContain("document.addEventListener('keydown'");
    expect(view).toContain("document.removeEventListener('keydown'");
    expect(view).toContain('e.relatedTarget');
    expect(view).toContain('e.preventDefault()');
    // Ledger time/amount cell classes for nowrap styling.
    expect(view).toContain('ledger-table');
    expect(view).toContain('ledger-time');
    expect(view).toContain('ledger-amount');
  });

  it('dark MFD styling, autofill safeguard, nowrap ledger cells', () => {
    const css = readWolfCss();
    expect(css).toContain('.label-combobox-wrap');
    // Review Round 1: padding-right must beat the recorder-page
    // text-input shorthand (specificity 0,2,1), else text runs
    // under the 26px toggle button.
    expect(css).toMatch(
      /\.recorder-page input\[type="text"\]\.label-combobox \{[^}]*padding-right: 30px;/,
    );
    expect(css).toContain('.label-combobox-toggle');
    expect(css).toContain('.label-combobox-menu');
    expect(css).toContain('.label-combobox-option');
    expect(css).toContain('background: var(--surface-elevated)');
    expect(css).toContain('background: var(--surface-recessed)');
    expect(css).toContain('color: var(--text-primary)');
    expect(css).toContain('.label-combobox:-webkit-autofill');
    expect(css).toContain(
      '-webkit-box-shadow: 0 0 0 1000px var(--surface-recessed) inset',
    );
    expect(css).toMatch(
      /\.ledger-table \.ledger-time,\s*\n\.ledger-table \.ledger-amount \{\s*\n\s*white-space: nowrap;/,
    );
    // CSS invariant: no new compact media block at the file tail.
    const tail = css.slice(css.lastIndexOf('@media (max-width: 639px)'));
    expect(tail).not.toContain('.label-combobox-menu');
    expect(tail).not.toContain('.ledger-table');
  });
});
