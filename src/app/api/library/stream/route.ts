import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { NextResponse } from 'next/server';
import { guardRequest, jsonError } from '@/lib/api-guard';
import { isVideoFile, LibraryPathError, resolveLibraryPath } from '@/lib/library';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MIME_TYPES: Record<string, string> = {
  '.3g2': 'video/3gpp2',
  '.3gp': 'video/3gpp',
  '.asf': 'video/x-ms-asf',
  '.avi': 'video/x-msvideo',
  '.divx': 'video/divx',
  '.flv': 'video/x-flv',
  '.m1v': 'video/mpeg',
  '.m2t': 'video/mp2t',
  '.m2ts': 'video/mp2t',
  '.m2v': 'video/mpeg',
  '.m4v': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
  '.mp4': 'video/mp4',
  '.mpe': 'video/mpeg',
  '.mpeg': 'video/mpeg',
  '.mpg': 'video/mpeg',
  '.mpv': 'video/mpeg',
  '.mts': 'video/mp2t',
  '.mxf': 'application/mxf',
  '.ogv': 'video/ogg',
  '.rm': 'video/vnd.rn-realvideo',
  '.rmvb': 'video/vnd.rn-realvideo',
  '.ts': 'video/mp2t',
  '.vob': 'video/mpeg',
  '.webm': 'video/webm',
  '.wmv': 'video/x-ms-wmv',
};

const RETRYABLE_OPEN_ERRORS = new Set(['EAGAIN', 'EBUSY', 'ESTALE']);

async function openReadStream(
  filePath: string,
  start: number,
  end: number,
  signal: AbortSignal
) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal.aborted) throw new DOMException('请求已取消', 'AbortError');
    const stream = createReadStream(filePath, { start, end });
    try {
      await new Promise<void>((resolve, reject) => {
        const onOpen = () => {
          stream.off('error', onError);
          resolve();
        };
        const onError = (error: NodeJS.ErrnoException) => {
          stream.off('open', onOpen);
          reject(error);
        };
        stream.once('open', onOpen);
        stream.once('error', onError);
      });
      return stream;
    } catch (error) {
      stream.destroy();
      const code = (error as NodeJS.ErrnoException).code;
      if (!code || !RETRYABLE_OPEN_ERRORS.has(code) || attempt === 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
    }
  }
  throw new Error('无法打开视频文件');
}

async function streamFile(req: Request, headOnly: boolean): Promise<Response> {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const relativePath = new URL(req.url).searchParams.get('path') || '';
  if (!relativePath) return jsonError('缺少视频路径', 400);

  try {
    const resolved = await resolveLibraryPath(relativePath);
    if (!resolved.stat.isFile() || !isVideoFile(relativePath)) return jsonError('视频文件不存在', 404);

    const size = Number(resolved.stat.size);
    if (!Number.isSafeInteger(size) || size < 0) return jsonError('视频文件过大，无法读取', 500);
    let start = 0;
    let end = Math.max(0, size - 1);
    let status = 200;
    const range = req.headers.get('range');
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (!match || size === 0 || (!match[1] && !match[2])) {
        return new NextResponse(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
      }
      if (!match[1]) {
        const suffixLength = Number(match[2]);
        if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
          return new NextResponse(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
        }
        start = Math.max(0, size - suffixLength);
      } else {
        start = Number(match[1]);
        if (!Number.isSafeInteger(start) || start >= size) {
          return new NextResponse(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
        }
      }
      if (match[2]) {
        end = Number(match[2]);
        if (!Number.isSafeInteger(end) || end < start) {
          return new NextResponse(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
        }
        end = Math.min(end, size - 1);
      } else {
        end = size - 1;
      }
      status = 206;
    }

    const headers = new Headers({
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, no-store',
      'Content-Length': String(size === 0 ? 0 : end - start + 1),
      'Content-Type': MIME_TYPES[requireExtension(relativePath)] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(relativePath.split('/').at(-1) || 'video')}`,
    });
    if (status === 206) headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
    if (headOnly || size === 0) return new Response(null, { status, headers });

    const stream = await openReadStream(resolved.absolutePath, start, end, req.signal);
    req.signal.addEventListener('abort', () => stream.destroy(), { once: true });
    const body = Readable.toWeb(stream) as ReadableStream<Uint8Array>;
    return new Response(body, { status, headers });
  } catch (error) {
    if (error instanceof LibraryPathError) return jsonError(error.message, error.status);
    const code = (error as NodeJS.ErrnoException).code;
    if (code && RETRYABLE_OPEN_ERRORS.has(code)) {
      return jsonError('共享盘暂时无法打开这个视频文件，请检查共享盘连接或文件是否正在写入、被远端占用', 503);
    }
    return jsonError('读取视频文件失败', 500);
  }
}

function requireExtension(relativePath: string): string {
  const last = relativePath.split('/').at(-1) || '';
  const dot = last.lastIndexOf('.');
  return dot < 0 ? '' : last.slice(dot).toLowerCase();
}

export async function GET(req: Request) {
  return streamFile(req, false);
}

export async function HEAD(req: Request) {
  return streamFile(req, true);
}
