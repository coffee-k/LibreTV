import { describe, expect, it } from 'vitest';
import {
  isImageFile,
  pickFolderCover,
  pickSiblingFolderCover,
  pickVideoThumbnail,
} from './library-covers';

describe('isImageFile', () => {
  it('识别常见图片扩展名', () => {
    for (const name of ['a.jpg', 'a.JPEG', 'a.png', 'a.webp', 'a.bmp']) expect(isImageFile(name)).toBe(true);
    for (const name of ['a.mp4', 'a.srt', 'a.jpg.bak']) expect(isImageFile(name)).toBe(false);
  });
});

describe('pickFolderCover', () => {
  it('优先约定封面名 poster/folder/cover，而不是剧集缩略图', () => {
    const names = ['S01E01.jpg', 'S01E02.jpg', 'poster.jpg', 'README.txt'];
    expect(pickFolderCover(names, 'Show')).toBe('poster.jpg');
    expect(pickFolderCover(['folder.png', 'cover.jpg'], 'Show')).toBe('folder.png');
  });

  it('没有约定名时优先与文件夹同名的图片', () => {
    expect(pickFolderCover(['a.jpg', 'Movie.jpg', 'b.jpg'], 'Movie')).toBe('Movie.jpg');
  });

  it('都没有时退回自然序第一张图片；没有图片返回 null', () => {
    expect(pickFolderCover(['b.jpg', 'a.png'], 'Movie')).toBe('a.png');
    expect(pickFolderCover(['movie.mp4', '.DS_Store'], 'Movie')).toBeNull();
  });
});

describe('pickVideoThumbnail', () => {
  it('支持 Movie.mp4.jpg、Movie.jpg 与前缀形式', () => {
    expect(pickVideoThumbnail(['Movie.mp4.jpg'], 'Movie.mp4')).toBe('Movie.mp4.jpg');
    expect(pickVideoThumbnail(['Movie.jpg'], 'Movie.mkv')).toBe('Movie.jpg');
    expect(pickVideoThumbnail(['Movie.chs.jpg'], 'Movie.mkv')).toBe('Movie.chs.jpg');
    expect(pickVideoThumbnail(['Other.jpg'], 'Movie.mkv')).toBeNull();
  });
});

describe('pickSiblingFolderCover', () => {
  it('匹配与文件夹同名的同级图片', () => {
    expect(pickSiblingFolderCover(['Movie.jpg', 'poster.jpg'], 'Movie')).toBe('Movie.jpg');
    expect(pickSiblingFolderCover(['Movie-poster.png'], 'Movie')).toBe('Movie-poster.png');
    expect(pickSiblingFolderCover(['Other.jpg'], 'Movie')).toBeNull();
  });
});
