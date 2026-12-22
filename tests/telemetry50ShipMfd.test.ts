import * as fs from 'node:fs';
import * as path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { mapGrpcMessage } from '../src/main/telemetry/grpcClient';
import { AlertEngine } from '../src/main/engine/alertEngine';
import {
  inferFlightState, isNavMasterMode, resolveFlightPhase,
} from '../src/shared/flightInference';
import {
  simNavScmSwap, simQtCycle, simQuantumTravel, simShieldFaces, Simulator,
} from '../src/shared/simulator';
import {
  AppState, DEFAULT_OFF_CUES, DEFAULT_THRESHOLDS, TelemetrySnapshot, VOICE_CUES,
  defaultSettings, emptySnapshot, mergeSettings, shouldShowQtPanel,
} from '../src/shared/types';
import {
  ShipMfdView, computeFaceSpans, formatQtDistance, formatQtEta, shieldFaceLabels,
} from '../src/renderer/mfd/ShipMfdView';
import { resolveModularClips } from '../src/renderer/audio/wolfVoiceEngine';

// TASK-010B：5.0 Ship MFD 護盾↔QT 切換、native operator_mode Spotlight、方向護盾/QT 語音。

function snap(mutate?: (s: TelemetrySnapshot) => void, now = 0): TelemetrySnapshot {
  const s = emptySnapshot(now);
  s.source = 'grpc';
  s.schemaVersion = 'sc-5.0.0';
  s.connected = true;
  s.inShip = true;
  mutate?.(s);
  return s;
}

function renderShip(s: TelemetrySnapshot): string {
  const state = {
    settings: defaultSettings(), snapshot: s,
  } as unknown as AppState;
  return renderToStaticMarkup(React.createElement(ShipMfdView, { state }));
}

describe('5.0 proto mapping（shields/master_mode/operator_mode/quantum_travel）', () => {
  const frame = (over: Record<string, unknown> = {}) => ({
    actor: { state: { locomotion: 'SEATED', seat_name: 'pilot_seat', operator_mode: 'ACTOR_OPERATOR_MODE_MINING' } },
    vehicle: {
      state: {
        name: 'Cutlass Black', health: 0.8,
        shields: { level: 0.75, faces: [0.9, 0.8, 0.7, 0.6] },
        master_mode: { mode: 'VEHICLE_MASTER_MODE_NAVIGATION', spooled: true },
        quantum_travel: {
          state: 'QUANTUM_TRAVEL_STATE_TRAVELING', spool_ratio: 1, calibration_ratio: 0.5,
          destination: { id: 'daymar', display_name: 'Daymar' },
          eta_seconds: 42, remaining_distance_m: 12_600_000,
        },
        ...over,
      },
    },
  });

  it('shields level/faces、hull、master_mode、operator_mode、quantum_travel 全映射', () => {
    const s = mapGrpcMessage(frame(), 1000, 20);
    expect(s.ship.shieldLevelPercent).toBeCloseTo(75);
    expect(s.ship.shields).toEqual([90, 80, 70, 60]);
    expect(s.ship.hullPercent).toBeCloseTo(80);
    expect(s.ship.masterMode).toBe('NAVIGATION');
    expect(s.ship.masterModeSpooled).toBe(true);
    expect(s.character.operatorMode).toBe('mining');
    expect(s.ship.quantumTravel).toEqual({
      state: 'traveling', spoolPercent: 100, calibrationPercent: 50,
      destinationName: 'Daymar', etaSeconds: 42, remainingDistanceM: 12_600_000,
    });
    expect(s.ship.quantumActive).toBe(true);
    expect(s.ship.quantumReady).toBe(false);
  });

  it('operator_mode 10 個值（跳過 reserved 10）、numeric 與缺席', () => {
    const cases: [unknown, string | null][] = [
      [1, 'inactive'], [2, 'flight'], [3, 'combat'], [4, 'turret'], [5, 'missile'],
      [6, 'scanning'], [7, 'mining'], [8, 'quantum_navigation'], [9, 'refuel'],
      [10, null], [11, 'salvage'], [0, null], [undefined, null],
      ['ACTOR_OPERATOR_MODE_SALVAGE', 'salvage'],
      ['ACTOR_OPERATOR_MODE_QUANTUM_NAVIGATION', 'quantum_navigation'],
    ];
    for (const [v, want] of cases) {
      const f = frame();
      (f.actor.state as Record<string, unknown>).operator_mode = v;
      expect(mapGrpcMessage(f, 0, 20).character.operatorMode).toBe(want);
    }
  });

  it('quantum_travel 缺席 -> null，quantumReady fallback spooled；aligning 不算 active', () => {
    const noQt = mapGrpcMessage(frame({ quantum_travel: undefined }), 0, 20);
    expect(noQt.ship.quantumTravel).toBeNull();
    expect(noQt.ship.quantumReady).toBe(true); // master_mode.spooled fallback
    expect(noQt.ship.quantumActive).toBeNull();

    const aligning = mapGrpcMessage(frame({
      quantum_travel: { state: 3, spool_ratio: 0.5, calibration_ratio: 0.25 },
    }), 0, 20);
    expect(aligning.ship.quantumTravel).toMatchObject({
      state: 'aligning', spoolPercent: 50, calibrationPercent: 25,
      destinationName: null, etaSeconds: null, remainingDistanceM: null,
    });
    expect(aligning.ship.quantumActive).toBe(false);
    expect(aligning.ship.quantumReady).toBe(false);

    const idleReady = mapGrpcMessage(frame({
      quantum_travel: { state: 'IDLE', spool_ratio: 0.995, calibration_ratio: 0 },
    }), 0, 20);
    expect(idleReady.ship.quantumReady).toBe(true);
    const idleSpooling = mapGrpcMessage(frame({
      quantum_travel: { state: 'IDLE', spool_ratio: 0.5, calibration_ratio: 0 },
    }), 0, 20);
    expect(idleSpooling.ship.quantumReady).toBe(false);
  });

  it('health 明確 0 保留 0、缺席 null；shields 無 faces 不合成單面', () => {
    expect(mapGrpcMessage(frame({ health: 0 }), 0, 20).ship.hullPercent).toBe(0);
    expect(mapGrpcMessage(frame({ health: undefined }), 0, 20).ship.hullPercent).toBeNull();
    const levelOnly = mapGrpcMessage(frame({ shields: { level: 0.6 } }), 0, 20);
    expect(levelOnly.ship.shields).toEqual([]);
    expect(levelOnly.ship.shieldLevelPercent).toBeCloseTo(60);
    const noShields = mapGrpcMessage(frame({ shields: undefined }), 0, 20);
    expect(noShields.ship.shields).toEqual([]);
    expect(noShields.ship.shieldLevelPercent).toBeNull();
  });
});

describe('shouldShowQtPanel / shieldFaceLabels / QT 格式', () => {
  it('NAV/NAVIGATION 或 aligning/traveling/cooldown -> QT；SCM/STEALTH/null -> 護盾', () => {
    const ship = (masterMode: string | null, state?: string) => ({
      masterMode,
      quantumTravel: state ? simQuantumTravel(state as never) : null,
    });
    expect(shouldShowQtPanel(ship('NAV'))).toBe(true);
    expect(shouldShowQtPanel(ship('NAVIGATION'))).toBe(true);
    expect(shouldShowQtPanel(ship('navigation'))).toBe(true);
    expect(shouldShowQtPanel(ship('SCM', 'aligning'))).toBe(true);
    expect(shouldShowQtPanel(ship('SCM', 'traveling'))).toBe(true);
    expect(shouldShowQtPanel(ship('STEALTH', 'cooldown'))).toBe(true);
    expect(shouldShowQtPanel(ship('SCM'))).toBe(false);
    expect(shouldShowQtPanel(ship('STEALTH', 'idle'))).toBe(false);
    expect(shouldShowQtPanel(ship(null, 'off'))).toBe(false);
    expect(shouldShowQtPanel(ship(null))).toBe(false);
    expect(isNavMasterMode('NAV')).toBe(true);
    expect(isNavMasterMode('NAVIGATION')).toBe(true);
    expect(isNavMasterMode('SCM')).toBe(false);
    expect(isNavMasterMode(null)).toBe(false);
  });

  it('face labels 4/2/1/異常面數', () => {
    expect(shieldFaceLabels(4).map((l) => l.en)).toEqual(['FRONT', 'REAR', 'LEFT', 'RIGHT']);
    expect(shieldFaceLabels(4).map((l) => l.zh)).toEqual(['前', '後', '左', '右']);
    expect(shieldFaceLabels(2).map((l) => l.en)).toEqual(['FRONT', 'REAR']);
    expect(shieldFaceLabels(1)).toEqual([{ en: 'BUBBLE', zh: '全向護盾' }]);
    expect(shieldFaceLabels(3).map((l) => l.en)).toEqual(['A', 'B', 'C']);
    expect(shieldFaceLabels(5).map((l) => l.en)).toEqual(['A', 'B', 'C', 'D', 'E']);
  });

  it('ETA / 距離格式', () => {
    expect(formatQtEta(null)).toBe('--');
    expect(formatQtEta(9)).toBe('9s');
    expect(formatQtEta(42)).toBe('42s');
    expect(formatQtEta(125)).toBe('02:05');
    expect(formatQtDistance(null)).toBe('--');
    expect(formatQtDistance(850)).toBe('850 m');
    expect(formatQtDistance(12_400)).toBe('12.4 km');
    expect(formatQtDistance(12_600_000)).toBe('12.60 Mm');
  });
});

describe('ShipMfdView 護盾↔QT 槽位渲染', () => {
  it('SCM 4 面：方向象限 + 最弱面 highlight + 整體 badge，無 4.10.3 不支援', () => {
    const html = renderShip(snap((s) => {
      s.ship.masterMode = 'SCM';
      s.ship.shields = [90, 40, 80, 70];
      s.ship.shieldLevelPercent = 70;
      s.ship.hullPercent = 95;
    }));
    expect(html).toContain('SHIELD HEALTH');
    expect(html).toContain('前 FRONT');
    expect(html).toContain('後 REAR');
    expect(html).toContain('左 LEFT');
    expect(html).toContain('右 RIGHT');
    expect(html).toContain('face-weakest');
    expect(html).toContain('70%');
    expect(html).not.toContain('4.10.3 不支援');
    expect(html).not.toContain('QT INFO');
  });

  it('2 面 / 1 面 bubble / 0 面 level / 0 面無資料 / 異常 3 面', () => {
    const two = renderShip(snap((s) => { s.ship.shields = [80, 60]; s.ship.shieldLevelPercent = 70; }));
    expect(two).toContain('前 FRONT');
    expect(two).toContain('後 REAR');
    expect(two).not.toContain('LEFT');

    const bubble = renderShip(snap((s) => { s.ship.shields = [55]; s.ship.shieldLevelPercent = 55; }));
    // 單泡護盾 = 標準 CircleDial（SHLD），非 arc ring（TASK-010G）。
    expect(bubble).toContain('shield-bubble-dial');
    expect(bubble).toContain('>SHLD<');
    expect(bubble).not.toContain('BUBBLE');
    expect(bubble).toContain('55%');

    const levelOnly = renderShip(snap((s) => { s.ship.shields = []; s.ship.shieldLevelPercent = 60; }));
    expect(levelOnly).toContain('OVERALL');
    expect(levelOnly).toContain('60%');

    const none = renderShip(snap((s) => { s.ship.shields = []; s.ship.shieldLevelPercent = null; }));
    expect(none).toContain('SHLD --');
    expect(none).not.toContain('4.10.3 不支援');

    const three = renderShip(snap((s) => { s.ship.shields = [90, 80, 70]; }));
    expect(three).toContain('>A<');
    expect(three).toContain('>C<');
  });

  it('NAV 切換 QT 槽：狀態/spool/calibration/目的地/ETA/距離，Hull/H2/QT 燃料/Boost 保留', () => {
    const html = renderShip(snap((s) => {
      s.ship.masterMode = 'NAVIGATION';
      s.ship.shields = [90, 80, 70, 60];
      s.ship.quantumTravel = simQuantumTravel('traveling', {
        spoolPercent: 100, calibrationPercent: 88,
        destinationName: 'Daymar', etaSeconds: 125, remainingDistanceM: 12_600_000,
      });
      s.ship.hullPercent = 95;
      s.ship.h2FuelPercent = 70;
      s.ship.qtFuelPercent = 64;
      s.ship.boostPercent = 82;
    }));
    expect(html).toContain('QT INFO');
    expect(html).toContain('TRAVELING');
    expect(html).toContain('Daymar');
    expect(html).toContain('>SPL<');
    expect(html).toContain('>CAL<');
    expect(html).toContain('88%');
    expect(html).toContain('02:05');
    expect(html).toContain('12.60 Mm');
    expect(html).not.toContain('SHIELD HEALTH');
    // 槽位下方保留（QT 燃料只在燃料列，不在 QT 槽重複）
    expect(html).toContain('HULL');
    expect(html).toContain('>H2<');
    expect(html).toContain('>QT<');
    expect(html).toContain('>BST<');
    expect(html).not.toContain('H2 燃料');
    expect(html).not.toContain('QT 燃料');
    expect(html.match(/>QT</g)).toHaveLength(2); // 燃料 dial + deck QT 鍵（TASK-010J2A）
    expect(html).not.toContain('4.10.3 不支援');
  });

  // TASK-010N/S1: duplicate OPERATOR pill below deck removed; deck
  // Operator Mode button shows short M.<state> label.
  it('operatorMode 無 OPERATOR pill；deck 顯示 M.MIN', () => {
    const withOp = renderShip(snap((s) => { s.character.operatorMode = 'mining'; }));
    expect(withOp).not.toContain('OPERATOR');
    expect(withOp).not.toContain('operator-badge');
    expect(withOp).toContain('>M.MIN<');
    const without = renderShip(snap());
    expect(without).not.toContain('OPERATOR');
  });
});

describe('native operator_mode Spotlight + inferFlightState', () => {
  const noInf = {
    masterMode: null, masterModeInferred: false, quantumActive: null, quantumInferred: false,
  };

  it('combat/missile/turret -> combat；quantum_navigation -> quantum；work 類 -> cruise cockpit+flight', () => {
    for (const op of ['combat', 'missile', 'turret'] as const) {
      const s = snap((x) => { x.character.operatorMode = op; x.ship.gearDown = true; });
      expect(resolveFlightPhase(s, noInf, DEFAULT_THRESHOLDS))
        .toEqual({ phase: 'combat', activePanels: ['shield', 'cockpit'] });
    }
    const q = snap((x) => { x.character.operatorMode = 'quantum_navigation'; });
    expect(resolveFlightPhase(q, noInf, DEFAULT_THRESHOLDS))
      .toEqual({ phase: 'quantum', activePanels: ['cockpit', 'shield'] });
    for (const op of ['mining', 'salvage', 'scanning', 'refuel'] as const) {
      const s = snap((x) => { x.character.operatorMode = op; });
      expect(resolveFlightPhase(s, noInf, DEFAULT_THRESHOLDS))
        .toEqual({ phase: 'cruise', activePanels: ['cockpit', 'flight'] });
    }
  });

  it('flight 低空放輪 -> takeoff_landing 優先；inactive fallback 既有解析', () => {
    const landing = snap((x) => {
      x.character.operatorMode = 'flight';
      x.ship.gearDown = true;
      x.ship.radarAltitudeM = 100;
    });
    expect(resolveFlightPhase(landing, noInf, DEFAULT_THRESHOLDS).phase).toBe('takeoff_landing');
    const inactive = snap((x) => {
      x.character.operatorMode = 'inactive';
      x.ship.masterMode = 'NAVIGATION';
    });
    expect(resolveFlightPhase(inactive, noInf, DEFAULT_THRESHOLDS).phase).toBe('quantum');
  });

  it('native masterMode/quantumTravel -> inferred flags false；NAVIGATION 判定 quantum', () => {
    const s = snap((x) => {
      x.ship.masterMode = 'NAVIGATION';
      x.ship.quantumTravel = simQuantumTravel('traveling');
    });
    expect(inferFlightState(s, false)).toEqual({
      masterMode: 'NAVIGATION', masterModeInferred: false,
      quantumActive: true, quantumInferred: false,
    });
    const aligning = snap((x) => {
      x.ship.quantumTravel = simQuantumTravel('aligning');
    });
    expect(inferFlightState(aligning, true).quantumActive).toBe(false);
    expect(inferFlightState(aligning, true).quantumInferred).toBe(false);
  });
});

describe('shield_face_down / QT voice cues', () => {
  const settings = () => defaultSettings();
  const keys = (alerts: { key: string }[]) => alerts.map((a) => a.key);

  it('cue 預設：shield_face_down/qt_t_minus/qt_traveling ON，qt_aligning/cooldown OFF，cueDefaultsVersion 為 4（TASK-010P）', () => {
    expect(DEFAULT_OFF_CUES.has('shield_face_down')).toBe(false);
    expect(DEFAULT_OFF_CUES.has('qt_t_minus')).toBe(false);
    expect(DEFAULT_OFF_CUES.has('qt_aligning')).toBe(true);
    // qt_traveling 預設開：跳躍開始播報 ETA（TASK-010G）。
    expect(DEFAULT_OFF_CUES.has('qt_traveling')).toBe(false);
    expect(DEFAULT_OFF_CUES.has('qt_cooldown')).toBe(true);
    for (const k of ['shield_face_down', 'qt_t_minus', 'qt_aligning', 'qt_traveling', 'qt_cooldown']) {
      expect(VOICE_CUES.some((c) => c.key === k)).toBe(true);
      expect(defaultSettings().cueEnabled[k]).toBe(!DEFAULT_OFF_CUES.has(k as never));
    }
    expect(defaultSettings().cueDefaultsVersion).toBe(4);
    // 舊設定缺新 key 時 mergeSettings 由 base 補齊
    const merged = mergeSettings({ cueEnabled: {}, cueDefaultsVersion: 3 });
    expect(merged.cueEnabled.shield_face_down).toBe(true);
    expect(merged.cueEnabled.qt_aligning).toBe(false);
    expect(resolveModularClips({ key: 'qt_aligning', level: 'INFO' })).toEqual(['quantum', 'aligning']);
  });

  it('shield_face_down 2-level：開機已 0 不播；方向 critical；逐面 cooldown', () => {
    const engine = new AlertEngine();
    const at = (faces: number[], now: number) => engine.evaluate(
      snap((s) => { s.ship.shields = faces; s.ship.shieldLevelPercent = 50; }, now), settings(), now,
    );
    expect(keys(at([0, 80, 80, 80], 0))).not.toContain('shield_face_down'); // 開機已 0
    const down = at([0, 0, 80, 80], 1000).filter((a) => a.key === 'shield_face_down');
    expect(down).toHaveLength(1);
    expect(down[0].level).toBe('CRITICAL');
    expect(down[0].speechEnOverride).toBe('Rear shields critical!');
    expect(down[0].voiceClips).toEqual(['rear', 'shields_critical']);
    expect(down[0].titleZh).toBe('後護盾危急');
    // 回復後 20 秒內再掉：cooldown 抑制
    at([0, 50, 80, 80], 2000);
    expect(keys(at([0, 0, 80, 80], 3000))).not.toContain('shield_face_down');
    // cooldown 過後再掉：播報
    at([0, 50, 80, 80], 21000);
    expect(keys(at([0, 0, 80, 80], 22000))).toContain('shield_face_down');
  });

  it('1 面 overall shields_critical；gated 不播；combatFocus 方向保留', () => {
    const engine = new AlertEngine();
    const bubble = (v: number, now: number, gated = false) => engine.evaluate(
      snap((s) => {
        s.ship.shields = [v];
        if (gated) s.gameState = 'FRONT_END';
      }, now), settings(), now,
    );
    bubble(50, 0);
    expect(keys(bubble(0, 1000, true))).not.toContain('shield_face_down');
    expect(keys(bubble(0, 2000))).not.toContain('shield_face_down'); // 不補播 stale 邊緣
    bubble(50, 3000);
    bubble(0, 4000);
    const down = bubble(0, 4600).filter((a) => a.key === 'shields_critical');
    expect(down).toHaveLength(1);
    expect(keys(bubble(0, 5000))).not.toContain('shield_face_down');

    const combat = new AlertEngine();
    const cs = { ...settings(), combatFocus: true };
    combat.evaluate(snap((s) => { s.ship.shields = [50, 50]; }, 0), cs, 0);
    const out = combat.evaluate(snap((s) => { s.ship.shields = [0, 50]; }, 1000), cs, 1000);
    expect(keys(out)).toContain('shield_face_down');
    expect(out.find((a) => a.key === 'shield_face_down')?.speechEnOverride).toBe('Front shields critical!');
    expect(out.find((a) => a.key === 'shield_face_down')?.voiceClips)
      .toEqual(['front', 'shields_critical']);

    // 未知面數：overall shields_critical，不發方向 face_down。
    const unknown = new AlertEngine();
    const at3 = (faces: number[], now: number) => unknown.evaluate(
      snap((s) => { s.ship.shields = faces; }, now), settings(), now,
    );
    at3([50, 50, 50], 0);
    at3([0, 50, 50], 1000);
    const letter = at3([0, 50, 50], 1600);
    expect(keys(letter)).toContain('shields_critical');
    expect(keys(letter)).not.toContain('shield_face_down');
  });

  it('qt_t_minus：30/10 秒各一次，離開 traveling 重置；qt 轉換 cue 邊緣觸發', () => {
    const engine = new AlertEngine();
    const at = (state: string, eta: number | null, now: number, dest = 'Daymar') => engine.evaluate(
      snap((s) => {
        s.ship.masterMode = 'NAVIGATION';
        s.ship.quantumTravel = simQuantumTravel(state as never, {
          etaSeconds: eta, destinationName: dest,
        });
      }, now), settings(), now,
    );
    expect(keys(at('idle', null, 0))).not.toContain('qt_aligning');
    expect(keys(at('aligning', null, 1000))).toContain('qt_aligning');
    expect(keys(at('aligning', null, 2000))).not.toContain('qt_aligning');
    expect(keys(at('traveling', 45, 3000))).toContain('qt_traveling');
    expect(keys(at('traveling', 31, 4000))).not.toContain('qt_t_minus');
    // TASK-010H: 30s threshold >10s after ETA announcement still plays.
    const t30 = at('traveling', 29, 14_000).filter((a) => a.key === 'qt_t_minus');
    expect(t30).toHaveLength(1);
    expect(t30[0].speechEnOverride).toBe('Quantum arrival 30 seconds.');
    expect(t30[0].voiceClips).toEqual(['quantum', 'arrival', 'num_30', 'seconds']);
    expect(keys(at('traveling', 25, 15_000))).not.toContain('qt_t_minus');
    const t10 = at('traveling', 9, 16_000).filter((a) => a.key === 'qt_t_minus');
    expect(t10[0].speechEnOverride).toBe('10 seconds.');
    expect(keys(at('cooldown', null, 17_000))).toContain('qt_cooldown');
    // 下一航段重置
    at('idle', null, 18_000);
    at('traveling', 40, 19_000);
    expect(keys(at('traveling', 28, 30_000))).toContain('qt_t_minus');
  });

  it('qt_t_minus：目的地變更重置倒數', () => {
    const engine = new AlertEngine();
    const at = (eta: number, now: number, dest: string) => engine.evaluate(
      snap((s) => {
        s.ship.quantumTravel = simQuantumTravel('traveling', {
          etaSeconds: eta, destinationName: dest,
        });
      }, now), settings(), now,
    );
    expect(keys(at(29, 0, 'Daymar'))).toContain('qt_t_minus');
    expect(keys(at(28, 1000, 'Daymar'))).not.toContain('qt_t_minus');
    expect(keys(at(27, 2000, 'Yela'))).toContain('qt_t_minus');
  });
});

describe('Simulator 5.0 fixtures', () => {
  it('1/2/4 面與無護盾 fixture', () => {
    expect(simShieldFaces(1).shields).toHaveLength(1);
    expect(simShieldFaces(2).shields).toHaveLength(2);
    expect(simShieldFaces(4).shields).toHaveLength(4);
    expect(simShieldFaces(0)).toEqual({ shields: [], shieldLevelPercent: null });
    expect(simShieldFaces(4, 90).shieldLevelPercent).toBe(90);
  });

  it('QT 循環 idle->aligning->traveling(ETA 倒數)->cooldown 與 abort', () => {
    expect(simQtCycle(0).state).toBe('idle');
    expect(simQtCycle(10).state).toBe('aligning');
    expect(simQtCycle(10).spoolPercent).toBeCloseTo(50);
    const trav = simQtCycle(30);
    expect(trav.state).toBe('traveling');
    expect(trav.etaSeconds).toBe(25);
    expect(trav.remainingDistanceM).toBe(7_500_000);
    expect(simQtCycle(57).state).toBe('cooldown');
    expect(simQtCycle(10, true).state).toBe('idle'); // abort
    expect(simQtCycle(30, true).state).toBe('idle');
  });

  it('SCM<->NAV swap fixture 與 Simulator 情境帶 5.0 欄位', () => {
    expect(simNavScmSwap(0)).toMatchObject({ masterMode: 'SCM', operatorMode: 'flight' });
    const nav = simNavScmSwap(12);
    expect(nav.masterMode).toBe('NAVIGATION');
    expect(nav.operatorMode).toBe('quantum_navigation');
    expect(shouldShowQtPanel(nav)).toBe(true);
    expect(shouldShowQtPanel(simNavScmSwap(0))).toBe(false);

    const sim = new Simulator();
    sim.setScenario('ship_cruise');
    const cruise = sim.tick(Date.now());
    expect(cruise.schemaVersion).toBe('sc-5.0.0');
    expect(cruise.ship.shieldLevelPercent).not.toBeNull();
    expect(cruise.ship.quantumTravel?.state).toBe('idle');
    expect(cruise.character.operatorMode).toBe('flight');
    sim.setScenario('ship_combat');
    expect(sim.tick(Date.now()).character.operatorMode).toBe('combat');
  });
});

describe('TASK-010B Round 2 regression', () => {
  it('master_mode UNSPECIFIED 物件 -> null，不漏原始 enum 字串', () => {
    const s = mapGrpcMessage({
      vehicle: { state: { name: 'Cutlass Black', master_mode: { mode: 'VEHICLE_MASTER_MODE_UNSPECIFIED', spooled: false } } },
    }, 1000, 20);
    expect(s.ship.masterMode).toBeNull();
    expect(s.ship.masterModeSpooled).toBe(false);
    const str = mapGrpcMessage({
      vehicle: { state: { name: 'Cutlass Black', master_mode: 'VEHICLE_MASTER_MODE_UNSPECIFIED' } },
    }, 1000, 20);
    expect(str.ship.masterMode).toBeNull();
  });

  it('等值護盾面不全亮 face-weakest；0 面 OVERALL 依 warn/cyan 上色', () => {
    const equal = renderShip(snap((s) => {
      s.ship.masterMode = 'SCM';
      s.ship.shields = [80, 80, 80, 80];
      s.ship.shieldLevelPercent = 80;
    }));
    expect(equal).not.toContain('face-weakest');
    const low = renderShip(snap((s) => { s.ship.shields = []; s.ship.shieldLevelPercent = 20; }));
    expect(low).toContain('color:var(--warn)');
    const ok = renderShip(snap((s) => { s.ship.shields = []; s.ship.shieldLevelPercent = 60; }));
    expect(ok).toContain('color:var(--cyan)');
  });

  // TASK-010M1: jump starting at etaSeconds 8 skips the 10s countdown
  // (5..1 still announce); no qt_t_minus on the first frame.
  it('qt_t_minus 短跳躍首幀 eta=8 跳過 10 秒倒數', () => {
    const engine = new AlertEngine();
    const out = engine.evaluate(snap((s) => {
      s.ship.masterMode = 'NAVIGATION';
      s.ship.quantumTravel = simQuantumTravel('traveling', { etaSeconds: 8, destinationName: 'Daymar' });
    }, 0), defaultSettings(), 0).filter((a) => a.key === 'qt_t_minus');
    expect(out).toHaveLength(0);
  });

  it('wolf.css 槽內 compact 規則 specificity 與槽高（防 QT meta/REAR 裁切）', () => {
    const css = fs.readFileSync(path.join(process.cwd(), 'src/renderer/styles/wolf.css'), 'utf8');
    expect(css).toContain('.ship-fit .shield-panel .shield-qt-slot .value-row');
    expect(css).toContain('.ship-fit .shield-panel .shield-qt-slot .bar { height: 5px; margin: 2px 0; }');
    expect(css).toContain('.ship-fit .shield-qt-slot { height: 100%;');
    expect(css).toContain('.ship-fit .shield-panel .shield-quadrant .face-val');
  });

  it('computeFaceSpans 依權重伸縮弧長並 clamp 防重疊', () => {
    expect(computeFaceSpans(4)).toEqual([66, 66, 66, 66]);
    const boosted = computeFaceSpans(4, [160, 80, 80, 80]);
    expect(boosted[0]).toBeGreaterThan(boosted[1]);
    expect(boosted.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(264.01);
    const extreme = computeFaceSpans(4, [400, 0, 0, 0]);
    expect(extreme[0]).toBeLessThanOrEqual(108);
    expect(Math.min(...extreme)).toBeGreaterThanOrEqual(26);
    expect(extreme.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(264.01);
  });
});
