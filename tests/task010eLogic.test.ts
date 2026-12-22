import { describe, expect, it } from 'vitest';
import { ActionGate } from '../src/main/actionGate';
import { AlertEngine } from '../src/main/engine/alertEngine';
import {
  CONTROLS_TAB_SLOTS, filterSafeActions, formatActionLabel, isControlButtonEnabled,
  isDangerousAction, isEmoteAction, isGameMenuBlocked, resolveControlSlots,
} from '../src/shared/actionsCatalog';
import { simQuantumTravel } from '../src/shared/simulator';
import {
  ActionsState, DEFAULT_OFF_CUES, EMPTY_ACTIONS_STATE, GAME_DUPLICATED_CUES,
  TelemetrySnapshot, TriggerActionResult, TriggerableActionInfo, VOICE_CUES,
  defaultSettings, emptySnapshot, mergeSettings,
} from '../src/shared/types';

// TASK-010E M1：action gating / safety classification / catalog / AlertEngine。

const act = (
  actionName: string, category = 'vehicle', holdable = false,
): TriggerableActionInfo => ({ actionName, category, holdable });

function makeGate(overrides: {
  gameState?: string;
  menuOpen?: boolean;
  source?: 'grpc' | 'simulator' | 'none';
  actions?: TriggerableActionInfo[];
} = {}) {
  const rpcCalls: string[] = [];
  const source = overrides.source ?? 'grpc';
  const gate = new ActionGate({
    getActionsEnabled: () => true,
    getSource: () => source,
    getActionsState: (): ActionsState => ({
      ...EMPTY_ACTIONS_STATE,
      available: true,
      actions: overrides.actions ?? [act('v_vtol_toggle'), act('v_eject')],
    }),
    // menuOpen 刻意不傳入 gate：僅 FRONT_END/LOADING 阻擋。
    isGameMenuBlocked: () => isGameMenuBlocked({
      gameState: overrides.gameState ?? 'IN_GAME', source,
    }),
    triggerRpc: async (actionName, holdMs): Promise<TriggerActionResult> => {
      rpcCalls.push(actionName);
      return { ok: true, status: 'OK', actionName, holdMs, message: 'OK' };
    },
  });
  void overrides.menuOpen;
  return { gate, rpcCalls };
}

describe('TASK-010E settings / menu gating', () => {
  it('actionsEnabled 預設 true，明確 false 被尊重', () => {
    expect(defaultSettings().actionsEnabled).toBe(true);
    expect(mergeSettings({ actionsEnabled: false }).actionsEnabled).toBe(false);
    expect(mergeSettings({}).actionsEnabled).toBe(true);
  });

  it('isGameMenuBlocked 僅 grpc FRONT_END/LOADING', () => {
    expect(isGameMenuBlocked({ gameState: 'FRONT_END', source: 'grpc' })).toBe(true);
    expect(isGameMenuBlocked({ gameState: 'LOADING', source: 'grpc' })).toBe(true);
    expect(isGameMenuBlocked({ gameState: 'IN_GAME', source: 'grpc' })).toBe(false);
    expect(isGameMenuBlocked({ gameState: 'FRONT_END', source: 'simulator' })).toBe(false);
    expect(isGameMenuBlocked({ gameState: null, source: 'grpc' })).toBe(false);
  });

  it('FRONT_END/LOADING -> BLOCKED 零 RPC；IN_GAME + menuOpen -> 允許', async () => {
    for (const gameState of ['FRONT_END', 'LOADING']) {
      const { gate, rpcCalls } = makeGate({ gameState });
      expect(await gate.trigger({ actionName: 'v_vtol_toggle' }))
        .toMatchObject({ ok: false, status: 'BLOCKED' });
      expect(rpcCalls).toHaveLength(0);
    }
    const inGame = makeGate({ gameState: 'IN_GAME', menuOpen: true });
    expect(await inGame.gate.trigger({ actionName: 'v_vtol_toggle' }))
      .toMatchObject({ ok: true, status: 'OK' });
    expect(inGame.rpcCalls).toEqual(['v_vtol_toggle']);
  });

  it('isControlButtonEnabled 以 gameMenuBlocked 把關', () => {
    const base = {
      actionsEnabled: true, source: 'grpc' as const, action: act('v_lights_toggle'),
    };
    expect(isControlButtonEnabled({ ...base, gameMenuBlocked: false })).toBe(true);
    expect(isControlButtonEnabled({ ...base, gameMenuBlocked: true })).toBe(false);
  });
});

describe('TASK-010E dangerous actions', () => {
  it('isDangerousAction 分類', () => {
    for (const name of [
      'v_eject', 'v_eject_seat', 'v_self_destruct', 'v_self_destruct_arm',
      'v_jettison_volatile_cargo', 'v_jettison_cargo', 'v_emergency_exit',
      'v_doors_eject',
    ]) {
      expect(isDangerousAction(name), name).toBe(true);
    }
    // v_flightready 非危險（TASK-010G）：單擊即可，不需長按確認。
    for (const name of ['v_invoke_ping', 'v_attack1', 'v_lights_toggle', 'v_flightready', '']) {
      expect(isDangerousAction(name), name).toBe(false);
    }
  });

  it('危險動作無 confirmedHoldMs >= 2000 -> BLOCKED 零 RPC；足夠 -> 允許', async () => {
    const noHold = makeGate();
    expect(await noHold.gate.trigger({ actionName: 'v_eject' }))
      .toMatchObject({ ok: false, status: 'BLOCKED' });
    expect(noHold.rpcCalls).toHaveLength(0);

    const shortHold = makeGate();
    expect(await shortHold.gate.trigger(
      { actionName: 'v_eject', confirmedHoldMs: 1999 },
    )).toMatchObject({ ok: false, status: 'BLOCKED' });
    expect(shortHold.rpcCalls).toHaveLength(0);

    const confirmed = makeGate();
    expect(await confirmed.gate.trigger(
      { actionName: 'v_eject', confirmedHoldMs: 2000 },
    )).toMatchObject({ ok: true, status: 'OK' });
    expect(confirmed.rpcCalls).toEqual(['v_eject']);
  });

  it('ping / 射擊 / 鎖定動作不再被 filterSafeActions 剝除', () => {
    const out = filterSafeActions([
      act('v_invoke_ping'), act('v_attack1'), act('v_weapon_fire'),
      act('v_target_lock'), act('v_eject'),
    ]);
    expect(out.map((a) => a.actionName)).toEqual([
      'v_invoke_ping', 'v_attack1', 'v_weapon_fire', 'v_target_lock', 'v_eject',
    ]);
  });
});

describe('TASK-010E catalog helpers', () => {
  it('gimbalMode 只配 weapon gimbal，不配 salvage gimbal', () => {
    const salvageOnly = resolveControlSlots(CONTROLS_TAB_SLOTS, [
      act('v_salvage_gimbal_mode'), act('salvage_gimbal_toggle'),
    ]);
    expect(salvageOnly.find((r) => r.slot.id === 'gimbalMode')?.action).toBeNull();

    const mixed = resolveControlSlots(CONTROLS_TAB_SLOTS, [
      act('v_salvage_gimbal_mode'), act('v_weapon_gimbal_mode'),
    ]);
    expect(mixed.find((r) => r.slot.id === 'gimbalMode')?.action?.actionName)
      .toBe('v_weapon_gimbal_mode');
  });

  it('isEmoteAction 名稱與 category 判定', () => {
    expect(isEmoteAction('v_emote_wave')).toBe(true);
    expect(isEmoteAction('v_emoji_smile')).toBe(true);
    expect(isEmoteAction('v_lights_toggle')).toBe(false);
    expect(isEmoteAction('v_custom_thing', 'social')).toBe(true);
    expect(isEmoteAction(act('v_custom_thing', 'emote'))).toBe(true);
    expect(isEmoteAction(act('v_lights_toggle', 'vehicle'))).toBe(false);
  });

  it('formatActionLabel 去 v_ 前綴與填充詞', () => {
    expect(formatActionLabel('v_ifcs_toggle_esp')).toBe('ESP');
    expect(formatActionLabel('v_lights_toggle')).toBe('Lights');
    expect(formatActionLabel('v_weapon_gimbal_mode')).toBe('Weapon Gimbal Mode');
    expect(formatActionLabel('v_master_mode_cycle')).toBe('Master Mode');
    expect(formatActionLabel('v_turret_remote_1')).toBe('Turret Remote 1');
    expect(formatActionLabel('v_eject')).toBe('Eject');
    expect(formatActionLabel('')).toBe('');
    expect(formatActionLabel('v_ifcs_toggle_esp').startsWith('v_')).toBe(false);
  });
});

function shipSnap(mutate: (s: TelemetrySnapshot) => void, now: number): TelemetrySnapshot {
  const s = emptySnapshot(now);
  s.source = 'grpc';
  s.connected = true;
  s.inShip = true;
  s.shipName = 'Cutlass Black';
  s.ship.shields = [100, 100, 100, 100];
  s.ship.hullPercent = 100;
  s.character.oxygenPercent = 90;
  mutate(s);
  return s;
}

const shieldKeys = (alerts: { key: string }[]) => alerts
  .map((a) => a.key)
  .filter((k) => ['shields_critical', 'shields_low', 'shield_face_down'].includes(k));

describe('TASK-010E AlertEngine shield suppression', () => {
  it('NAV 模式護盾跌至 0 -> 零護盾警報', () => {
    const engine = new AlertEngine();
    const at = (shields: number, now: number) => engine.evaluate(
      shipSnap((s) => {
        s.ship.masterMode = 'NAVIGATION';
        s.ship.shields = [shields, shields, shields, shields];
      }, now), defaultSettings(), now,
    );
    expect(shieldKeys(at(100, 0))).toEqual([]);
    expect(shieldKeys(at(0, 1000))).toEqual([]);
    expect(shieldKeys(at(0, 4000))).toEqual([]);
  });

  it('NAV -> SCM latch：護盾 0% 無逾時靜音；回充後跌 >5% 才解除警報', () => {
    const engine = new AlertEngine();
    const at = (mode: string, shields: number, now: number, spooled: boolean | null = true) =>
      engine.evaluate(shipSnap((s) => {
        s.ship.masterMode = mode;
        s.ship.masterModeSpooled = spooled;
        s.ship.shields = [shields, shields, shields, shields];
      }, now), defaultSettings(), now);
    at('NAVIGATION', 100, 0);
    expect(shieldKeys(at('SCM', 0, 2000))).toEqual([]);
    expect(shieldKeys(at('SCM', 0, 4000))).toEqual([]);
    expect(shieldKeys(at('SCM', 0, 11900))).toEqual([]);
    // TASK-010R2: no timeout — steady 0% stays silent indefinitely.
    expect(shieldKeys(at('SCM', 0, 12100))).toEqual([]);
    expect(shieldKeys(at('SCM', 0, 60000))).toEqual([]);
    // Recharge to 50% silent; >5% drop unmutes, next critical warns.
    expect(shieldKeys(at('SCM', 50, 61000))).toEqual([]);
    expect(shieldKeys(at('SCM', 44, 62000))).toEqual([]);
    expect(shieldKeys(at('SCM', 5, 63000))).toContain('shield_face_down'); // TASK-010O directional
  });

  it('masterModeSpooled false（模式切換 spool 中）-> 零護盾警報', () => {
    const engine = new AlertEngine();
    const at = (shields: number, now: number) => engine.evaluate(
      shipSnap((s) => {
        s.ship.masterMode = 'SCM';
        s.ship.masterModeSpooled = false;
        s.ship.shields = [shields, shields, shields, shields];
      }, now), defaultSettings(), now,
    );
    at(100, 0);
    expect(shieldKeys(at(0, 1000))).toEqual([]);
    expect(shieldKeys(at(0, 5000))).toEqual([]);
  });

  it('電力關閉（pwr off / 全子系統 off / power 子系統 off）-> 零護盾警報', () => {
    const variants: ((s: TelemetrySnapshot) => void)[] = [
      (s) => { s.ship.annunciators.pwr = 'off'; },
      (s) => {
        s.ship.subsystems = [
          { name: 'shields', on: false }, { name: 'thrusters', on: false },
        ];
      },
      (s) => {
        s.ship.subsystems = [
          { name: 'power', on: false }, { name: 'shields', on: true },
        ];
      },
    ];
    for (const mutate of variants) {
      const engine = new AlertEngine();
      const at = (shields: number, now: number) => engine.evaluate(
        shipSnap((s) => {
          s.ship.masterMode = 'SCM';
          s.ship.shields = [shields, shields, shields, shields];
          mutate(s);
        }, now), defaultSettings(), now,
      );
      at(100, 0);
      expect(shieldKeys(at(0, 1000))).toEqual([]);
      expect(shieldKeys(at(0, 4000))).toEqual([]);
    }
  });
});

describe('TASK-010E AlertEngine VTOL / QT', () => {
  it('vtol null -> true 與 true -> null -> false 皆不觸發', () => {
    const engine = new AlertEngine();
    const at = (vtol: boolean | null, now: number) => engine.evaluate(
      shipSnap((s) => { s.ship.vtol = vtol; }, now), defaultSettings(), now,
    ).map((a) => a.key);
    expect(at(null, 0)).not.toContain('vtol_engaged');
    expect(at(true, 1000)).not.toContain('vtol_engaged');
    expect(at(null, 2000)).not.toContain('vtol_disengaged');
    expect(at(false, 3000)).not.toContain('vtol_disengaged');
    // 真實 true -> false 邊緣仍觸發。
    at(true, 4000);
    expect(at(false, 5000)).toContain('vtol_disengaged');
  });

  it('qt_t_minus 30/10/5/4/3/2/1 精確台詞與 clips，離開 traveling 重置', () => {
    const engine = new AlertEngine();
    const at = (state: string, eta: number | null, now: number) => engine.evaluate(
      shipSnap((s) => {
        s.ship.masterMode = 'NAVIGATION';
        s.ship.quantumTravel = simQuantumTravel(state as never, {
          etaSeconds: eta, destinationName: 'Daymar',
        });
      }, now), defaultSettings(), now,
    ).filter((a) => a.key === 'qt_t_minus');
    expect(at('traveling', 45, 0)).toEqual([]);
    const seen: [string | undefined, string[] | undefined][] = [];
    let now = 1000;
    for (const eta of [29, 9, 5, 4, 3, 2, 1]) {
      const out = at('traveling', eta, now);
      expect(out, `eta ${eta}`).toHaveLength(1);
      seen.push([out[0].speechEnOverride, out[0].voiceClips]);
      now += 1000;
    }
    expect(seen).toEqual([
      ['Quantum arrival 30 seconds.', ['quantum', 'arrival', 'num_30', 'seconds']],
      ['10 seconds.', ['num_10', 'seconds']],
      ['5', ['num_5']],
      ['4', ['num_4']],
      ['3', ['num_3']],
      ['2', ['num_2']],
      ['1', ['num_1']],
    ]);
    // 同門檻不重播；離開 traveling 後下一航段重置。
    expect(at('traveling', 1, now)).toEqual([]);
    at('cooldown', null, now + 1000);
    // TASK-010H: ETA 29s announced on jump start skips the 30s threshold.
    expect(at('traveling', 29, now + 2000)).toEqual([]);
    expect(at('traveling', 9, now + 3000)[0]?.speechEnOverride)
      .toBe('10 seconds.');
  });

  it('qt_spool_ready spool+calibration 雙 >=99.5 邊緣播一次，離開就緒重置；cue 預設開', () => {
    expect(VOICE_CUES.some((c) => c.key === 'qt_spool_ready')).toBe(true);
    expect(DEFAULT_OFF_CUES.has('qt_spool_ready')).toBe(false);
    expect(GAME_DUPLICATED_CUES.has('qt_spool_ready')).toBe(false);
    expect(defaultSettings().cueEnabled.qt_spool_ready).toBe(true);
    expect(defaultSettings().cueDefaultsVersion).toBe(4);
    expect(mergeSettings({ cueEnabled: {}, cueDefaultsVersion: 3 })
      .cueEnabled.qt_spool_ready).toBe(true);

    const engine = new AlertEngine();
    const at = (spoolPercent: number, calibrationPercent: number, now: number) =>
      engine.evaluate(
        shipSnap((s) => {
          s.ship.quantumTravel = simQuantumTravel('idle', {
            spoolPercent, calibrationPercent,
          });
        }, now), defaultSettings(), now,
      ).filter((a) => a.key === 'qt_spool_ready');
    expect(at(50, 50, 0)).toEqual([]);
    // spool 滿但校準未滿 -> 未就緒（TASK-010G）。
    expect(at(100, 50, 1000)).toEqual([]);
    const fired = at(100, 100, 2000);
    expect(fired).toHaveLength(1);
    expect(fired[0].voiceClips).toEqual(['ready']);
    expect(fired[0].speechEnOverride).toBe('Ready.');
    expect(at(100, 100, 3000)).toEqual([]);
    expect(at(100, 50, 4000)).toEqual([]);
    expect(at(100, 100, 5000)).toHaveLength(1);
  });

  it('qt_spool_ready 首次觀測已雙就緒不播；quantumReady/spooled 不代替校準', () => {
    const engine = new AlertEngine();
    const at = (spoolPercent: number, calibrationPercent: number, now: number) =>
      engine.evaluate(shipSnap((s) => {
        s.ship.quantumReady = true;
        s.ship.masterModeSpooled = true;
        s.ship.quantumTravel = simQuantumTravel('idle', {
          spoolPercent, calibrationPercent,
        });
      }, now), defaultSettings(), now).filter((a) => a.key === 'qt_spool_ready');
    expect(at(100, 100, 0)).toEqual([]);
    expect(at(50, 100, 1000)).toEqual([]);
    expect(at(100, 100, 2000)).toHaveLength(1);
  });
});
