import type { ContentListTarget } from '../components/content-image-actions/content-image-actions.component';

export interface ContentListTargetCard {
  type?: string | null;
  tmdbId?: string | null;
  seriesTmdbId?: string | null;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
  contentId?: string | null;
}

export function toContentListTarget(card: ContentListTargetCard | null | undefined): ContentListTarget | null {
  if (!card?.type) return null;
  if (card.type === 'MOVIE' && card.tmdbId) {
    return { type: 'MOVIE', tmdbId: card.tmdbId, contentId: card.contentId ?? null };
  }
  const seriesId = card.tmdbId || card.seriesTmdbId;
  if (card.type === 'SERIES' && seriesId) {
    return { type: 'SERIES', tmdbId: seriesId, contentId: card.contentId ?? null };
  }
  if (card.type === 'SEASON' && card.seriesTmdbId && card.seasonNumber != null) {
    return { type: 'SEASON', seriesTmdbId: card.seriesTmdbId, seasonNumber: card.seasonNumber, contentId: card.contentId ?? null };
  }
  if (card.type === 'EPISODE' && card.seriesTmdbId && card.seasonNumber != null && card.episodeNumber != null) {
    return {
      type: 'EPISODE',
      seriesTmdbId: card.seriesTmdbId,
      seasonNumber: card.seasonNumber,
      episodeNumber: card.episodeNumber,
      contentId: card.contentId ?? null,
    };
  }
  return null;
}
