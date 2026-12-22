import { describe, expect, it } from 'vitest';
import { formatReleaseTime, parseCalendarDate, parseTimestampSafe, toLocalDateKey } from './date';
import { formatPtBrNumber, formatPtBrScore, formatPtBrShortDate } from './formatters';
import { safeCssUrl } from './safe-css-url';
import { toContentListTarget } from './content-list-target';

describe('shared utilities', () => {
  it('formats local YYYY-MM-DD without UTC day shift', () => {
    expect(toLocalDateKey(new Date(2026, 11, 22, 23, 45, 0))).toBe('2026-12-22');
    const parsed = parseCalendarDate('2026-05-01T23:59:59Z');
    expect(parsed?.getFullYear()).toBe(2026);
    expect(parsed?.getMonth()).toBe(4);
    expect(parsed?.getDate()).toBe(1);
    expect(parseCalendarDate('not-a-date')).toBeNull();
    expect(parseTimestampSafe('invalid')).toBeNull();
  });

  it('safely formats valid HH:mm release times and returns null for malformed values', () => {
    expect(formatReleaseTime('08:30')).toBe('08:30');
    expect(formatReleaseTime('08:30:00')).toBe('08:30');
    expect(formatReleaseTime('2026-05-01T08:30:00Z')).toBeNull();
    expect(formatReleaseTime('99:99')).toBeNull();
  });

  it('formats pt-BR numbers, scores, and dates using cached Intl formatters', () => {
    expect(formatPtBrNumber(1234)).toBe('1.234');
    expect(formatPtBrScore(8.5)).toBe('8,5');
    expect(formatPtBrShortDate('2026-05-01', 'N/A')).toContain('2026');
    expect(formatPtBrShortDate('invalid', 'N/A')).toBe('N/A');
  });

  it('sanitizes CSS background URLs against quotes, parentheses, and unsafe schemes', () => {
    expect(safeCssUrl('https://image.tmdb.org/t/p/w1280/abc.jpg')).toBe('url("https://image.tmdb.org/t/p/w1280/abc.jpg")');
    expect(safeCssUrl('https://example.test/a")b.jpg')).toBe('url("https://example.test/a\\")b.jpg")');
    expect(safeCssUrl('javascript:alert(1)')).toBeNull();
    expect(safeCssUrl('data:text/html,<script>')).toBeNull();
    expect(safeCssUrl('data:image/png;base64,AAAA')).toBe('url("data:image/png;base64,AAAA")');
  });

  it('builds ContentListTarget for MOVIE, SERIES, SEASON, and EPISODE', () => {
    expect(toContentListTarget({ type: 'MOVIE', tmdbId: '10', contentId: 'c1' })).toEqual({ type: 'MOVIE', tmdbId: '10', contentId: 'c1' });
    expect(toContentListTarget({ type: 'EPISODE', seriesTmdbId: '20', seasonNumber: 1, episodeNumber: 2, contentId: 'c2' }))
      .toEqual({ type: 'EPISODE', seriesTmdbId: '20', seasonNumber: 1, episodeNumber: 2, contentId: 'c2' });
    expect(toContentListTarget({ type: 'PERSON', tmdbId: '99' })).toBeNull();
  });
});
