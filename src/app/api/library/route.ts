import fs from 'node:fs/promises';
import path from 'node:path';
import { NextResponse } from 'next/server';
import { guardRequest, jsonError } from '@/lib/api-guard';
import { isVideoFile, LibraryPathError, resolveLibraryPath } from '@/lib/library';
import { isImageFile, pickFolderCover, pickSiblingFolderCover, pickVideoThumbnail } from '@/lib/library-covers';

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

    const currentImageNames = dirents
      .filter((entry) => !entry.name.startsWith('.') && entry.isFile() && !entry.isSymbolicLink() && isImageFile(entry.name))
      .map((entry) => entry.name);
    const currentFolderCover = pickFolderCover(currentImageNames);
    const toRelativePath = (name: string) => (relativePath ? `${relativePath}/${name}` : name);

    const entries = await Promise.all(visible.map(async (entry) => {
      const entryPath = relativePath ? `${relativePath}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        // 文件夹封面：优先看文件夹内部的 poster/folder/cover 等，
        // 其次看下一层发行目录里的封面/缩略图，最后看同级同名图片
        let insideCover: string | null = null;
        let nestedCover: string | null = null;
        try {
          const childAbs = path.join(resolved.absolutePath, entry.name);
          const childDirents = await fs.readdir(childAbs, { withFileTypes: true });
          const imagesOf = (dirents: typeof childDirents) =>
            dirents
              .filter((child) => !child.name.startsWith('.') && child.isFile() && !child.isSymbolicLink() && isImageFile(child.name))
              .map((child) => child.name);
          insideCover = pickFolderCover(imagesOf(childDirents), entry.name);
          if (!insideCover) {
            const subdirs = childDirents
              .filter((child) => !child.name.startsWith('.') && child.isDirectory() && !child.isSymbolicLink())
              .map((child) => child.name)
              .sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' }))
              .slice(0, 8);
            const nested = await Promise.all(subdirs.map(async (subdir) => {
              try {
                const subDirents = await fs.readdir(path.join(childAbs, subdir), { withFileTypes: true });
                const subCover = pickFolderCover(imagesOf(subDirents), subdir);
                return subCover ? `${subdir}/${subCover}` : null;
              } catch {
                return null;
              }
            }));
            nestedCover = nested.find((value): value is string => Boolean(value)) ?? null;
          }
        } catch {
          /* 无法读取子目录时忽略封面 */
        }
        const siblingCover =
          insideCover || nestedCover ? null : pickSiblingFolderCover(currentImageNames, entry.name);
        const cover = insideCover
          ? `${entryPath}/${insideCover}`
          : nestedCover
            ? `${entryPath}/${nestedCover}`
            : siblingCover
              ? toRelativePath(siblingCover)
              : undefined;
        return { name: entry.name, path: entryPath, type: 'directory' as const, ...(cover ? { cover } : {}) };
      }
      try {
        const stat = await fs.lstat(path.join(resolved.absolutePath, entry.name));
        if (!stat.isFile()) return null;
        // 视频缩略图：同名图片优先，其次沿用当前文件夹的封面
        const coverName = pickVideoThumbnail(currentImageNames, entry.name) ?? currentFolderCover;
        const cover = coverName ? toRelativePath(coverName) : undefined;
        return {
          name: entry.name,
          path: entryPath,
          type: 'video' as const,
          size: stat.size,
          modifiedAt: stat.mtimeMs,
          ...(cover ? { cover } : {}),
        };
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
