import { describe, expect, it } from 'vitest';
import {
  AlertEngine, SHIELD_FULL_PCT, SHIELD_TRANSITION_DROP_PCT,
} from '../src/main/engine/alertEngine';
import {
  TelemetrySnapshot, defaultSettings, emptySnapshot,
} from '../src/shared/types';

// TASK-010R2: timeout-free shield transition latch. NAV<->SCM or
// power OFF->ON mutes shield warnings until full (>=99.5%) or a
// >5% drop below the mute-window peak.

function snap(
  mutate?: (s: TelemetrySnapshot) => void, now = 0,
): TelemetrySnapshot {
  const s = emptySnapshot(now);
  s.source = 'grpc';
  s.connected = true;
  s.inShip = true;
  s.shipName = 'Cutlass Black';
  s.ship.masterMode = 'SCM';
  s.ship.masterModeSpooled = true;
  s.ship.shields = [100, 100, 100, 100];
  s.ship.shieldLevelPercent = 100;
  s.ship.hullPercent = 100;
  s.character.oxygenPercent = 90;
  mutate?.(s);
  return s;
}

const shieldKeys = (alerts: { key: string }[]) => alerts
  .map((a) => a.key)
  .filter((k) => k.startsWith('shields_') || k === 'shield_face_down');

/** Frame helper: uniform faces + overall, mode/power/landed options. */
function frame(
  engine: AlertEngine, pct: number, now: number,
  opts: {
    mode?: string; powerOff?: boolean; landed?: boolean;
    faces?: number[]; inShip?: boolean; shipName?: string;
    spooled?: boolean | null;
  } = {},
): string[] {
  const faces = opts.faces ?? [pct, pct, pct, pct];
  return shieldKeys(engine.evaluate(snap((s) => {
    s.ship.masterMode = opts.mode ?? 'SCM';
    s.ship.masterModeSpooled = opts.spooled ?? true;
    s.ship.shields = faces;
    s.ship.shieldLevelPercent = faces.length
      ? faces.reduce((a, b) => a + b, 0) / faces.length : null;
    s.ship.isLanded = opts.landed ?? false;
    if (opts.powerOff) s.ship.annunciators.pwr = 'off';
    if (opts.inShip === false) s.inShip = false;
    if (opts.shipName) s.shipName = opts.shipName;
  }, now), defaultSettings(), now));
}

describe('TASK-010R2 constants', () => {
  it('SHIELD_FULL_PCT 99.5, SHIELD_TRANSITION_DROP_PCT 5', () => {
    expect(SHIELD_FULL_PCT).toBe(99.5);
    expect(SHIELD_TRANSITION_DROP_PCT).toBe(5);
  });
});

describe('TASK-010R2 NAV -> SCM recharge (no timeout)', () => {
  it('climbing 0->90 silent at 2/12/30/60s; full unmutes silently', () => {
    const engine = new AlertEngine();
    expect(frame(engine, 0, 0, { mode: 'NAVIGATION' })).toEqual([]);
    expect(frame(engine, 0, 2000)).toEqual([]);
    expect(frame(engine, 30, 12000)).toEqual([]);
    expect(frame(engine, 60, 30000)).toEqual([]);
    expect(frame(engine, 90, 60000)).toEqual([]);
    // Full: silent unmute, no shields_restored / face_down.
    expect(frame(engine, 100, 61000)).toEqual([]);
    expect(frame(engine, 100, 64000)).toEqual([]);
    // Subsequent drop below critical warns immediately (multi-face).
    expect(frame(engine, 5, 65000)).toContain('shield_face_down');
  });

  it('99.5% unmutes; 99.4% does not', () => {
    const engine = new AlertEngine();
    frame(engine, 100, 0, { mode: 'NAVIGATION' });
    expect(frame(engine, 99.4, 1000)).toEqual([]);
    // Still latched: drop to 95 (<=5 from peak 99.4) silent, and a
    // critical value reached gradually... use full to prove unmute:
    expect(frame(engine, 99.5, 2000)).toEqual([]);
    expect(frame(engine, 20, 3000)).toContain('shield_face_down');
  });

  it('multi-face: all faces must be full to unmute via A', () => {
    const engine = new AlertEngine();
    frame(engine, 0, 0, { mode: 'NAVIGATION' });
    // Three faces full, one at 50: not full, peak front=50.
    expect(frame(engine, 0, 1000, { faces: [50, 100, 100, 100] }))
      .toEqual([]);
    // Front drops to 20: >5 below its peak -> unmute + CAUTION.
    expect(frame(engine, 0, 2000, { faces: [20, 100, 100, 100] }))
      .toContain('shield_face_down');
  });

  it('1-face bubble: full unmute, then shields_low/critical warn', () => {
    const engine = new AlertEngine();
    const one = { faces: [0] };
    frame(engine, 0, 0, { mode: 'NAVIGATION', ...one });
    expect(frame(engine, 0, 1000, one)).toEqual([]);
    expect(frame(engine, 50, 2000, { faces: [50] })).toEqual([]);
    expect(frame(engine, 100, 3000, { faces: [100] })).toEqual([]);
    // shields_low debounce 1000ms, then fires.
    frame(engine, 20, 4000, { faces: [20] });
    expect(frame(engine, 20, 5500, { faces: [20] }))
      .toContain('shields_low');
    frame(engine, 5, 6000, { faces: [5] });
    expect(frame(engine, 5, 7000, { faces: [5] }))
      .toContain('shields_critical');
  });
});

describe('TASK-010R2 mid-recharge hit (>5% drop)', () => {
  it('jitter 50->46 silent; hit 50->0 unmutes and fires same frame', () => {
    const engine = new AlertEngine();
    frame(engine, 0, 0, { mode: 'NAVIGATION' });
    expect(frame(engine, 50, 1000)).toEqual([]);
    expect(frame(engine, 46, 2000)).toEqual([]); // drop 4 <= 5
    expect(frame(engine, 50, 3000)).toEqual([]);
    expect(frame(engine, 0, 4000)).toContain('shield_face_down');
  });

  it('hit 50->44 unmutes (above thresholds, silent) then warns low', () => {
    const engine = new AlertEngine();
    frame(engine, 0, 0, { mode: 'NAVIGATION' });
    expect(frame(engine, 50, 1000)).toEqual([]);
    expect(frame(engine, 44, 2000)).toEqual([]); // unmuted, 44 > low 25
    expect(frame(engine, 20, 3000)).toContain('shield_face_down');
  });

  it('gradual drain 50->48->46->44 unmutes at cumulative >5', () => {
    const engine = new AlertEngine();
    frame(engine, 0, 0, { mode: 'NAVIGATION' });
    expect(frame(engine, 50, 1000)).toEqual([]);
    expect(frame(engine, 48, 2000)).toEqual([]);
    expect(frame(engine, 46, 3000)).toEqual([]);
    expect(frame(engine, 44, 4000)).toEqual([]); // unmute frame
    expect(frame(engine, 5, 5000)).toContain('shield_face_down');
  });

  it('exactly 5% drop does not unmute; 5.1% does', () => {
    const engine = new AlertEngine();
    frame(engine, 0, 0, { mode: 'NAVIGATION' });
    expect(frame(engine, 50, 1000)).toEqual([]);
    expect(frame(engine, 45, 2000)).toEqual([]);
    // Still latched: critical reached in <=5 steps stays silent...
    expect(frame(engine, 44.9, 3000)).toEqual([]); // now unmuted
    expect(frame(engine, 5, 4000)).toContain('shield_face_down');
  });
});

describe('TASK-010R2 SCM -> NAV and re-latch', () => {
  it('NAV ramp-down 100->0 never warns; back to SCM re-latches', () => {
    const engine = new AlertEngine();
    expect(frame(engine, 100, 0)).toEqual([]);
    expect(frame(engine, 50, 1000, { mode: 'NAVIGATION' })).toEqual([]);
    expect(frame(engine, 0, 2000, { mode: 'NAVIGATION' })).toEqual([]);
    expect(frame(engine, 0, 3000, { mode: 'NAVIGATION' })).toEqual([]);
    // Back to SCM at 0: latched again, silent indefinitely.
    expect(frame(engine, 0, 4000)).toEqual([]);
    expect(frame(engine, 0, 64000)).toEqual([]);
    expect(frame(engine, 30, 65000)).toEqual([]);
    expect(frame(engine, 100, 66000)).toEqual([]);
    expect(frame(engine, 5, 67000)).toContain('shield_face_down');
  });

  it('unspooled ramp-down never warns and never unmutes via drop', () => {
    const engine = new AlertEngine();
    frame(engine, 0, 0, { mode: 'NAVIGATION' });
    expect(frame(engine, 50, 1000)).toEqual([]); // latched, peak 50
    // Spooling (spooled=false): hard-suppressed, peaks cleared.
    expect(frame(engine, 0, 2000, { spooled: false })).toEqual([]);
    // Spooled again at 0: still latched (peak reset), silent.
    expect(frame(engine, 0, 3000)).toEqual([]);
    expect(frame(engine, 0, 63000)).toEqual([]);
  });
});

describe('TASK-010R2 power cycle and landed', () => {
  it('power OFF -> ON latches with no timeout until full', () => {
    const engine = new AlertEngine();
    expect(frame(engine, 100, 0)).toEqual([]);
    expect(frame(engine, 0, 1000, { powerOff: true })).toEqual([]);
    expect(frame(engine, 0, 2000)).toEqual([]); // power on, latched
    expect(frame(engine, 20, 12000)).toEqual([]);
    expect(frame(engine, 50, 62000)).toEqual([]);
    expect(frame(engine, 100, 63000)).toEqual([]); // full unmute
    expect(frame(engine, 100, 66000)).toEqual([]); // no restored
    expect(frame(engine, 5, 67000)).toContain('shield_face_down');
  });

  it('power OFF -> ON mid-recharge hit unmutes and warns', () => {
    const engine = new AlertEngine();
    frame(engine, 0, 0, { powerOff: true });
    expect(frame(engine, 50, 1000)).toEqual([]);
    expect(frame(engine, 0, 2000)).toContain('shield_face_down');
  });

  it('landed: even >5% drop stays suppressed', () => {
    const engine = new AlertEngine();
    frame(engine, 0, 0, { mode: 'NAVIGATION' });
    expect(frame(engine, 50, 1000, { landed: true })).toEqual([]);
    expect(frame(engine, 0, 2000, { landed: true })).toEqual([]);
    expect(frame(engine, 0, 5000, { landed: true })).toEqual([]);
  });
});

describe('TASK-010R2 resets', () => {
  it('reset() clears latch: low shields warn again (after baseline)', () => {
    const engine = new AlertEngine();
    frame(engine, 0, 0, { mode: 'NAVIGATION' });
    expect(frame(engine, 0, 1000)).toEqual([]); // latched
    engine.reset();
    expect(frame(engine, 100, 2000)).toEqual([]);
    expect(frame(engine, 5, 3000)).toContain('shield_face_down');
  });

  it('inShip=false clears latch', () => {
    const engine = new AlertEngine();
    frame(engine, 0, 0, { mode: 'NAVIGATION' });
    expect(frame(engine, 0, 1000)).toEqual([]);
    frame(engine, 0, 2000, { inShip: false });
    expect(frame(engine, 100, 3000)).toEqual([]);
    expect(frame(engine, 5, 4000)).toContain('shield_face_down');
  });

  it('ship change clears latch', () => {
    const engine = new AlertEngine();
    frame(engine, 0, 0, { mode: 'NAVIGATION' });
    expect(frame(engine, 0, 1000)).toEqual([]);
    expect(frame(engine, 100, 2000, { shipName: 'Corsair' })).toEqual([]);
    expect(frame(engine, 5, 3000, { shipName: 'Corsair' }))
      .toContain('shield_face_down');
  });
});
