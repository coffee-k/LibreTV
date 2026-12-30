import type { LibraryAudioTrack } from './types';

const LANGUAGE_NAMES: Record<string, string> = {
  zh: '中文',
  chi: '中文',
  zho: '中文',
  cmn: '中文',
  yue: '粤语',
  eng: '英语',
  fre: '法语',
  fra: '法语',
  jpn: '日语',
  kor: '韩语',
  spa: '西班牙语',
  ger: '德语',
  deu: '德语',
  ita: '意大利语',
  por: '葡萄牙语',
  rus: '俄语',
  ara: '阿拉伯语',
  tha: '泰语',
  vie: '越南语',
  ind: '印尼语',
  tur: '土耳其语',
  pol: '波兰语',
  dut: '荷兰语',
  nld: '荷兰语',
  swe: '瑞典语',
  cze: '捷克语',
  ces: '捷克语',
  hun: '匈牙利语',
  und: '',
};

export function audioLanguageName(language?: string | null): string | null {
  if (!language) return null;
  const code = language.trim().toLowerCase().split(/[-_]/)[0];
  if (!code) return null;
  if (code in LANGUAGE_NAMES) return LANGUAGE_NAMES[code] || null;
  return null;
}

/** 音轨显示名：优先容器里的 title，其次语言中文名，最后回退「音轨 N」 */
export function formatAudioTrackLabel(track: LibraryAudioTrack): string {
  const title = track.title?.trim();
  if (title) return title;
  const language = audioLanguageName(track.language);
  if (language) return language;
  return `音轨 ${track.index + 1}`;
}

/** 音轨次要说明：语言与编码信息（title 已含语言时避免重复展示） */
export function formatAudioTrackHint(track: LibraryAudioTrack): string | undefined {
  const parts: string[] = [];
  const language = audioLanguageName(track.language);
  if (track.title?.trim()) {
    if (language && !track.title.toLowerCase().includes(language.toLowerCase())) parts.push(language);
  } else if (track.language && !language && track.language !== 'und') {
    parts.push(track.language);
  }
  if (track.codec) parts.push(track.codec.toUpperCase());
  return parts.join(' · ') || undefined;
}
