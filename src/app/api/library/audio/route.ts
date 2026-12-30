import { NextResponse } from 'next/server';
import { guardRequest, jsonError } from '@/lib/api-guard';
import { isVideoFile, LibraryPathError, resolveLibraryPath } from '@/lib/library';
import { probeMediaInfo } from '@/lib/library-media-probe';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 列出媒体库视频的音频轨（供播放页选择配音/语言） */
export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const videoPath = new URL(req.url).searchParams.get('path') || '';
  if (!videoPath) return jsonError('缺少视频路径', 400);

  try {
    const resolved = await resolveLibraryPath(videoPath);
    if (!resolved.stat.isFile() || !isVideoFile(videoPath)) return jsonError('视频文件不存在', 404);
    const info = await probeMediaInfo(
      resolved.absolutePath,
      Number(resolved.stat.size),
      Number(resolved.stat.mtimeMs)
    );
    // ffprobe 不可用时返回空列表：播放器仍可按原有方式播放
    return NextResponse.json(
      { tracks: info?.audioTracks ?? [] },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    if (error instanceof LibraryPathError) return jsonError(error.message, error.status);
    return jsonError('读取音轨信息失败', 500);
  }
}
