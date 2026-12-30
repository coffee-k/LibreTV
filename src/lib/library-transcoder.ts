import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ffmpegPath } from './ffmpeg-tools';
import { probeMediaInfo, type LibraryAudioTrack } from './library-media-probe';
import { formatAudioTrackLabel } from './audio-track-label';

export interface TranscodeJob {
  id: string;
  cacheKey: string;
  directory: string;
  playlistPath: string;
  /** 第一个视频分片文件名：单音轨 segment_00000.ts / 多音轨 video_00000.ts */
  firstSegmentName: string;
  process: ChildProcess;
  createdAt: number;
  lastAccess: number;
  finishedAt?: number;
  failure?: 'ffmpeg-missing' | 'ffmpeg-failed';
  /** ffprobe 探测到的总时长（秒）；探测失败为 null */
  durationSeconds: number | null;
  /** 是否生成了多音轨 HLS（每条音轨为独立 AUDIO  rendition） */
  multiAudio: boolean;
  audioTracks: LibraryAudioTrack[];
  width: number | null;
  height: number | null;
}

/** 转码分片时长（秒）：与 ffmpeg 的 hls_time 及强制关键帧间隔保持一致 */
export const LIBRARY_SEGMENT_SECONDS = 6;

export class LibraryTranscodeError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

const jobsById = new Map<string, TranscodeJob>();
const jobsByFile = new Map<string, TranscodeJob>();
const pendingJobs = new Map<string, Promise<TranscodeJob>>();
const JOB_IDLE_TTL_MS = 20 * 60_000;
const START_TIMEOUT_MS = 60_000;

const cleanupTimer = setInterval(() => {
  void cleanupIdleJobs();
}, 5 * 60_000);
if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

type VideoEncoderMode = 'videotoolbox' | 'libx264';

let encoderModePromise: Promise<VideoEncoderMode> | null = null;

/** 检查 ffmpeg 是否内置指定视频编码器 */
function ffmpegHasEncoder(name: string): Promise<boolean> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn(ffmpegPath(), ['-hide_banner', '-encoders'], { stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      resolve(false);
      return;
    }
    let out = '';
    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* 忽略 */ }
      finish(false);
    }, 5_000);
    child.stdout?.on('data', (chunk) => {
      if (out.length < 200_000) out += String(chunk);
    });
    child.once('error', () => finish(false));
    child.once('close', () => finish(out.includes(name)));
  });
}

/**
 * 选择视频编码器：macOS 默认使用硬件 h264_videotoolbox（CPU 占用远低于 libx264），
 * 其他平台或用 LIBRARY_VIDEO_ENCODER=libx264 时使用软件编码。
 */
function detectVideoEncoder(): Promise<VideoEncoderMode> {
  if (encoderModePromise) return encoderModePromise;
  encoderModePromise = (async () => {
    const requested = process.env.LIBRARY_VIDEO_ENCODER?.trim().toLowerCase();
    if (requested === 'libx264') return 'libx264';
    if (requested !== 'videotoolbox' && process.platform !== 'darwin') return 'libx264';
    return (await ffmpegHasEncoder('h264_videotoolbox')) ? 'videotoolbox' : 'libx264';
  })();
  return encoderModePromise;
}

/** VideoToolbox 可直接硬解的输入编码；其他编码走软件解码 + 硬件编码 */
function isHardwareDecodableCodec(codec: string | null): boolean {
  return !!codec && ['h264', 'hevc', 'mpeg2video', 'prores', 'mjpeg'].includes(codec.toLowerCase());
}

/** 硬件编码按码率控制：按输出分辨率给出基础/峰值码率与缓冲区 */
export function videoBitrateForResolution(
  width: number | null,
  height: number | null
): { base: string; max: string; buf: string } {
  const pixels = (width ?? 0) * (height ?? 0);
  const h = height ?? 0;
  if (pixels >= 3840 * 1600 || h >= 1800) return { base: '8M', max: '12M', buf: '16M' };
  if (pixels >= 1920 * 1000 || h >= 1000) return { base: '5M', max: '8M', buf: '10M' };
  if (h >= 700) return { base: '3M', max: '5M', buf: '6M' };
  return { base: '1500k', max: '2500k', buf: '3M' };
}

function buildMediaPlaylist(jobId: string, duration: number, prefix: string, count: number): string | null {
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const total = Math.max(1, count);
  const lines = [
    '#EXTM3U',
    '#EXT-X-VERSION:6',
    `#EXT-X-TARGETDURATION:${LIBRARY_SEGMENT_SECONDS}`,
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-PLAYLIST-TYPE:VOD',
    '#EXT-X-INDEPENDENT-SEGMENTS',
  ];
  for (let i = 0; i < total; i++) {
    const start = i * LIBRARY_SEGMENT_SECONDS;
    const segDuration = i === total - 1
      ? Math.max(0.001, duration - start)
      : LIBRARY_SEGMENT_SECONDS;
    const name = `${prefix}_${String(i).padStart(5, '0')}.ts`;
    lines.push(`#EXTINF:${segDuration.toFixed(6)},`);
    lines.push(`/api/library/transcode/segment?job=${encodeURIComponent(jobId)}&name=${encodeURIComponent(name)}`);
  }
  lines.push('#EXT-X-ENDLIST');
  return `${lines.join('\n')}\n`;
}

/**
 * 预先生成完整的 VOD 视频 HLS 清单：进度条从起播就显示完整时长、可任意拖动。
 * 分片边界依赖 ffmpeg 端的 -r 30 与 -force_key_frames 强制每 LIBRARY_SEGMENT_SECONDS 一个关键帧；
 * 尚未生成的分片由 segment 路由等待，不结束清单则播放器不知道总时长。
 * prefix 单音轨为 segment，多音轨为 video（与 -var_stream_map 的输出名一致）。
 */
export function buildTranscodePlaylist(
  jobId: string,
  duration: number,
  prefix = 'segment'
): string | null {
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const count = Math.max(1, Math.ceil(duration / LIBRARY_SEGMENT_SECONDS - 1e-6));
  return buildMediaPlaylist(jobId, duration, prefix, count);
}

/** 生成某条音轨的完整 VOD 清单（音频分片按音频帧切分，片数比视频多一个尾部小片） */
export function buildAudioPlaylist(jobId: string, duration: number, audioIndex: number): string | null {
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const count = Math.floor(duration / LIBRARY_SEGMENT_SECONDS) + 1;
  return buildMediaPlaylist(jobId, duration, `audio${audioIndex}`, count);
}

function escapeAttr(value: string): string {
  return value.replace(/["\r\n]/g, ' ').trim() || '音轨';
}

/** 多音轨 HLS 主清单：每条音轨作为独立 AUDIO rendition，播放中可无缝切换 */
export function buildMultiAudioMasterPlaylist(
  jobId: string,
  tracks: LibraryAudioTrack[],
  resolution?: { width?: number | null; height?: number | null }
): string {
  const defaultIndex = tracks.find((track) => track.default)?.index ?? tracks[0]?.index;
  const lines = ['#EXTM3U', '#EXT-X-VERSION:6'];
  for (const track of tracks) {
    const attrs = [
      'TYPE=AUDIO',
      'GROUP-ID="aud"',
      `NAME="${escapeAttr(formatAudioTrackLabel(track))}"`,
      `DEFAULT=${track.index === defaultIndex ? 'YES' : 'NO'}`,
      'AUTOSELECT=YES',
      'CHANNELS="2"',
    ];
    const language = track.language?.trim();
    if (language && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]+)*$/.test(language)) {
      attrs.push(`LANGUAGE="${language}"`);
    }
    attrs.push(
      `URI="/api/library/transcode/playlist?job=${encodeURIComponent(jobId)}&stream=audio${track.index}"`
    );
    lines.push(`#EXT-X-MEDIA:${attrs.join(',')}`);
  }
  const streamAttrs = ['BANDWIDTH=8000000', 'AUDIO="aud"'];
  if (resolution?.width && resolution?.height) {
    streamAttrs.push(`RESOLUTION=${resolution.width}x${resolution.height}`);
  }
  lines.push(`#EXT-X-STREAM-INF:${streamAttrs.join(',')}`);
  lines.push(`/api/library/transcode/playlist?job=${encodeURIComponent(jobId)}&stream=video`);
  return `${lines.join('\n')}\n`;
}

/** 返回探测到的总时长（探测已在任务创建时完成） */
export async function getTranscodeDuration(job: TranscodeJob): Promise<number | null> {
  return job.durationSeconds;
}

function forgetJob(job: TranscodeJob): void {
  jobsById.delete(job.id);
  if (jobsByFile.get(job.cacheKey) === job) jobsByFile.delete(job.cacheKey);
  if (!job.finishedAt) job.process.kill('SIGTERM');
  void fs.rm(job.directory, { recursive: true, force: true }).catch(() => {});
}

async function cleanupIdleJobs(): Promise<void> {
  const now = Date.now();
  for (const job of jobsById.values()) {
    if (now - job.lastAccess > JOB_IDLE_TTL_MS) forgetJob(job);
  }
}

async function createJob(
  filePath: string,
  cacheKey: string,
  size: number,
  modifiedAt: number
): Promise<TranscodeJob> {
  const info = await probeMediaInfo(filePath, size, modifiedAt);
  const audioTracks = info?.audioTracks ?? [];
  const durationSeconds = info?.durationSeconds ?? null;
  // 多音轨且时长已知时才启用多音轨 HLS（需要完整时长清单）；否则保持旧单音轨路径
  const multiAudio = audioTracks.length > 1 && durationSeconds !== null;

  const id = randomUUID();
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'libretv-transcode-'));
  const playlistPath = path.join(directory, multiAudio ? 'video.m3u8' : 'index.m3u8');
  const firstSegmentName = multiAudio ? 'video_00000.ts' : 'segment_00000.ts';

  const encoderMode = await detectVideoEncoder();
  const useVideotoolbox = encoderMode === 'videotoolbox';
  const bitrate = videoBitrateForResolution(info?.width ?? null, info?.height ?? null);
  const videoArgs = [
    ...(useVideotoolbox
      ? ['-c:v', 'h264_videotoolbox', '-b:v', bitrate.base, '-maxrate', bitrate.max, '-bufsize', bitrate.buf]
      : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24']),
    '-pix_fmt', 'yuv420p',
    // 输出统一为 30fps CFR：帧时间戳对齐后，下面的强制关键帧恰好落在整 6 秒处，
    // 分片边界（及每片 EXTINF）可提前精确预测，才能生成完整的 VOD 清单
    '-r', '30',
    '-force_key_frames', `expr:gte(t,n_forced*${LIBRARY_SEGMENT_SECONDS})`,
  ];
  // macOS 硬件编码时同时用 VideoToolbox 硬解（仅限支持的输入编码；否则软件解码）
  const decodeArgs = useVideotoolbox && isHardwareDecodableCodec(info?.videoCodec ?? null)
    ? ['-hwaccel', 'videotoolbox']
    : [];
  const audioArgs = ['-c:a', 'aac', '-b:a', '160k', '-ac', '2'];
  const muxArgs = [
    '-max_muxing_queue_size', '2048',
    '-f', 'hls', '-start_number', '0', '-hls_time', String(LIBRARY_SEGMENT_SECONDS), '-hls_list_size', '0',
    '-hls_playlist_type', 'event', '-hls_flags', 'independent_segments+temp_file',
  ];

  const args = multiAudio
    ? [
        '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
        ...decodeArgs,
        '-i', filePath,
        '-map', '0:v:0',
        ...audioTracks.flatMap((track) => ['-map', `0:a:${track.index}`]),
        '-sn', '-dn',
        ...videoArgs,
        ...audioArgs,
        ...muxArgs,
        '-var_stream_map',
        [
          'v:0,agroup:aud,name:video',
          ...audioTracks.map((_track, i) => `a:${i},agroup:aud,name:audio${i}`),
        ].join(' '),
        '-master_pl_name', 'master.m3u8',
        '-hls_segment_filename', path.join(directory, '%v_%05d.ts'),
        path.join(directory, '%v.m3u8'),
      ]
    : [
        '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
        ...decodeArgs,
        '-i', filePath,
        '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn',
        ...videoArgs,
        ...audioArgs,
        ...muxArgs,
        '-hls_segment_filename', path.join(directory, 'segment_%05d.ts'),
        playlistPath,
      ];

  let child: ChildProcess;
  try {
    child = spawn(ffmpegPath(), args, { stdio: ['ignore', 'ignore', 'ignore'] });
  } catch {
    await fs.rm(directory, { recursive: true, force: true });
    throw new LibraryTranscodeError('启动 FFmpeg 失败，请检查 FFMPEG_PATH 配置', 503);
  }

  const job: TranscodeJob = {
    id,
    cacheKey,
    directory,
    playlistPath,
    firstSegmentName,
    process: child,
    createdAt: Date.now(),
    lastAccess: Date.now(),
    durationSeconds,
    multiAudio,
    audioTracks,
    width: info?.width ?? null,
    height: info?.height ?? null,
  };
  jobsById.set(id, job);
  jobsByFile.set(cacheKey, job);

  child.once('error', (error: NodeJS.ErrnoException) => {
    job.failure = error.code === 'ENOENT' ? 'ffmpeg-missing' : 'ffmpeg-failed';
    job.finishedAt = Date.now();
  });
  child.once('close', (code) => {
    job.finishedAt = Date.now();
    if (code !== 0 && !job.failure) job.failure = 'ffmpeg-failed';
  });

  return job;
}

export async function getOrStartTranscode(
  filePath: string,
  size: number,
  modifiedAt: number
): Promise<TranscodeJob> {
  await cleanupIdleJobs();
  const cacheKey = `${filePath}\0${size}\0${modifiedAt}`;
  const existing = jobsByFile.get(cacheKey);
  if (existing) {
    existing.lastAccess = Date.now();
    return existing;
  }
  const pending = pendingJobs.get(cacheKey);
  if (pending) return pending;

  const creating = createJob(filePath, cacheKey, size, modifiedAt);
  pendingJobs.set(cacheKey, creating);
  try {
    return await creating;
  } finally {
    pendingJobs.delete(cacheKey);
  }
}

export async function waitForTranscodeReady(job: TranscodeJob): Promise<string> {
  const deadline = Date.now() + START_TIMEOUT_MS;
  const firstSegmentPath = path.join(job.directory, job.firstSegmentName);
  while (Date.now() < deadline) {
    job.lastAccess = Date.now();
    if (job.failure === 'ffmpeg-missing') {
      throw new LibraryTranscodeError('找不到 FFmpeg，请安装 FFmpeg 并设置 FFMPEG_PATH', 503);
    }
    if (job.failure === 'ffmpeg-failed') {
      throw new LibraryTranscodeError('FFmpeg 无法读取或转换这个视频文件', 502);
    }
    try {
      await fs.access(firstSegmentPath);
      try {
        return await fs.readFile(job.playlistPath, 'utf8');
      } catch {
        return '';
      }
    } catch { /* 等待第一个完整分片 */ }
    if (job.finishedAt) {
      throw new LibraryTranscodeError('FFmpeg 转换失败，文件可能无法读取或包含不支持的媒体轨', 502);
    }
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  throw new LibraryTranscodeError('视频转换启动超时，请稍后重试', 504);
}

export function transcodeJobById(id: string): TranscodeJob | null {
  const job = jobsById.get(id);
  if (!job) return null;
  job.lastAccess = Date.now();
  return job;
}

export function transcodeJobDirectory(job: TranscodeJob): string {
  return job.directory;
}
