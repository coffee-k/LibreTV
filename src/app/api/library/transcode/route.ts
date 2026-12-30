import { NextResponse } from 'next/server';
import { guardRequest, jsonError } from '@/lib/api-guard';
import { isVideoFile, LibraryPathError, resolveLibraryPath } from '@/lib/library';
import { buildTranscodePlaylist, getOrStartTranscode, getTranscodeDuration, LibraryTranscodeError, waitForTranscodeReady } from '@/lib/library-transcoder';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const relativePath = new URL(req.url).searchParams.get('path') || '';
  if (!relativePath) return jsonError('缺少视频路径', 400);

  try {
    const resolved = await resolveLibraryPath(relativePath);
    if (!resolved.stat.isFile() || !isVideoFile(relativePath)) return jsonError('视频文件不存在', 404);
    const size = Number(resolved.stat.size);
    if (!Number.isSafeInteger(size) || size < 0) return jsonError('视频文件过大，无法转换', 500);
    const job = await getOrStartTranscode(resolved.absolutePath, size, Number(resolved.stat.mtimeMs));
    const playlist = await waitForTranscodeReady(job);
    // 优先返回完整的 VOD 清单：总时长从起播即完整，任意拖动由分片路由等待转换完成；
    // ffprobe 不可用时回退为 ffmpeg 当前生成的 EVENT 清单（时长会随转码逐渐增长）
    const duration = await getTranscodeDuration(job);
    const complete = duration ? buildTranscodePlaylist(job.id, duration) : null;
    const body = complete ?? playlist
      .split(/\r?\n/)
      .map((line) => {
        const name = line.trim();
        return /^segment_\d+\.ts$/.test(name)
          ? `/api/library/transcode/segment?job=${job.id}&name=${encodeURIComponent(name)}`
          : line;
      })
      .join('\n');

    return new NextResponse(body, {
      headers: {
        'Cache-Control': 'no-store',
        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
      },
    });
  } catch (error) {
    if (error instanceof LibraryPathError || error instanceof LibraryTranscodeError) {
      return jsonError(error.message, error.status);
    }
    return jsonError('启动本地视频转换失败', 500);
  }
}
