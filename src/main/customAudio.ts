import * as path from 'node:path';

// 使用者自訂語音檔解析：userData/custom-audio/<key>.(mp3|wav|ogg)。
// .mp3 與 .wav 皆接受（.ogg 亦可）；同名多格式優先序 mp3 > wav > ogg。

export const CUSTOM_AUDIO_EXTENSIONS = ['mp3', 'wav', 'ogg'] as const;
export type CustomAudioExtension = (typeof CUSTOM_AUDIO_EXTENSIONS)[number];

export const CUSTOM_AUDIO_MIME: Record<CustomAudioExtension, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
};

export interface ResolvedCustomAudio {
  file: string;
  extension: CustomAudioExtension;
  mime: string;
}

/** cue key 只允許英數字與底線，防止路徑穿越。 */
export function isValidCustomAudioKey(key: string): boolean {
  return /^[a-z0-9_]+$/i.test(key);
}

export function resolveCustomAudioFile(
  dir: string,
  key: string,
  exists: (file: string) => boolean,
): ResolvedCustomAudio | null {
  if (!isValidCustomAudioKey(key)) return null;
  for (const ext of CUSTOM_AUDIO_EXTENSIONS) {
    const file = path.join(dir, `${key}.${ext}`);
    if (exists(file)) return { file, extension: ext, mime: CUSTOM_AUDIO_MIME[ext] };
  }
  return null;
}
