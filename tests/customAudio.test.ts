import { describe, expect, it } from 'vitest';
import * as path from 'node:path';
import {
  CUSTOM_AUDIO_EXTENSIONS, isValidCustomAudioKey, resolveCustomAudioFile,
} from '../src/main/customAudio';

const DIR = '/userData/custom-audio';
const existsIn = (names: string[]) => (file: string) => names.includes(path.basename(file));

describe('customAudio 副檔名解析（mp3 / wav / ogg）', () => {
  it('接受 .mp3', () => {
    const r = resolveCustomAudioFile(DIR, 'shields_critical', existsIn(['shields_critical.mp3']));
    expect(r?.extension).toBe('mp3');
    expect(r?.mime).toBe('audio/mpeg');
    expect(r?.file).toBe(path.join(DIR, 'shields_critical.mp3'));
  });

  it('接受 .wav（無 mp3 時）', () => {
    const r = resolveCustomAudioFile(DIR, 'shields_restored', existsIn(['shields_restored.wav']));
    expect(r?.extension).toBe('wav');
    expect(r?.mime).toBe('audio/wav');
  });

  it('接受 .ogg（無 mp3/wav 時）', () => {
    const r = resolveCustomAudioFile(DIR, 'terrain', existsIn(['terrain.ogg']));
    expect(r?.extension).toBe('ogg');
    expect(r?.mime).toBe('audio/ogg');
  });

  it('同名多格式優先序 mp3 > wav > ogg', () => {
    expect(resolveCustomAudioFile(DIR, 'fuel_low',
      existsIn(['fuel_low.ogg', 'fuel_low.wav', 'fuel_low.mp3']))?.extension).toBe('mp3');
    expect(resolveCustomAudioFile(DIR, 'fuel_low',
      existsIn(['fuel_low.ogg', 'fuel_low.wav']))?.extension).toBe('wav');
    expect(CUSTOM_AUDIO_EXTENSIONS).toEqual(['mp3', 'wav', 'ogg']);
  });

  it('無對應檔案回 null；不接受其他副檔名', () => {
    expect(resolveCustomAudioFile(DIR, 'shields_critical', existsIn([]))).toBeNull();
    expect(resolveCustomAudioFile(DIR, 'shields_critical', existsIn(['shields_critical.flac', 'shields_critical.m4a']))).toBeNull();
    expect(resolveCustomAudioFile(DIR, 'shields_critical', existsIn(['terrain.mp3']))).toBeNull();
  });

  it('key 含路徑字元一律拒絕（防路徑穿越）', () => {
    for (const bad of ['../shields_critical', 'a/b', 'a\\b', 'shields critical', '', 'shields_critical.mp3']) {
      expect(isValidCustomAudioKey(bad)).toBe(false);
      expect(resolveCustomAudioFile(DIR, bad, () => true)).toBeNull();
    }
    expect(isValidCustomAudioKey('shields_restored')).toBe(true);
    expect(isValidCustomAudioKey('num_30')).toBe(true);
  });
});
