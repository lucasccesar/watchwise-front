import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, ViewEncapsulation, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SeriesInProgressPage } from '../../../diary/data-access/diary-api.service';
import { ResponsiveBannerComponent } from '../../../../shared/components/responsive-banner/responsive-banner.component';
import { ProfileSkeletonComponent } from '../../../../shared/components/page-skeleton/skeletons/profile-skeleton.component';
import { EpisodeRatingsMapItem } from '../../data-access/profile-api.service';
import { ProfileTab } from '../../state/profile-tab';
import type { ProfilePageMetadata } from '../../state/profile-tab';

@Component({
  selector: 'app-profile-episode-map',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  templateUrl: './profile-episode-map.component.html',
  styleUrls: ['./profile-episode-map-layout.css', './profile-episode-map.component.css'],
  imports: [RouterLink, DecimalPipe, ResponsiveBannerComponent, ProfileSkeletonComponent],
})
export class ProfileEpisodeMapComponent extends ProfileTab {
  protected readonly progress = signal<SeriesInProgressPage | null>(null);

  protected readonly episodeMap = signal<import('../../data-access/profile-api.service').EpisodeRatingsMap | null>(null);

  protected readonly episodeMapLoading = signal(false);

  protected progressPageNumbers(totalPages: number): Array<number | null> {
    if (totalPages <= 5) return Array.from({ length: Math.max(0, totalPages) }, (_, index) => index + 1);
    const current = this.currentPage();
    if (current <= 3) return [1, 2, 3, null, totalPages];
    if (current >= totalPages - 2) return [1, null, totalPages - 2, totalPages - 1, totalPages];
    return [1, null, current - 1, current, current + 1, null, totalPages];
  }

  protected pageHasNext(): boolean {
    return this.currentPageData()?.hasNext ?? false;
  }

  protected episodeMapProgress(item: EpisodeRatingsMapItem): number | null {
    const total = item.totalEpisodeCount;
    if (typeof total !== 'number' || total <= 0) return null;
    const watched = Math.max(0, item.watchedEpisodeCount ?? 0);
    if (watched === 0) return 0;
    return Math.min(100, Math.max(1, Math.floor((watched / total) * 100)));
  }

  protected episodeMapComplete(item: EpisodeRatingsMapItem): boolean {
    return typeof item.totalEpisodeCount === 'number'
      && item.totalEpisodeCount > 0
      && (item.watchedEpisodeCount ?? 0) >= item.totalEpisodeCount;
  }

  protected episodeMapSeriesCountLabel(): string {
    const count = this.episodeMap()?.totalElements ?? 0;
    return `${count.toLocaleString('pt-BR')} ${count === 1 ? 'série' : 'séries'}`;
  }

  protected episodeMapPageRangeLabel(): string {
    const data = this.episodeMap();
    if (!data || data.totalElements === 0) return 'Mostrando 0 de 0 séries';
    const start = (data.page - 1) * data.size + 1;
    const end = Math.min(data.page * data.size, data.totalElements);
    const format = (value: number) => value.toLocaleString('pt-BR');
    const seriesLabel = data.totalElements === 1 ? 'série' : 'séries';
    return `Mostrando ${format(start)}–${format(end)} de ${format(data.totalElements)} ${seriesLabel}`;
  }

  protected mapRoute(seriesTmdbId: string): string[] {
    return ['/users', this.username(), 'episode-ratings-map', seriesTmdbId];
  }

  protected loadSection(userId: string, preserveExisting = false): void {
    this.sectionRequest?.unsubscribe();
    this.sectionRequest = undefined;
    if (!preserveExisting) this.resetSectionData();

    this.episodeMapLoading.set(this.episodeMap() === null);
    this.readCurrentSection(userId, this.profileApi.getEpisodeMap(userId, this.currentPage(), 12),
      (data) => {
        this.episodeMap.set(data);
        this.episodeMapLoading.set(false);
      },
      (error) => {
        this.episodeMapLoading.set(false);
        this.handleError(error);
      });
  }

  protected override currentPageData(): ProfilePageMetadata | null {
    return this.episodeMap();
  }
  constructor() {
    super();
    this.start('episode-ratings-map');
  }
  protected resetSectionData(): void {
    this.progress.set(null);
    this.episodeMap.set(null);
    this.episodeMapLoading.set(false);
  }
}
