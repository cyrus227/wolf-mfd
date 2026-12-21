import { describe, expect, it } from 'vitest';
import {
  SerialQueue, SpeechTextDeduper, WolfVoiceEngine, englishSpeechText, numberToEnglishWords,
  percentFragmentKeys, pickEnglishVoice, pickFallbackVoice, planAlertVoiceClips, planCompoundClips,
  resolveModularClips, shouldFallbackToSapi, valueFragmentKeys, valueSpeechText,
} from '../src/renderer/audio/wolfVoiceEngine';
import { AlertEvent, defaultSettings } from '../src/shared/types';
import { sanitizeSpeechText } from '../src/main/systemTts';

describe('numberToEnglishWords', () => {
  it.each([
    [0, 'zero'], [7, 'seven'], [16, 'sixteen'], [40, 'forty'],
    [76, 'seventy-six'], [100, 'one hundred'], [115, 'one hundred fifteen'],
    [-3, 'minus three'], [3.5, 'three point five'], [-0.5, 'minus zero point five'],
  ])('%s -> %s', (input, expected) => {
    expect(numberToEnglishWords(input)).toBe(expected);
  });
});

describe('englishSpeechText', () => {
  it('converts digits and percent to English words', () => {
    expect(englishSpeechText('Shields low. 76 percent.')).toBe('Shields low. seventy-six percent.');
    expect(englishSpeechText('Oxygen 12%')).toBe('Oxygen twelve percent');
    expect(englishSpeechText('Pull up. Pull up.')).toBe('Pull up. Pull up.');
  });
});

describe('pickEnglishVoice', () => {
  const voices = [
    { name: 'Microsoft Yating', lang: 'zh-TW' },
    { name: 'Microsoft David', lang: 'en-US' },
    { name: 'Microsoft Zira', lang: 'en-US' },
    { name: 'Microsoft Sonia', lang: 'en-GB' },
  ];
  it('prefers en-US female over Chinese default', () => {
    expect(pickEnglishVoice(voices)?.name).toBe('Microsoft Zira');
  });
  it('honours user-selected English voice', () => {
    expect(pickEnglishVoice(voices, 'Microsoft Sonia')?.name).toBe('Microsoft Sonia');
  });
  it('returns null when no English voice exists', () => {
    expect(pickEnglishVoice([{ name: 'Microsoft Yating', lang: 'zh-TW' }])).toBeNull();
  });
});

describe('percentFragmentKeys', () => {
  it.each([
    [32, ['num_30', 'num_2', 'percent']],
    [76, ['num_70', 'num_6', 'percent']],
    [19, ['num_19', 'percent']],
    [20, ['num_20', 'percent']],
    [21, ['num_20', 'num_1', 'percent']],
    [99, ['num_90', 'num_9', 'percent']],
    [0, ['num_0', 'percent']],
    [100, ['num_100', 'percent']],
    [76.4, ['num_70', 'num_6', 'percent']],
    [76.5, ['num_70', 'num_7', 'percent']],
    [150, ['num_100', 'percent']],
    [-5, ['num_0', 'percent']],
  ])('%s -> %j', (input, expected) => {
    expect(percentFragmentKeys(input)).toEqual(expected);
  });
  it('null / non-finite does not play fragments', () => {
    expect(percentFragmentKeys(null)).toEqual([]);
    expect(percentFragmentKeys(Number.NaN)).toEqual([]);
    expect(percentFragmentKeys(Number.POSITIVE_INFINITY)).toEqual([]);
  });
});

describe('pickFallbackVoice', () => {
  it('prefers English voice when available', () => {
    expect(pickFallbackVoice([
      { name: 'Microsoft Yating', lang: 'zh-TW', default: true },
      { name: 'Microsoft Zira', lang: 'en-US' },
    ])?.name).toBe('Microsoft Zira');
  });
  it('falls back to default system voice when no English voice', () => {
    expect(pickFallbackVoice([
      { name: 'Microsoft Hanhan', lang: 'zh-TW' },
      { name: 'Microsoft Yating', lang: 'zh-TW', default: true },
    ])?.name).toBe('Microsoft Yating');
  });
  it('falls back to first voice, null when empty (SAPI path)', () => {
    expect(pickFallbackVoice([{ name: 'A', lang: 'ja-JP' }])?.name).toBe('A');
    expect(pickFallbackVoice([])).toBeNull();
  });
});

describe('sanitizeSpeechText', () => {
  it('keeps English words and basic punctuation', () => {
    expect(sanitizeSpeechText('Shields low. seventy-six percent.')).toBe('Shields low. seventy-six percent.');
  });
  it('strips shell metacharacters and non-English text', () => {
    expect(sanitizeSpeechText('Pull up"; Remove-Item C:\\; $(evil) 護盾')).toBe('Pull up Remove-Item C evil');
  });
  it('limits length to 200 chars', () => {
    expect(sanitizeSpeechText('a'.repeat(300)).length).toBe(200);
  });
});

describe('shouldFallbackToSapi（同一句只出聲一次）', () => {
  it('已開始後 error/逾時不 fallback 重唸', () => {
    expect(shouldFallbackToSapi('error-after-start')).toBe(false);
    expect(shouldFallbackToSapi('timeout-started')).toBe(false);
    expect(shouldFallbackToSapi('ended')).toBe(false);
    expect(shouldFallbackToSapi('interrupted')).toBe(false);
  });
  it('從未開始且明確失敗才 fallback', () => {
    expect(shouldFallbackToSapi('error-before-start')).toBe(true);
    expect(shouldFallbackToSapi('timeout-not-started')).toBe(true);
  });
  it('已被 CRITICAL 中斷（generation 過期）不補唸', () => {
    expect(shouldFallbackToSapi('error-before-start', false)).toBe(false);
    expect(shouldFallbackToSapi('timeout-not-started', false)).toBe(false);
  });
});

describe('SerialQueue（single-flight）', () => {
  it('任務依序執行、永不重疊', async () => {
    const queue = new SerialQueue();
    const events: string[] = [];
    const task = (name: string, ms: number) => async () => {
      events.push(`${name}:start`);
      await new Promise((r) => setTimeout(r, ms));
      events.push(`${name}:end`);
      return name;
    };
    const results = await Promise.all([
      queue.run(task('preview', 30)),
      queue.run(task('alert', 5)),
      queue.run(task('alert2', 1)),
    ]);
    expect(results).toEqual(['preview', 'alert', 'alert2']);
    expect(events).toEqual([
      'preview:start', 'preview:end',
      'alert:start', 'alert:end',
      'alert2:start', 'alert2:end',
    ]);
  });
  it('前一任務失敗不阻塞後續任務', async () => {
    const queue = new SerialQueue();
    await expect(queue.run(async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    await expect(queue.run(async () => 'ok')).resolves.toBe('ok');
  });
});

describe('SpeechTextDeduper', () => {
  it('相同台詞 2 秒內不重複播，逾時後可再播', () => {
    const d = new SpeechTextDeduper(2000);
    expect(d.shouldSpeak('Shields low.', 1000)).toBe(true);
    expect(d.shouldSpeak('Shields low.', 2000)).toBe(false);
    expect(d.shouldSpeak('Shields low.', 2999)).toBe(false);
    expect(d.shouldSpeak('Shields low.', 3000)).toBe(true);
  });
  it('不同台詞不誤殺', () => {
    const d = new SpeechTextDeduper(2000);
    expect(d.shouldSpeak('Shields low.', 1000)).toBe(true);
    expect(d.shouldSpeak('Hull critical.', 1100)).toBe(true);
    expect(d.shouldSpeak('Shields low. seventy-six percent.', 1200)).toBe(true);
  });
  it('bypass（pull_up/試聽）不去重', () => {
    const d = new SpeechTextDeduper(2000);
    expect(d.shouldSpeak('Pull up. Pull up.', 1000, true)).toBe(true);
    expect(d.shouldSpeak('Pull up. Pull up.', 1100, true)).toBe(true);
  });
});

describe('alert value units', () => {
  it('high_g speaks G value, never percent', () => {
    expect(valueSpeechText('high_g', 7)).toBe(' seven G.');
    expect(valueSpeechText('high_g', 7.5)).toBe(' seven point five G.');
    expect(valueFragmentKeys('high_g', 7)).toEqual(['num_7']);
  });
  it('percent cues keep percent, other values silent', () => {
    expect(valueSpeechText('fuel_low', 12)).toBe(' twelve percent.');
    expect(valueFragmentKeys('fuel_low', 12)).toEqual(['num_12', 'percent']);
    expect(valueSpeechText('pull_up', 120)).toBe('');
    expect(valueSpeechText('radiation_warning', 50)).toBe('');
    expect(valueFragmentKeys('terrain', 300)).toEqual([]);
  });
});

describe('planCompoundClips（登船組合片段）', () => {
  const clips = [
    'boarding_h2', 'num_70', 'num_6', 'percent',
    'boarding_qt', 'num_40', 'percent',
    'boarding_hull_damaged', 'num_82', 'percent',
  ];
  it('全部片段存在 → 原序播放', () => {
    expect(planCompoundClips(clips, new Set(clips))).toEqual(clips);
  });
  it('label 缺失 → 連同其數字片段略過，不唸孤立數字', () => {
    const available = new Set(clips.filter((c) => c !== 'boarding_qt'));
    expect(planCompoundClips(clips, available)).toEqual([
      'boarding_h2', 'num_70', 'num_6', 'percent',
      'boarding_hull_damaged', 'num_82', 'percent',
    ]);
  });
  it('數字片段缺失 → 只略過該片段，label 照播', () => {
    const available = new Set(clips.filter((c) => c !== 'num_6'));
    expect(planCompoundClips(clips, available)).toContain('boarding_h2');
    expect(planCompoundClips(clips, available)).not.toContain('num_6');
  });
  it('無任何 label → 空計畫（呼叫端走 TTS fallback）', () => {
    expect(planCompoundClips(clips, new Set(['num_70', 'percent']))).toEqual([]);
    expect(planCompoundClips([], new Set())).toEqual([]);
  });
});

describe('planAlertVoiceClips（TASK-010I2 模組化單句）', () => {
  it('standalone number plays when present', () => {
    expect(planAlertVoiceClips('qt_t_minus', ['num_5'], new Set(['num_5'])))
      .toEqual(['num_5']);
    expect(planAlertVoiceClips('qt_t_minus', ['num_5'], new Set())).toEqual([]);
  });
  it('number-first phrase is all-or-nothing', () => {
    expect(planAlertVoiceClips('qt_t_minus', ['num_10', 'seconds'], new Set(['num_10'])))
      .toEqual([]);
    expect(planAlertVoiceClips(
      'qt_t_minus', ['num_10', 'seconds'], new Set(['num_10', 'seconds']),
    )).toEqual(['num_10', 'seconds']);
  });
  it('mid-phrase number returns [] if any clip is missing', () => {
    const clips = ['contract_timeout', 'num_5', 'minutes'];
    expect(planAlertVoiceClips('contract_timeout_low', clips, new Set(clips))).toEqual(clips);
    expect(planAlertVoiceClips(
      'contract_timeout_low', clips, new Set(['contract_timeout', 'minutes']),
    )).toEqual([]);
    expect(planAlertVoiceClips('contract_timeout_low', [], new Set())).toEqual([]);
  });
  it('ship_boarding_status still delegates to segment-based planCompoundClips', () => {
    const clips = ['hydrogen', 'num_70', 'percent', 'hull', 'damaged', 'num_80', 'percent'];
    expect(planAlertVoiceClips(
      'ship_boarding_status', clips, new Set(['hydrogen', 'num_70', 'percent']),
    )).toEqual(['hydrogen', 'num_70', 'percent']);
  });
});

describe('resolveModularClips（TASK-007C）', () => {
  it('subject + state 組合', () => {
    expect(resolveModularClips({ key: 'shields_low', level: 'CAUTION' })).toEqual(['shields', 'low']);
    expect(resolveModularClips({ key: 'fuel_low', level: 'CAUTION' })).toEqual(['hydrogen', 'low']);
    expect(resolveModularClips({ key: 'intoxication_warning', level: 'CAUTION' }))
      .toEqual(['blood_drug_level', 'critical']);
    expect(resolveModularClips({ key: 'vtol_engaged', level: 'INFO' })).toEqual(['vtol', 'engaged']);
    expect(resolveModularClips({ key: 'braking_margin_low', level: 'CAUTION' }))
      .toEqual(['braking_margin', 'low']);
  });
  it('overheat/hypothermia 依 level 切換 warning/critical', () => {
    expect(resolveModularClips({ key: 'overheat_warning', level: 'CAUTION' }))
      .toEqual(['overheat', 'warning']);
    expect(resolveModularClips({ key: 'overheat_warning', level: 'CRITICAL' }))
      .toEqual(['overheat', 'critical']);
    expect(resolveModularClips({ key: 'hypothermia_warning', level: 'CAUTION' }))
      .toEqual(['hypothermia', 'warning']);
    expect(resolveModularClips({ key: 'hypothermia_warning', level: 'CRITICAL' }))
      .toEqual(['hypothermia', 'critical']);
  });
  it('非模組化 cue 回傳 null', () => {
    expect(resolveModularClips({ key: 'pull_up', level: 'CRITICAL' })).toBeNull();
    expect(resolveModularClips({ key: 'player_death', level: 'INFO' })).toBeNull();
    expect(resolveModularClips({ key: 'ship_boarding_status', level: 'INFO' })).toBeNull();
  });
});

describe('planCompoundClips 多 label segment（TASK-007C）', () => {
  const clips = [
    'hydrogen', 'num_70', 'num_6', 'percent',
    'quantum', 'num_40', 'percent',
    'hull', 'damaged', 'num_80', 'num_2', 'percent',
  ];
  it('全部存在 → 原序', () => {
    expect(planCompoundClips(clips, new Set(clips))).toEqual(clips);
  });
  it('hull+damaged 任一缺失 → 整段（含數字）略過', () => {
    const noDamaged = new Set(clips.filter((c) => c !== 'damaged'));
    expect(planCompoundClips(clips, noDamaged)).toEqual([
      'hydrogen', 'num_70', 'num_6', 'percent',
      'quantum', 'num_40', 'percent',
    ]);
    const noHull = new Set(clips.filter((c) => c !== 'hull'));
    expect(planCompoundClips(clips, noHull)).not.toContain('damaged');
    expect(planCompoundClips(clips, noHull)).not.toContain('num_80');
  });
});

describe('模組化播放與 legacy fallback（TASK-007C）', () => {
  async function playWithAvailable(available: Set<string>): Promise<string[]> {
    const played: string[] = [];
    const gain = () => ({
      gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
      connect() {},
    });
    class FakeAudioContext {
      state = 'running';
      currentTime = 0;
      destination = {};
      createGain = gain;
      createBiquadFilter = () => ({ type: '', frequency: { value: 0 }, Q: { value: 0 }, connect() {} });
      createOscillator = () => ({
        type: '', frequency: { value: 0 }, connect() {}, start() {}, stop() {},
      });
      createBufferSource = () => ({
        buffer: null as unknown, onended: null as null | (() => void),
        connect() {},
        start(this: { onended: null | (() => void) }) {
          queueMicrotask(() => this.onended?.());
        },
        stop() {},
      });
      decodeAudioData = async () => ({});
      resume = async () => undefined;
    }
    const g = globalThis as unknown as Record<string, unknown>;
    const prevWindow = g.window; const prevAudio = g.AudioContext; const prevFetch = g.fetch;
    g.AudioContext = FakeAudioContext;
    g.window = {
      mfdApi: {
        getCustomAudio: async (key: string) => (available.has(key) ? `audio://${key}` : null),
      },
    };
    g.fetch = async (url: string) => {
      played.push(url.replace('audio://', ''));
      return { arrayBuffer: async () => new ArrayBuffer(0) };
    };
    try {
      const engine = new WolfVoiceEngine();
      const alert: AlertEvent = {
        id: `test-${Math.random()}`, key: 'shields_low', level: 'CAUTION',
        titleEn: 'SHIELDS LOW', titleZh: '護盾偏低', detail: '', value: 20, timestamp: 0,
      };
      const settings = { ...defaultSettings(), chimeEnabled: false };
      engine.enqueueAlerts([alert], settings);
      await new Promise((r) => setTimeout(r, 50));
      return played;
    } finally {
      g.window = prevWindow; g.AudioContext = prevAudio; g.fetch = prevFetch;
    }
  }

  it('模組化片段齊全 → shields + low + 數字', async () => {
    const played = await playWithAvailable(new Set(['shields', 'low', 'num_20', 'percent']));
    expect(played).toEqual(['shields', 'low', 'num_20', 'percent']);
  });

  it('模組化缺失 → legacy 單檔 shields_low + 數字', async () => {
    const played = await playWithAvailable(new Set(['shields_low', 'num_20', 'percent']));
    expect(played).toEqual(['shields_low', 'num_20', 'percent']);
  });
});
