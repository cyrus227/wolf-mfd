import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  AlertEngine, formatEtaDurationSpeech, formatEtaSpeech, isQtSpoolReady,
} from '../src/main/engine/alertEngine';
import { formatDebugLog, normalizeLiveState } from '../src/main/debugLog';
import { playQtEtaTwoStep } from '../src/renderer/audio/wolfVoiceEngine';
import { QtHalfArcs, ShipMfdView } from '../src/renderer/mfd/ShipMfdView';
import { availablePopupEmotes } from '../src/renderer/mfd/SuitHudView';
import { simQuantumTravel } from '../src/shared/simulator';
import {
  AppState, DEFAULT_OFF_CUES, TelemetrySnapshot, TriggerableActionInfo,
  defaultSettings, emptySnapshot,
} from '../src/shared/types';

// TASK-010H2: flight alerts, QT arcs/ETA voice, emote popup filter.

const act = (actionName: string, category = 'emote'): TriggerableActionInfo => ({
  actionName, category, holdable: false,
});

function snap(
  mutate?: (s: TelemetrySnapshot) => void, now = 0,
): TelemetrySnapshot {
  const s = emptySnapshot(now);
  s.source = 'grpc';
  s.connected = true;
  s.inShip = true;
  s.shipName = 'Cutlass Black';
  s.ship.shields = [100, 100, 100, 100];
  s.ship.hullPercent = 100;
  s.character.oxygenPercent = 90;
  mutate?.(s);
  return s;
}

function makeState(
  mutate?: (s: TelemetrySnapshot) => void,
  actions: TriggerableActionInfo[] = [],
): AppState {
  return {
    settings: defaultSettings(),
    snapshot: snap(mutate),
    actionsState: {
      available: true, actions, discoveredAt: 0, error: null, lastResult: null,
    },
  } as unknown as AppState;
}

const keys = (alerts: { key: string }[]) => alerts.map((a) => a.key);
const settings = () => defaultSettings();

describe('TASK-010H2 doors_open default off', () => {
  it('in DEFAULT_OFF_CUES, default settings off, version 4 (TASK-010P)', () => {
    expect(DEFAULT_OFF_CUES.has('doors_open')).toBe(true);
    expect(defaultSettings().cueEnabled.doors_open).toBe(false);
    expect(defaultSettings().cueDefaultsVersion).toBe(4);
  });
});

describe('TASK-010H2 landed shield suppression', () => {
  const shieldSnap = (
    now: number, shields: number[], isLanded: boolean, mode = 'SCM',
  ) => snap((s) => {
    s.ship.masterMode = mode;
    s.ship.masterModeSpooled = true;
    s.ship.shields = shields;
    s.ship.isLanded = isLanded;
  }, now);

  it('landed 0% after positive shields: no critical/low/face_down/restored', () => {
    const engine = new AlertEngine();
    engine.evaluate(shieldSnap(0, [100, 100, 100, 100], false), settings(), 0);
    const landed = [
      ...engine.evaluate(shieldSnap(1000, [0, 0, 0, 0], true), settings(), 1000),
      ...engine.evaluate(shieldSnap(3000, [0, 0, 0, 0], true), settings(), 3000),
      ...engine.evaluate(shieldSnap(6000, [100, 100, 100, 100], true), settings(), 6000),
      ...engine.evaluate(shieldSnap(9000, [100, 100, 100, 100], true), settings(), 9000),
    ];
    expect(keys(landed)).not.toContain('shields_critical');
    expect(keys(landed)).not.toContain('shields_low');
    expect(keys(landed)).not.toContain('shield_face_down');
    expect(keys(landed)).not.toContain('shields_restored');
  });

  it('control: not landed 0% fires critical + face_down; takeoff re-arms', () => {
    const engine = new AlertEngine();
    engine.evaluate(shieldSnap(0, [100, 100, 100, 100], false), settings(), 0);
    engine.evaluate(shieldSnap(1000, [0, 0, 0, 0], true), settings(), 1000);
    expect(keys(engine.evaluate(
      shieldSnap(3000, [0, 0, 0, 0], true), settings(), 3000,
    ))).not.toContain('shields_critical');
    expect(keys(engine.evaluate(
      shieldSnap(4000, [0, 0, 0, 0], false), settings(), 4000,
    ))).toContain('shield_face_down'); // TASK-010O directional

    const control = new AlertEngine();
    control.evaluate(shieldSnap(0, [100, 100, 100, 100], false), settings(), 0);
    const out = control.evaluate(
      shieldSnap(1000, [0, 100, 100, 100], false), settings(), 1000,
    );
    expect(keys(out)).toContain('shield_face_down'); // TASK-010O directional
    expect(keys(out)).not.toContain('shields_critical');
  });

  it('>5% drop during NAV latch still respects landed suppression', () => {
    const engine = new AlertEngine();
    engine.evaluate(shieldSnap(0, [100, 100, 100, 100], false, 'NAVIGATION'), settings(), 0);
    engine.evaluate(shieldSnap(1000, [90, 90, 90, 90], true), settings(), 1000);
    engine.evaluate(shieldSnap(2000, [0, 0, 0, 0], true), settings(), 2000);
    expect(keys(engine.evaluate(
      shieldSnap(4000, [0, 0, 0, 0], true), settings(), 4000,
    ))).not.toContain('shields_critical');
  });
});

describe('TASK-010H2 proximity_warning hangar suppression', () => {
  const run = (over: (s: TelemetrySnapshot) => void) => {
    const engine = new AlertEngine();
    const mk = (now: number) => snap((s) => {
      s.ship.annunciators.prox = 'major_on';
      s.ship.gearDown = false;
      s.ship.isLanded = false;
      s.ship.speedMps = 120;
      over(s);
    }, now);
    engine.evaluate(mk(0), settings(), 0);
    return keys(engine.evaluate(mk(1000), settings(), 1000));
  };

  // TASK-010M1: low-speed threshold raised 50 -> 100 m/s.
  it('speed 51/80/100 suppressed, 101 fires, landed/gear suppressed', () => {
    expect(run((s) => { s.ship.speedMps = 51; }))
      .not.toContain('proximity_warning');
    expect(run((s) => { s.ship.speedMps = 80; }))
      .not.toContain('proximity_warning');
    expect(run((s) => { s.ship.speedMps = 100; }))
      .not.toContain('proximity_warning');
    expect(run((s) => { s.ship.speedMps = 101; }))
      .toContain('proximity_warning');
    expect(run((s) => { s.ship.isLanded = true; s.ship.speedMps = 120; }))
      .not.toContain('proximity_warning');
    expect(run((s) => { s.ship.gearDown = true; s.ship.speedMps = 120; }))
      .not.toContain('proximity_warning');
    expect(run((s) => { s.ship.speedMps = null; }))
      .toContain('proximity_warning');
  });
});

describe('TASK-010H2 engines_still_on null-frame resilience', () => {
  const frame = (
    now: number,
    over: (s: TelemetrySnapshot) => void,
  ) => snap(over, now);
  const inShipLandedEnginesOn = (now: number) => frame(now, (s) => {
    s.inShip = true;
    s.ship.isLanded = true;
    s.ship.annunciators.thr = 'nominal';
    s.ship.subsystems = [{ name: '引擎', on: true }];
  });
  const sparseInShip = (now: number) => frame(now, (s) => {
    s.inShip = true;
    s.ship.isLanded = null;
    s.ship.annunciators.thr = null;
    s.ship.subsystems = [];
  });
  const onFoot = (now: number) => frame(now, (s) => {
    s.inShip = false; s.actorLeftSeat = true; // TASK-010S2 leave-seat event
  });

  it('sparse seat-exit frame does not erase landed/engines cache', () => {
    const engine = new AlertEngine();
    engine.evaluate(inShipLandedEnginesOn(0), settings(), 0);
    engine.evaluate(sparseInShip(500), settings(), 500);
    const out = engine.evaluate(onFoot(1000), settings(), 1000)
      .filter((a) => a.key === 'engines_still_on');
    expect(out).toHaveLength(1);
    expect(out[0].speechEnOverride).toBe('Engines.');
  });

  // TASK-010M2B: explicit off/airborne suppresses only after the
  // 5-second latch from the last true frame expires.
  it('explicit engines-off / not-landed overwrite after latch expiry', () => {
    const off = new AlertEngine();
    off.evaluate(inShipLandedEnginesOn(0), settings(), 0);
    off.evaluate(frame(500, (s) => {
      s.inShip = true;
      s.ship.isLanded = true;
      s.ship.annunciators.thr = 'off';
      s.ship.subsystems = [{ name: '引擎', on: false }];
    }), settings(), 500);
    off.evaluate(sparseInShip(800), settings(), 800);
    expect(keys(off.evaluate(onFoot(6000), settings(), 6000)))
      .not.toContain('engines_still_on');

    const airborne = new AlertEngine();
    airborne.evaluate(inShipLandedEnginesOn(0), settings(), 0);
    airborne.evaluate(frame(500, (s) => {
      s.inShip = true;
      s.ship.isLanded = false;
      s.ship.annunciators.thr = 'nominal';
    }), settings(), 500);
    expect(keys(airborne.evaluate(onFoot(6000), settings(), 6000)))
      .not.toContain('engines_still_on');
  });

  it('ship change and gated sync clear the cache', () => {
    const changed = new AlertEngine();
    changed.evaluate(inShipLandedEnginesOn(0), settings(), 0);
    changed.evaluate(frame(500, (s) => {
      s.shipName = 'Constellation Taurus';
      s.inShip = true;
      s.ship.isLanded = null;
      s.ship.annunciators.thr = null;
      s.ship.subsystems = [];
    }), settings(), 500);
    expect(keys(changed.evaluate(onFoot(1000), settings(), 1000)))
      .not.toContain('engines_still_on');

    const gated = new AlertEngine();
    gated.evaluate(inShipLandedEnginesOn(0), settings(), 0);
    gated.evaluate(frame(500, (s) => {
      s.gameState = 'FRONT_END';
      s.inShip = true;
    }), settings(), 500);
    expect(keys(gated.evaluate(onFoot(1000), settings(), 1000)))
      .not.toContain('engines_still_on');
  });
});

describe('TASK-010H2 isQtSpoolReady cooldown guard', () => {
  it('cooldown 100/100 false; idle/aligning 100/100 true', () => {
    const ship = (state: string) => ({
      quantumTravel: simQuantumTravel(state as never, {
        spoolPercent: 100, calibrationPercent: 100,
      }),
    });
    expect(isQtSpoolReady(ship('cooldown'))).toBe(false);
    expect(isQtSpoolReady(ship('idle'))).toBe(true);
    expect(isQtSpoolReady(ship('aligning'))).toBe(true);
    expect(isQtSpoolReady({ quantumTravel: null })).toBe(false);
  });

  it('engine: cooldown does not emit qt_spool_ready, idle after does', () => {
    const engine = new AlertEngine();
    const at = (state: string, spool: number, cal: number, now: number) =>
      engine.evaluate(snap((s) => {
        s.ship.masterMode = 'NAVIGATION';
        s.ship.quantumTravel = simQuantumTravel(state as never, {
          spoolPercent: spool, calibrationPercent: cal,
        });
      }, now), settings(), now);
    at('idle', 0, 0, 0);
    expect(keys(at('cooldown', 100, 100, 1000)))
      .not.toContain('qt_spool_ready');
    expect(keys(at('idle', 100, 100, 2000))).toContain('qt_spool_ready');
  });
});

describe('TASK-010H2 two-step QT ETA speech', () => {
  it('formatEtaDurationSpeech / formatEtaSpeech compatibility', () => {
    expect(formatEtaDurationSpeech(125)).toBe('2 minutes 5 seconds.');
    expect(formatEtaDurationSpeech(42)).toBe('42 seconds.');
    expect(formatEtaDurationSpeech(60)).toBe('1 minute.');
    expect(formatEtaDurationSpeech(61)).toBe('1 minute 1 second.');
    expect(formatEtaSpeech(125)).toBe('ETA 2 minutes 5 seconds.');
    expect(formatEtaSpeech(42)).toBe('ETA 42 seconds.');
  });

  it('plays ETA first, then reads live provider (42) over null alert value', async () => {
    const events: string[] = [];
    let liveEta: number | null = null;
    await playQtEtaTwoStep({
      playEtaClip: async () => {
        events.push('clip:eta');
        liveEta = 42; // ETA arrives while "ETA" is playing
        return false;
      },
      speak: async (text) => { events.push(`speak:${text}`); },
      speechSynthesisFallback: true,
      etaProvider: () => {
        events.push('provider');
        return liveEta;
      },
      fallbackEta: null,
    });
    expect(events).toEqual(['clip:eta', 'speak:ETA', 'provider', 'speak:42 seconds.']);
  });

  it('custom eta clip replaces TTS ETA; duration still spoken', async () => {
    const spoken: string[] = [];
    await playQtEtaTwoStep({
      playEtaClip: async () => true,
      speak: async (text) => { spoken.push(text); },
      speechSynthesisFallback: true,
      etaProvider: () => 125,
      fallbackEta: null,
    });
    expect(spoken).toEqual(['2 minutes 5 seconds.']);
  });

  it('no custom eta + no TTS fallback plays nothing', async () => {
    const spoken: string[] = [];
    await playQtEtaTwoStep({
      playEtaClip: async () => false,
      speak: async (text) => { spoken.push(text); },
      speechSynthesisFallback: false,
      etaProvider: () => 42,
      fallbackEta: 42,
    });
    expect(spoken).toEqual([]);
  });

  it('generation guard: interrupted after ETA skips duration', async () => {
    const spoken: string[] = [];
    let current = true;
    await playQtEtaTwoStep({
      playEtaClip: async () => false,
      speak: async (text) => {
        spoken.push(text);
        current = false;
      },
      speechSynthesisFallback: true,
      etaProvider: () => 42,
      fallbackEta: null,
      isCurrent: () => current,
    });
    expect(spoken).toEqual(['ETA']);
  });

  it('falls back to alert.value when provider has no live ETA', async () => {
    const spoken: string[] = [];
    await playQtEtaTwoStep({
      playEtaClip: async () => false,
      speak: async (text) => { spoken.push(text); },
      speechSynthesisFallback: true,
      etaProvider: () => null,
      fallbackEta: 42,
    });
    expect(spoken).toEqual(['ETA', '42 seconds.']);
  });

  it('qt_traveling alert carries eta value; null first frame still skips 30s', () => {
    const engine = new AlertEngine();
    const at = (state: string, eta: number | null, now: number) =>
      engine.evaluate(snap((s) => {
        s.ship.masterMode = 'NAVIGATION';
        s.ship.quantumTravel = simQuantumTravel(state as never, {
          etaSeconds: eta, destinationName: 'Daymar',
        });
      }, now), settings(), now);
    at('aligning', null, 0);
    const traveling = at('traveling', null, 1000)
      .filter((a) => a.key === 'qt_traveling');
    expect(traveling).toHaveLength(1);
    expect(traveling[0].value).toBeNull();
    expect(keys(at('traveling', 29, 7000))).not.toContain('qt_t_minus');
    expect(keys(at('traveling', 10, 26_000))).toContain('qt_t_minus');

    const engine2 = new AlertEngine();
    const at2 = (state: string, eta: number | null, now: number) =>
      engine2.evaluate(snap((s) => {
        s.ship.masterMode = 'NAVIGATION';
        s.ship.quantumTravel = simQuantumTravel(state as never, {
          etaSeconds: eta, destinationName: 'Daymar',
        });
      }, now), settings(), now);
    at2('aligning', null, 0);
    const withEta = at2('traveling', 125, 1000)
      .filter((a) => a.key === 'qt_traveling');
    expect(withEta[0].value).toBe(125);
    expect(withEta[0].speechEnOverride).toBe('ETA 2 minutes 5 seconds.');
  });
});

describe('TASK-010H2 Ship MFD QT arcs + clean ETA', () => {
  it('destination above CAL (left) before SPL (right), no % numbers, ETA duration only', () => {
    const html = renderToStaticMarkup(React.createElement(ShipMfdView, {
      state: makeState((s) => {
        s.ship.masterMode = 'NAVIGATION';
        s.ship.quantumTravel = simQuantumTravel('traveling', {
          spoolPercent: 100, calibrationPercent: 88,
          destinationName: 'Daymar', etaSeconds: 254,
          remainingDistanceM: 12_600_000,
        });
      }),
    }));
    const slot = html.slice(html.indexOf('qt-slot'), html.indexOf('fuel-dials'));
    expect(slot.indexOf('qt-destination')).toBeGreaterThan(-1);
    expect(slot.indexOf('Daymar')).toBeLessThan(slot.indexOf('>CAL<'));
    expect(slot.indexOf('>CAL<')).toBeLessThan(slot.indexOf('>SPL<'));
    expect(slot).toContain('qt-arcs');
    expect(slot).not.toContain('qt-dials');
    // Exact percents live in aria-label only, never as rendered numbers.
    expect(slot).toContain('aria-label="CAL 88%, SPL 100%"');
    const arcs = slot.slice(slot.indexOf('qt-arcs'), slot.indexOf('qt-meta-grid'));
    const visibleArcs = arcs.replace(/aria-label="[^"]*"/g, '');
    expect(visibleArcs).not.toMatch(/\d+(\.\d+)?%/);
    expect(visibleArcs).toContain('>CAL<');
    expect(visibleArcs).toContain('>SPL<');
    expect(slot).toContain('04:14');
    expect(slot).not.toMatch(/·\s*\d{2}:\d{2}:\d{2}/);
  });

  it('null/zero arcs render tracks only, aria shows --', () => {
    const html = renderToStaticMarkup(React.createElement(QtHalfArcs, {
      calibrationPercent: null, spoolPercent: 0,
    }));
    expect(html).toContain('aria-label="CAL --, SPL 0%"');
    expect(html).not.toContain('qt-arc-value');
    expect(html.match(/qt-arc-track/g)).toHaveLength(2);
  });

  it('wolf.css qt-arcs bounded, reduced motion, no clip-path/external', () => {
    const css = readFileSync(
      new URL('../src/renderer/styles/wolf.css', import.meta.url), 'utf8',
    );
    const section = css.slice(css.indexOf('TASK-010H2'));
    expect(section).toContain('.qt-arcs');
    expect(section).toContain('.panel .qt-arcs-svg');
    expect(section).toContain('.qt-arc-value.is-ready');
    expect(section).toContain('@media (prefers-reduced-motion: reduce)');
    expect(section).not.toContain('clip-path');
    expect(section).not.toMatch(/https?:\/\//);
  });
});

describe('TASK-010H2 emote popup filter', () => {
  const emotes = [
    act('v_emote_salute'), act('v_emote_wave'),
    act('v_emote_dance'), act('v_emote_cheer'),
  ];
  const names = (list: TriggerableActionInfo[]) => list.map((a) => a.actionName);

  it('assigned by label or actionName excluded; unassigned remain', () => {
    const slots = ['Salute', 'v_emote_wave', null, null];
    expect(names(availablePopupEmotes(emotes, slots)))
      .toEqual(['v_emote_dance', 'v_emote_cheer']);
  });

  it('case-insensitive label and action-variant label match', () => {
    expect(names(availablePopupEmotes(emotes, ['dance'])))
      .not.toContain('v_emote_dance');
    expect(names(availablePopupEmotes(emotes, ['emote_cheer'])))
      .not.toContain('v_emote_cheer');
    expect(names(availablePopupEmotes(emotes, [null, null])))
      .toEqual(names(emotes));
  });

  it('only the 12 cards count as assigned', () => {
    const slots = [...Array(12).fill(null), 'Wave'];
    expect(names(availablePopupEmotes(emotes, slots)))
      .toContain('v_emote_wave');
  });
});

describe('TASK-010H2 debug live state isLanded', () => {
  it('normalizeLiveState whitelists isLanded; log contains it', () => {
    const normalized = normalizeLiveState({
      gameState: 'IN_GAME', menuOpen: false, masterMode: 'SCM',
      vtol: false, powerOff: false, isLanded: true, combatFocus: false,
      qt: null, subsystems: [],
    });
    expect(normalized.isLanded).toBe(true);
    expect(normalizeLiveState(null).isLanded).toBeNull();
    const log = formatDebugLog({
      version: '0.1.49', generatedAt: '2026-12-22T00:00:00Z', platform: 'win32',
      windowBounds: null, contentBounds: null, website: 'n/a',
      consoleMessages: [], bridge: {}, grpc: {},
      liveState: normalized,
      devServerUrl: null, port5173Note: 'packaged',
    });
    expect(log).toContain('"isLanded": true');
  });
});
