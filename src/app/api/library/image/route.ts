import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import path from 'node:path';
import { guardRequest, jsonError } from '@/lib/api-guard';
import { LibraryPathError, resolveLibraryPath } from '@/lib/library';
import { isImageFile } from '@/lib/library-covers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MIME_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
};

/** 读取媒体库里的封面/缩略图（登录鉴权，只允许图片扩展名） */
export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const imagePath = new URL(req.url).searchParams.get('path') || '';
  if (!imagePath) return jsonError('缺少图片路径', 400);
  if (!isImageFile(imagePath)) return jsonError('不支持的图片格式', 400);

  try {
    const resolved = await resolveLibraryPath(imagePath);
    if (!resolved.stat.isFile()) return jsonError('图片文件不存在', 404);
    const size = Number(resolved.stat.size);
    if (!Number.isSafeInteger(size) || size < 0) return jsonError('图片文件过大', 500);

    const stream = createReadStream(resolved.absolutePath);
    req.signal.addEventListener('abort', () => stream.destroy(), { once: true });
    return new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, {
      headers: {
        'Cache-Control': 'private, max-age=3600',
        'Content-Length': String(size),
        'Content-Type': MIME_TYPES[path.extname(imagePath).toLowerCase()] ?? 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    if (error instanceof LibraryPathError) return jsonError(error.message, error.status);
    return jsonError('读取图片失败', 500);
  }
}
