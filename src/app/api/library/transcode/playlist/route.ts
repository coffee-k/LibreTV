import { NextResponse } from 'next/server';
import { guardRequest, jsonError } from '@/lib/api-guard';
import {
  buildAudioPlaylist,
  buildTranscodePlaylist,
  transcodeJobById,
} from '@/lib/library-transcoder';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 多音轨 HLS 的子清单：stream=video 或 stream=audioN */
export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const sp = new URL(req.url).searchParams;
  const jobId = sp.get('job') || '';
  const stream = sp.get('stream') || '';
  if (!/^[\da-f-]{36}$/i.test(jobId)) return jsonError('无效的转换地址', 400);
  const job = transcodeJobById(jobId);
  if (!job) return jsonError('转换任务已过期，请重新打开视频', 404);
  const duration = job.durationSeconds;
  if (!duration) return jsonError('无法获取视频时长，请稍后重试', 503);

  let body: string | null = null;
  if (stream === 'video') {
    body = buildTranscodePlaylist(job.id, duration, 'video');
  } else {
    const match = /^audio(\d+)$/.exec(stream);
    if (!match) return jsonError('无效的流标识', 400);
    const audioIndex = Number(match[1]);
    if (audioIndex >= job.audioTracks.length) return jsonError('音轨不存在', 404);
    body = buildAudioPlaylist(job.id, duration, audioIndex);
  }
  if (!body) return jsonError('生成清单失败', 500);

  return new NextResponse(body, {
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
    },
  });
}
