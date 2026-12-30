import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applySubtitleStyle,
  DEFAULT_SUBTITLE_STYLE,
  loadSubtitleStyle,
  normalizeSubtitleStyle,
  saveSubtitleStyle,
  SUBTITLE_STYLE_STORAGE_KEY,
} from './subtitle-style';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('normalizeSubtitleStyle', () => {
  it('缺省或非法值使用默认值，越界值夹到范围内', () => {
    expect(normalizeSubtitleStyle(undefined)).toEqual(DEFAULT_SUBTITLE_STYLE);
    expect(normalizeSubtitleStyle({ fontSize: 'big' })).toEqual(DEFAULT_SUBTITLE_STYLE);
    expect(normalizeSubtitleStyle({ fontSize: 4, bottomOffset: 9999 })).toEqual({
      fontSize: 12,
      bottomOffset: 300,
    });
    expect(normalizeSubtitleStyle({ fontSize: 30, bottomOffset: 80 })).toEqual({
      fontSize: 30,
      bottomOffset: 80,
    });
  });
});

describe('applySubtitleStyle', () => {
  it('把字号与底部偏移写入播放器 CSS 变量', () => {
    const props = new Map<string, string>();
    const element = { style: { setProperty: (k: string, v: string) => props.set(k, v) } };
    applySubtitleStyle(element, { fontSize: 32, bottomOffset: 90 });
    expect(props.get('--art-subtitle-font-size')).toBe('32px');
    expect(props.get('--art-subtitle-bottom')).toBe('90px');
  });
});

describe('load/saveSubtitleStyle', () => {
  it('保存后可读取，损坏数据回退默认值', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
      },
    });
    expect(loadSubtitleStyle()).toEqual(DEFAULT_SUBTITLE_STYLE);
    const saved = saveSubtitleStyle({ fontSize: 36, bottomOffset: 60 });
    expect(saved).toEqual({ fontSize: 36, bottomOffset: 60 });
    expect(loadSubtitleStyle()).toEqual({ fontSize: 36, bottomOffset: 60 });
    store.set(SUBTITLE_STYLE_STORAGE_KEY, '{bad json');
    expect(loadSubtitleStyle()).toEqual(DEFAULT_SUBTITLE_STYLE);
  });
});
