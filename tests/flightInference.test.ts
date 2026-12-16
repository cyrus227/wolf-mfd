import { describe, expect, it } from 'vitest';
import {
  InferredFlightState, SpeedFreezeTracker, inferFlightState,
  resolveFlightPhase, spotlightClass,
} from '../src/shared/flightInference';
import { DEFAULT_THRESHOLDS, TelemetrySnapshot, emptySnapshot } from '../src/shared/types';

function snap(mutate?: (s: TelemetrySnapshot) => void): TelemetrySnapshot {
  const s = emptySnapshot(0);
  s.source = 'grpc';
  s.connected = true;
  s.inShip = true;
  mutate?.(s);
  return s;
}

const shieldSubs = (on: boolean | null) => [
  { name: '護盾產生器', on }, { name: '護盾發射器', on },
];

const noInference: InferredFlightState = {
  masterMode: null, masterModeInferred: false,
  quantumActive: null, quantumInferred: false,
};

describe('inferFlightState MASTER MODE', () => {
  it('直接值優先，不推斷', () => {
    const s = snap((x) => {
      x.ship.masterMode = 'NAV';
      x.ship.annunciators.qdrv = 'off';
      x.ship.subsystems = shieldSubs(true);
    });
    expect(inferFlightState(s, false)).toMatchObject({
      masterMode: 'NAV', masterModeInferred: false,
    });
  });

  it('qdrv active + 護盾全 off → 推斷 NAV', () => {
    const s = snap((x) => {
      x.ship.annunciators.qdrv = 'nominal';
      x.ship.subsystems = shieldSubs(false);
    });
    expect(inferFlightState(s, false)).toMatchObject({
      masterMode: 'NAV', masterModeInferred: true,
    });
  });

  it('護盾任一 on + qdrv off → 推斷 SCM', () => {
    const s = snap((x) => {
      x.ship.annunciators.qdrv = 'off';
      x.ship.subsystems = [
        { name: '護盾產生器', on: true }, { name: '護盾發射器', on: false },
      ];
    });
    expect(inferFlightState(s, false)).toMatchObject({
      masterMode: 'SCM', masterModeInferred: true,
    });
  });

  it('條件不足維持 null（無護盾子系統 / qdrv 未知 / 護盾狀態未知）', () => {
    expect(inferFlightState(snap((x) => {
      x.ship.annunciators.qdrv = 'nominal';
    }), false).masterMode).toBeNull();
    expect(inferFlightState(snap((x) => {
      x.ship.subsystems = shieldSubs(true);
    }), false).masterMode).toBeNull(); // qdrv null，非 off
    expect(inferFlightState(snap((x) => {
      x.ship.annunciators.qdrv = 'nominal';
      x.ship.subsystems = shieldSubs(null);
    }), false).masterMode).toBeNull();
  });

  it('不寫回 snap.ship（推斷不觸發語音）', () => {
    const s = snap((x) => {
      x.ship.annunciators.qdrv = 'nominal';
      x.ship.subsystems = shieldSubs(false);
    });
    inferFlightState(s, true);
    expect(s.ship.masterMode).toBeNull();
    expect(s.ship.quantumActive).toBeNull();
  });
});

describe('inferFlightState Quantum', () => {
  const qtReady = (x: TelemetrySnapshot) => {
    x.ship.annunciators.qdrv = 'nominal';
    x.ship.annunciators.thr = 'nominal';
    x.ship.subsystems = shieldSubs(false);
    x.ship.isLanded = false;
    x.ship.ifcs.cruise = false;
    x.ship.radarAltitudeM = null;
  };

  it('全部條件成立 + 速度凍結 → 推斷 ACTIVE', () => {
    expect(inferFlightState(snap(qtReady), true)).toMatchObject({
      quantumActive: true, quantumInferred: true,
    });
  });

  it('任一條件不成立不推斷', () => {
    expect(inferFlightState(snap(qtReady), false).quantumActive).toBeNull();
    const variants: ((x: TelemetrySnapshot) => void)[] = [
      (x) => { x.ship.annunciators.thr = 'off'; },
      (x) => { x.ship.annunciators.qdrv = 'off'; },
      (x) => { x.ship.subsystems = shieldSubs(true); },
      (x) => { x.ship.isLanded = true; },
      (x) => { x.ship.ifcs.cruise = true; },
      (x) => { x.ship.radarAltitudeM = 5000; },
    ];
    for (const v of variants) {
      const s = snap((x) => { qtReady(x); v(x); });
      expect(inferFlightState(s, true).quantumActive).toBeNull();
    }
  });

  it('直接欄位存在時用直接值（quantumReady 有值亦不推斷）', () => {
    const direct = snap((x) => { qtReady(x); x.ship.quantumActive = false; });
    expect(inferFlightState(direct, true)).toMatchObject({
      quantumActive: false, quantumInferred: false,
    });
    const readyOnly = snap((x) => { qtReady(x); x.ship.quantumReady = true; });
    expect(inferFlightState(readyOnly, true)).toMatchObject({
      quantumActive: null, quantumInferred: false,
    });
  });
});

describe('SpeedFreezeTracker', () => {
  it('恆定 >1 持續 1500ms 後 true', () => {
    const tr = new SpeedFreezeTracker();
    expect(tr.update(100, 0)).toBe(false);
    expect(tr.update(100.02, 1000)).toBe(false);
    expect(tr.update(99.98, 1500)).toBe(true);
    expect(tr.update(100, 3000)).toBe(true);
  });

  it('delta >= 0.05 重置錨點與計時', () => {
    const tr = new SpeedFreezeTracker();
    tr.update(100, 0);
    expect(tr.update(100, 2000)).toBe(true);
    expect(tr.update(100.1, 2100)).toBe(false);
    expect(tr.update(100.1, 3599)).toBe(false);
    expect(tr.update(100.1, 3600)).toBe(true);
  });

  it('null / <=1 重置', () => {
    const tr = new SpeedFreezeTracker();
    tr.update(100, 0);
    expect(tr.update(null, 2000)).toBe(false);
    expect(tr.update(100, 2100)).toBe(false);
    expect(tr.update(0.5, 4000)).toBe(false);
    expect(tr.update(100, 4100)).toBe(false);
    expect(tr.update(100, 5600)).toBe(true);
  });
});

describe('resolveFlightPhase', () => {
  const t = DEFAULT_THRESHOLDS;

  it('未連線 → idle', () => {
    expect(resolveFlightPhase(emptySnapshot(0), noInference, t))
      .toEqual({ phase: 'idle', activePanels: [] });
    expect(resolveFlightPhase(snap((x) => { x.connected = false; }), noInference, t).phase)
      .toBe('idle');
  });

  it('on_foot：環境危害 → env；生理警報 → vitals；皆無/皆有 → 兩者', () => {
    const foot = (m: (x: TelemetrySnapshot) => void) => snap((x) => {
      x.inShip = false;
      x.character.healthPercent = 96;
      x.character.oxygenPercent = 99;
      x.character.hydrationPercent = 90;
      x.character.nutritionPercent = 90;
      x.character.heartRateBpm = 72;
      x.character.bodyTempC = 36.8;
      x.environment.radiation = 4;
      x.environment.breathableAtmosphere = true;
      x.environment.ambientTempC = 18;
      m(x);
    });
    expect(resolveFlightPhase(foot(() => undefined), noInference, t))
      .toEqual({ phase: 'on_foot', activePanels: ['vitals', 'env'] });
    expect(resolveFlightPhase(foot((x) => { x.environment.radiation = 80; }), noInference, t))
      .toEqual({ phase: 'on_foot', activePanels: ['env'] });
    expect(resolveFlightPhase(foot((x) => { x.environment.breathableAtmosphere = false; }), noInference, t).activePanels)
      .toEqual(['env']);
    expect(resolveFlightPhase(foot((x) => { x.environment.ambientTempC = -40; }), noInference, t).activePanels)
      .toEqual(['env']);
    expect(resolveFlightPhase(foot((x) => { x.character.healthPercent = 40; }), noInference, t))
      .toEqual({ phase: 'on_foot', activePanels: ['vitals'] });
    expect(resolveFlightPhase(foot((x) => { x.character.heartRateBpm = 150; }), noInference, t).activePanels)
      .toEqual(['vitals']);
    expect(resolveFlightPhase(foot((x) => { x.character.bodyTempC = 34; }), noInference, t).activePanels)
      .toEqual(['vitals']);
    expect(resolveFlightPhase(foot((x) => {
      x.environment.radiation = 80;
      x.character.healthPercent = 40;
    }), noInference, t).activePanels).toEqual(['vitals', 'env']);
  });

  it('combat 優先於起降/量子', () => {
    const s = snap((x) => {
      x.ship.missileLock = true;
      x.ship.gearDown = true;
      x.ship.quantumActive = true;
    });
    expect(resolveFlightPhase(s, noInference, t))
      .toEqual({ phase: 'combat', activePanels: ['shield', 'cockpit'] });
    expect(resolveFlightPhase(snap((x) => { x.ship.annunciators.hit = 'minor_on'; }), noInference, t).phase)
      .toBe('combat');
    expect(resolveFlightPhase(snap((x) => { x.ship.annunciators.misl = 'major_flashing'; }), noInference, t).phase)
      .toBe('combat');
    expect(resolveFlightPhase(snap((x) => { x.ship.shields = [90, 10]; }), noInference, t).phase)
      .toBe('combat');
    expect(resolveFlightPhase(snap((x) => { x.ship.hullPercent = 49; }), noInference, t).phase)
      .toBe('combat');
    expect(resolveFlightPhase(snap((x) => { x.ship.annunciators.hit = 'nominal'; }), noInference, t).phase)
      .not.toBe('combat');
  });

  it('takeoff_landing：landed / gear / 過渡 / VTOL / 低雷達高度', () => {
    const variants: ((x: TelemetrySnapshot) => void)[] = [
      (x) => { x.ship.isLanded = true; },
      (x) => { x.ship.gearDown = true; },
      (x) => { x.ship.gearState = 'deploying'; },
      (x) => { x.ship.gearState = 'retracting'; },
      (x) => { x.ship.vtol = true; },
      (x) => { x.ship.radarAltitudeM = 299; },
    ];
    for (const v of variants) {
      expect(resolveFlightPhase(snap(v), noInference, t))
        .toEqual({ phase: 'takeoff_landing', activePanels: ['flight', 'cockpit'] });
    }
  });

  it('quantum：直接/推斷 QT 或 NAV', () => {
    expect(resolveFlightPhase(snap((x) => { x.ship.quantumActive = true; }), noInference, t))
      .toEqual({ phase: 'quantum', activePanels: ['cockpit', 'shield'] });
    expect(resolveFlightPhase(snap(), { ...noInference, quantumActive: true, quantumInferred: true }, t).phase)
      .toBe('quantum');
    expect(resolveFlightPhase(snap((x) => { x.ship.masterMode = 'NAV'; }), noInference, t).phase)
      .toBe('quantum');
    expect(resolveFlightPhase(snap(), { ...noInference, masterMode: 'NAV', masterModeInferred: true }, t).phase)
      .toBe('quantum');
  });

  it('預設巡航', () => {
    expect(resolveFlightPhase(snap((x) => { x.ship.radarAltitudeM = 5000; }), noInference, t))
      .toEqual({ phase: 'cruise', activePanels: ['flight', 'shield'] });
  });
});

describe('spotlightClass', () => {
  const shipPanels = ['flight', 'shield', 'cockpit'] as const;

  it('開關關 / idle 不套用', () => {
    const cruise = { phase: 'cruise' as const, activePanels: ['flight', 'shield'] as never[] };
    expect(spotlightClass(false, cruise, 'flight', [...shipPanels])).toBe('');
    expect(spotlightClass(true, { phase: 'idle', activePanels: [] }, 'flight', [...shipPanels])).toBe('');
  });

  it('active 強調、inactive 變暗', () => {
    const combat = resolveFlightPhase(
      snap((x) => { x.ship.missileLock = true; }), noInference, DEFAULT_THRESHOLDS,
    );
    expect(spotlightClass(true, combat, 'shield', [...shipPanels]))
      .toBe(' panel-spotlight-active');
    expect(spotlightClass(true, combat, 'flight', [...shipPanels]))
      .toBe(' panel-spotlight-dim');
  });

  it('view 內全 active 或全 inactive 不套用', () => {
    const onFootBoth = { phase: 'on_foot' as const, activePanels: ['vitals', 'env'] as never[] };
    expect(spotlightClass(true, onFootBoth, 'vitals', ['vitals', 'env'])).toBe('');
    expect(spotlightClass(true, onFootBoth, 'flight', [...shipPanels])).toBe('');
  });
});
