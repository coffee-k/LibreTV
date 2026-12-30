import { spawn, type ChildProcess } from 'node:child_process';
import { ffprobePath } from './ffmpeg-tools';

/** 媒体库视频的音频轨信息（index 为 0 起的音频流序号，对应 ffmpeg 的 0:a:N） */
export interface LibraryAudioTrack {
  index: number;
  codec: string | null;
  language: string | null;
  title: string | null;
  /** 容器标记的默认音轨（disposition.default） */
  default: boolean;
}

export interface LibraryMediaInfo {
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  videoCodec: string | null;
  audioTracks: LibraryAudioTrack[];
}

interface ProbeStream {
  codec_type?: unknown;
  codec_name?: unknown;
  width?: unknown;
  height?: unknown;
  disposition?: { default?: unknown };
  tags?: { language?: unknown; title?: unknown };
}

interface ProbeOutput {
  format?: { duration?: unknown };
  streams?: ProbeStream[];
}

const cache = new Map<string, Promise<LibraryMediaInfo | null>>();
const MAX_CACHE_ENTRIES = 100;

function parseProbeOutput(out: string): LibraryMediaInfo | null {
  let parsed: ProbeOutput;
  try {
    parsed = JSON.parse(out) as ProbeOutput;
  } catch {
    return null;
  }
  const rawDuration = typeof parsed.format?.duration === 'string' ? Number.parseFloat(parsed.format.duration) : Number.NaN;
  const durationSeconds = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : null;
  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const video = streams.find((stream) => stream.codec_type === 'video');
  const width = typeof video?.width === 'number' && video.width > 0 ? video.width : null;
  const height = typeof video?.height === 'number' && video.height > 0 ? video.height : null;
  const videoCodec = typeof video?.codec_name === 'string' ? video.codec_name : null;
  let audioIndex = 0;
  const audioTracks: LibraryAudioTrack[] = streams
    .filter((stream) => stream.codec_type === 'audio')
    .map((stream) => ({
      index: audioIndex++,
      codec: typeof stream.codec_name === 'string' ? stream.codec_name : null,
      language: typeof stream.tags?.language === 'string' ? stream.tags.language : null,
      title: typeof stream.tags?.title === 'string' ? stream.tags.title : null,
      default: stream.disposition?.default === 1,
    }));
  return { durationSeconds, width, height, videoCodec, audioTracks };
}

function runProbe(filePath: string): Promise<LibraryMediaInfo | null> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn(ffprobePath(), [
        '-v', 'error',
        '-show_entries',
        'format=duration:stream=index,codec_type,codec_name,width,height:stream_tags=language,title:stream_disposition=default',
        '-of', 'json',
        filePath,
      ], { stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      resolve(null);
      return;
    }
    let out = '';
    let settled = false;
    const finish = (value: LibraryMediaInfo | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
      finish(null);
    }, 15_000);
    child.stdout?.on('data', (chunk) => {
      out += String(chunk);
      if (out.length > 2_000_000) {
        try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
        finish(null);
      }
    });
    child.once('error', () => finish(null));
    child.once('close', (code) => {
      if (code !== 0 && !out) {
        finish(null);
        return;
      }
      finish(parseProbeOutput(out));
    });
  });
}

/**
 * 探测媒体时长/分辨率/音轨；按「路径 + 大小 + 修改时间」缓存 Promise，
 * 同一文件的音轨列表接口与转码任务共用一次 ffprobe 调用。
 */
export function probeMediaInfo(
  filePath: string,
  size: number,
  modifiedAt: number
): Promise<LibraryMediaInfo | null> {
  const key = `${filePath}\0${size}\0${modifiedAt}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const pending = runProbe(filePath);
  cache.set(key, pending);
  if (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return pending;
}
