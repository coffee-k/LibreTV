import { describe, expect, it } from 'vitest';
import {
  buildAudioPlaylist,
  buildMultiAudioMasterPlaylist,
  buildTranscodePlaylist,
  videoBitrateForResolution,
} from './library-transcoder';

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

  it('多音轨视频清单使用 video 前缀', () => {
    const playlist = buildTranscodePlaylist('job', 12, 'video') as string;
    expect(playlist).toContain('name=video_00000.ts');
    expect(playlist).toContain('name=video_00001.ts');
    expect(playlist).not.toContain('segment_');
  });
});

describe('buildAudioPlaylist', () => {
  it('音频分片按 floor(时长/6)+1 计算，含尾部小片与 audio 前缀', () => {
    const playlist = buildAudioPlaylist('job', 12, 1) as string;
    const extinf = [...playlist.matchAll(/#EXTINF:([\d.]+),/g)].map((m) => Number(m[1]));
    expect(extinf).toEqual([6, 6, 0.001]);
    expect(playlist).toContain('name=audio1_00000.ts');
    expect(playlist).toContain('name=audio1_00002.ts');
    expect(playlist).toContain('#EXT-X-ENDLIST');
  });

  it('非整秒时长最后一片为余数', () => {
    const playlist = buildAudioPlaylist('job', 13.5, 0) as string;
    const extinf = [...playlist.matchAll(/#EXTINF:([\d.]+),/g)].map((m) => Number(m[1]));
    expect(extinf).toEqual([6, 6, 1.5]);
  });
});

describe('buildMultiAudioMasterPlaylist', () => {
  const tracks = [
    { index: 0, codec: 'eac3', language: 'fre', title: 'French (France)', default: true },
    { index: 1, codec: 'eac3', language: 'eng', title: 'English (United States)', default: false },
  ];

  it('为每条音轨生成 EXT-X-MEDIA，并只标记一个 DEFAULT', () => {
    const master = buildMultiAudioMasterPlaylist('job-1', tracks, { width: 3840, height: 1744 });
    expect(master).toContain('#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="French (France)",DEFAULT=YES,AUTOSELECT=YES,CHANNELS="2",LANGUAGE="fre",URI="/api/library/transcode/playlist?job=job-1&stream=audio0"');
    expect(master).toContain('NAME="English (United States)",DEFAULT=NO');
    expect(master).toContain('stream=audio1');
    expect(master).toContain('#EXT-X-STREAM-INF:BANDWIDTH=8000000,AUDIO="aud",RESOLUTION=3840x1744');
    expect(master).toContain('stream=video');
    expect((master.match(/DEFAULT=YES/g) || []).length).toBe(1);
  });

  it('没有显式默认轨时把第一条标为默认', () => {
    const master = buildMultiAudioMasterPlaylist('job-2', [
      { index: 0, codec: null, language: null, title: null, default: false },
      { index: 1, codec: null, language: 'chi', title: null, default: false },
    ]);
    expect(master).toContain('NAME="音轨 1",DEFAULT=YES');
    expect(master).toContain('NAME="中文",DEFAULT=NO');
    expect(master).not.toContain('RESOLUTION=');
  });
});

describe('videoBitrateForResolution', () => {
  it('按分辨率给出硬件编码码率档位', () => {
    expect(videoBitrateForResolution(3840, 1744).base).toBe('8M');
    expect(videoBitrateForResolution(1920, 1080).base).toBe('5M');
    expect(videoBitrateForResolution(1280, 720).base).toBe('3M');
    expect(videoBitrateForResolution(640, 360).base).toBe('1500k');
    expect(videoBitrateForResolution(null, null).base).toBe('1500k');
  });
});
