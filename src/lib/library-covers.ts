import path from 'node:path';

export const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif', '.bmp']);

/** 约定俗成的封面文件名（不含扩展名），按优先级排列 */
const COVER_STEM_PRIORITY = [
  'poster',
  'folder',
  'cover',
  'fanart',
  'thumb',
  'thumbnail',
  'default',
  'movie',
  'backdrop',
  'banner',
];

export function isImageFile(name: string): boolean {
  return IMAGE_EXTENSIONS.has(path.extname(name).toLowerCase());
}

function stripExtension(name: string): string {
  const ext = path.extname(name);
  return ext ? name.slice(0, -ext.length) : name;
}

function sortNatural(names: string[]): string[] {
  return [...names].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' }));
}

function visibleImages(fileNames: string[]): string[] {
  return fileNames.filter((name) => !name.startsWith('.') && isImageFile(name));
}

/**
 * 在一组图片中找与 targetName 对应的封面/缩略图：
 * 兼容 `Movie.mp4.jpg`（完整文件名 + 图片后缀）、`Movie.jpg`（去视频后缀同名）与
 * `Movie.chs.jpg` / `Movie-poster.png` 这类前缀形式。
 */
function findMatchingImage(imageNames: string[], targetName: string): string | null {
  const target = targetName.toLowerCase();
  const targetStem = stripExtension(targetName).toLowerCase();
  const exactFull = imageNames.find((name) => stripExtension(name).toLowerCase() === target);
  if (exactFull) return exactFull;
  const exactStem = imageNames.find((name) => stripExtension(name).toLowerCase() === targetStem);
  if (exactStem) return exactStem;
  const prefix = imageNames.find((name) => {
    const stem = stripExtension(name).toLowerCase();
    return (
      stem.startsWith(`${targetStem}.`) ||
      stem.startsWith(`${targetStem}-`) ||
      stem.startsWith(`${targetStem}_`) ||
      stem.startsWith(`${targetStem} `)
    );
  });
  return prefix ?? null;
}

/** 文件夹内部封面：优先 poster/folder/cover 等约定名，其次与文件夹同名，最后退到第一张图片 */
export function pickFolderCover(fileNames: string[], folderName?: string): string | null {
  const images = visibleImages(fileNames);
  if (images.length === 0) return null;
  const priorityOf = (name: string): number => {
    const index = COVER_STEM_PRIORITY.indexOf(stripExtension(name).toLowerCase());
    return index >= 0 ? index : Number.POSITIVE_INFINITY;
  };
  const sorted = sortNatural(images).sort((a, b) => priorityOf(a) - priorityOf(b));
  if (Number.isFinite(priorityOf(sorted[0]))) return sorted[0];
  if (folderName) {
    const matched = findMatchingImage(sorted, folderName);
    if (matched) return matched;
  }
  return sorted[0];
}

/** 视频缩略图：优先与视频文件同名的图片（如 Movie.mkv → Movie.mkv.jpg / Movie.jpg / Movie.chs.jpg） */
export function pickVideoThumbnail(fileNames: string[], videoFileName: string): string | null {
  const images = sortNatural(visibleImages(fileNames));
  if (images.length === 0) return null;
  return findMatchingImage(images, videoFileName);
}

/** 文件夹的同级封面：与文件夹同名的图片（如 Movie/ 旁的 Movie.jpg） */
export function pickSiblingFolderCover(fileNames: string[], folderName: string): string | null {
  const images = sortNatural(visibleImages(fileNames));
  if (images.length === 0) return null;
  return findMatchingImage(images, folderName);
}
