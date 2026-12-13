// 座艙一按一鍵（opt-in）：actionmaps.xml 鍵盤綁定解析與白名單映射。
// 純函式、無 I/O；只接受鍵盤 rebind，mouse/joystick/gamepad 不轉換、不編造。

export type KeySendMode = 'postmessage' | 'focus-sendinput';
export type CockpitButtonId = 'gear' | 'vtol' | 'masterMode' | 'qt';
export const COCKPIT_BUTTON_IDS: readonly CockpitButtonId[] = ['gear', 'vtol', 'masterMode', 'qt'];

export type KeyBindingSource = 'actionmaps' | 'default' | 'unbound' | 'unsupported' | 'not-bound';

export interface CockpitKeyBinding {
  button: CockpitButtonId;
  /** 實際採用的 SC action 名（master fallback 時為 v_master_mode_cycle）。 */
  action: string;
  available: boolean;
  /** 顯示用綁定 label，例 N、LCtrl+N、B HOLD、NOT BOUND。 */
  label: string;
  source: KeyBindingSource;
  holdMs: number;
  /** Windows VK：modifiers 依序按下、主鍵最後；不可用時 vk=null。 */
  modifiers: number[];
  vk: number | null;
  reason: string | null;
}

export interface KeyBindingsState {
  state: 'loaded' | 'not-found' | 'error';
  /** 實際讀到的 actionmaps.xml 路徑；找不到為 null。 */
  path: string | null;
  message: string;
  checkedAt: number | null;
  buttons: Record<CockpitButtonId, CockpitKeyBinding>;
}

export interface KeySendResult {
  ok: boolean;
  message: string;
  mode: KeySendMode;
  button: CockpitButtonId | 'unknown';
  at: number;
}

export function isCockpitButtonId(v: unknown): v is CockpitButtonId {
  return typeof v === 'string' && (COCKPIT_BUTTON_IDS as readonly string[]).includes(v);
}

// ---------- SC 鍵名 → Windows VK 白名單 ----------

const VK_MAP: Record<string, number> = {
  space: 0x20, tab: 0x09, enter: 0x0d, return: 0x0d, esc: 0x1b, escape: 0x1b,
  backspace: 0x08, delete: 0x2e, del: 0x2e, insert: 0x2d, ins: 0x2d,
  home: 0x24, end: 0x23, pageup: 0x21, pgup: 0x21, pagedown: 0x22, pgdn: 0x22,
  left: 0x25, up: 0x26, right: 0x27, down: 0x28,
  capslock: 0x14, numlock: 0x90, scrolllock: 0x91, pause: 0x13, printscreen: 0x2c,
  minus: 0xbd, hyphen: 0xbd, '-': 0xbd,
  equals: 0xbb, equal: 0xbb, plus: 0xbb, '=': 0xbb,
  lbracket: 0xdb, openbracket: 0xdb, '[': 0xdb,
  rbracket: 0xdd, closebracket: 0xdd, ']': 0xdd,
  semicolon: 0xba, ';': 0xba,
  apostrophe: 0xde, quote: 0xde, "'": 0xde,
  grave: 0xc0, tilde: 0xc0, backquote: 0xc0, '`': 0xc0,
  backslash: 0xdc, '\\': 0xdc,
  comma: 0xbc, ',': 0xbc,
  period: 0xbe, '.': 0xbe,
  slash: 0xbf, '/': 0xbf,
  numpadmultiply: 0x6a, kp_multiply: 0x6a, numpadadd: 0x6b, kp_add: 0x6b,
  numpadsubtract: 0x6d, kp_subtract: 0x6d, numpaddecimal: 0x6e, kp_decimal: 0x6e,
  numpaddivide: 0x6f, kp_divide: 0x6f, numpadenter: 0x0d, kp_enter: 0x0d,
};

export function scKeyToVk(rawKey: string): number | null {
  const key = String(rawKey ?? '').trim().toLowerCase();
  if (!key) return null;
  if (/^[a-z]$/.test(key)) return key.toUpperCase().charCodeAt(0);
  if (/^[0-9]$/.test(key)) return key.charCodeAt(0);
  const f = /^f([1-9]|1[0-9]|2[0-4])$/.exec(key);
  if (f) return 0x70 + Number(f[1]) - 1;
  const np = /^(?:numpad|kp_)([0-9])$/.exec(key);
  if (np) return 0x60 + Number(np[1]);
  return VK_MAP[key] ?? null;
}

const MODIFIER_VK: Record<string, number> = {
  lctrl: 0xa2, rctrl: 0xa3, ctrl: 0x11, control: 0x11,
  lalt: 0xa4, ralt: 0xa5, alt: 0x12,
  lshift: 0xa0, rshift: 0xa1, shift: 0x10,
};
const MODIFIER_LABEL: Record<string, string> = {
  lctrl: 'LCtrl', rctrl: 'RCtrl', ctrl: 'Ctrl', control: 'Ctrl',
  lalt: 'LAlt', ralt: 'RAlt', alt: 'Alt',
  lshift: 'LShift', rshift: 'RShift', shift: 'Shift',
};

export interface ParsedKeyboardInput {
  modifiers: number[];
  vk: number;
  label: string;
}

/** 解析 kb1_ 內容（不含前綴），例 lctrl+n、lshift+lalt+f5。未知鍵/修飾鍵回 null。 */
export function parseKeyboardInput(content: string): ParsedKeyboardInput | null {
  const tokens = String(content ?? '').trim().toLowerCase().split('+').map((t) => t.trim()).filter(Boolean);
  if (!tokens.length) return null;
  const main = tokens[tokens.length - 1];
  const modTokens = tokens.slice(0, -1);
  const modifiers: number[] = [];
  const labels: string[] = [];
  for (const t of modTokens) {
    const vk = MODIFIER_VK[t];
    if (vk === undefined) return null;
    if (!modifiers.includes(vk)) { modifiers.push(vk); labels.push(MODIFIER_LABEL[t]); }
  }
  // 主鍵本身若是修飾鍵名，視為單鍵（例 kb1_lctrl）。
  const vk = MODIFIER_VK[main] ?? scKeyToVk(main);
  if (vk === null || vk === undefined) return null;
  const mainLabel = MODIFIER_LABEL[main] ?? main.toUpperCase();
  return { modifiers, vk, label: [...labels, mainLabel].join('+') };
}

// ---------- actionmaps.xml 解析 ----------

type ActionLookup =
  | { kind: 'absent' }
  | { kind: 'keyboard'; parsed: ParsedKeyboardInput; raw: string }
  | { kind: 'unbound' }
  | { kind: 'unsupported'; raw: string }
  | { kind: 'non-keyboard'; inputs: string[] };

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function attrValue(tagAttrs: string, name: string): string | null {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = re.exec(tagAttrs);
  if (!m) return null;
  return decodeXmlEntities(m[1] ?? m[2] ?? '');
}

/** 收集某 action 的全部 rebind input 值；action 不存在回 null。 */
export function extractActionInputs(xml: string, actionName: string): string[] | null {
  const text = String(xml ?? '');
  const actionRe = /<action\b([^>]*?)(?:\/>|>([\s\S]*?)<\/action\s*>)/gi;
  let m: RegExpExecArray | null;
  while ((m = actionRe.exec(text)) !== null) {
    const name = attrValue(m[1], 'name');
    if (!name || name.toLowerCase() !== actionName.toLowerCase()) continue;
    const inner = m[2] ?? '';
    const inputs: string[] = [];
    const rebindRe = /<rebind\b([^>]*?)\/?>/gi;
    let r: RegExpExecArray | null;
    while ((r = rebindRe.exec(inner)) !== null) {
      const input = attrValue(r[1], 'input');
      if (input !== null) inputs.push(input);
    }
    return inputs;
  }
  return null;
}

function lookupAction(xml: string | null, actionName: string): ActionLookup {
  if (xml === null) return { kind: 'absent' };
  const inputs = extractActionInputs(xml, actionName);
  if (inputs === null || inputs.length === 0) return { kind: 'absent' };
  let sawExplicitUnbound = false;
  let unsupported: string | null = null;
  for (const rawInput of inputs) {
    const input = rawInput.trim();
    if (input === '') { sawExplicitUnbound = true; continue; }
    const kb = /^kb\d*_(.*)$/i.exec(input);
    if (!kb) continue; // mouse/js/gamepad：不轉換
    const content = kb[1].trim();
    if (content === '') { sawExplicitUnbound = true; continue; }
    const parsed = parseKeyboardInput(content);
    if (parsed) return { kind: 'keyboard', parsed, raw: input };
    unsupported = input;
  }
  if (unsupported) return { kind: 'unsupported', raw: unsupported };
  if (sawExplicitUnbound) return { kind: 'unbound' };
  return { kind: 'non-keyboard', inputs };
}

// ---------- 四按鈕映射 ----------

const TAP_MS = 60;

interface ButtonSpec {
  button: CockpitButtonId;
  action: string;
  holdMs: number;
  /** 已知鍵盤預設（kb 內容）；null = 無鍵盤預設（如 QT 預設 mouse1）。 */
  defaultKb: string | null;
}

const BUTTON_SPECS: ButtonSpec[] = [
  { button: 'gear', action: 'v_toggle_landing_system', holdMs: TAP_MS, defaultKb: 'n' },
  { button: 'vtol', action: 'v_vtol_toggle', holdMs: TAP_MS, defaultKb: 'k' },
  { button: 'masterMode', action: 'v_master_mode_cycle_long', holdMs: 400, defaultKb: 'b' },
  { button: 'qt', action: 'v_toggle_qdrive_engagement', holdMs: 500, defaultKb: null },
];

function bindingFromParsed(
  spec: ButtonSpec, action: string, parsed: ParsedKeyboardInput,
  source: KeyBindingSource, holdMs: number,
): CockpitKeyBinding {
  return {
    button: spec.button, action, available: true,
    label: holdMs >= 300 ? `${parsed.label} HOLD` : parsed.label,
    source, holdMs, modifiers: parsed.modifiers, vk: parsed.vk, reason: null,
  };
}

function unavailable(
  spec: ButtonSpec, action: string, source: KeyBindingSource, label: string, reason: string,
): CockpitKeyBinding {
  return {
    button: spec.button, action, available: false, label, source,
    holdMs: spec.holdMs, modifiers: [], vk: null, reason,
  };
}

function resolveButton(xml: string | null, spec: ButtonSpec): CockpitKeyBinding {
  const look = lookupAction(xml, spec.action);
  if (look.kind === 'keyboard') {
    return bindingFromParsed(spec, spec.action, look.parsed, 'actionmaps', spec.holdMs);
  }
  if (look.kind === 'unbound') {
    return unavailable(spec, spec.action, 'unbound', 'UNBOUND',
      'actionmaps.xml 明確將此動作鍵盤綁定設為空，不 fallback 預設鍵');
  }
  if (look.kind === 'unsupported') {
    return unavailable(spec, spec.action, 'unsupported', 'UNSUPPORTED',
      `不支援的鍵盤綁定 ${look.raw}（不在 VK 白名單內），已禁用`);
  }
  // absent / non-keyboard：master 嘗試 fallback action（tap）。
  if (spec.button === 'masterMode') {
    const fb = lookupAction(xml, 'v_master_mode_cycle');
    if (fb.kind === 'keyboard') {
      return bindingFromParsed(spec, 'v_master_mode_cycle', fb.parsed, 'actionmaps', TAP_MS);
    }
    if (fb.kind === 'unbound') {
      return unavailable(spec, 'v_master_mode_cycle', 'unbound', 'UNBOUND',
        'actionmaps.xml 明確將 v_master_mode_cycle 鍵盤綁定設為空，不 fallback 預設鍵');
    }
    if (fb.kind === 'unsupported') {
      return unavailable(spec, 'v_master_mode_cycle', 'unsupported', 'UNSUPPORTED',
        `不支援的鍵盤綁定 ${fb.raw}（不在 VK 白名單內），已禁用`);
    }
  }
  if (spec.defaultKb) {
    const parsed = parseKeyboardInput(spec.defaultKb);
    if (parsed) return bindingFromParsed(spec, spec.action, parsed, 'default', spec.holdMs);
  }
  return unavailable(spec, spec.action, 'not-bound', 'NOT BOUND',
    '無鍵盤綁定（遊戲預設為滑鼠鍵）；請在遊戲內為此動作綁定鍵盤鍵');
}

/** 由 actionmaps.xml 內容（null = 檔案不存在）解析四按鈕綁定。 */
export function parseCockpitKeyBindings(xml: string | null): Record<CockpitButtonId, CockpitKeyBinding> {
  const out = {} as Record<CockpitButtonId, CockpitKeyBinding>;
  for (const spec of BUTTON_SPECS) out[spec.button] = resolveButton(xml, spec);
  return out;
}

export function defaultKeyBindingsState(message = 'actionmaps.xml 尚未讀取，使用已知預設鍵'): KeyBindingsState {
  return {
    state: 'not-found', path: null, message, checkedAt: null,
    buttons: parseCockpitKeyBindings(null),
  };
}
