import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import fs from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { guardRequest, jsonError } from '@/lib/api-guard';
import { transcodeJobById, transcodeJobDirectory } from '@/lib/library-transcoder';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const sp = new URL(req.url).searchParams;
  const jobId = sp.get('job') || '';
  const name = sp.get('name') || '';
  if (!/^[\da-f-]{36}$/i.test(jobId) || !/^segment_\d+\.ts$/.test(name)) {
    return jsonError('无效的转换分片地址', 400);
  }
  const job = transcodeJobById(jobId);
  if (!job) return jsonError('转换任务已过期，请重新打开视频', 404);

  const directory = transcodeJobDirectory(job);
  const filePath = path.resolve(directory, name);
  if (!filePath.startsWith(`${directory}${path.sep}`)) return jsonError('无效的转换分片地址', 400);

  try {
    const stat = await fs.lstat(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) return jsonError('转换分片尚未就绪', 404);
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
