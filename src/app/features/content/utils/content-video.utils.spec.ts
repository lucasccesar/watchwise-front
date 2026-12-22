import { describe, expect, it } from 'vitest';
import { getVideoPlatformLabel, getYoutubeEmbedUrl, getYoutubeThumbnailUrl, isYoutubeVideo } from './content-video.utils';

describe('content video URLs', () => {
  it('builds privacy-enhanced embeds and thumbnails for a recognized YouTube video', () => {
    const video = { key: 'dQw4w9WgXcQ', url: 'https://m.youtube.com/watch?v=dQw4w9WgXcQ' };
    expect(isYoutubeVideo(video)).toBe(true);
    expect(getVideoPlatformLabel(video)).toBe('YouTube');
    expect(getYoutubeEmbedUrl(video)).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1');
    expect(getYoutubeThumbnailUrl(video)).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
  });

  it.each([
    { key: 'dQw4w9WgXcQ', url: 'javascript:alert(1)' },
    { key: '../evil', url: 'https://youtube.com/watch?v=x' },
    { key: 'dQw4w9WgXcQ', url: 'https://youtube.com.example/path' },
    { key: 'dQw4w9WgXcQ', url: 'ftp://youtube.com/path' },
  ])('rejects invalid keys, protocols and hosts', (video) => {
    expect(isYoutubeVideo(video)).toBe(false);
    expect(getYoutubeEmbedUrl(video)).toBeNull();
    expect(getYoutubeThumbnailUrl(video)).toBeNull();
  });
});
