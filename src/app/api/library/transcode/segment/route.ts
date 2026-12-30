import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import fs from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { guardRequest, jsonError } from '@/lib/api-guard';
import { transcodeJobById, transcodeJobDirectory } from '@/lib/library-transcoder';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 分片尚未转码完成时的最长等待：完整 VOD 清单允许用户提前拖到任意位置 */
const SEGMENT_WAIT_TIMEOUT_MS = 10 * 60_000;
const SEGMENT_WAIT_INTERVAL_MS = 200;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const sp = new URL(req.url).searchParams;
  const jobId = sp.get('job') || '';
  const name = sp.get('name') || '';
  if (!/^[\da-f-]{36}$/i.test(jobId) || !/^(?:segment|video|audio\d+)_\d{5}\.ts$/.test(name)) {
    return jsonError('无效的转换分片地址', 400);
  }
  const job = transcodeJobById(jobId);
  if (!job) return jsonError('转换任务已过期，请重新打开视频', 404);

  const directory = transcodeJobDirectory(job);
  const filePath = path.resolve(directory, name);
  if (!filePath.startsWith(`${directory}${path.sep}`)) return jsonError('无效的转换分片地址', 400);

  const deadline = Date.now() + SEGMENT_WAIT_TIMEOUT_MS;
  let stat: Awaited<ReturnType<typeof fs.lstat>> | null = null;
  while (!stat) {
    try {
      const current = await fs.lstat(filePath);
      if (current.isFile() && !current.isSymbolicLink()) {
        stat = current;
        break;
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code && code !== 'ENOENT') return jsonError('转换分片读取失败', 500);
    }
    if (req.signal.aborted) return new NextResponse(null, { status: 499 });
    if (job.failure === 'ffmpeg-missing') {
      return jsonError('找不到 FFmpeg，请安装 FFmpeg 并设置 FFMPEG_PATH', 503);
    }
    if (job.failure === 'ffmpeg-failed') {
      return jsonError('FFmpeg 转换失败，文件可能无法读取或包含不支持的媒体轨', 502);
    }
    // ffmpeg 已结束但分片仍不存在：清单里的分片序号超出实际输出（或转换提前停止）
    if (job.finishedAt) return jsonError('转换分片不存在', 404);
    if (Date.now() >= deadline) return jsonError('等待转换分片超时，请稍后重试', 504);
    transcodeJobById(jobId); // 刷新任务活跃时间，避免等待期间被空闲清理
    await sleep(SEGMENT_WAIT_INTERVAL_MS);
  }

  try {
    const stream = createReadStream(filePath);
    req.signal.addEventListener('abort', () => stream.destroy(), { once: true });
    return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, {
      headers: {
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-store',
        'Content-Length': String(stat.size),
        'Content-Type': 'video/mp2t',
      },
    });
  } catch {
    return NextResponse.json({ error: '转换分片读取失败' }, { status: 500 });
  }
}
