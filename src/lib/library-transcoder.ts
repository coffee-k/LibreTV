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
}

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
    '-c:a', 'aac', '-b:a', '160k', '-ac', '2',
    '-max_muxing_queue_size', '2048',
    '-f', 'hls', '-hls_time', '6', '-hls_list_size', '0',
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
