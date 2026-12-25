import fs from 'node:fs/promises';
import path from 'node:path';

export const VIDEO_EXTENSIONS = new Set([
  '.3g2', '.3gp', '.asf', '.avi', '.divx', '.flv', '.m1v', '.m2t', '.m2ts', '.m2v', '.m4v', '.mkv',
  '.mov', '.mp4', '.mpe', '.mpeg', '.mpg', '.mpv', '.mts', '.mxf', '.ogv', '.rm', '.rmvb', '.ts', '.vob',
  '.webm', '.wmv',
]);

export class LibraryPathError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

export function getLibraryRoot(): string | null {
  const configured = process.env.LIBRARY_ROOT?.trim();
  return configured ? path.resolve(configured) : null;
}

/** Resolve a slash-separated path under LIBRARY_ROOT, rejecting symlinks in every component. */
export async function resolveLibraryPath(relativePath: string): Promise<{ absolutePath: string; stat: Awaited<ReturnType<typeof fs.stat>> }> {
  const configuredRoot = getLibraryRoot();
  if (!configuredRoot) throw new LibraryPathError('尚未配置媒体库目录', 404);

  let root: string;
  try {
    root = await fs.realpath(configuredRoot);
  } catch {
    throw new LibraryPathError('媒体库目录不可用，请检查共享盘挂载状态', 500);
  }

  const rootStat = await fs.stat(root);
  if (!rootStat.isDirectory()) throw new LibraryPathError('媒体库路径不是目录', 500);

  if (relativePath.startsWith('/') || relativePath.startsWith('\\') || relativePath.includes('\0') || relativePath.includes('\\')) {
    throw new LibraryPathError('无效的媒体库路径', 400);
  }
  const segments = relativePath ? relativePath.split('/') : [];
  if (segments.some((segment) => !segment || segment === '.' || segment === '..')) {
    throw new LibraryPathError('无效的媒体库路径', 400);
  }

  let current = root;
  let currentStat = rootStat;
  try {
    for (let i = 0; i < segments.length; i++) {
      current = path.join(current, segments[i]);
      currentStat = await fs.lstat(current);
      if (currentStat.isSymbolicLink()) throw new LibraryPathError('媒体库不允许通过符号链接访问', 403);
      if (i < segments.length - 1 && !currentStat.isDirectory()) {
        throw new LibraryPathError('媒体库路径不存在', 404);
      }
    }
  } catch (error) {
    if (error instanceof LibraryPathError) throw error;
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'ENOTDIR') {
      throw new LibraryPathError('媒体库路径不存在', 404);
    }
    throw new LibraryPathError('无法读取媒体库路径', 403);
  }

  const resolved = path.resolve(current);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    throw new LibraryPathError('无效的媒体库路径', 403);
  }
  return { absolutePath: resolved, stat: currentStat };
}

export function isVideoFile(name: string): boolean {
  return VIDEO_EXTENSIONS.has(path.extname(name).toLowerCase());
}
