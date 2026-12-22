import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, ViewEncapsulation, computed, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { map } from 'rxjs/operators';
import { ResponsiveBannerComponent } from '../../../../shared/components/responsive-banner/responsive-banner.component';
import { ShareCardModel } from '../../../../shared/components/share-preview/share-preview.component';
import { EpisodeRatingsGrid } from '../../data-access/profile-api.service';
import { ProfileTab } from '../../state/profile-tab';

type EpisodeRating = EpisodeRatingsGrid['episodes'][number];

@Component({
  selector: 'app-profile-episode-map-show',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  templateUrl: './profile-episode-map-show.component.html',
  styleUrls: ['./profile-episode-map-show-layout.css', './profile-episode-map-show.component.css'],
  imports: [RouterLink, ResponsiveBannerComponent, DecimalPipe],
})
export class ProfileEpisodeMapShowComponent extends ProfileTab {
  protected openSharePreview(event?: Event): void {
    this.shell.sharePreview.set({
      model: this.mapShareModel,
      url: this.shareUrl(),
      returnFocusTarget: (event?.currentTarget as HTMLElement | null) ?? null,
    });
  }

  protected readonly episodeGrid = signal<import('../../data-access/profile-api.service').EpisodeRatingsGrid | null>(null);

  protected readonly mapRatingMode = signal<'PERSONAL' | 'COMMUNITY'>('PERSONAL');

  protected readonly communityRatingRanges = ['≥ 9.7', '9.0–9.6', '8.0–8.9', '7.0–7.9', '6.0–6.9', '5.0–5.9', '4.0–4.9', '3.0–3.9', '< 3.0'];

  protected readonly mapShareModel = computed<ShareCardModel>(() => {
    const grid = this.episodeGrid();
    const profile = this.profile();
    const { seasons, episodeNumbers } = this.episodeGridIndex();
    const createRatingsMatrix = (isCommunity: boolean) => ({
      columnLabels: seasons.map((season) => `T${season.seasonNumber}`),
      rowLabels: episodeNumbers.map((episodeNumber) => `E${episodeNumber}`),
      cells: episodeNumbers.map((episodeNumber) => seasons.map((season) => {
        const episode = this.episodeAt(episodeNumber, season.seasonNumber);
        return episode ? (isCommunity ? episode.averageScore : episode.score) : null;
      })),
      averages: seasons.map((season) => {
        const rated = season.episodes.filter((episode) => isCommunity
          ? episode.averageScore !== null && episode.ratingCount > 0
          : episode.score !== null);
        if (!rated.length) return null;
        if (isCommunity) {
          const count = rated.reduce((sum, episode) => sum + episode.ratingCount, 0);
          return count ? rated.reduce((sum, episode) => sum + (episode.averageScore ?? 0) * episode.ratingCount, 0) / count : null;
        }
        return rated.reduce((sum, episode) => sum + (episode.score ?? 0), 0) / rated.length;
      }),
    });
    const myRatings = createRatingsMatrix(false);
    const averageRatings = createRatingsMatrix(true);
    return {
      kind: 'ratings-map',
      title: grid?.title || this.copy.unavailable,
      subtitle: this.copy.mapTitle,
      description: `Como ${profile?.name || profile?.username || this.username()} avaliou cada episódio, temporada por temporada.`,
      authorName: profile?.name || profile?.username || this.username(),
      username: profile?.username || this.username(),
      avatarUrl: profile?.profilePicture,
      backgroundUrl: this.imageUrl(grid?.backdropPath, 'w1280') || this.imageUrl(grid?.posterPath, 'w780'),
      ratingsMatrix: myRatings,
      ratingsMapVariants: { MY: myRatings, AVERAGE: averageRatings },
    };
  });

  protected readonly shareUrl = computed(() => {
    const seriesTmdbId = this.episodeGrid()?.seriesTmdbId;
    const path = '/users/' + encodeURIComponent(this.username()) + '/episode-ratings-map';
    return this.absoluteProfileUrl(seriesTmdbId ? path + '/' + encodeURIComponent(seriesTmdbId) : path);
  });

  protected setMapRatingMode(mode: 'PERSONAL' | 'COMMUNITY'): void {
    if (this.mapRatingMode() === mode) return;
    this.mapRatingMode.set(mode);
    this.syncProfileUrl(true);
  }

  protected mapRatingLegendRange(index: number, personalRange: string): string {
    return this.mapRatingMode() === 'COMMUNITY'
      ? this.communityRatingRanges[index] ?? personalRange
      : personalRange;
  }

  protected mapOverallRatingLabel(): string {
    const grid = this.episodeGrid();
    const average = grid?.overallAverageScore?.toFixed(1) ?? this.copy.noRating;
    const count = this.copy.ratingCount.replace('{count}', String(grid?.overallRatingCount ?? 0));
    return `${this.copy.overallAverage}: ${average} · ${count}`;
  }

  private mapEpisodeValue(episode: EpisodeRating): number | null {
    return this.mapRatingMode() === 'PERSONAL' ? episode.score : episode.averageScore;
  }

  private mapEpisodeText(episode: EpisodeRating): string {
    const value = this.mapEpisodeValue(episode);
    return value === null ? '' : this.mapRatingMode() === 'PERSONAL' ? String(Math.round(value)) : value.toFixed(1);
  }

  private mapEpisodeBucket(episode: EpisodeRating): number {
    const value = this.mapEpisodeValue(episode);
    return this.mapRatingBucket(value, this.mapRatingMode() === 'PERSONAL');
  }

  private mapRatingBucket(value: number | null, roundPersonalScore: boolean): number {
    if (value === null) return 0;
    const rating = roundPersonalScore && this.mapRatingMode() === 'PERSONAL' ? Math.round(value) : value;
    if (this.mapRatingMode() === 'COMMUNITY' && rating >= 9.7) return 10;
    if (this.mapRatingMode() === 'PERSONAL' && rating >= 10) return 10;
    if (rating >= 9) return 9;
    if (rating >= 8) return 8;
    if (rating >= 7) return 7;
    if (rating >= 6) return 6;
    if (rating >= 5) return 5;
    if (rating >= 4) return 4;
    if (rating >= 3) return 3;
    return 2;
  }

  private mapEpisodeLabel(episode: EpisodeRating): string {
    const identity = `T${episode.seasonNumber} · E${episode.episodeNumber}`;
    const value = this.mapEpisodeValue(episode);
    if (value === null) return `${identity} · ${this.copy.noRating}`;
    if (this.mapRatingMode() === 'PERSONAL') return `${identity} · ${this.copy.rating} ${this.mapEpisodeText(episode)}`;
    return `${identity} · ${this.copy.communityEpisodeAverage.replace('{rating}', value.toFixed(1)).replace('{count}', String(episode.ratingCount))}`;
  }

  private episodeSeasonAverageValue(episodes: readonly EpisodeRating[]): number | null {
    const community = this.mapRatingMode() === 'COMMUNITY';
    let total = 0;
    let count = 0;
    for (const episode of episodes) {
      const value = community ? episode.averageScore : episode.score;
      if (value === null || (community && episode.ratingCount === 0)) continue;
      total += value;
      count++;
    }
    return count ? total / count : null;
  }

  private readonly episodeGridIndex = computed(() => {
    const grouped = new Map<number, EpisodeRating[]>();
    const episodeNumbers = new Set<number>();
    const cells = new Map<string, EpisodeRating>();
    for (const episode of this.episodeGrid()?.episodes ?? []) {
      if (episode.seasonNumber === null || episode.episodeNumber === null) continue;
      const season = grouped.get(episode.seasonNumber) ?? [];
      season.push(episode);
      grouped.set(episode.seasonNumber, season);
      episodeNumbers.add(episode.episodeNumber);
      const key = `${episode.seasonNumber}:${episode.episodeNumber}`;
      if (!cells.has(key)) cells.set(key, episode);
    }
    const seasons = [...grouped.entries()]
      .sort(([left], [right]) => left - right)
      .map(([seasonNumber, episodes]) => ({ seasonNumber, episodes: episodes.sort((left, right) => (left.episodeNumber ?? 0) - (right.episodeNumber ?? 0)) }));
    return { seasons, episodeNumbers: [...episodeNumbers].sort((left, right) => left - right), cells };
  });

  protected readonly episodeMapView = computed(() => {
    const seriesTmdbId = this.episodeGrid()?.seriesTmdbId ?? '';
    const index = this.episodeGridIndex();
    const seasons = index.seasons.map(({ seasonNumber, episodes }) => {
      const averageValue = this.episodeSeasonAverageValue(episodes);
      const rounded = averageValue === null ? null : Math.round(averageValue * 10) / 10;
      const averageText = rounded === null ? '—' : rounded.toFixed(1);
      return {
        seasonNumber,
        averageValue,
        averageText,
        averageBucket: this.mapRatingBucket(rounded, false),
        averageLabel: `${this.copy.seasonAverage} ${seasonNumber}: ${averageText}`,
      };
    });
    const rows = index.episodeNumbers.map((episodeNumber) => ({
      episodeNumber,
      cells: seasons.map(({ seasonNumber }) => {
        const episode = this.episodeAt(episodeNumber, seasonNumber);
        return episode ? {
          seasonNumber,
          route: this.episodeRoute(seriesTmdbId, seasonNumber, episodeNumber),
          text: this.mapEpisodeText(episode),
          bucket: this.mapEpisodeBucket(episode),
          label: this.mapEpisodeLabel(episode),
        } : null;
      }),
    }));
    return { seasons, rows };
  });

  private episodeAt(episodeNumber: number, seasonNumber: number): EpisodeRating | null {
    return this.episodeGridIndex().cells.get(`${seasonNumber}:${episodeNumber}`) ?? null;
  }

  protected loadSection(userId: string, preserveExisting = false): void {
    this.sectionRequest?.unsubscribe();
    this.sectionRequest = undefined;
    if (!preserveExisting) this.resetSectionData();

    const id = this.route.snapshot.paramMap.get('seriesTmdbId');
    if (!id) { this.status.set('error'); return; }
    this.readCurrentSection(userId, this.profileApi.getEpisodeGrid(userId, id),
      (data) => this.episodeGrid.set(data));
  }

  protected override applySectionQuery(value: (...names: string[]) => string | null): void {
    this.mapRatingMode.set(value('mapRatingMode') === 'COMMUNITY' ? 'COMMUNITY' : 'PERSONAL');
  }

  protected override sectionQueryParams(): Record<string, string | number | null> {
    const section = this.section();
    return {
      mapRatingMode: section === 'episode-ratings-map-show' && this.mapRatingMode() !== 'PERSONAL' ? this.mapRatingMode() : null,
    };
  }

  protected override resetSectionNavigation(): void {
    this.mapRatingMode.set('PERSONAL');
  }
  constructor() {
    super();
    this.start('episode-ratings-map-show');
  }
  protected resetSectionData(): void {
    this.episodeGrid.set(null);
  }
}
