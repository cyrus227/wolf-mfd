import { readFileSync } from 'node:fs';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AlertEngine } from '../src/main/engine/alertEngine';
import { mapGrpcMessage } from '../src/main/telemetry/grpcClient';
import { WolfRuntime } from '../src/main/runtime';
import { SettingsStore } from '../src/main/settingsStore';
import { ShipDataStore } from '../src/main/shipDataStore';
import { SessionFileStore } from '../src/main/recorder/sessionStore';
import { BlackBoxRecorder } from '../src/main/blackbox';
import {
  DEFAULT_OFF_CUES, TelemetrySnapshot, defaultSettings, emptySnapshot,
} from '../src/shared/types';

// TASK-010S2: player_death immediate delivery, ACTOR_LEAVE_SEAT
// engines reminder, ground-vehicle gear suppression.

const read = (p: string) => readFileSync(
  new URL(`../${p}`, import.meta.url), 'utf8',
);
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
  s.character.oxygenPercent = 90;
  mutate?.(s);
  return s;
}

describe('TASK-010S2 event parsing', () => {
  it('ACTOR_LEAVE_SEAT type 4 / string; ACTOR_DEAD unchanged', () => {
    expect(mapGrpcMessage(
      { events: { events: [{ type: 4 }] } }, 0, 19,
    ).actorLeftSeat).toBe(true);
    expect(mapGrpcMessage(
      { events: { events: [{ type: 'GAME_EVENT_TYPE_ACTOR_LEAVE_SEAT' }] } },
      0, 19,
    ).actorLeftSeat).toBe(true);
    expect(mapGrpcMessage(
      { events: { events: [{ type: 3 }] } }, 0, 19,
    ).actorLeftSeat).toBe(false);
    expect(mapGrpcMessage(
      { events: { events: [{ type: 2 }] } }, 0, 19,
    ).actorDead).toBe(true);
    expect(emptySnapshot(0).actorLeftSeat).toBe(false);
  });

  it('player_death stays in DEFAULT_OFF_CUES', () => {
    expect(DEFAULT_OFF_CUES.has('player_death')).toBe(true);
    expect(defaultSettings().cueEnabled.player_death).toBe(false);
  });
});

describe('TASK-010S2 engines_still_on leave-seat', () => {
  const landedOn = (now: number, role: string | null = 'pilot') => snap((s) => {
    s.inShip = true;
    s.character.crewRole = role;
    s.ship.isLanded = true;
    s.ship.annunciators.thr = 'nominal';
    s.ship.subsystems = [{ name: '引擎', on: true }];
  }, now);
  const leave = (now: number, role: string | null = null) => snap((s) => {
    s.inShip = false;
    s.actorLeftSeat = true;
    s.character.crewRole = role;
  }, now);

  it('pilot leave seat landed+engines on -> Engines.', () => {
    const engine = new AlertEngine();
    engine.evaluate(landedOn(0), defaultSettings(), 0);
    const out = engine.evaluate(leave(1000), defaultSettings(), 1000);
    expect(keys(out)).toContain('engines_still_on');
  });

  it('inShip edge without leave-seat event -> fires (TASK-010S4B fallback)', () => {
    const engine = new AlertEngine();
    engine.evaluate(landedOn(0), defaultSettings(), 0);
    const out = engine.evaluate(
      snap((s) => { s.inShip = false; }, 1000), defaultSettings(), 1000,
    );
    expect(keys(out)).toContain('engines_still_on');
  });

  it('gunner and crew seats excluded (role cached from in-ship)', () => {
    for (const role of ['gunner', 'crew']) {
      const engine = new AlertEngine();
      engine.evaluate(landedOn(0, role), defaultSettings(), 0);
      // Role already null on the leave frame: cache must exclude.
      const out = engine.evaluate(leave(1000, null), defaultSettings(), 1000);
      expect(keys(out), role).not.toContain('engines_still_on');
    }
  });

  it('combatFocus still filters the INFO reminder', () => {
    const engine = new AlertEngine();
    const settings = { ...defaultSettings(), combatFocus: true };
    engine.evaluate(landedOn(0), settings, 0);
    const out = engine.evaluate(leave(1000), settings, 1000);
    expect(keys(out)).not.toContain('engines_still_on');
  });
});

describe('TASK-010S2 deploy_landing_gear vehicle type', () => {
  const gearFrame = (vehicleType: string | null, now: number) => snap((s) => {
    s.ship.vehicleType = vehicleType;
    s.ship.gearDown = false;
    s.ship.radarAltitudeM = 30;
    s.ship.speedMps = 30;
    s.ship.verticalSpeedMps = -2;
    s.character.crewRole = 'pilot';
  }, now);
  const run = (vehicleType: string | null) => {
    const engine = new AlertEngine();
    const seen: string[] = [];
    for (const now of [0, 1000, 2000, 3000]) {
      seen.push(...keys(engine.evaluate(
        gearFrame(vehicleType, now), defaultSettings(), now,
      )));
    }
    return seen;
  };

  it('ground/gravlev/boat suppressed; spaceship/null still warn', () => {
    for (const t of ['ground', 'gravlev', 'boat']) {
      expect(run(t), t).not.toContain('deploy_landing_gear');
    }
    expect(run('spaceship')).toContain('deploy_landing_gear');
    expect(run(null)).toContain('deploy_landing_gear');
  });
});

describe('TASK-010S2 runtime death + leave-seat latch', () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length) {
      fs.rmSync(dirs.pop()!, { recursive: true, force: true });
    }
  });
  const makeRuntime = (onBroadcast?: (force: boolean) => void) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-task010s2-'));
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
      onBroadcast,
    });
    runtime.initHistoryAndSession(1_700_000_000_000);
    return runtime;
  };
  const T0 = 1_700_000_000_000;

  it('death latched, LOADING tick still delivers + forces broadcast', () => {
    const forces: boolean[] = [];
    const runtime = makeRuntime((f) => forces.push(f));
    runtime.onGrpcSnapshot(snap((s) => { s.actorDead = true; }, T0));
    // Immediate LOADING transition before the tick.
    runtime.onGrpcSnapshot(snap((s) => {
      s.actorDead = false;
      s.gameState = 'LOADING';
    }, T0 + 52));
    runtime.tick(T0 + 250);
    const alerts = runtime.drainPendingAlerts()
      .filter((a) => a.key === 'player_death');
    expect(alerts).toHaveLength(1);
    expect(alerts[0].level).toBe('CRITICAL');
    expect(forces).toContain(true);
  });

  it('death latch survives grpc disconnect before tick', () => {
    const runtime = makeRuntime();
    runtime.onGrpcSnapshot(snap((s) => { s.actorDead = true; }, T0));
    runtime.onGrpcStatus(
      { state: 'error', message: 'lost' }, T0 + 100,
    );
    runtime.tick(T0 + 250);
    expect(runtime.drainPendingAlerts()
      .filter((a) => a.key === 'player_death')).toHaveLength(1);
  });

  it('Game.log DEATH activity delivers immediately', () => {
    const runtime = makeRuntime();
    runtime.onActivity({
      id: 'death-1', timestamp: T0, type: 'DEATH',
      title: '死亡',
    });
    expect(runtime.drainPendingAlerts()
      .filter((a) => a.key === 'player_death')).toHaveLength(1);
  });

  it('leave-seat 1-frame burst latched into next tick exactly once', () => {
    const runtime = makeRuntime();
    const landed = (s: TelemetrySnapshot) => {
      s.character.crewRole = 'pilot';
      s.ship.isLanded = true;
      s.ship.annunciators.thr = 'nominal';
      s.ship.subsystems = [{ name: '引擎', on: true }];
    };
    runtime.onGrpcSnapshot(snap(landed, T0));
    runtime.tick(T0);
    runtime.drainPendingAlerts();
    runtime.onGrpcSnapshot(snap((s) => {
      landed(s);
      s.actorLeftSeat = true;
    }, T0 + 52));
    runtime.onGrpcSnapshot(snap((s) => {
      s.inShip = false;
      s.actorLeftSeat = false;
    }, T0 + 104));
    runtime.tick(T0 + 250);
    expect(runtime.drainPendingAlerts()
      .filter((a) => a.key === 'engines_still_on')).toHaveLength(1);
    runtime.tick(T0 + 500);
    expect(runtime.drainPendingAlerts()
      .filter((a) => a.key === 'engines_still_on')).toHaveLength(0);
  });

  it('gunner leave-seat burst excluded by runtime latch role', () => {
    const runtime = makeRuntime();
    const landed = (s: TelemetrySnapshot) => {
      s.character.crewRole = 'gunner';
      s.ship.isLanded = true;
      s.ship.annunciators.thr = 'nominal';
      s.ship.subsystems = [{ name: '引擎', on: true }];
    };
    runtime.onGrpcSnapshot(snap(landed, T0));
    runtime.tick(T0);
    runtime.drainPendingAlerts();
    runtime.onGrpcSnapshot(snap((s) => {
      landed(s);
      s.actorLeftSeat = true;
    }, T0 + 52));
    runtime.onGrpcSnapshot(snap((s) => { s.inShip = false; }, T0 + 104));
    runtime.tick(T0 + 250);
    expect(runtime.drainPendingAlerts()
      .filter((a) => a.key === 'engines_still_on')).toHaveLength(0);
  });

  it('App voice: player_death bypasses gated suppression only', () => {
    const app = read('src/renderer/mfd/App.tsx');
    expect(app).toContain("a.key === 'player_death'");
    expect(app).toContain('isTelemetryGated(next.snapshot)');
  });
});

describe('TASK-010S2 review round 1 gating', () => {
  const dirs: string[] = [];
  afterEach(() => {
    while (dirs.length) {
      fs.rmSync(dirs.pop()!, { recursive: true, force: true });
    }
  });
  const makeRuntime = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wolf-task010s2r-'));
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
    });
    runtime.initHistoryAndSession(1_700_000_000_000);
    return runtime;
  };
  const T0 = 1_700_000_000_000;
  const landedPilot = (s: TelemetrySnapshot) => {
    s.character.crewRole = 'pilot';
    s.ship.isLanded = true;
    s.ship.annunciators.thr = 'nominal';
    s.ship.subsystems = [{ name: '引擎', on: true }];
  };

  it('actorDead arriving while FRONT_END/LOADING is not latched/emitted', () => {
    for (const gameState of ['FRONT_END', 'LOADING'] as const) {
      const runtime = makeRuntime();
      runtime.onGrpcSnapshot(snap((s) => {
        s.actorDead = true;
        s.gameState = gameState;
      }, T0));
      runtime.tick(T0 + 250);
      expect(runtime.drainPendingAlerts()
        .filter((a) => a.key === 'player_death'), gameState).toHaveLength(0);
      // Still nothing after ungating (never latched).
      runtime.onGrpcSnapshot(snap((s) => { s.gameState = 'IN_GAME'; }, T0 + 500));
      runtime.tick(T0 + 750);
      expect(runtime.drainPendingAlerts()
        .filter((a) => a.key === 'player_death'), gameState).toHaveLength(0);
    }
  });

  it('ACTOR_DOWNED type 6 / string sets actorDead and emits (TASK-010S4B)', () => {
    expect(mapGrpcMessage(
      { events: { events: [{ type: 6 }] } }, 0, 19,
    ).actorDead).toBe(true);
    expect(mapGrpcMessage(
      { events: { events: [{ type: 'GAME_EVENT_TYPE_ACTOR_DOWNED' }] } },
      0, 19,
    ).actorDead).toBe(true);
    const runtime = makeRuntime();
    runtime.onGrpcSnapshot(mapGrpcMessage(
      { events: { events: [{ type: 6 }] } }, T0, 19,
    ));
    runtime.tick(T0 + 250);
    expect(runtime.drainPendingAlerts()
      .filter((a) => a.key === 'player_death')).toHaveLength(1);
  });

  it('pending latch cleared on disconnect (fallback still fires once); resetEstimators silent', () => {
    const burst = (runtime: WolfRuntime) => {
      runtime.onGrpcSnapshot(snap(landedPilot, T0));
      runtime.tick(T0);
      runtime.drainPendingAlerts();
      runtime.onGrpcSnapshot(snap((s) => {
        landedPilot(s);
        s.actorLeftSeat = true;
      }, T0 + 52));
      runtime.onGrpcSnapshot(snap((s) => { s.inShip = false; }, T0 + 104));
    };
    const disconnected = makeRuntime();
    burst(disconnected);
    disconnected.onGrpcStatus({ state: 'error', message: 'lost' }, T0 + 150);
    disconnected.onGrpcSnapshot(snap((s) => { s.inShip = false; }, T0 + 200));
    disconnected.tick(T0 + 250);
    // TASK-010S4B: the latched leave-seat is cleared, but the
    // engine still sees inShip true->false and fires via fallback.
    expect(disconnected.drainPendingAlerts()
      .filter((a) => a.key === 'engines_still_on')).toHaveLength(1);

    const reset = makeRuntime();
    burst(reset);
    reset.resetEstimators();
    reset.tick(T0 + 250);
    expect(reset.drainPendingAlerts()
      .filter((a) => a.key === 'engines_still_on')).toHaveLength(0);
  });

  it('leave-seat frame inShip:true defaulted fields still fires (>5s)', () => {
    const engine = new AlertEngine();
    engine.evaluate(snap(landedPilot, 0), defaultSettings(), 0);
    // >5s later: leave-seat frame still inShip:true but isLanded/thr
    // defaulted false/off — cache (true/true) must win.
    const out = engine.evaluate(snap((s) => {
      s.inShip = true;
      s.actorLeftSeat = true;
      s.character.crewRole = 'pilot';
      s.ship.isLanded = false;
      s.ship.annunciators.thr = 'off';
      s.ship.subsystems = [{ name: '引擎', on: false }];
    }, 6000), defaultSettings(), 6000);
    expect(keys(out)).toContain('engines_still_on');
    // Cache not repopulated after clearing: second leave frame silent.
    const again = engine.evaluate(snap((s) => {
      s.inShip = false;
      s.actorLeftSeat = true;
    }, 22000), defaultSettings(), 22000);
    expect(keys(again)).not.toContain('engines_still_on');
  });

  it('locomotion seated -> on_foot without actorLeftSeat fires via fallback', () => {
    const engine = new AlertEngine();
    engine.evaluate(snap((s) => {
      landedPilot(s);
      s.character.locomotion = 'seated';
    }, 0), defaultSettings(), 0);
    const out = engine.evaluate(snap((s) => {
      s.inShip = false;
      s.character.locomotion = 'on_foot';
    }, 1000), defaultSettings(), 1000);
    expect(keys(out)).toContain('engines_still_on');
  });
});
