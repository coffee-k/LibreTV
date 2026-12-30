import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

interface TranscodeJob {
  id: string;
  cacheKey: string;
  directory: string;
  playlistPath: string;
  process: ChildProcess;
  createdAt: number;
  lastAccess: number;
  finishedAt?: number;
  failure?: 'ffmpeg-missing' | 'ffmpeg-failed';
  /** ffprobe 探测到的总时长（秒）；探测失败为 null */
  durationSeconds?: number | null;
  durationProbe?: Promise<number | null>;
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

function ffmpegPath(): string {
  return process.env.FFMPEG_PATH?.trim() || 'ffmpeg';
}

/** ffprobe 路径：优先 FFPROBE_PATH，其次 FFMPEG_PATH 同目录下的 ffprobe，最后查 PATH */
function ffprobePath(): string {
  const explicit = process.env.FFPROBE_PATH?.trim();
  if (explicit) return explicit;
  const ffmpeg = process.env.FFMPEG_PATH?.trim();
  if (ffmpeg) {
    const base = path.basename(ffmpeg);
    if (/ffmpeg/i.test(base)) return path.join(path.dirname(ffmpeg), base.replace(/ffmpeg/i, 'ffprobe'));
  }
  return 'ffprobe';
}

/** 用 ffprobe 读取媒体总时长；失败/超时返回 null，不影响转换本身 */
function probeDuration(filePath: string): Promise<number | null> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn(ffprobePath(), [
        '-v', 'error',
        '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1',
        filePath,
      ], { stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      resolve(null);
      return;
    }
    let out = '';
    let settled = false;
    const finish = (value: number | null) => {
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
      if (out.length < 64) out += String(chunk);
    });
    child.once('error', () => finish(null));
    child.once('close', () => {
      const value = Number.parseFloat(out.trim());
      finish(Number.isFinite(value) && value > 0 ? value : null);
    });
  });
}

/**
 * 预先生成完整的 VOD HLS 清单：进度条从起播就显示完整时长、可任意拖动。
 * 分片边界依赖 ffmpeg 端的 -force_key_frames 强制每 LIBRARY_SEGMENT_SECONDS 一个关键帧；
 * 尚未生成的分片由 segment 路由等待，不结束清单则播放器不知道总时长。
 * duration 无效时返回 null，调用方回退到 ffmpeg 的渐进式 EVENT 清单。
 */
export function buildTranscodePlaylist(jobId: string, duration: number): string | null {
  if (!Number.isFinite(duration) || duration <= 0) return null;
  const count = Math.max(1, Math.ceil(duration / LIBRARY_SEGMENT_SECONDS - 1e-6));
  const lines = [
    '#EXTM3U',
    '#EXT-X-VERSION:6',
    `#EXT-X-TARGETDURATION:${LIBRARY_SEGMENT_SECONDS}`,
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-PLAYLIST-TYPE:VOD',
    '#EXT-X-INDEPENDENT-SEGMENTS',
  ];
  for (let i = 0; i < count; i++) {
    const start = i * LIBRARY_SEGMENT_SECONDS;
    const segDuration = i === count - 1
      ? Math.max(0.001, duration - start)
      : LIBRARY_SEGMENT_SECONDS;
    const name = `segment_${String(i).padStart(5, '0')}.ts`;
    lines.push(`#EXTINF:${segDuration.toFixed(6)},`);
    lines.push(`/api/library/transcode/segment?job=${encodeURIComponent(jobId)}&name=${encodeURIComponent(name)}`);
  }
  lines.push('#EXT-X-ENDLIST');
  return `${lines.join('\n')}\n`;
}

/** 等待并返回探测到的总时长（只在首次探测时阻塞，之后复用结果） */
export async function getTranscodeDuration(job: TranscodeJob): Promise<number | null> {
  if (job.durationSeconds !== undefined) return job.durationSeconds;
  const value = await (job.durationProbe ?? Promise.resolve(null));
  job.durationSeconds = value;
  return value;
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

async function createJob(filePath: string, cacheKey: string): Promise<TranscodeJob> {
  const id = randomUUID();
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'libretv-transcode-'));
  const playlistPath = path.join(directory, 'index.m3u8');
  const segmentPattern = path.join(directory, 'segment_%05d.ts');
  const args = [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-i', filePath,
    '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p',
    // 输出统一为 30fps CFR：帧时间戳对齐后，下面的强制关键帧恰好落在整 6 秒处，
    // 分片边界（及每片 EXTINF）可提前精确预测，才能生成完整的 VOD 清单
    '-r', '30',
    '-force_key_frames', `expr:gte(t,n_forced*${LIBRARY_SEGMENT_SECONDS})`,
    '-c:a', 'aac', '-b:a', '160k', '-ac', '2',
    '-max_muxing_queue_size', '2048',
    '-f', 'hls', '-start_number', '0', '-hls_time', String(LIBRARY_SEGMENT_SECONDS), '-hls_list_size', '0',
    '-hls_playlist_type', 'event', '-hls_flags', 'independent_segments+temp_file',
    '-hls_segment_filename', segmentPattern,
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
    process: child,
    createdAt: Date.now(),
    lastAccess: Date.now(),
  };
  jobsById.set(id, job);
  jobsByFile.set(cacheKey, job);
  job.durationProbe = probeDuration(filePath);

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

export async function getOrStartTranscode(filePath: string, size: number, modifiedAt: number): Promise<TranscodeJob> {
  await cleanupIdleJobs();
  const cacheKey = `${filePath}\0${size}\0${modifiedAt}`;
  const existing = jobsByFile.get(cacheKey);
  if (existing) {
    existing.lastAccess = Date.now();
    return existing;
  }
  const pending = pendingJobs.get(cacheKey);
  if (pending) return pending;

  const creating = createJob(filePath, cacheKey);
  pendingJobs.set(cacheKey, creating);
  try {
    return await creating;
  } finally {
    pendingJobs.delete(cacheKey);
  }
}

export async function waitForTranscodeReady(job: TranscodeJob): Promise<string> {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    job.lastAccess = Date.now();
    if (job.failure === 'ffmpeg-missing') {
      throw new LibraryTranscodeError('找不到 FFmpeg，请安装 FFmpeg 并设置 FFMPEG_PATH', 503);
    }
    if (job.failure === 'ffmpeg-failed') {
      throw new LibraryTranscodeError('FFmpeg 无法读取或转换这个视频文件', 502);
    }
    try {
      const playlist = await fs.readFile(job.playlistPath, 'utf8');
      const firstSegment = playlist.match(/^(segment_[\d]+\.ts)$/m)?.[1];
      if (firstSegment) {
        try {
          await fs.access(path.join(job.directory, firstSegment));
          return playlist;
        } catch { /* 等待第一个完整分片 */ }
      }
    } catch { /* FFmpeg 尚未创建清单 */ }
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
