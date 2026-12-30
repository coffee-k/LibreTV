import fs from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { guardRequest, jsonError } from '@/lib/api-guard';
import { LibraryPathError, resolveLibraryPath } from '@/lib/library';
import {
  convertSubtitleToVtt,
  decodeSubtitleBytes,
  isSubtitleFile,
  MAX_SUBTITLE_BYTES,
} from '@/lib/library-subtitles';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 读取媒体库字幕并统一转为 WebVTT（UTF-8），供浏览器 <track> / ArtPlayer 加载 */
export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const subtitlePath = new URL(req.url).searchParams.get('path') || '';
  if (!subtitlePath) return jsonError('缺少字幕路径', 400);
  if (!isSubtitleFile(subtitlePath)) return jsonError('不支持的字幕格式', 400);

  try {
    const resolved = await resolveLibraryPath(subtitlePath);
    if (!resolved.stat.isFile()) return jsonError('字幕文件不存在', 404);
    if (resolved.stat.size > MAX_SUBTITLE_BYTES) return jsonError('字幕文件过大', 413);

    const bytes = await fs.readFile(resolved.absolutePath);
    const text = decodeSubtitleBytes(bytes);
    const vtt = convertSubtitleToVtt(text, path.extname(subtitlePath));
    return new NextResponse(vtt, {
      headers: {
        'Cache-Control': 'private, max-age=60',
        'Content-Type': 'text/vtt; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    if (error instanceof LibraryPathError) return jsonError(error.message, error.status);
    return jsonError('读取字幕文件失败', 500);
  }
}
