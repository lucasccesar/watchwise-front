import type { MovieVideo } from '../data-access/content-api.service';

const YOUTUBE_KEY = /^[a-zA-Z0-9_-]{11}$/;

function isYoutubeHostname(hostname: string): boolean {
  return hostname === 'youtube.com' || hostname.endsWith('.youtube.com') || hostname === 'youtu.be';
}

export function getExternalVideoUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

export function isYoutubeVideo(video: Pick<MovieVideo, 'key' | 'url'>): boolean {
  const url = getExternalVideoUrl(video.url);
  return url !== null && isYoutubeHostname(url.hostname) && YOUTUBE_KEY.test(video.key);
}

export function getYoutubeEmbedUrl(video: Pick<MovieVideo, 'key' | 'url'>): string | null {
  return isYoutubeVideo(video) ? `https://www.youtube-nocookie.com/embed/${video.key}?autoplay=1` : null;
}

export function getYoutubeThumbnailUrl(video: Pick<MovieVideo, 'key' | 'url'>): string | null {
  return isYoutubeVideo(video) ? `https://i.ytimg.com/vi/${video.key}/hqdefault.jpg` : null;
}

export function getVideoPlatformLabel(video: Pick<MovieVideo, 'url'>): string {
  const hostname = getExternalVideoUrl(video.url)?.hostname.replace(/^www\./, '') ?? '';
  if (isYoutubeHostname(hostname)) return 'YouTube';
  if (hostname === 'vimeo.com' || hostname.endsWith('.vimeo.com')) return 'Vimeo';
  if (hostname === 'dailymotion.com' || hostname.endsWith('.dailymotion.com')) return 'Dailymotion';
  return hostname;
}
