import { EventEmitter } from 'node:events';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActionGate } from '../src/main/actionGate';
import { GrpcTelemetryClient } from '../src/main/telemetry/grpcClient';
import {
  formatDebugLog, setActivePassphraseForRedaction,
} from '../src/main/debugLog';
import {
  CONTROLS_TAB_SLOTS, SHIP_MFD_CONTROL_SLOTS, filterSafeActions,
  getExtraDiscoveredActions, isDeniedAction, resolveControlSlots,
} from '../src/shared/actionsCatalog';
import {
  ActionsState, AppState, EMPTY_ACTIONS_STATE, TriggerActionResult,
  TriggerableActionInfo, defaultSettings, emptySnapshot, mergeSettings,
  normalizeTriggerActionStatus,
} from '../src/shared/types';
import { ShipMfdView } from '../src/renderer/mfd/ShipMfdView';
import { ControlsView } from '../src/renderer/mfd/ControlsView';
import { SettingsView } from '../src/renderer/mfd/SettingsView';

// TASK-010D：TriggerGameAction opt-in 控制、denylist、ActionGate、discovery、UI。

const act = (
  actionName: string, category = 'vehicle', holdable = false,
): TriggerableActionInfo => ({ actionName, category, holdable });

afterEach(() => {
  vi.useRealTimers();
  setActivePassphraseForRedaction('');
});

describe('isDeniedAction（TASK-010E：僅無效名稱拒絕）', () => {
  it('僅空/空白名稱拒絕，危險/射擊/移動類不再永久拒絕', () => {
    expect(isDeniedAction('')).toBe(true);
    expect(isDeniedAction('   ')).toBe(true);
    for (const name of [
      'v_eject', 'v_emergency_exit', 'v_self_destruct',
      'v_jettison_volatile_cargo', 'v_flightready', 'v_invoke_ping',
      'v_attack1', 'v_pitch_up', 'v_weapon_fire', 'v_target_lock',
      'v_toggle_landing_system', 'v_weapon_gimbal_mode', 'v_lights_toggle',
    ]) {
      expect(isDeniedAction(name), name).toBe(false);
    }
  });

  it('filterSafeActions 僅剝除重複/空名，保留全部已發現動作', () => {
    const out = filterSafeActions([
      act('v_eject'), act('v_invoke_ping'), act('v_vtol_toggle'),
      act('v_vtol_toggle'), act('v_attack1'), act('v_lights_toggle'), act(''),
    ]);
    expect(out.map((a) => a.actionName)).toEqual([
      'v_eject', 'v_invoke_ping', 'v_vtol_toggle', 'v_attack1', 'v_lights_toggle',
    ]);
  });
});

describe('actionsEnabled 設定（TASK-010E 預設開）', () => {
  it('預設 true，明確 false 被尊重，非 boolean 用預設', () => {
    expect(defaultSettings().actionsEnabled).toBe(true);
    expect(mergeSettings(null).actionsEnabled).toBe(true);
    expect(mergeSettings({}).actionsEnabled).toBe(true);
    expect(mergeSettings({ actionsEnabled: false }).actionsEnabled).toBe(false);
    expect(mergeSettings({ actionsEnabled: true }).actionsEnabled).toBe(true);
    expect(mergeSettings({ actionsEnabled: 'yes' as never }).actionsEnabled).toBe(true);
  });

  it('遺留送鍵鍵仍被剝除', () => {
    const legacy = {
      [`keySend${'Enabled'}`]: true,
      [`keySend${'Mode'}`]: 'focus-sendinput',
    };
    const s = mergeSettings(legacy as never);
    expect(s.actionsEnabled).toBe(true);
    expect(JSON.stringify(s)).not.toContain('keySend');
  });
});

describe('normalizeTriggerActionStatus', () => {
  it('proto 全名/numeric 正規化', () => {
    expect(normalizeTriggerActionStatus('TRIGGER_GAME_ACTION_STATUS_RATE_LIMITED')).toBe('RATE_LIMITED');
    expect(normalizeTriggerActionStatus('TRIGGER_GAME_ACTION_STATUS_FILTERED')).toBe('FILTERED');
    expect(normalizeTriggerActionStatus('TRIGGER_GAME_ACTION_STATUS_MAP_INACTIVE')).toBe('MAP_INACTIVE');
    expect(normalizeTriggerActionStatus('TRIGGER_GAME_ACTION_STATUS_OK')).toBe('OK');
    expect(normalizeTriggerActionStatus('TRIGGER_GAME_ACTION_STATUS_HOLD_NOT_ALLOWED')).toBe('HOLD_NOT_ALLOWED');
    expect(normalizeTriggerActionStatus('TRIGGER_GAME_ACTION_STATUS_UNKNOWN_ACTION')).toBe('UNKNOWN_ACTION');
    expect(normalizeTriggerActionStatus(1)).toBe('OK');
    expect(normalizeTriggerActionStatus(4)).toBe('RATE_LIMITED');
    expect(normalizeTriggerActionStatus('nonsense')).toBe('FAILED');
    expect(normalizeTriggerActionStatus(undefined)).toBe('FAILED');
  });
});

describe('slot 解析（runtime discovery only）', () => {
  it('candidate 順序優先，未發現不編造', () => {
    const discovered = [act('v_master_mode_cycle'), act('v_master_mode_cycle_long', 'vehicle', true)];
    const resolved = resolveControlSlots(SHIP_MFD_CONTROL_SLOTS, discovered);
    const master = resolved.find((r) => r.slot.id === 'masterMode');
    expect(master?.action?.actionName).toBe('v_master_mode_cycle_long');
    const gear = resolved.find((r) => r.slot.id === 'gear');
    expect(gear?.action).toBeNull();
  });

  it('pattern fallback 只比對已發現清單，同一動作不重複分配', () => {
    const discovered = [act('v_weapon_gimbal_lock_toggle')];
    const resolved = resolveControlSlots(CONTROLS_TAB_SLOTS, discovered);
    const lock = resolved.find((r) => r.slot.id === 'gimbalLock');
    const mode = resolved.find((r) => r.slot.id === 'gimbalMode');
    expect(lock?.action?.actionName).toBe('v_weapon_gimbal_lock_toggle');
    expect(mode?.action).toBeNull(); // 不重複使用同一動作
  });

  it('extra 排除已 slotted，危險動作保留（gate 按住確認把關）', () => {
    const discovered = [
      act('v_eject'), act('v_invoke_ping'), act('v_vtol_toggle'),
      act('v_ifcs_toggle_esp'), act('v_custom_safe_thing', 'misc'),
    ];
    const extra = getExtraDiscoveredActions(discovered);
    expect(extra.map((a) => a.actionName))
      .toEqual(['v_eject', 'v_invoke_ping', 'v_custom_safe_thing']);
  });
});

function makeGate(overrides: {
  enabled?: boolean;
  source?: 'grpc' | 'simulator' | 'none';
  actions?: TriggerableActionInfo[];
  gameMenuBlocked?: boolean;
  rpc?: (actionName: string, holdMs: number) => Promise<TriggerActionResult>;
  now?: () => number;
} = {}) {
  const rpcCalls: { actionName: string; holdMs: number }[] = [];
  const gate = new ActionGate({
    getActionsEnabled: () => overrides.enabled ?? true,
    getSource: () => overrides.source ?? 'grpc',
    getActionsState: (): ActionsState => ({
      ...EMPTY_ACTIONS_STATE,
      available: true,
      actions: overrides.actions ?? [act('v_vtol_toggle')],
    }),
    isGameMenuBlocked: () => overrides.gameMenuBlocked ?? false,
    triggerRpc: async (actionName, holdMs) => {
      rpcCalls.push({ actionName, holdMs });
      if (overrides.rpc) return overrides.rpc(actionName, holdMs);
      return { ok: true, status: 'OK', actionName, holdMs, message: 'OK' };
    },
    now: overrides.now,
  });
  return { gate, rpcCalls };
}

describe('ActionGate 安全閘門', () => {
  it('actionsEnabled false -> DISABLED，RPC 0 次', async () => {
    const { gate, rpcCalls } = makeGate({ enabled: false });
    const r = await gate.trigger({ actionName: 'v_vtol_toggle' });
    expect(r).toMatchObject({ ok: false, status: 'DISABLED' });
    expect(rpcCalls).toHaveLength(0);
  });

  it('Simulator -> SIMULATOR，RPC 0 次；未連線 -> DISCONNECTED', async () => {
    const sim = makeGate({ source: 'simulator' });
    expect(await sim.gate.trigger({ actionName: 'v_vtol_toggle' }))
      .toMatchObject({ ok: false, status: 'SIMULATOR' });
    expect(sim.rpcCalls).toHaveLength(0);
    const none = makeGate({ source: 'none' });
    expect(await none.gate.trigger({ actionName: 'v_vtol_toggle' }))
      .toMatchObject({ ok: false, status: 'DISCONNECTED' });
    expect(none.rpcCalls).toHaveLength(0);
  });

  it('未發現 -> BLOCKED，RPC 0 次；主選單/載入中 -> BLOCKED', async () => {
    const { gate, rpcCalls } = makeGate({ actions: [act('v_lights_toggle')] });
    expect(await gate.trigger({ actionName: 'v_vtol_toggle' }))
      .toMatchObject({ ok: false, status: 'BLOCKED' });
    expect(rpcCalls).toHaveLength(0);
    const menu = makeGate({ gameMenuBlocked: true });
    expect(await menu.gate.trigger({ actionName: 'v_vtol_toggle' }))
      .toMatchObject({ ok: false, status: 'BLOCKED' });
    expect(menu.rpcCalls).toHaveLength(0);
  });

  it('危險動作無按住確認 -> BLOCKED 零 RPC；ping 已開放可送出', async () => {
    const raw = [act('v_eject'), act('v_invoke_ping'), act('v_vtol_toggle')];
    expect(filterSafeActions(raw).map((a) => a.actionName))
      .toEqual(['v_eject', 'v_invoke_ping', 'v_vtol_toggle']);
    const { gate, rpcCalls } = makeGate({ actions: raw });
    expect(await gate.trigger({ actionName: 'v_eject' }))
      .toMatchObject({ ok: false, status: 'BLOCKED' });
    expect(rpcCalls).toHaveLength(0);
    expect(await gate.trigger({ actionName: 'v_invoke_ping' }))
      .toMatchObject({ ok: true, status: 'OK' });
    expect(rpcCalls).toHaveLength(1);
  });

  it('holdMs 25000 on holdable -> RPC 收到 10000', async () => {
    const { gate, rpcCalls } = makeGate({ actions: [act('v_vtol_toggle', 'vehicle', true)] });
    const r = await gate.trigger({ actionName: 'v_vtol_toggle', holdMs: 25000 });
    expect(r).toMatchObject({ ok: true, status: 'OK', holdMs: 10000 });
    expect(rpcCalls).toEqual([{ actionName: 'v_vtol_toggle', holdMs: 10000 }]);
  });

  it('holdMs 500 on non-holdable -> HOLD_NOT_ALLOWED，RPC 0 次', async () => {
    const { gate, rpcCalls } = makeGate({ actions: [act('v_vtol_toggle', 'vehicle', false)] });
    expect(await gate.trigger({ actionName: 'v_vtol_toggle', holdMs: 500 }))
      .toMatchObject({ ok: false, status: 'HOLD_NOT_ALLOWED' });
    expect(rpcCalls).toHaveLength(0);
  });

  it('第二呼叫在第一 RPC pending 時 -> IN_FLIGHT', async () => {
    let resolveRpc: ((r: TriggerActionResult) => void) | null = null;
    const { gate, rpcCalls } = makeGate({
      rpc: (actionName, holdMs) => new Promise<TriggerActionResult>((resolve) => {
        resolveRpc = resolve;
        void actionName; void holdMs;
      }),
    });
    const first = gate.trigger({ actionName: 'v_vtol_toggle' });
    const second = await gate.trigger({ actionName: 'v_vtol_toggle' });
    expect(second).toMatchObject({ ok: false, status: 'IN_FLIGHT' });
    resolveRpc!({ ok: true, status: 'OK', actionName: 'v_vtol_toggle', holdMs: 0, message: 'OK' });
    expect(await first).toMatchObject({ ok: true, status: 'OK' });
    expect(rpcCalls).toHaveLength(1);
  });

  it('300ms 冷卻：完成後立即再按 -> COOLDOWN，RPC 不增加', async () => {
    let now = 1000;
    const { gate, rpcCalls } = makeGate({ now: () => now });
    expect(await gate.trigger({ actionName: 'v_vtol_toggle' }))
      .toMatchObject({ ok: true, status: 'OK' });
    now = 1100;
    expect(await gate.trigger({ actionName: 'v_vtol_toggle' }))
      .toMatchObject({ ok: false, status: 'COOLDOWN' });
    expect(rpcCalls).toHaveLength(1);
    now = 1400;
    expect(await gate.trigger({ actionName: 'v_vtol_toggle' }))
      .toMatchObject({ ok: true, status: 'OK' });
    expect(rpcCalls).toHaveLength(2);
  });

  it('遊戲狀態原樣透傳（RATE_LIMITED / FILTERED / MAP_INACTIVE）', async () => {
    for (const status of ['RATE_LIMITED', 'FILTERED', 'MAP_INACTIVE'] as const) {
      const { gate } = makeGate({
        rpc: async (actionName, holdMs) => ({
          ok: false, status, actionName, holdMs, message: status,
        }),
      });
      expect(await gate.trigger({ actionName: 'v_vtol_toggle' }))
        .toMatchObject({ ok: false, status });
    }
  });
});

class FakeCall extends EventEmitter {
  cancel(): void { /* noop */ }
}

describe('GrpcTelemetryClient discovery / trigger', () => {
  it('連線首幀自動發現全部動作；trigger 帶 metadata；stop 清空', async () => {
    const calls: FakeCall[] = [];
    const states: ActionsState[] = [];
    const triggerRequests: unknown[] = [];
    const triggerMetadata: { get: (k: string) => string[] }[] = [];
    const client = new GrpcTelemetryClient(
      () => undefined,
      () => undefined,
      {
        createStream: () => {
          const call = new FakeCall();
          calls.push(call);
          return call;
        },
        listTriggerableActions: async () => ({
          actions: [
            { action_name: 'v_eject', category: 'vehicle', holdable: false },
            { action_name: 'v_invoke_ping', category: 'vehicle', holdable: true },
            { action_name: 'v_vtol_toggle', category: 'vehicle', holdable: false },
            { action_name: 'v_lights_toggle', category: 'vehicle', holdable: false },
          ],
        }),
        triggerGameAction: async (request, metadata) => {
          triggerRequests.push(request);
          triggerMetadata.push(metadata as never);
          return { status: 'TRIGGER_GAME_ACTION_STATUS_OK', message: 'done' };
        },
        onActionsUpdate: (s) => states.push(s),
      },
    );
    client.start('127.0.0.1', 2942, 'test-passphrase-value');
    calls[0].emit('data', {
      header: { sequence: 1 },
      game: { state: 'GAME_STATE_IN_GAME', menu_open: false },
    });
    await vi.waitFor(() => expect(states.length).toBeGreaterThan(0));
    const discovered = states[states.length - 1];
    expect(discovered.available).toBe(true);
    expect(discovered.actions.map((a) => a.actionName))
      .toEqual(['v_eject', 'v_invoke_ping', 'v_vtol_toggle', 'v_lights_toggle']);

    const r = await client.triggerGameAction('v_vtol_toggle', 0);
    expect(r).toMatchObject({ ok: true, status: 'OK' });
    expect(triggerRequests).toEqual([{ action_name: 'v_vtol_toggle' }]);
    expect(triggerMetadata[0].get('authorization')[0]).toMatch(/^Bearer /);
    expect(JSON.stringify(r)).not.toContain('test-passphrase-value');

    // 僅空名稱在 client 層直接拒絕，不送 RPC（危險確認在 ActionGate）。
    const denied = await client.triggerGameAction('', 0);
    expect(denied).toMatchObject({ ok: false, status: 'BLOCKED' });
    expect(triggerRequests).toHaveLength(1);

    client.stop();
    expect(states[states.length - 1]).toEqual(EMPTY_ACTIONS_STATE);
  });

  it('discovery 進行中斷線：結果丟棄，不復活已清空清單', async () => {
    const states: ActionsState[] = [];
    let resolveList: ((v: unknown) => void) | null = null;
    const client = new GrpcTelemetryClient(
      () => undefined,
      () => undefined,
      {
        createStream: () => new FakeCall(),
        listTriggerableActions: () => new Promise((resolve) => { resolveList = resolve; }),
        onActionsUpdate: (s) => states.push(s),
      },
    );
    client.start('127.0.0.1', 2942, 'test-passphrase-value');
    const pending = client.refreshActions();
    client.stop();
    resolveList!({ actions: [{ action_name: 'v_vtol_toggle', category: 'vehicle', holdable: false }] });
    expect(await pending).toEqual(EMPTY_ACTIONS_STATE);
    expect(states.every((s) => s.actions.length === 0)).toBe(true);
  });

  it('discovery 卡住時斷線重連：新世代重新發現，舊結果不覆寫不清旗標', async () => {
    const calls: FakeCall[] = [];
    const states: ActionsState[] = [];
    const resolvers: ((v: unknown) => void)[] = [];
    let listCalls = 0;
    const client = new GrpcTelemetryClient(
      () => undefined,
      () => undefined,
      {
        createStream: () => {
          const call = new FakeCall();
          calls.push(call);
          return call;
        },
        listTriggerableActions: () => {
          listCalls += 1;
          return new Promise((resolve) => { resolvers.push(resolve); });
        },
        onActionsUpdate: (s) => states.push(s),
      },
    );
    const frame = {
      header: { sequence: 1 },
      game: { state: 'GAME_STATE_IN_GAME', menu_open: false },
    };
    client.start('127.0.0.1', 2942, 'test-passphrase-value');
    calls[0].emit('data', frame); // 首幀自動發現，RPC 卡住不回
    expect(listCalls).toBe(1);

    // 斷線後重連：舊 in-flight 不得擋新世代的自動發現。
    client.stop();
    client.start('127.0.0.1', 2942, 'test-passphrase-value');
    calls[calls.length - 1].emit('data', frame);
    expect(listCalls).toBe(2);

    // 舊 discovery 遲到完成：結果丟棄、不覆寫狀態、不清新世代 in-flight
    //（併發 refresh 仍被擋，不發第三次 RPC）。
    resolvers[0]({
      actions: [{ action_name: 'v_vtol_toggle', category: 'vehicle', holdable: false }],
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(states.every((s) => !s.available && s.actions.length === 0)).toBe(true);
    await client.refreshActions();
    expect(listCalls).toBe(2);

    // 新世代 discovery 完成後正常推送。
    resolvers[1]({
      actions: [{ action_name: 'v_lights_toggle', category: 'vehicle', holdable: false }],
    });
    await vi.waitFor(() => expect(states[states.length - 1]?.available).toBe(true));
    expect(states[states.length - 1].actions.map((a) => a.actionName))
      .toEqual(['v_lights_toggle']);
    client.stop();
  });

  it('discovery 錯誤訊息遮蔽 passphrase', async () => {
    const client = new GrpcTelemetryClient(
      () => undefined,
      () => undefined,
      {
        createStream: () => new FakeCall(),
        listTriggerableActions: async () => {
          throw new Error('auth failed for test-passphrase-value');
        },
      },
    );
    client.start('127.0.0.1', 2942, 'test-passphrase-value');
    const r = await client.listTriggerableActions();
    expect(r.ok).toBe(false);
    expect(r.error).not.toContain('test-passphrase-value');
    client.stop();
  });
});

function makeState(overrides: Partial<AppState> = {}): AppState {
  const snapshot = emptySnapshot(0);
  snapshot.source = 'grpc';
  snapshot.connected = true;
  snapshot.inShip = true;
  return {
    settings: defaultSettings(),
    snapshot,
    actionsState: {
      available: true,
      actions: [act('v_toggle_landing_system'), act('v_vtol_toggle'), act('v_lights_toggle')],
      discoveredAt: 0, error: null, lastResult: null,
    },
    ...overrides,
  } as unknown as AppState;
}

const bbButtons = (html: string) =>
  [...html.matchAll(/<button[^>]*class="bb-btn[^>]*>/g)].map((m) => m[0]);
const stripButtons = (html: string) =>
  [...html.matchAll(/<button[^>]*class="control-strip-btn[^>]*>/g)].map((m) => m[0]);

describe('UI render（Ship MFD / 控制分頁 / 設定）', () => {
  it('ShipMfdView：actionsEnabled false 時 16 鍵 deck 全停用', () => {
    const state = makeState();
    state.settings = { ...state.settings, actionsEnabled: false };
    const html = renderToStaticMarkup(React.createElement(ShipMfdView, { state }));
    expect(bbButtons(html)).toHaveLength(16); // TASK-010J2A unified 4x4 deck
    expect(bbButtons(html).every((b) => b.includes('disabled'))).toBe(true);
    expect(stripButtons(html).length).toBeGreaterThan(0);
    expect(stripButtons(html).every((b) => b.includes('disabled'))).toBe(true);
    expect(html).toContain('燈光');
    expect(html).toContain('呼叫塔台');
    expect(html).toContain('TUR');
    expect(html).toContain('>1<');
    // feedback 條已移除（TASK-010G）：按鈕 LED/flash 表態。
    expect(html).not.toContain('action-feedback');
  });

  it('ShipMfdView：opt-in + grpc + 已發現時對應按鈕啟用，未發現停用', () => {
    const state = makeState();
    state.settings = { ...state.settings, actionsEnabled: true };
    state.snapshot = { ...state.snapshot, ship: { ...state.snapshot.ship, vtol: false } };
    const html = renderToStaticMarkup(React.createElement(ShipMfdView, { state }));
    const buttons = bbButtons(html);
    // Row 1: power 4 (undiscovered -> disabled); Row 2: XFORM(4), VTOL(5), GEAR(6), QT(7).
    expect(buttons[4]).toContain('disabled');
    expect(buttons[5]).not.toContain('disabled');
    expect(buttons[6]).not.toContain('disabled');
    expect(buttons[7]).toContain('disabled');
    expect(html).not.toContain('v_toggle_landing_system'); // friendly label only
  });

  it('ShipMfdView：Simulator / 主選單停用，遊戲內暫停選單不阻擋', () => {
    const sim = makeState();
    sim.settings = { ...sim.settings, actionsEnabled: true };
    sim.snapshot = { ...sim.snapshot, source: 'simulator' };
    const simHtml = renderToStaticMarkup(React.createElement(ShipMfdView, { state: sim }));
    expect(bbButtons(simHtml).every((b) => b.includes('disabled'))).toBe(true);
    const menu = makeState();
    menu.settings = { ...menu.settings, actionsEnabled: true };
    menu.snapshot = {
      ...menu.snapshot, menuOpen: true, ship: { ...menu.snapshot.ship, vtol: false },
    };
    const menuHtml = renderToStaticMarkup(React.createElement(ShipMfdView, { state: menu }));
    // VTOL(5) / GEAR(6) 已發現，暫停選單開啟仍啟用。
    expect(bbButtons(menuHtml)[5]).not.toContain('disabled');
    expect(bbButtons(menuHtml)[6]).not.toContain('disabled');
    const frontEnd = makeState();
    frontEnd.settings = { ...frontEnd.settings, actionsEnabled: true };
    frontEnd.snapshot = { ...frontEnd.snapshot, gameState: 'FRONT_END' };
    const frontEndHtml = renderToStaticMarkup(
      React.createElement(ShipMfdView, { state: frontEnd }));
    expect(bbButtons(frontEndHtml).every((b) => b.includes('disabled'))).toBe(true);
  });

  it('ControlsView：Weapon Settings + ESP/Proximity Assist，extra 含全部已發現動作', () => {
    const state = makeState({
      actionsState: {
        available: true,
        actions: [
          act('v_weapon_pip_toggle', 'weapons'), act('v_ifcs_toggle_esp', 'ifcs'),
          act('v_ifcs_toggle_proximity_assist', 'ifcs'),
          act('v_eject'), act('v_invoke_ping'), act('v_attack1'),
          act('v_custom_safe_thing', 'misc'),
        ],
        discoveredAt: 0, error: null, lastResult: null,
      },
    });
    state.settings = { ...state.settings, actionsEnabled: true };
    const html = renderToStaticMarkup(React.createElement(ControlsView, { state }));
    expect(html).toContain('WEAPON SETTINGS');
    expect(html).toContain('Lag/Lead PIP');
    expect(html).toContain('ESP');
    expect(html).toContain('Proximity Assist');
    expect(html).toContain('已發現 7 個動作');
    expect(html).toContain('重新掃描');
    expect(html).toContain('Custom Safe Thing');
    expect(html).toContain('Eject');
    expect(html).toContain('HOLD 2s'); // dangerous hold-confirm
    expect(html).not.toContain('v_invoke_ping'); // no Radar Ping button
    expect(html).not.toContain('Invoke Ping');
    expect(html).toContain('Attack1');
    expect(html).not.toContain('v_custom_safe_thing');
    expect(html).not.toContain('v_eject');
  });

  it('SettingsView 為 7 .panel；連線全摺疊、未連線 CONNECTION 展開（TASK-021B）', () => {
    const state = makeState({
      updater: {
        state: 'up-to-date', currentVersion: '0.0.0', latestVersion: null,
        notes: '', dependenciesChanged: false, message: '',
        lastCheckedAt: null, backupVersion: null,
      },
      connection: {
        grpcState: 'disabled', grpcMessage: '', gameLogState: 'disabled',
        gameLogPath: '', gameLogMessage: '', customAudioDir: '', userDataDir: '',
      },
      localization: { state: 'not-found', lang: null, mappedContracts: 0, message: '' },
      shipData: {
        patch: null, fetchedAt: '', sources: [], shipCount: 0, withDecelCount: 0,
        shipNames: [], latestPatch: null, updateState: 'idle', message: '',
      },
    } as Partial<AppState>);
    const html = renderToStaticMarkup(
      React.createElement(SettingsView, { state, update: () => undefined }));
    expect(html.match(/class="panel"/g)).toHaveLength(7);
    // Fixture snapshot is connected: all 7 collapsed.
    expect(html.match(/panel-toggle" aria-expanded="false"/g)).toHaveLength(7);
    expect(html).not.toContain('panel-toggle" aria-expanded="true"');
    state.snapshot = { ...state.snapshot, connected: false, source: 'none' };
    const disconnected = renderToStaticMarkup(
      React.createElement(SettingsView, { state, update: () => undefined }));
    expect(disconnected.match(/panel-toggle" aria-expanded="true"/g)).toHaveLength(1);
    expect(disconnected.match(/panel-toggle" aria-expanded="false"/g)).toHaveLength(6);
  });
});

describe('debugLog actions 摘要', () => {
  it('只含 actionsEnabled / discoveredActionsCount，passphrase 遮蔽', () => {
    setActivePassphraseForRedaction('test-passphrase-value');
    const log = formatDebugLog({
      version: '0.0.0', generatedAt: '2026-12-21T00:00:00Z', platform: 'test',
      windowBounds: null, contentBounds: null, website: 'n/a',
      consoleMessages: [], bridge: { token: '<redacted>' },
      grpc: { state: 'connected', message: 'Bearer test-passphrase-value' },
      actions: { actionsEnabled: true, discoveredActionsCount: 42 },
      devServerUrl: null, port5173Note: 'n/a',
    });
    expect(log).toContain('"actionsEnabled": true');
    expect(log).toContain('"discoveredActionsCount": 42');
    expect(log).not.toContain('test-passphrase-value');
  });
});
