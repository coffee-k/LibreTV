/** 播放器字幕样式（字号与上下位置）的本机持久化设置 */

export const SUBTITLE_STYLE_STORAGE_KEY = 'libretv-subtitle-style';

export const SUBTITLE_FONT_SIZE = { min: 12, max: 48, step: 2, default: 20 } as const;
export const SUBTITLE_BOTTOM_OFFSET = { min: 0, max: 300, step: 5, default: 15 } as const;

export interface SubtitleStyleSettings {
  /** 字幕字号（px） */
  fontSize: number;
  /** 字幕距画面底部的偏移（px），越大越靠上 */
  bottomOffset: number;
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyleSettings = {
  fontSize: SUBTITLE_FONT_SIZE.default,
  bottomOffset: SUBTITLE_BOTTOM_OFFSET.default,
};

function normalizeValue(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(Math.max(value, min), max);
}

export function normalizeSubtitleStyle(input: unknown): SubtitleStyleSettings {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<Record<keyof SubtitleStyleSettings, unknown>>;
  return {
    fontSize: normalizeValue(raw.fontSize, SUBTITLE_FONT_SIZE.default, SUBTITLE_FONT_SIZE.min, SUBTITLE_FONT_SIZE.max),
    bottomOffset: normalizeValue(
      raw.bottomOffset,
      SUBTITLE_BOTTOM_OFFSET.default,
      SUBTITLE_BOTTOM_OFFSET.min,
      SUBTITLE_BOTTOM_OFFSET.max
    ),
  };
}

export function loadSubtitleStyle(): SubtitleStyleSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_SUBTITLE_STYLE };
  try {
    const raw = window.localStorage.getItem(SUBTITLE_STYLE_STORAGE_KEY);
    return normalizeSubtitleStyle(raw ? JSON.parse(raw) : undefined);
  } catch {
    return { ...DEFAULT_SUBTITLE_STYLE };
  }
}

export function saveSubtitleStyle(patch: Partial<SubtitleStyleSettings>): SubtitleStyleSettings {
  const next = normalizeSubtitleStyle({ ...loadSubtitleStyle(), ...patch });
  try {
    window.localStorage.setItem(SUBTITLE_STYLE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    /* 隐私模式等无法写入时忽略 */
  }
  return next;
}

/** 写入 ArtPlayer 的 CSS 变量，修改立即作用于当前字幕 */
export function applySubtitleStyle(
  playerElement: { style: { setProperty(name: string, value: string): void } } | null | undefined,
  style: SubtitleStyleSettings
): void {
  if (!playerElement) return;
  playerElement.style.setProperty('--art-subtitle-font-size', `${style.fontSize}px`);
  playerElement.style.setProperty('--art-subtitle-bottom', `${style.bottomOffset}px`);
}
