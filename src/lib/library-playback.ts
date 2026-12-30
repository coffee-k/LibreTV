const NATIVE_LIBRARY_EXTENSIONS = new Set(['.mp4', '.m4v', '.webm']);

/** 媒体库图片（封面/缩略图）地址：同源鉴权接口 */
export function libraryImageUrl(relativePath: string): string {
  return `/api/library/image?path=${encodeURIComponent(relativePath)}`;
}

export function libraryPlaybackUrl(relativePath: string): string {
  const leaf = relativePath.split('/').at(-1) || '';
  const dot = leaf.lastIndexOf('.');
  const ext = dot < 0 ? '' : leaf.slice(dot).toLowerCase();
  const endpoint = NATIVE_LIBRARY_EXTENSIONS.has(ext)
    ? '/api/library/stream'
    : '/api/library/transcode';
  const params = new URLSearchParams({ path: relativePath });
  return `${endpoint}?${params.toString()}`;
}
