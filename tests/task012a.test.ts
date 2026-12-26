import { readFileSync } from 'node:fs';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readWolfCss } from './helpers/readWolfCss';
import {
  AlertEngine, isShieldPowerOff,
} from '../src/main/engine/alertEngine';
import { parseGameLogLine } from '../src/main/telemetry/gameLogWatcher';
import { WolfRuntime } from '../src/main/runtime';
import { SettingsStore } from '../src/main/settingsStore';
import { ShipDataStore } from '../src/main/shipDataStore';
import { SessionFileStore } from '../src/main/recorder/sessionStore';
import { BlackBoxRecorder } from '../src/main/blackbox';
import {
  clearDiagRingBuffer, getDiagEntries,
} from '../src/main/debugLog';
import {
  TelemetrySnapshot, defaultSettings, emptySnapshot,
} from '../src/shared/types';

// TASK-012A: live bugfixes + overlay polish (6 real-machine bugs).

const read = (p: string) => readFileSync(
  new URL(`../${p}`, import.meta.url), 'utf8',
).replace(/\r\n/g, '\n');

beforeEach(() => clearDiagRingBuffer());

function snap(
  mutate?: (s: TelemetrySnapshot) => void, now = 0,
): TelemetrySnapshot {
  const s = emptySnapshot(now);
  s.source = 'grpc';
  s.connected = true;
  s.inShip = true;
  s.shipName = 'Example Ship';
  s.gameState = 'IN_GAME';
  s.ship.masterMode = null;
  s.ship.isLanded = false;
  s.ship.shields = [100];
  s.ship.shieldLevelPercent = 100;
  s.ship.hullPercent = 100;
  s.character.oxygenPercent = 90;
  s.character.healthPercent = 100;
  mutate?.(s);
  return s;
}
const keys = (engine: AlertEngine, s: TelemetrySnapshot, now: number) =>
  engine.evaluate(s, defaultSettings(), now).map((a) => a.key);

describe('TASK-012A overlay white border + real hide', () => {
  it('windows.ts: thickFrame false, setOverlayVisible hide/showInactive', () => {
    const src = read('src/main/windows.ts');
    expect(src).toContain('thickFrame: false');
    expect(src).toContain('setOverlayVisible');
    expect(src).toContain('overlay.isDestroyed()');
    expect(src).toContain('overlay.hide()');
    expect(src).toContain('overlay.showInactive()');
    // No unconditional show on ready-to-show.
    expect(src).not.toContain(
      "overlay.once('ready-to-show', () => { fitOverlay(); overlay.showInactive();",
    );
    // Edit-mode click-through invariants preserved.
    expect(src).toContain('overlay.setIgnoreMouseEvents(false)');
    expect(src).toContain('overlay.setIgnoreMouseEvents(true, { forward: true })');
  });

  it('index.ts: syncOverlayVisibility gates on enabled/edit/foreground/test', () => {
    const src = read('src/main/index.ts');
    expect(src).toContain('function syncOverlayVisibility()');
    expect(src).toContain('overlayEnabled === true');
    expect(src).toContain('overlayEditMode');
    expect(src).toContain('isForeground()');
    expect(src).toContain('overlayTestUntil = Date.now() + 3500');
    expect(src).toContain('setTimeout(() => syncOverlayVisibility(), 3600)');
    expect(src).toContain('windows?.setOverlayVisible(visible)');
  });
});

describe('TASK-012A QT DEST linger fade', () => {
  it('holds 0-60% then fades to 100% over 5s', () => {
    const css = readWolfCss();
    expect(css).toMatch(
      /@keyframes overlayQtDestFade \{\s*0%, 60% \{ opacity: 1; \}\s*100% \{ opacity: 0; \}\s*\}/,
    );
    expect(css).toContain('animation: overlayQtDestFade 5s linear forwards;');
  });
});

describe('TASK-012A engines_still_on quick engines-off', () => {
  const landedOn = (now: number) => snap((s) => {
    s.ship.isLanded = true;
    s.ship.annunciators.thr = 'nominal';
    s.ship.subsystems = [{ name: '引擎', on: true }];
  }, now);
  const leave = (now: number) => snap((s) => {
    s.inShip = false;
    s.actorLeftSeat = true;
  }, now);

  it('explicit OFF (thr) then leave within 5s: no fire', () => {
    const engine = new AlertEngine();
    keys(engine, landedOn(1000), 1000);
    keys(engine, snap((s) => {
      s.ship.isLanded = true;
      s.ship.annunciators.thr = 'off';
      s.ship.subsystems = [{ name: '引擎', on: false }];
    }, 2000), 2000);
    expect(keys(engine, leave(3000), 3000)).not.toContain('engines_still_on');
  });

  it('explicit OFF (subsystem only) then leave within 5s: no fire', () => {
    const engine = new AlertEngine();
    keys(engine, landedOn(1000), 1000);
    keys(engine, snap((s) => {
      s.ship.isLanded = true;
      s.ship.annunciators.thr = null;
      s.ship.subsystems = [{ name: 'engines', on: false }];
    }, 2000), 2000);
    expect(keys(engine, leave(3000), 3000)).not.toContain('engines_still_on');
  });

  it('protobuf-default transition frame (landed+thr flip together) still fires', () => {
    const engine = new AlertEngine();
    keys(engine, landedOn(1000), 1000);
    keys(engine, snap((s) => {
      s.ship.isLanded = false;
      s.ship.annunciators.thr = 'off';
      s.ship.subsystems = [{ name: '引擎', on: false }];
    }, 2000), 2000);
    expect(keys(engine, leave(3000), 3000)).toContain('engines_still_on');
  });

  it('telemetry drops to null then leave within 5s: still fires', () => {
    const engine = new AlertEngine();
    keys(engine, landedOn(1000), 1000);
    keys(engine, snap((s) => {
      s.ship.isLanded = null;
      s.ship.annunciators.thr = null;
      s.ship.subsystems = [];
    }, 2000), 2000);
    expect(keys(engine, leave(3000), 3000)).toContain('engines_still_on');
  });
});

describe('TASK-012A player_death Backspace suicide (Game.log)', () => {
  it('<Actor Suicide> and CActor::Suicide parse as DEATH', () => {
    expect(parseGameLogLine(
      '<2026-12-24T00:00:00.000Z> [Notice] <Actor Suicide> player',
      1000,
    )?.type).toBe('DEATH');
    expect(parseGameLogLine(
      '[Notice] CActor::Suicide: actor killed self', 1000,
    )?.type).toBe('DEATH');
  });
  it('chat mention of suicide is not death', () => {
    expect(parseGameLogLine(
      '[Chat] player said suicide is a game mechanic', 1000,
    )).toBeNull();
  });
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});
function makeRuntime(): WolfRuntime {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-012a-'));
  dirs.push(dir);
  const blackbox = new BlackBoxRecorder(path.join(dir, 'blackbox'));
  blackbox.loadExisting();
  const runtime = new WolfRuntime({
    userDataDir: dir,
    customAudioDir: path.join(dir, 'custom-audio'),
    settingsStore: new SettingsStore(path.join(dir, 'settings.json')),
    shipDataStore: new ShipDataStore(path.join(dir, 'ship-data.json')),
    fileStore: new SessionFileStore(path.join(dir, 'sessions')),
    blackbox,
    onBroadcast: () => {},
  });
  runtime.initHistoryAndSession(1_700_000_000_000);
  return runtime;
}
const deathKeys = (runtime: WolfRuntime) => runtime.drainPendingAlerts()
  .filter((a) => a.key === 'player_death');

describe('TASK-012A player_death health-zero (runtime)', () => {
  const T0 = 1_700_000_000_000;
  it('IN_GAME health 100 -> 0 fires once + death-health-zero diag', () => {
    const runtime = makeRuntime();
    runtime.onGrpcSnapshot(snap((s) => {
      s.character.healthPercent = 100;
    }, T0));
    runtime.onGrpcSnapshot(snap((s) => {
      s.character.healthPercent = 0;
    }, T0 + 1000));
    expect(deathKeys(runtime)).toHaveLength(1);
    expect(getDiagEntries().some((e) => e.kind === 'death-health-zero'))
      .toBe(true);
    // Staying at 0 does not refire.
    runtime.onGrpcSnapshot(snap((s) => {
      s.character.healthPercent = 0;
    }, T0 + 2000));
    expect(deathKeys(runtime)).toHaveLength(0);
  });

  it('no fire in FRONT_END / LOADING / Simulator source', () => {
    for (const gameState of ['FRONT_END', 'LOADING'] as const) {
      const runtime = makeRuntime();
      runtime.onGrpcSnapshot(snap((s) => {
        s.character.healthPercent = 100;
      }, T0));
      runtime.onGrpcSnapshot(snap((s) => {
        s.gameState = gameState;
        s.character.healthPercent = 0;
      }, T0 + 1000));
      expect(deathKeys(runtime), gameState).toHaveLength(0);
      // Respawn frame after loading must not compare against stale 100.
      runtime.onGrpcSnapshot(snap((s) => {
        s.character.healthPercent = 0;
      }, T0 + 2000));
      expect(deathKeys(runtime), gameState).toHaveLength(0);
    }
    const runtime = makeRuntime();
    runtime.onGrpcSnapshot(snap((s) => {
      s.source = 'simulator';
      s.character.healthPercent = 100;
    }, T0));
    runtime.onGrpcSnapshot(snap((s) => {
      s.source = 'simulator';
      s.character.healthPercent = 0;
    }, T0 + 1000));
    expect(deathKeys(runtime)).toHaveLength(0);
  });

  it('ACTOR_DEAD within 20s does not double-fire', () => {
    const runtime = makeRuntime();
    runtime.onGrpcSnapshot(snap((s) => {
      s.character.healthPercent = 100;
    }, T0));
    runtime.onGrpcSnapshot(snap((s) => {
      s.character.healthPercent = 0;
      s.actorDead = true;
    }, T0 + 1000));
    expect(deathKeys(runtime)).toHaveLength(1);
    runtime.tick(T0 + 1250);
    expect(deathKeys(runtime)).toHaveLength(0);
  });
});

describe('TASK-012A ledger combobox overflow CSS', () => {
  it('fixed table layout + constrained combobox, padding preserved', () => {
    const css = readWolfCss();
    expect(css).toMatch(/\.ledger-table \{[^}]*table-layout: fixed;[^}]*width: 100%;/);
    expect(css).toMatch(/\.label-combobox-wrap \{[^}]*flex: 1 1 0;[^}]*min-width: 0;[^}]*width: 100%;[^}]*max-width: 100%;/);
    expect(css).toMatch(
      /\.recorder-page input\[type="text"\]\.label-combobox \{[^}]*width: 100%;[^}]*min-width: 0;[^}]*box-sizing: border-box;[^}]*padding-right: 30px;/,
    );
    expect(css).toMatch(/\.label-editor \{[^}]*display: flex;[^}]*flex-wrap: wrap;/);
    expect(css).not.toMatch(/\.label-editor-input \{[^}]*width: (180|130)px;/);
  });
});

describe('TASK-012A shields_critical newly claimed / long entry', () => {
  const shieldFrame = (
    engine: AlertEngine, pct: number | null, now: number,
    over?: (s: TelemetrySnapshot) => void,
  ) => keys(engine, snap((s) => {
    s.ship.shields = pct === null ? [] : [pct];
    s.ship.shieldLevelPercent = pct;
    over?.(s);
  }, now), now).filter((k) => k.startsWith('shields_'));

  it('long entry (>3s) + ship change + recharge stays silent', () => {
    const engine = new AlertEngine();
    // On foot, stale ship name from previous ship.
    shieldFrame(engine, 100, 0, (s) => { s.inShip = false; });
    // Seat entry animation: inShip true, shield unknown for 7s.
    for (const t of [1000, 3000, 5000, 7000]) {
      expect(shieldFrame(engine, null, t)).toEqual([]);
    }
    // Real (newly claimed) ship name arrives, shields at 0 recharging.
    expect(shieldFrame(engine, 0, 8000, (s) => {
      s.shipName = 'Mustang Beta';
    })).toEqual([]);
    expect(shieldFrame(engine, 15, 9000, (s) => {
      s.shipName = 'Mustang Beta';
    })).toEqual([]);
    expect(shieldFrame(engine, 15, 11000, (s) => {
      s.shipName = 'Mustang Beta';
    })).toEqual([]);
    // Full clears silently; a later real drop warns.
    shieldFrame(engine, 100, 12000, (s) => { s.shipName = 'Mustang Beta'; });
    shieldFrame(engine, 5, 13000, (s) => { s.shipName = 'Mustang Beta'; });
    expect(shieldFrame(engine, 5, 14000, (s) => {
      s.shipName = 'Mustang Beta';
    })).toContain('shields_critical');
  });

  it('shld off suppresses; shield power-on latches recharge mute', () => {
    const engine = new AlertEngine();
    const off = (s: TelemetrySnapshot) => {
      s.ship.annunciators.shld = 'off';
    };
    expect(isShieldPowerOff(snap(off).ship)).toBe(true);
    expect(shieldFrame(engine, 0, 0, off)).toEqual([]);
    expect(shieldFrame(engine, 0, 2000, off)).toEqual([]);
    const on = (s: TelemetrySnapshot) => {
      s.ship.annunciators.shld = 'nominal';
    };
    expect(shieldFrame(engine, 5, 3000, on)).toEqual([]);
    expect(shieldFrame(engine, 30, 5000, on)).toEqual([]);
    expect(shieldFrame(engine, 30, 9000, on)).toEqual([]);
  });

  it('shield generator subsystem off suppresses', () => {
    const engine = new AlertEngine();
    const genOff = (s: TelemetrySnapshot) => {
      s.ship.subsystems = [{ name: 'shield_generators', on: false }];
    };
    expect(isShieldPowerOff(snap(genOff).ship)).toBe(true);
    expect(shieldFrame(engine, 0, 0, genOff)).toEqual([]);
    expect(shieldFrame(engine, 0, 2000, genOff)).toEqual([]);
    const genOn = (s: TelemetrySnapshot) => {
      s.ship.subsystems = [{ name: 'shield_generators', on: true }];
    };
    expect(shieldFrame(engine, 5, 3000, genOn)).toEqual([]);
    expect(shieldFrame(engine, 30, 6000, genOn)).toEqual([]);
  });

  it('firing shields_critical records shields-alert diag', () => {
    const engine = new AlertEngine();
    shieldFrame(engine, 5, 0);
    expect(shieldFrame(engine, 5, 1000)).toContain('shields_critical');
    const diag = getDiagEntries().filter((e) => e.kind === 'shields-alert');
    expect(diag.length).toBeGreaterThan(0);
    expect(diag[0].detail).toContain('powerOff=');
    expect(diag[0].detail).toContain('shldOff=');
    expect(diag[0].detail).toContain('shieldTransitionMuted=');
    expect(diag[0].detail).toContain('shieldLevelPercent=');
  });
});
