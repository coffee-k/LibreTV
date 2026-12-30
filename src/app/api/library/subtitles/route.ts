import fs from 'node:fs/promises';
import { NextResponse } from 'next/server';
import { guardRequest, jsonError } from '@/lib/api-guard';
import { isVideoFile, LibraryPathError, resolveLibraryPath } from '@/lib/library';
import { isSubtitleFile, rankSubtitleCandidates } from '@/lib/library-subtitles';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 列出与视频同目录的字幕文件（同名优先），供播放页默认载入与切换 */
export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const videoPath = new URL(req.url).searchParams.get('path') || '';
  if (!videoPath) return jsonError('缺少视频路径', 400);

  try {
    const resolved = await resolveLibraryPath(videoPath);
    if (!resolved.stat.isFile() || !isVideoFile(videoPath)) return jsonError('视频文件不存在', 404);

    const slash = videoPath.lastIndexOf('/');
    const dirRel = slash >= 0 ? videoPath.slice(0, slash) : '';
    const videoName = slash >= 0 ? videoPath.slice(slash + 1) : videoPath;
    const parent = await resolveLibraryPath(dirRel);

    const dirents = await fs.readdir(parent.absolutePath, { withFileTypes: true });
    const names = dirents
      .filter((entry) =>
        !entry.name.startsWith('.') &&
        entry.isFile() &&
        !entry.isSymbolicLink() &&
        isSubtitleFile(entry.name)
      )
      .map((entry) => entry.name);

    const subtitles = rankSubtitleCandidates(videoName, names).map((entry, index) => ({
      name: entry.name,
      path: dirRel ? `${dirRel}/${entry.name}` : entry.name,
      // 默认载入同名匹配（无匹配时取排序后的第一个）字幕
      default: index === 0,
    }));

    return NextResponse.json({ subtitles }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    if (error instanceof LibraryPathError) return jsonError(error.message, error.status);
    return jsonError('读取字幕列表失败', 500);
  }
}
