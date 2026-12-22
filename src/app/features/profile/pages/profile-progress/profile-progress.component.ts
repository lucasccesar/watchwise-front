import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, ViewEncapsulation, HostListener, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { map } from 'rxjs/operators';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ProgressSortBy, SeriesInProgressPage, SeriesInProgressRecord } from '../../../diary/data-access/diary-api.service';
import { ContentImageAction, ContentImageActionSelection, ContentImageActionsComponent, ContentListTarget } from '../../../../shared/components/content-image-actions/content-image-actions.component';
import { ResponsiveBannerComponent } from '../../../../shared/components/responsive-banner/responsive-banner.component';
import { ProfileSkeletonComponent } from '../../../../shared/components/page-skeleton/skeletons/profile-skeleton.component';
import { PostWatchRatingPromptComponent } from '../../../../shared/components/post-watch-rating-prompt/post-watch-rating-prompt.component';
import { progressMessages } from '../../../../shared/i18n/catalogs/progress.messages';
import { WatchLogDialogComponent } from '../../../../shared/components/watch-log-dialog/watch-log-dialog.component';
import { RatingDialogComponent, type RatingDialogSubmission } from '../../../../shared/components/rating-dialog/rating-dialog.component';
import { SeriesBulkWatchDialogComponent } from '../../../../shared/components/series-bulk-watch-dialog/series-bulk-watch-dialog.component';
import { ProfileWatchTab } from '../../state/profile-watch-tab';
import type { ProfilePageMetadata } from '../../state/profile-tab';

@Component({
  selector: 'app-profile-progress',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  templateUrl: './profile-progress.component.html',
  styleUrls: ['./profile-progress.component.css'],
  imports: [RouterLink, ContentImageActionsComponent, ResponsiveBannerComponent, ProfileSkeletonComponent, PostWatchRatingPromptComponent, WatchLogDialogComponent, RatingDialogComponent, SeriesBulkWatchDialogComponent],
})
export class ProfileProgressComponent extends ProfileWatchTab {

  protected readonly progressCopy = progressMessages;

  protected readonly progress = signal<SeriesInProgressPage | null>(null);

  protected readonly progressLoading = signal(false);

  protected readonly savingProgressSeriesId = signal<string | null>(null);

  protected readonly progressSort = signal<ProgressSortBy>('LAST_WATCHED');

  protected readonly progressSortOpen = signal(false);

  protected readonly progressSortOptions: Array<{ value: ProgressSortBy; label: string }> = [
    { value: 'LAST_WATCHED', label: this.copy.progressSortWatched },
    { value: 'LAST_RELEASED', label: this.copy.progressSortRelease },
    { value: 'REMAINING_EPISODES', label: this.copy.progressSortEpisodesLeft },
    { value: 'REMAINING_RUNTIME', label: this.copy.progressSortTimeLeft },
  ];

  protected readonly progressDirection = signal<'ASC' | 'DESC'>('DESC');

  protected readonly expandedProgress = signal<ReadonlySet<string>>(new Set());

  protected readonly progressPageSize = 6;

  protected readonly progressSkeletonItems = Array.from({ length: this.progressPageSize }, (_, index) => index);

  protected setProgressSort(value: string): void {
    if (value !== 'LAST_WATCHED' && value !== 'LAST_RELEASED' && value !== 'REMAINING_EPISODES' && value !== 'REMAINING_RUNTIME') return;
    this.progressSortOpen.set(false);
    if (this.progressSort() === value) return;
    this.progressSort.set(value);
    this.currentPage.set(1);
    this.loadSectionData();
    this.syncProfileUrl(true);
  }

  protected progressSortLabel(): string {
    return this.progressSortOptions.find((option) => option.value === this.progressSort())?.label ?? this.copy.progressSortWatched;
  }

  protected toggleProgressSort(): void {
    this.progressSortOpen.update((open) => !open);
  }

  @HostListener('document:click', ['$event'])
  protected closeProgressSortOutside(event: MouseEvent): void {
    if (!(event.target instanceof Element) || !event.target.closest('.profile-progress-sort-control')) {
      this.progressSortOpen.set(false);
    }
    this.activePosterMenu.set(null);
  }

  @HostListener('document:keydown.escape')
  protected closeProgressSortOnEscape(): void {
    this.progressSortOpen.set(false);
    this.activePosterMenu.set(null);
  }

  protected toggleProgressDirection(): void {
    this.progressDirection.update((direction) => direction === 'DESC' ? 'ASC' : 'DESC');
    this.currentPage.set(1);
    this.loadSectionData();
    this.syncProfileUrl(true);
  }

  protected profileProgressEpisodeListTarget(
    item: SeriesInProgressRecord,
    nextEpisode: NonNullable<SeriesInProgressRecord['nextEpisode']>,
  ): ContentListTarget {
    return {
      type: 'EPISODE',
      seriesTmdbId: item.seriesTmdbId,
      seasonNumber: nextEpisode.seasonNumber,
      episodeNumber: nextEpisode.episodeNumber,
    };
  }

  protected profileProgressEpisodeActions(
    item: SeriesInProgressRecord,
    nextEpisode: NonNullable<SeriesInProgressRecord['nextEpisode']>,
  ): readonly ContentImageAction[] {
    return [
      {
        id: 'mark-watched',
        label: this.homeCopy.markWatched,
        icon: 'check',
        disabled: nextEpisode.availableToWatch === false,
      },
      {
        id: 'drop-series',
        label: this.homeCopy.dropSeries,
        icon: 'ban',
        disabled: this.savingProgressSeriesId() === item.seriesTmdbId,
      },
    ];
  }

  protected handleProfileProgressEpisodeAction(
    item: SeriesInProgressRecord,
    nextEpisode: NonNullable<SeriesInProgressRecord['nextEpisode']>,
    selection: ContentImageActionSelection,
  ): void {
    this.activePosterMenu.set(null);
    if (selection.action.id === 'mark-watched') {
      if (this.followState() !== 'SELF' || nextEpisode.availableToWatch === false) return;
      const coordinates = `${this.homeCopy.seasonShort}${nextEpisode.seasonNumber} · ${this.homeCopy.episodeShort}${nextEpisode.episodeNumber}`;
      this.openProfileWatchDialog({
        type: 'EPISODE',
        contentId: null,
        tmdbId: null,
        seriesTmdbId: item.seriesTmdbId,
        seasonNumber: nextEpisode.seasonNumber,
        episodeNumber: nextEpisode.episodeNumber,
        title: item.seriesTitle || item.title || this.copy.unavailable,
        subtitle: `${coordinates} · ${nextEpisode.title || this.homeCopy.episode}`,
      }, selection.event, false);
    } else if (selection.action.id === 'drop-series') {
      if (this.followState() === 'SELF') this.dropProgressSeries(item.seriesTmdbId);
    }
  }

  private dropProgressSeries(seriesTmdbId: string): void {
    if (this.savingProgressSeriesId()) return;
    const isCurrent = this.captureProfileContext();
    this.savingProgressSeriesId.set(seriesTmdbId);
    this.contentApi.markSeriesDropped(seriesTmdbId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        if (!isCurrent()) return;
        this.savingProgressSeriesId.set(null);
        this.loadSectionData(true);
        this.toasts.success(this.homeCopy.seriesDropped);
      },
      error: (error: unknown) => {
        if (!isCurrent()) return;
        this.savingProgressSeriesId.set(null);
        this.handleProfileActionError(error);
      },
    });
  }

  protected toggleProgressSeasons(seriesTmdbId: string, event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.expandedProgress.update((expanded) => {
      const next = new Set(expanded);
      if (next.has(seriesTmdbId)) next.delete(seriesTmdbId);
      else next.add(seriesTmdbId);
      return next;
    });
  }

  protected progressSeasonsExpanded(seriesTmdbId: string): boolean {
    return this.expandedProgress().has(seriesTmdbId);
  }

  protected progressPageNumbers(totalPages: number): Array<number | null> {
    if (totalPages <= 5) return Array.from({ length: Math.max(0, totalPages) }, (_, index) => index + 1);
    const current = this.currentPage();
    if (current <= 3) return [1, 2, 3, null, totalPages];
    if (current >= totalPages - 2) return [1, null, totalPages - 2, totalPages - 1, totalPages];
    return [1, null, current - 1, current, current + 1, null, totalPages];
  }

  protected progressPercent(value: number | null | undefined): number {
    return typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.min(100, Math.max(0, value))) : 0;
  }

  protected progressEpisodeCoordinates(item: SeriesInProgressRecord): string {
    if (item.lastWatchedSeasonNumber === null || item.lastWatchedEpisodeNumber === null) return '';
    return `S${item.lastWatchedSeasonNumber} · E${item.lastWatchedEpisodeNumber}`;
  }

  protected watchedEpisodeRoute(item: import('../../../diary/data-access/diary-api.service').SeriesInProgressRecord): string[] | null {
    if (!item.seriesTmdbId || item.lastWatchedSeasonNumber === null || item.lastWatchedEpisodeNumber === null) return null;
    return this.episodeRoute(item.seriesTmdbId, item.lastWatchedSeasonNumber, item.lastWatchedEpisodeNumber);
  }

  protected progressRangeStart(data: SeriesInProgressPage): number {
    return data.totalElements ? (data.page - 1) * data.size + 1 : 0;
  }

  protected progressRangeEnd(data: SeriesInProgressPage): number {
    return Math.min(data.page * data.size, data.totalElements);
  }

  protected saveProfileRating(submission: RatingDialogSubmission): void {
    const target = this.profileRatingTarget();
    if (!target || this.profileRatingSaving() || this.profileRatingLoading() || this.profileRatingLoadError()) return;
    const isUpdatingSeriesRating = (target.type === 'SERIES' || target.type === 'SEASON')
      && target.viewerState.myRating !== null
      && target.viewerState.myRating !== undefined
      && submission.score !== null
      && (submission.score !== target.viewerState.myRating
        || (Boolean(submission.comment.trim()) && !target.reviewId && !target.viewerState.reviewIds?.[0]));
    if (isUpdatingSeriesRating && target.viewerState.currentRatingVersion == null) {
      this.toasts.error(this.copy.ratingVersionUnavailable);
      return;
    }
    const request = this.createProfileRatingRequest(target, submission);
    if (!request) return;
    const isCurrent = this.captureProfileContext();
    this.profileRatingSaving.set(true);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        if (!isCurrent()) return;
        this.profileRatingSaving.set(false);
        this.closeProfileRatingDialog();
        this.toasts.success(this.homeCopy.ratingSaved);
        this.loadSectionData(true);
      },
      error: (error: unknown) => {
        if (!isCurrent()) return;
        this.profileRatingSaving.set(false);
        if (error instanceof HttpErrorResponse && error.status === 409
          && (target.type === 'SERIES' || target.type === 'SEASON')) {
          this.toasts.error(this.copy.ratingConflict);
          return;
        }
        this.handleProfileActionError(error);
      },
    });
  }

  protected runtimeLabel(minutes: number | null | undefined): string {
    return minutes && minutes > 0 ? `${minutes} min` : '';
  }

  protected asText(value: number): string {
    return String(value);
  }

  protected loadSection(userId: string, preserveExisting = false): void {
    this.sectionRequest?.unsubscribe();
    this.sectionRequest = undefined;

    this.progressLoading.set(this.progress() === null);
    const isCurrent = this.captureProfileContext();
    const progressRequest = new Subscription();
    this.sectionRequest = progressRequest;
    progressRequest.add(this.diaryApi.getSeriesInProgress(userId, {
      page: this.currentPage(),
      size: this.progressPageSize,
      sortBy: this.progressSort(),
      direction: this.progressDirection(),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (data) => {
        if (!isCurrent() || this.sectionRequest !== progressRequest) return;
        const lastPage = Math.max(1, data.totalPages);
        if (data.page > lastPage) {
          this.currentPage.set(lastPage);
          this.syncProfileUrl(true);
          this.loadSection(userId, preserveExisting);
          return;
        }
        this.progress.set(this.withCompletedSeasonProgress(data));
        this.progressLoading.set(false);
        this.progressPageLoading.set(false);
        const currentExpanded = this.expandedProgress();
        const currentIds = new Set(data.content.map((series) => series.seriesTmdbId));
        const retained = preserveExisting ? [...currentExpanded].filter((id) => currentIds.has(id)) : [];
        this.expandedProgress.set(new Set(retained));
      },
      error: (error: unknown) => {
        if (!isCurrent() || this.sectionRequest !== progressRequest) return;
        this.progressLoading.set(false);
        this.progressPageLoading.set(false);
        if (preserveExisting) this.handleProfileActionError(error);
        else this.handleError(error);
      },
    }));
  }

  protected override currentPageData(): ProfilePageMetadata | null {
    return this.progress();
  }

  private withCompletedSeasonProgress(page: SeriesInProgressPage): SeriesInProgressPage {
    return {
      ...page,
      content: page.content.map((series) => ({
        ...series,
        seasonProgress: [
          ...(series.seasonProgress ?? []),
          ...(series.completedSeasonProgress ?? []),
        ].sort((first, second) => first.seasonNumber - second.seasonNumber),
      })),
    };
  }

  protected override applySectionQuery(value: (...names: string[]) => string | null): void {
    const progressSort = value('progressSort');
    this.progressSort.set(progressSort === 'LAST_WATCHED' || progressSort === 'LAST_RELEASED'
      || progressSort === 'REMAINING_EPISODES' || progressSort === 'REMAINING_RUNTIME'
      ? progressSort
      : 'LAST_WATCHED');
    const progressDirection = value('progressDirection');
    this.progressDirection.set(progressDirection === 'ASC' || progressDirection === 'DESC' ? progressDirection : 'DESC');
  }

  protected override sectionQueryParams(): Record<string, string | number | null> {
    const section = this.section();
    return {
      progressSort: this.progressSort() === 'LAST_WATCHED' ? null : this.progressSort(),
      progressDirection: this.progressDirection() === 'DESC' ? null : this.progressDirection(),
    };
  }

  protected override resetSectionNavigation(): void {
    this.progressSort.set('LAST_WATCHED');
    this.progressDirection.set('DESC');
  }
  constructor() {
    super();
    this.start('progress');
  }
  protected resetSectionData(): void {
    this.profileShareReviews.set([]);
    this.progress.set(null);
    this.progressLoading.set(false);
    this.expandedProgress.set(new Set());
    this.progressSortOpen.set(false);
    this.resetWatchActions();
    this.savingProgressSeriesId.set(null);
  }
}
