import { describe, expect, it } from 'vitest';
import {
  parseCockpitKeyBindings, parseKeyboardInput, scKeyToVk,
} from '../src/shared/keyBindings';
import {
  KeySendGate, buildKeySendScript, validateCockpitPress, validateKeyChord,
} from '../src/main/keySender';

const xml = (inner: string) => `<ActionMaps><ActionMap name="spaceship_movement">${inner}</ActionMap></ActionMaps>`;
const action = (name: string, input: string) =>
  `<action name="${name}"><rebind input="${input}"/></action>`;

describe('actionmaps 鍵盤綁定解析', () => {
  it('無檔案/缺席 action 用已知預設，QT 無鍵盤預設禁用', () => {
    const b = parseCockpitKeyBindings(null);
    expect(b.gear).toMatchObject({ available: true, label: 'N', source: 'default', vk: 0x4e });
    expect(b.vtol).toMatchObject({ available: true, label: 'K', source: 'default', vk: 0x4b });
    expect(b.masterMode).toMatchObject({ available: true, label: 'B HOLD', source: 'default', holdMs: 400 });
    expect(b.qt).toMatchObject({ available: false, label: 'NOT BOUND', source: 'not-bound' });
  });

  it('讀 kb 綁定與 modifiers', () => {
    const b = parseCockpitKeyBindings(xml(
      action('v_toggle_landing_system', 'kb1_lctrl+n')
      + action('v_vtol_toggle', 'kb1_lshift+lalt+f5')
      + action('v_toggle_qdrive_engagement', 'kb1_b'),
    ));
    expect(b.gear).toMatchObject({ available: true, label: 'LCtrl+N', source: 'actionmaps', modifiers: [0xa2], vk: 0x4e });
    expect(b.vtol).toMatchObject({ label: 'LShift+LAlt+F5', modifiers: [0xa0, 0xa4], vk: 0x74 });
    expect(b.qt).toMatchObject({ available: true, label: 'B HOLD', holdMs: 500 });
  });

  it('kb 明確空值為 unbound，不 fallback 預設', () => {
    const b = parseCockpitKeyBindings(xml(
      action('v_toggle_landing_system', 'kb1_')
      + action('v_vtol_toggle', ''),
    ));
    expect(b.gear).toMatchObject({ available: false, label: 'UNBOUND', source: 'unbound' });
    expect(b.vtol).toMatchObject({ available: false, label: 'UNBOUND', source: 'unbound' });
  });

  it('只有 joystick/mouse rebind 時 gear/vtol/master 用預設，QT 禁用', () => {
    const b = parseCockpitKeyBindings(xml(
      action('v_toggle_landing_system', 'js1_button5')
      + action('v_vtol_toggle', 'mouse2')
      + action('v_master_mode_cycle_long', 'js2_button3')
      + action('v_toggle_qdrive_engagement', 'mouse1'),
    ));
    expect(b.gear).toMatchObject({ available: true, label: 'N', source: 'default' });
    expect(b.vtol).toMatchObject({ available: true, label: 'K', source: 'default' });
    expect(b.masterMode).toMatchObject({ available: true, label: 'B HOLD', source: 'default' });
    expect(b.qt).toMatchObject({ available: false, label: 'NOT BOUND' });
  });

  it('master long 無 kb 時 fallback v_master_mode_cycle tap', () => {
    const b = parseCockpitKeyBindings(xml(
      action('v_master_mode_cycle_long', 'js1_button9')
      + action('v_master_mode_cycle', 'kb1_m'),
    ));
    expect(b.masterMode).toMatchObject({
      available: true, action: 'v_master_mode_cycle', label: 'M', holdMs: 60, source: 'actionmaps',
    });
  });

  it('未知鍵禁用並顯示原因，不編造', () => {
    const b = parseCockpitKeyBindings(xml(action('v_toggle_landing_system', 'kb1_hyperkey')));
    expect(b.gear.available).toBe(false);
    expect(b.gear.source).toBe('unsupported');
    expect(b.gear.reason).toContain('kb1_hyperkey');
  });

  it('多 rebind 時取鍵盤者；屬性順序與單引號可解析', () => {
    const b = parseCockpitKeyBindings(xml(
      `<action name='v_toggle_landing_system'><rebind input='js1_button5'/><rebind input='kb1_g'/></action>`,
    ));
    expect(b.gear).toMatchObject({ available: true, label: 'G', source: 'actionmaps' });
  });
});

describe('SC 鍵名 → VK 白名單', () => {
  it('字母數字/F 鍵/常用鍵/標點/numpad', () => {
    expect(scKeyToVk('a')).toBe(0x41);
    expect(scKeyToVk('9')).toBe(0x39);
    expect(scKeyToVk('f1')).toBe(0x70);
    expect(scKeyToVk('f24')).toBe(0x87);
    expect(scKeyToVk('space')).toBe(0x20);
    expect(scKeyToVk('pageup')).toBe(0x21);
    expect(scKeyToVk('left')).toBe(0x25);
    expect(scKeyToVk('minus')).toBe(0xbd);
    expect(scKeyToVk('lbracket')).toBe(0xdb);
    expect(scKeyToVk('numpad0')).toBe(0x60);
    expect(scKeyToVk('kp_9')).toBe(0x69);
    expect(scKeyToVk('numpadmultiply')).toBe(0x6a);
  });
  it('未知鍵回 null', () => {
    expect(scKeyToVk('hyperkey')).toBeNull();
    expect(scKeyToVk('f25')).toBeNull();
    expect(scKeyToVk('')).toBeNull();
    expect(parseKeyboardInput('lctrl+hyperkey')).toBeNull();
    expect(parseKeyboardInput('hyper+n')).toBeNull();
  });
});

describe('cockpit:press gate', () => {
  const binding = parseCockpitKeyBindings(null).gear;
  const base = {
    button: 'gear', enabled: true, source: 'grpc', binding,
    busy: false, lastStartedAt: 0, now: 10000,
  };
  it('白名單外拒絕', () => {
    expect(validateCockpitPress({ ...base, button: 'fireWeapons' }).ok).toBe(false);
    expect(validateCockpitPress({ ...base, button: 42 }).ok).toBe(false);
  });
  it('未 opt-in 拒絕（唯讀）', () => {
    const r = validateCockpitPress({ ...base, enabled: false });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain('唯讀');
  });
  it('Simulator 阻擋', () => {
    const r = validateCockpitPress({ ...base, source: 'simulator' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain('Simulator');
  });
  it('綁定不可用拒絕', () => {
    const qt = parseCockpitKeyBindings(null).qt;
    expect(validateCockpitPress({ ...base, button: 'qt', binding: qt }).ok).toBe(false);
  });
  it('busy 與 500ms cooldown 拒絕且不排隊', () => {
    expect(validateCockpitPress({ ...base, busy: true }).ok).toBe(false);
    expect(validateCockpitPress({ ...base, lastStartedAt: 9800, now: 10000 }).ok).toBe(false);
    expect(validateCockpitPress({ ...base, lastStartedAt: 9500, now: 10000 }).ok).toBe(true);
  });
  it('KeySendGate 同時只送一鍵', () => {
    const gate = new KeySendGate();
    expect(gate.tryAcquire(1000)).toBe(true);
    expect(gate.tryAcquire(2000)).toBe(false);
    gate.release();
    expect(gate.tryAcquire(1200)).toBe(false); // cooldown 自開始起算
    expect(gate.tryAcquire(1500)).toBe(true);
  });
});

describe('PowerShell 送鍵腳本', () => {
  it('只含已驗證整數與模式分支', () => {
    const binding = parseCockpitKeyBindings(xml(action('v_toggle_landing_system', 'kb1_lctrl+n'))).gear;
    const chord = validateKeyChord(binding);
    expect(chord).toEqual({ modifiers: [0xa2], vk: 0x4e, holdMs: 60 });
    const script = buildKeySendScript('postmessage', chord!);
    expect(script).toContain('$modifiers = @(162)');
    expect(script).toContain('$vk = 78');
    expect(script).toContain('PostMessage');
    expect(script).not.toContain('v_toggle_landing_system');
    const focus = buildKeySendScript('focus-sendinput', chord!);
    expect(focus).toContain('SetForegroundWindow');
    expect(focus).toContain('keybd_event');
  });
  it('未驗證輸入拋錯，不產生腳本', () => {
    expect(() => buildKeySendScript('postmessage', { modifiers: [999], vk: 78, holdMs: 60 })).toThrow();
    expect(() => buildKeySendScript('postmessage', { modifiers: [], vk: 9999, holdMs: 60 })).toThrow();
    expect(validateKeyChord(parseCockpitKeyBindings(null).qt)).toBeNull();
  });
});
