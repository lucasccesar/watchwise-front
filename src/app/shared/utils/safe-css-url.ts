const ALLOWED_URL_PATTERN = /^(https?:\/\/[^/\\]|\/(?![/\\])|data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);|blob:)/i;

export function safeCssUrl(url: string | null | undefined): string | null {
  const trimmed = url?.trim();
  if (!trimmed || !ALLOWED_URL_PATTERN.test(trimmed)) return null;
  if (/[\x00-\x1f\x7f]/.test(trimmed)) return null;
  return `url(${JSON.stringify(trimmed)})`;
}
