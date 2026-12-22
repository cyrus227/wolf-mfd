import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AlertEngine } from '../src/main/engine/alertEngine';
import {
  etaDurationClipKeys, playQtEtaTwoStep,
} from '../src/renderer/audio/wolfVoiceEngine';
import { simQuantumTravel } from '../src/shared/simulator';
import {
  TelemetrySnapshot, defaultSettings, emptySnapshot,
} from '../src/shared/types';

// TASK-010M1: collision speed/hit suppression, QT ETA/countdown skips,
// QT ETA duration .mp3 clip playback.

const settings = () => defaultSettings();
const keys = (alerts: { key: string }[]) => alerts.map((a) => a.key);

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
  s.ship.gearDown = false;
  s.ship.isLanded = false;
  s.ship.speedMps = 120;
  s.character.oxygenPercent = 90;
  mutate?.(s);
  return s;
}

const proxOn = (s: TelemetrySnapshot) => {
  s.ship.annunciators.prox = 'major_on';
};

describe('TASK-010M1 proximity_warning speed threshold 100 m/s', () => {
  const run = (speed: number | null) => {
    const engine = new AlertEngine();
    const mk = (now: number) => snap((s) => {
      proxOn(s);
      s.ship.speedMps = speed;
    }, now);
    engine.evaluate(mk(0), settings(), 0);
    return keys(engine.evaluate(mk(1000), settings(), 1000));
  };

  it('51/80/100 suppressed; 101 and null fire', () => {
    expect(run(51)).not.toContain('proximity_warning');
    expect(run(80)).not.toContain('proximity_warning');
    expect(run(100)).not.toContain('proximity_warning');
    expect(run(101)).toContain('proximity_warning');
    expect(run(null)).toContain('proximity_warning');
  });
});

describe('TASK-010M1 proximity_warning 3-minute post-hit suppression', () => {
  // Baseline at t=0, hit at t=10_000 (prox already major that frame),
  // then prox frames through the suppression window. Firing at/after
  // 190_000 still passes the existing 300 ms debounce.
  const runHit = (hit: (s: TelemetrySnapshot, now: number) => void) => {
    const engine = new AlertEngine();
    engine.evaluate(snap(undefined, 0), settings(), 0);
    const at = (now: number, over?: (s: TelemetrySnapshot, now: number) => void) =>
      keys(engine.evaluate(snap((s) => { proxOn(s); over?.(s, now); }, now),
        settings(), now));
    expect(at(10_000, hit)).not.toContain('proximity_warning');
    expect(at(10_500, hit)).not.toContain('proximity_warning');
    expect(at(189_999, hit)).not.toContain('proximity_warning');
    at(190_000, hit);
    expect(at(190_300, hit)).toContain('proximity_warning');
  };

  it('hit annunciator major_on suppresses for 3 minutes', () => {
    runHit((s, now) => {
      // Lamp lit only on the hit frame itself.
      if (now === 10_000) s.ship.annunciators.hit = 'major_on';
    });
  });

  it('overall shieldLevelPercent drop > 0.5 suppresses', () => {
    runHit((s) => { s.ship.shieldLevelPercent = 97; });
  });

  it('single shield face drop > 0.5 suppresses', () => {
    runHit((s) => { s.ship.shields = [99, 100, 100, 100]; });
  });

  it('hullPercent drop > 0.5 suppresses', () => {
    runHit((s) => { s.ship.hullPercent = 99; });
  });

  it('same-frame hit suppresses a prox warning about to fire', () => {
    const control = new AlertEngine();
    control.evaluate(snap(proxOn, 0), settings(), 0);
    expect(keys(control.evaluate(snap(proxOn, 400), settings(), 400)))
      .toContain('proximity_warning');

    const engine = new AlertEngine();
    engine.evaluate(snap(proxOn, 0), settings(), 0);
    expect(keys(engine.evaluate(snap((s) => {
      proxOn(s);
      s.ship.annunciators.hit = 'minor_flashing';
    }, 400), settings(), 400))).not.toContain('proximity_warning');
  });

  it('shield drop in NAV or power-off is not a hit; 0.5 exactly neither', () => {
    const nav = new AlertEngine();
    nav.evaluate(snap(undefined, 0), settings(), 0);
    const navFrame = (now: number) => snap((s) => {
      proxOn(s);
      s.ship.masterMode = 'NAVIGATION';
      s.ship.shields = [50, 50, 50, 50];
      s.ship.shieldLevelPercent = 50;
    }, now);
    nav.evaluate(navFrame(1000), settings(), 1000);
    expect(keys(nav.evaluate(navFrame(2000), settings(), 2000)))
      .toContain('proximity_warning');

    const off = new AlertEngine();
    off.evaluate(snap(undefined, 0), settings(), 0);
    const offFrame = (now: number) => snap((s) => {
      proxOn(s);
      s.ship.annunciators.pwr = 'off';
      s.ship.shields = [50, 50, 50, 50];
      s.ship.shieldLevelPercent = 50;
    }, now);
    off.evaluate(offFrame(1000), settings(), 1000);
    expect(keys(off.evaluate(offFrame(2000), settings(), 2000)))
      .toContain('proximity_warning');

    const exact = new AlertEngine();
    exact.evaluate(snap(undefined, 0), settings(), 0);
    const exactFrame = (now: number) => snap((s) => {
      proxOn(s);
      s.ship.shieldLevelPercent = 99.5;
      s.ship.hullPercent = 99.5;
    }, now);
    exact.evaluate(exactFrame(1000), settings(), 1000);
    expect(keys(exact.evaluate(exactFrame(2000), settings(), 2000)))
      .toContain('proximity_warning');
  });

  it('QT travel start clears the suppression immediately', () => {
    const engine = new AlertEngine();
    engine.evaluate(snap(undefined, 0), settings(), 0);
    const hitFrame = (now: number) => snap((s) => {
      proxOn(s);
      s.ship.hullPercent = 99;
    }, now);
    engine.evaluate(hitFrame(10_000), settings(), 10_000);
    expect(keys(engine.evaluate(hitFrame(10_500), settings(), 10_500)))
      .not.toContain('proximity_warning');
    const qtFrame = (state: string, eta: number | null, now: number) =>
      snap((s) => {
        proxOn(s);
        s.ship.hullPercent = 99;
        s.ship.masterMode = 'NAVIGATION';
        s.ship.quantumTravel = simQuantumTravel(state as never, {
          etaSeconds: eta, destinationName: 'Daymar',
        });
      }, now);
    engine.evaluate(qtFrame('aligning', null, 11_000), settings(), 11_000);
    engine.evaluate(qtFrame('traveling', 60, 12_000), settings(), 12_000);
    expect(keys(engine.evaluate(
      qtFrame('traveling', 59, 12_400), settings(), 12_400,
    ))).toContain('proximity_warning');
  });

  it('reset() and ship change clear the suppression', () => {
    const reset = new AlertEngine();
    reset.evaluate(snap(undefined, 0), settings(), 0);
    reset.evaluate(snap((s) => {
      proxOn(s);
      s.ship.annunciators.hit = 'major_on';
    }, 10_000), settings(), 10_000);
    reset.reset();
    reset.evaluate(snap(proxOn, 11_000), settings(), 11_000);
    expect(keys(reset.evaluate(snap(proxOn, 11_400), settings(), 11_400)))
      .toContain('proximity_warning');

    const changed = new AlertEngine();
    changed.evaluate(snap(undefined, 0), settings(), 0);
    changed.evaluate(snap((s) => {
      proxOn(s);
      s.ship.annunciators.hit = 'major_on';
    }, 10_000), settings(), 10_000);
    const otherShip = (now: number) => snap((s) => {
      proxOn(s);
      s.shipName = 'Constellation Taurus';
    }, now);
    changed.evaluate(otherShip(11_000), settings(), 11_000);
    expect(keys(changed.evaluate(otherShip(11_400), settings(), 11_400)))
      .toContain('proximity_warning');
  });
});

describe('TASK-010M1 QT ETA and countdown skip rules', () => {
  const qtEngine = () => {
    const engine = new AlertEngine();
    const at = (
      state: string, eta: number | null, now: number, dest = 'Daymar',
    ) => engine.evaluate(snap((s) => {
      s.ship.masterMode = 'NAVIGATION';
      s.ship.quantumTravel = simQuantumTravel(state as never, {
        etaSeconds: eta, destinationName: dest,
      });
    }, now), settings(), now);
    const tMinus = (alerts: ReturnType<typeof at>) => alerts
      .filter((a) => a.key === 'qt_t_minus')
      .map((a) => a.speechEnOverride);
    return { at, tMinus };
  };

  it('eta 14: no qt_traveling, then 10 and 5..1 announce', () => {
    const { at, tMinus } = qtEngine();
    at('aligning', null, 0);
    const start = at('traveling', 14, 1000);
    expect(keys(start)).not.toContain('qt_traveling');
    expect(tMinus(start)).toEqual([]);
    expect(tMinus(at('traveling', 10, 5000))).toEqual(['10 seconds.']);
    for (const eta of [5, 4, 3, 2, 1]) {
      expect(tMinus(at('traveling', eta, 5000 + (10 - eta) * 1000)))
        .toEqual([String(eta)]);
    }
  });

  it('eta 15 emits qt_traveling', () => {
    const { at } = qtEngine();
    at('aligning', null, 0);
    expect(keys(at('traveling', 15, 1000))).toContain('qt_traveling');
  });

  it.each([9, 8])('eta %i: no qt_traveling, no 10, 5..1 announce', (eta) => {
    const { at, tMinus } = qtEngine();
    at('aligning', null, 0);
    expect(keys(at('traveling', eta, 1000))).not.toContain('qt_traveling');
    expect(tMinus(at('traveling', eta, 2000))).toEqual([]);
    for (const e of [5, 4, 3, 2, 1]) {
      expect(tMinus(at('traveling', e, 3000 + (5 - e) * 1000)))
        .toEqual([String(e)]);
    }
  });

  it.each([5, 4])('eta %i: no qt_traveling and no countdown at all', (eta) => {
    const { at, tMinus } = qtEngine();
    at('aligning', null, 0);
    expect(keys(at('traveling', eta, 1000))).not.toContain('qt_traveling');
    for (const e of [5, 4, 3, 2, 1]) {
      expect(tMinus(at('traveling', e, 2000 + (5 - e) * 1000))).toEqual([]);
    }
  });

  it('eta 35: qt_traveling, 10 and 5..1 announce normally', () => {
    const { at, tMinus } = qtEngine();
    at('aligning', null, 0);
    expect(keys(at('traveling', 35, 1000))).toContain('qt_traveling');
    expect(tMinus(at('traveling', 10, 26_000))).toEqual(['10 seconds.']);
    for (const e of [5, 4, 3, 2, 1]) {
      expect(tMinus(at('traveling', e, 31_000 + (5 - e) * 1000)))
        .toEqual([String(e)]);
    }
  });

  it('destination change mid-travel re-captures jump-start ETA', () => {
    const { at, tMinus } = qtEngine();
    at('aligning', null, 0);
    at('traveling', 35, 1000, 'Daymar');
    expect(tMinus(at('traveling', 8, 2000, 'Yela'))).toEqual([]);
    expect(tMinus(at('traveling', 5, 5000, 'Yela'))).toEqual(['5']);
    // Re-captured ETA in 10..14 must not announce the passed 30s mark.
    expect(tMinus(at('traveling', 12, 6000, 'Hurston'))).toEqual([]);
    expect(tMinus(at('traveling', 10, 8000, 'Hurston')))
      .toEqual(['10 seconds.']);
  });

  it('null first ETA still announces; first real ETA 8 skips 10', () => {
    const { at, tMinus } = qtEngine();
    at('aligning', null, 0);
    expect(keys(at('traveling', null, 1000))).toContain('qt_traveling');
    expect(tMinus(at('traveling', 8, 2000))).toEqual([]);
    expect(tMinus(at('traveling', 5, 5000))).toEqual(['5']);
  });
});

describe('TASK-010M1 etaDurationClipKeys', () => {
  it('examples from the spec', () => {
    expect(etaDurationClipKeys(125))
      .toEqual(['num_2', 'minutes', 'num_5', 'seconds']);
    expect(etaDurationClipKeys(42)).toEqual(['num_40', 'num_2', 'seconds']);
    expect(etaDurationClipKeys(60)).toEqual(['num_1', 'minutes']);
    expect(etaDurationClipKeys(1)).toEqual(['num_1', 'seconds']);
    expect(etaDurationClipKeys(61))
      .toEqual(['num_1', 'minutes', 'num_1', 'seconds']);
    expect(etaDurationClipKeys(null)).toEqual([]);
    expect(etaDurationClipKeys(0)).toEqual([]);
    expect(etaDurationClipKeys(-5)).toEqual([]);
    expect(etaDurationClipKeys(Number.NaN)).toEqual([]);
  });

  it('every key for 1..600 exists in VOICE_LIST.csv', () => {
    const csv = readFileSync(
      new URL('../VOICE_LIST.csv', import.meta.url), 'utf8',
    );
    const available = new Set(csv.split(/\r?\n/).slice(1)
      .map((line) => line.split(',')[0].replace(/\.mp3$/, ''))
      .filter(Boolean));
    for (let eta = 1; eta <= 600; eta++) {
      for (const key of etaDurationClipKeys(eta)) {
        expect(available.has(key), `eta ${eta} key ${key}`).toBe(true);
      }
    }
  });
});

describe('TASK-010M1 playQtEtaTwoStep duration clips', () => {
  it('duration clips play, speak never called (fallback on or off)', async () => {
    for (const speechSynthesisFallback of [true, false]) {
      const spoken: string[] = [];
      const played: string[][] = [];
      await playQtEtaTwoStep({
        playEtaClip: async () => true,
        playDurationClips: async (clipKeys) => {
          played.push(clipKeys);
          return true;
        },
        speak: async (text) => { spoken.push(text); },
        speechSynthesisFallback,
        etaProvider: () => 125,
        fallbackEta: null,
      });
      expect(played).toEqual([etaDurationClipKeys(125)]);
      expect(spoken).toEqual([]);
    }
  });

  it('duration clips missing + fallback on: TTS speaks the duration', async () => {
    const spoken: string[] = [];
    await playQtEtaTwoStep({
      playEtaClip: async () => true,
      playDurationClips: async () => false,
      speak: async (text) => { spoken.push(text); },
      speechSynthesisFallback: true,
      etaProvider: () => 125,
      fallbackEta: null,
    });
    expect(spoken).toEqual(['2 minutes 5 seconds.']);
  });

  it('duration clips missing + fallback off: silence', async () => {
    const spoken: string[] = [];
    await playQtEtaTwoStep({
      playEtaClip: async () => true,
      playDurationClips: async () => false,
      speak: async (text) => { spoken.push(text); },
      speechSynthesisFallback: false,
      etaProvider: () => 125,
      fallbackEta: null,
    });
    expect(spoken).toEqual([]);
  });
});
