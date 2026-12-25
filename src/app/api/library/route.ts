import fs from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { guardRequest, jsonError } from '@/lib/api-guard';
import { isVideoFile, LibraryPathError, resolveLibraryPath } from '@/lib/library';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const guarded = guardRequest(req);
  if (guarded) return guarded;

  const relativePath = new URL(req.url).searchParams.get('path') || '';
  try {
    const resolved = await resolveLibraryPath(relativePath);
    if (!resolved.stat.isDirectory()) return jsonError('该路径不是文件夹', 400);

    const dirents = await fs.readdir(resolved.absolutePath, { withFileTypes: true });
    const visible = dirents.filter((entry) => {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) return false;
      return entry.isDirectory() || (entry.isFile() && isVideoFile(entry.name));
    });
    visible.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
    });

    const entries = await Promise.all(visible.map(async (entry) => {
      const entryPath = relativePath ? `${relativePath}/${entry.name}` : entry.name;
      if (entry.isDirectory()) return { name: entry.name, path: entryPath, type: 'directory' as const };
      try {
        const stat = await fs.lstat(path.join(resolved.absolutePath, entry.name));
        if (!stat.isFile()) return null;
        return { name: entry.name, path: entryPath, type: 'video' as const, size: stat.size, modifiedAt: stat.mtimeMs };
      } catch {
        return null;
      }
    }));

    return NextResponse.json({ path: relativePath, entries: entries.filter((entry) => entry !== null) }, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    if (error instanceof LibraryPathError) return jsonError(error.message, error.status);
    return jsonError('读取媒体库目录失败', 500);
  }
}
