import path from 'node:path';

export const SUBTITLE_EXTENSIONS = new Set(['.vtt', '.srt', '.ass', '.ssa']);

/** 单个字幕文件大小上限：避免误读超大文件占满内存 */
export const MAX_SUBTITLE_BYTES = 5 * 1024 * 1024;

export function isSubtitleFile(name: string): boolean {
  return SUBTITLE_EXTENSIONS.has(path.extname(name).toLowerCase());
}

function tryDecode(label: string, bytes: Uint8Array, fatal = false): string | null {
  try {
    return new TextDecoder(label, { fatal }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * 解码字幕字节流：处理 UTF-8/UTF-16 BOM，非 UTF-8 时回退 GB18030（常见于中文字幕）。
 * 都失败时按非严格 UTF-8 解码，保证不抛错。
 */
export function decodeSubtitleBytes(bytes: Uint8Array): string {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return tryDecode('utf-8', bytes.subarray(3)) ?? '';
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return tryDecode('utf-16le', bytes.subarray(2)) ?? '';
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return tryDecode('utf-16be', bytes.subarray(2)) ?? tryDecode('utf-8', bytes) ?? '';
  }
  return (
    tryDecode('utf-8', bytes, true) ??
    tryDecode('gb18030', bytes) ??
    tryDecode('utf-8', bytes) ??
    ''
  );
}

interface Cue {
  start: string;
  end: string;
  text: string;
  settings?: string;
}

/** 字幕文本清理：保留 <i>/<b>/<u>，去掉其他标签与 ASS 覆盖块，转义不安全字符 */
function sanitizeCueText(input: string): string {
  const withoutControls = input
    .replace(/\r/g, '')
    .replace(/\{[^}]*\}/g, '')
    .replace(/<br\s*\/?>/gi, '\n');
  const escaped = withoutControls
    .split(/(<\/?[ibu]\s*>)/gi)
    .map((part) => {
      if (/^<\/?[ibu]\s*>$/i.test(part)) return part.toLowerCase().replace(/\s+/g, '');
      return part
        .replace(/<[^>]*>/g, '')
        .replace(/&(?!(?:[a-z]+|#\d+|#x[\da-f]+);)/gi, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
    })
    .join('');
  return escaped
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();
}

function formatVttTime(hours: number, minutes: number, seconds: number, millis: string): string {
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${millis.padEnd(3, '0').slice(0, 3)}`;
}

/** 规范化 SRT/VTT 时间戳为 HH:MM:SS.mmm；支持缺省小时（MM:SS）与时/毫秒位数不足 */
function normalizeTimestamp(value: string): string | null {
  const m = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[,.](\d{1,3})$/.exec(value.trim());
  if (!m) return null;
  const hours = m[1] === undefined ? 0 : Number(m[1]);
  const minutes = m[1] === undefined ? Number(m[2]) : Number(m[2]);
  const seconds = Number(m[3]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) return null;
  return formatVttTime(hours, minutes, seconds, m[4]);
}

function buildVtt(cues: Cue[]): string {
  if (cues.length === 0) return 'WEBVTT\n\n';
  cues.sort((a, b) => a.start.localeCompare(b.start));
  const blocks = cues.map((cue) => {
    const settings = cue.settings ? ` ${cue.settings}` : '';
    return `${cue.start} --> ${cue.end}${settings}\n${cue.text}`;
  });
  return `WEBVTT\n\n${blocks.join('\n\n')}\n`;
}

function srtToVtt(input: string): string {
  const cues: Cue[] = [];
  const blocks = input.split(/\n{2,}/);
  for (const rawBlock of blocks) {
    const lines = rawBlock.split('\n').map((line) => line.replace(/\s+$/, ''));
    const timeLineIndex = lines.findIndex((line) => line.includes('-->'));
    if (timeLineIndex < 0) continue;
    const timeLine = lines[timeLineIndex];
    const [left, rightRaw = ''] = timeLine.split('-->');
    const rightParts = rightRaw.trim().split(/\s+/);
    const start = normalizeTimestamp(left.replace(/^\s*\d+\s*$/, '').trim());
    const end = normalizeTimestamp(rightParts[0] || '');
    if (!start || !end) continue;
    const settings = timeLine.includes('-->') ? rightParts.slice(1).join(' ') : '';
    const text = sanitizeCueText(lines.slice(timeLineIndex + 1).join('\n'));
    if (!text) continue;
    cues.push({ start, end, text, settings: settings || undefined });
  }
  if (cues.length === 0) {
    // 非标准结构（缺少空行或时间戳格式异常）时至少给出头部并替换逗号，避免整份字幕不可用
    const fallback = input.replace(
      /(\d{1,3}:\d{2}:\d{2})[,.](\d{1,3})/g,
      (_m, time: string, ms: string) => `${time}.${ms.padEnd(3, '0')}`
    );
    return `WEBVTT\n\n${fallback.trim()}\n`;
  }
  return buildVtt(cues);
}

function parseAssTime(value: string): string | null {
  const m = /^(\d{1,3}):(\d{2}):(\d{2})[.:](\d{1,3})$/.exec(value.trim());
  if (!m) return null;
  return formatVttTime(Number(m[1]), Number(m[2]), Number(m[3]), m[4]);
}

const DEFAULT_ASS_FIELDS = [
  'layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text',
];

function assToVtt(input: string): string {
  const cues: Cue[] = [];
  let section = '';
  let formatFields: string[] | null = null;
  for (const rawLine of input.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const sectionMatch = /^\[([^\]]+)\]$/.exec(line);
    if (sectionMatch) {
      section = sectionMatch[1].trim().toLowerCase();
      formatFields = null;
      continue;
    }
    if (section !== 'events') continue;
    if (/^format\s*:/i.test(line)) {
      formatFields = line.slice(line.indexOf(':') + 1).split(',').map((f) => f.trim().toLowerCase());
      continue;
    }
    if (!/^dialogue\s*:/i.test(line)) continue;
    const body = line.slice(line.indexOf(':') + 1).trim();
    const fields = formatFields ?? DEFAULT_ASS_FIELDS;
    const values: string[] = [];
    let rest = body;
    for (let i = 0; i < fields.length - 1; i++) {
      const comma = rest.indexOf(',');
      if (comma < 0) break;
      values.push(rest.slice(0, comma));
      rest = rest.slice(comma + 1);
    }
    values.push(rest);
    const startIdx = fields.indexOf('start');
    const endIdx = fields.indexOf('end');
    const textIdx = fields.indexOf('text');
    if (startIdx < 0 || endIdx < 0 || textIdx < 0) continue;
    const start = parseAssTime(values[startIdx] ?? '');
    const end = parseAssTime(values[endIdx] ?? '');
    if (!start || !end) continue;
    const rawText = values[textIdx] ?? '';
    // 矢量绘图（\p1 等）不是台词，转成文字只会是乱码
    if (/\{[^}]*\\p[1-9]/.test(rawText)) continue;
    const text = sanitizeCueText(
      rawText.replace(/\\N/g, '\n').replace(/\\n/g, '\n').replace(/\\h/g, ' ')
    );
    if (!text) continue;
    cues.push({ start, end, text });
  }
  return buildVtt(cues);
}

/** 将 VTT/SRT/ASS/SSA 内容统一转换为 WebVTT；已是 VTT 则规范化后直接返回 */
export function convertSubtitleToVtt(text: string, extension: string): string {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const ext = extension.toLowerCase();
  if (/^\s*WEBVTT(?:\s|$)/.test(normalized)) {
    return normalized.endsWith('\n') ? normalized : `${normalized}\n`;
  }
  if (ext === '.ass' || ext === '.ssa') return assToVtt(normalized);
  return srtToVtt(normalized);
}

function stripExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

/** 字幕文件名是否与视频文件名匹配（Movie.mkv ← Movie.srt / Movie.chs.srt / Movie.zh-Hans.ass） */
export function subtitleMatchesVideo(videoFileName: string, subtitleFileName: string): boolean {
  const videoBase = stripExtension(videoFileName).toLowerCase();
  const subtitleBase = stripExtension(subtitleFileName).toLowerCase();
  if (!videoBase || !subtitleBase) return false;
  if (subtitleBase === videoBase) return true;
  return [`${videoBase}.`, `${videoBase}-`, `${videoBase}_`, `${videoBase} `].some((prefix) =>
    subtitleBase.startsWith(prefix)
  );
}

/** 同目录字幕排序：与视频同名的优先，其余按自然序 */
export function rankSubtitleCandidates(
  videoFileName: string,
  subtitleFileNames: string[]
): { name: string; matched: boolean }[] {
  return subtitleFileNames
    .map((name) => ({ name, matched: subtitleMatchesVideo(videoFileName, name) }))
    .sort((a, b) => {
      if (a.matched !== b.matched) return a.matched ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
    });
}
