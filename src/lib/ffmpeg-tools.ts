import path from 'node:path';

export function ffmpegPath(): string {
  return process.env.FFMPEG_PATH?.trim() || 'ffmpeg';
}

/** ffprobe 路径：优先 FFPROBE_PATH，其次 FFMPEG_PATH 同目录下的 ffprobe，最后查 PATH */
export function ffprobePath(): string {
  const explicit = process.env.FFPROBE_PATH?.trim();
  if (explicit) return explicit;
  const ffmpeg = process.env.FFMPEG_PATH?.trim();
  if (ffmpeg) {
    const base = path.basename(ffmpeg);
    if (/ffmpeg/i.test(base)) return path.join(path.dirname(ffmpeg), base.replace(/ffmpeg/i, 'ffprobe'));
  }
  return 'ffprobe';
}
