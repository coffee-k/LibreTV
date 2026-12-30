import { describe, expect, it } from 'vitest';
import {
  convertSubtitleToVtt,
  decodeSubtitleBytes,
  isSubtitleFile,
  rankSubtitleCandidates,
  subtitleMatchesVideo,
} from './library-subtitles';

describe('isSubtitleFile', () => {
  it('识别常见字幕扩展名（大小写不敏感）', () => {
    for (const name of ['a.srt', 'a.VTT', 'a.ass', 'a.SSA']) expect(isSubtitleFile(name)).toBe(true);
    for (const name of ['a.mp4', 'a.txt', 'a.srt.bak']) expect(isSubtitleFile(name)).toBe(false);
  });
});

describe('convertSubtitleToVtt', () => {
  it('SRT 转 VTT：去序号、数组分钟、逗号时间戳转点、保留 <i> 并去掉 <font>', () => {
    const srt = [
      '1',
      '00:00:01,500 --> 00:00:03,250',
      '<font color="#fff">第一行</font>',
      '<i>第二行</i>',
      '',
      '2',
      '00:00:04,000 --> 00:00:05,000',
      'A & B < 3',
    ].join('\r\n');
    const vtt = convertSubtitleToVtt(srt, '.srt');
    expect(vtt.startsWith('WEBVTT\n\n')).toBe(true);
    expect(vtt).toContain('00:00:01.500 --> 00:00:03.250');
    expect(vtt).toContain('第一行\n<i>第二行</i>');
    expect(vtt).toContain('A &amp; B &lt; 3');
    expect(vtt).not.toContain('font');
  });

  it('ASS 转 VTT：解析 Format 字段、替换 \\N、跳过绘图与注释', () => {
    const ass = [
      '[Script Info]',
      'Title: test',
      '',
      '[Events]',
      'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
      'Dialogue: 0,0:00:01.25,0:00:02.50,Default,,0,0,0,,{\\an8}你好\\N世界',
      'Comment: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,注释不应出现',
      'Dialogue: 0,0:00:05.00,0:00:06.00,Default,,0,0,0,,{\\p1}m 0 0 l 10 10',
    ].join('\n');
    const vtt = convertSubtitleToVtt(ass, '.ass');
    expect(vtt).toContain('00:00:01.250 --> 00:00:02.500');
    expect(vtt).toContain('你好\n世界');
    expect(vtt).not.toContain('注释');
    expect(vtt).not.toContain('m 0 0');
  });

  it('已是 WebVTT 时直接保留内容', () => {
    const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello';
    expect(convertSubtitleToVtt(vtt, '.vtt')).toBe(`${vtt}\n`);
  });

  it('带 BOM 的 SRT 也能正确转换', () => {
    const vtt = convertSubtitleToVtt('\uFEFF1\n00:00:01,000 --> 00:00:02,000\nHi', '.srt');
    expect(vtt).toContain('00:00:01.000 --> 00:00:02.000\nHi');
  });
});

describe('decodeSubtitleBytes', () => {
  it('UTF-8 与 GB18030 自动识别', () => {
    expect(decodeSubtitleBytes(new TextEncoder().encode('中文字幕'))).toBe('中文字幕');
    // “中文” 的 GBK 编码
    expect(decodeSubtitleBytes(Uint8Array.from([0xd6, 0xd0, 0xce, 0xc4]))).toBe('中文');
    expect(decodeSubtitleBytes(Uint8Array.from([0xff, 0xfe, 0x2d, 0x4e]))).toBe('中');
  });
});

describe('字幕匹配与排序', () => {
  it('同名与带语言后缀的字幕算匹配', () => {
    expect(subtitleMatchesVideo('Movie.mkv', 'Movie.srt')).toBe(true);
    expect(subtitleMatchesVideo('Movie.2020.mkv', 'Movie.2020.chs.srt')).toBe(true);
    expect(subtitleMatchesVideo('Movie.mkv', 'movie.zh-Hans.ass')).toBe(true);
    expect(subtitleMatchesVideo('Movie.mkv', 'Other.srt')).toBe(false);
  });

  it('同名匹配排在前面，其余按自然序', () => {
    const ranked = rankSubtitleCandidates('Movie.mkv', ['b.srt', 'Movie.en.srt', 'a.srt', 'Movie.chs.srt']);
    expect(ranked.map((r) => r.name)).toEqual(['Movie.chs.srt', 'Movie.en.srt', 'a.srt', 'b.srt']);
    expect(ranked[0].matched).toBe(true);
    expect(ranked[2].matched).toBe(false);
  });
});
