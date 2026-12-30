import { describe, expect, it } from 'vitest';
import { audioLanguageName, formatAudioTrackHint, formatAudioTrackLabel } from './audio-track-label';

describe('audioLanguageName', () => {
  it('常见语言代码转为中文名，未知/und 返回 null', () => {
    expect(audioLanguageName('eng')).toBe('英语');
    expect(audioLanguageName('FRE')).toBe('法语');
    expect(audioLanguageName('zh-Hans')).toBe('中文');
    expect(audioLanguageName('und')).toBeNull();
    expect(audioLanguageName('xyz')).toBeNull();
    expect(audioLanguageName(null)).toBeNull();
  });
});

describe('formatAudioTrackLabel / Hint', () => {
  it('优先使用 title，其次语言名，最后回退音轨序号', () => {
    expect(
      formatAudioTrackLabel({ index: 0, codec: 'eac3', language: 'eng', title: 'English (US)', default: true })
    ).toBe('English (US)');
    expect(formatAudioTrackLabel({ index: 1, codec: 'aac', language: 'chi', title: null, default: false })).toBe('中文');
    expect(formatAudioTrackLabel({ index: 2, codec: 'aac', language: 'und', title: null, default: false })).toBe('音轨 3');
  });

  it('说明里附带语言与编码，title 已含同名语言时不重复', () => {
    expect(
      formatAudioTrackHint({ index: 0, codec: 'eac3', language: 'eng', title: 'English (US)', default: true })
    ).toBe('英语 · EAC3');
    expect(
      formatAudioTrackHint({ index: 0, codec: 'aac', language: 'chi', title: '中文', default: true })
    ).toBe('AAC');
    expect(
      formatAudioTrackHint({ index: 0, codec: 'eac3', language: 'eng', title: 'Main', default: true })
    ).toBe('英语 · EAC3');
    expect(
      formatAudioTrackHint({ index: 1, codec: null, language: 'xyz', title: null, default: false })
    ).toBe('xyz');
    expect(formatAudioTrackHint({ index: 1, codec: null, language: 'und', title: null, default: false })).toBeUndefined();
  });
});
