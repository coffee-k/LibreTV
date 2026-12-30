/**
 * 媒体库原生视频的整片预加载：
 * 浏览器对 HTTP Range 视频只缓冲前进几秒，进度条的已加载区永远填不满；
 * 后台按 Range 分块拉取完整文件拼成 Blob 后切到 Blob URL，即可完整加载并即时拖动。
 * 仅桌面端启用（移动端大文件 Blob 有内存风险），失败时静默回落流式播放。
 */

export const LIBRARY_STREAM_URL_RE = /\/api\/library\/stream(?:\?|$)/;

const CHUNK_SIZE = 16 * 1024 * 1024;
const MAX_PRELOAD_BYTES = 12 * 1024 * 1024 * 1024;

export function shouldFullPreload(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  if (/Android|iPhone|iPad|iPod/i.test(ua)) return false;
  // iPadOS 桌面 UA：触屏 Mac 判定
  if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) return false;
  return true;
}

export interface FullPreloadResult {
  blob: Blob;
  size: number;
  type: string;
}

export async function fetchLibraryFileAsBlob(
  url: string,
  signal?: AbortSignal,
  onProgress?: (loaded: number, total: number) => void
): Promise<FullPreloadResult> {
  const head = await fetch(url, { method: 'HEAD', signal, cache: 'no-store' });
  if (!head.ok) throw new Error(`预加载失败 (${head.status})`);
  const size = Number(head.headers.get('content-length') || '');
  const type = head.headers.get('content-type') || 'video/mp4';
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_PRELOAD_BYTES) {
    throw new Error('文件过大或大小未知，跳过整片预加载');
  }

  const parts: BlobPart[] = [];
  let loaded = 0;
  for (let start = 0; start < size; start += CHUNK_SIZE) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const end = Math.min(size - 1, start + CHUNK_SIZE - 1);
    const res = await fetch(url, {
      headers: { Range: `bytes=${start}-${end}` },
      signal,
      cache: 'no-store',
    });
    if (res.status !== 206) throw new Error(`预加载分段失败 (${res.status})`);
    const part = await res.blob();
    if (part.size !== end - start + 1) throw new Error('预加载分段长度异常');
    parts.push(part);
    loaded += part.size;
    onProgress?.(loaded, size);
  }
  return { blob: new Blob(parts, { type }), size, type };
}
