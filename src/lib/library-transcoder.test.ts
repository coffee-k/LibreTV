import { describe, expect, it } from 'vitest';
import { buildTranscodePlaylist } from './library-transcoder';

describe('buildTranscodePlaylist', () => {
  it('按 6 秒分片生成完整 VOD 清单，时长总和等于探测时长', () => {
    const playlist = buildTranscodePlaylist('11111111-2222-3333-4444-555555555555', 13.5);
    expect(playlist).not.toBeNull();
    const text = playlist as string;
    expect(text).toContain('#EXT-X-PLAYLIST-TYPE:VOD');
    expect(text).toContain('#EXT-X-ENDLIST');
    expect(text).toContain('#EXTINF:6.000000,');
    expect(text).toContain('#EXTINF:6.000000,');
    expect(text).toContain('#EXTINF:1.500000,');
    const extinf = [...text.matchAll(/#EXTINF:([\d.]+),/g)].map((m) => Number(m[1]));
    expect(extinf).toEqual([6, 6, 1.5]);
    expect(text).toContain('name=segment_00000.ts');
    expect(text).toContain('name=segment_00002.ts');
  });

  it('整秒时长不产生多余分片', () => {
    const playlist = buildTranscodePlaylist('job', 30) as string;
    const extinf = [...playlist.matchAll(/#EXTINF:([\d.]+),/g)].map((m) => Number(m[1]));
    expect(extinf).toEqual([6, 6, 6, 6, 6]);
  });

  it('无效时长返回 null（回退到渐进清单）', () => {
    expect(buildTranscodePlaylist('job', 0)).toBeNull();
    expect(buildTranscodePlaylist('job', Number.NaN)).toBeNull();
    expect(buildTranscodePlaylist('job', -1)).toBeNull();
  });
});
