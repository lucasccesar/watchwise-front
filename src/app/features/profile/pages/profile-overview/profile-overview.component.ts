import { DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { AfterViewInit, ChangeDetectionStrategy, Component, ViewEncapsulation, ElementRef, QueryList, ViewChild, ViewChildren, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CdkDrag, CdkDragHandle, CdkDropList, moveItemInArray, type CdkDragDrop } from '@angular/cdk/drag-drop';
import { firstValueFrom, forkJoin, of, Subject, Subscription, switchMap, timer } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DiaryRecord } from '../../../diary/data-access/diary-api.service';
import { SearchApiService, SearchContentView, SearchView } from '../../../search-content/data-access/search-api.service';
import { type ContentReviewSource } from '../../../content/data-access/content-api.service';
import { ContentImageAction, ContentImageActionSelection, ContentImageActionsComponent, ContentListTarget } from '../../../../shared/components/content-image-actions/content-image-actions.component';
import { DialogBackdropComponent } from '../../../../shared/components/dialog-backdrop/dialog-backdrop.component';
import { ProfileSkeletonComponent } from '../../../../shared/components/page-skeleton/skeletons/profile-skeleton.component';
import { PostWatchRatingPromptComponent } from '../../../../shared/components/post-watch-rating-prompt/post-watch-rating-prompt.component';
import { ModalFocusDirective } from '../../../../shared/directives/modal-focus.directive';
import { ShareCardModel, type ShareProfileContentType, type ShareProfileContentVariant } from '../../../../shared/components/share-preview/share-preview.component';
import { ShareReviewDialogComponent, type ShareReviewDialogCopy, type ShareReviewDialogModel } from '../../../../shared/components/share-review-dialog/share-review-dialog.component';
import { ProfileContentCard, ProfileContentMode, ProfileDiaryPreview, ProfileSummary, ProfileSummaryTopFiveEntry, TopFiveContentType, TopFiveEntry } from '../../data-access/profile-api.service';
import { movieMessages } from '../../../content/i18n/movie.messages';
import { resolveRating, type RatingSource } from '../../../../shared/utils/community-rating';
import { episodeContentNavigationState } from '../../../../shared/utils/episode-content-route';
import { WatchLogDialogComponent } from '../../../../shared/components/watch-log-dialog/watch-log-dialog.component';
import { RatingDialogComponent, type RatingDialogSubmission } from '../../../../shared/components/rating-dialog/rating-dialog.component';
import { SeriesBulkWatchDialogComponent } from '../../../../shared/components/series-bulk-watch-dialog/series-bulk-watch-dialog.component';
import { ProfileWatchTab, type ProfileActionContent, type ProfileActionViewerState, type ProfileRatingDialogTarget, type ProfileShareReviewRecord } from '../../state/profile-watch-tab';

type ResolvedTopFive = TopFiveEntry & { hasWatched: boolean; viewerHasWatched: boolean | null; card: ProfileContentCard | null; title: string; posterPath: string | null; backdropPath: string | null; releaseYear: number | null; averageScore: number | null; ratingSource: RatingSource; viewerRating: number | null | undefined; viewerReview: string | null; contentType: 'MOVIE' | 'SERIES' };

type TopFiveSearchRequest = { query: string; scope: 'MOVIE' | 'SERIES' };

type TopFiveSearchResult = { request: TopFiveSearchRequest; response: SearchView } | { request: TopFiveSearchRequest; error: unknown } | null;

type RecentSeriesCard = {
  activityId: string;
  contentId: string | null;
  canShareReview: boolean;
  hasWatched: boolean | null;
  viewerRating: number | null | undefined;
  seriesTmdbId: string;
  title: string;
  posterPath: string | null;
  backdropPath: string | null;
  releaseYear: number | null;
  watchedEpisodeCount: number;
  episodeCount: number | null;
  lastWatchedDate: string | null;
  score: number | null;
  currentRatingVersion: number | null;
  reviewIds: string[];
  lastWatchNumber: number | null;
  canEditRating: boolean;
};

@Component({
  selector: 'app-profile-overview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  templateUrl: './profile-overview.component.html',
  styleUrls: ['./profile-overview.component.css', './profile-overview-layout.css', './profile-overview-responsive.css'],
  imports: [DecimalPipe, RouterLink, CdkDrag, CdkDragHandle, CdkDropList, ContentImageActionsComponent, DialogBackdropComponent, ModalFocusDirective, ProfileSkeletonComponent, ShareReviewDialogComponent, PostWatchRatingPromptComponent, WatchLogDialogComponent, RatingDialogComponent, SeriesBulkWatchDialogComponent],
})
export class ProfileOverviewComponent extends ProfileWatchTab implements AfterViewInit {

  protected openSharePreview(event?: Event): void {
    this.profileShareVariants.set({});
    this.shell.sharePreview.set({
      model: this.shareModel,
      url: this.shareUrl(),
      returnFocusTarget: (event?.currentTarget as HTMLElement | null) ?? null,
      requestVariant: type => this.loadProfileShareVariant(type),
    });
  }

  protected loadProfileShareVariant(type: ShareProfileContentType): void {
    const current = this.profileShareVariants()[type];
    if (current?.status === 'ready' || current?.status === 'loading') return;
    const profile = this.profile();
    if (!profile) return;

    const userId = profile.id;
    const isCurrent = this.captureProfileContext();
    this.profileShareVariants.update((variants) => ({
      ...variants,
      [type]: { status: 'loading', items: [], recentItems: [] },
    }));
    this.profileApi.getSummary(userId, type === 'MOVIE' ? 'MOVIE' : 'EPISODE').pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (summary) => {
        if (!isCurrent()) return;
        this.profileShareVariants.update((variants) => ({
          ...variants,
          [type]: this.profileShareVariantFor(summary, type),
        }));
      },
      error: (error: unknown) => {
        if (!isCurrent() || this.handleSessionError(error)) return;
        this.profileShareVariants.update((variants) => ({
          ...variants,
          [type]: { status: 'error', items: [], recentItems: [] },
        }));
      },
    });
  }

  protected readonly shareReviewCopy: ShareReviewDialogCopy = movieMessages['pt-BR'];

  protected readonly profileOverviewLoading = signal(false);

  protected readonly summary = signal<ProfileSummary | null>(null);

  protected readonly profileOverviewGenreCounts = computed(() =>
    [...(this.summary()?.genreCounts ?? [])]
      .sort((first, second) => second.count - first.count)
      .slice(0, 6),
  );

  protected readonly recentMovieEntries = signal<DiaryRecord[]>([]);

  protected readonly recentEpisodeEntries = signal<DiaryRecord[]>([]);

  protected readonly profileShareVariants = signal<Partial<Record<ShareProfileContentType, ShareProfileContentVariant>>>({});

  protected readonly shareReviewDialogModel = signal<ShareReviewDialogModel | null>(null);

  protected readonly shareReviewDialogReturnFocus = signal<HTMLElement | null>(null);

  protected readonly recentReviewLikeBusyIds = signal<ReadonlySet<string>>(new Set());

  private overviewUserId: string | null = null;
  private backdropRequested = false;
  private backdropRequest?: Subscription;
  private readonly latestMovieReviewBackdropPath = signal<string | null | undefined>(undefined);

  protected readonly episodeStillPaths = signal<Record<string, string>>({});

  protected readonly summarySlide = signal(0);

  protected readonly hoveredProfileGenreIndex = signal<number | null>(null);

  protected readonly profileGenreMinimumWidths = signal<number[]>([]);

  protected readonly hoveredOverviewRatingIndex = signal<number | null>(null);

  protected readonly topFive = signal<ResolvedTopFive[]>([]);

  protected readonly topFiveEditorOpen = signal(false);

  protected readonly topFiveEditorItems = signal<ResolvedTopFive[]>([]);

  protected readonly topFiveSaving = signal(false);

  protected readonly topFiveSearchOpen = signal(false);

  protected readonly topFiveSearchQuery = signal('');

  protected readonly topFiveSearchLoading = signal(false);

  protected readonly topFiveSearchResults = signal<SearchContentView[]>([]);

  protected readonly topFiveSearchError = signal<string | null>(null);

  protected readonly topFiveEmptySlots = computed(() => Array.from(
    { length: Math.max(0, 5 - this.topFiveEditorItems().length) },
    (_, index) => this.topFiveEditorItems().length + index + 1,
  ));

  protected readonly topFiveDisplayEmptySlots = computed(() => Array.from(
    { length: Math.max(0, 5 - this.topFive().length) },
    (_, index) => this.topFive().length + index + 1,
  ));

  protected readonly topFiveEditorOpener = signal<HTMLElement | null>(null);

  protected readonly topFiveEditorDragStartDelay = { touch: 150, mouse: 0 };

  private profileOverviewRequest?: Subscription;

  private episodeStillsRequest?: Subscription;

  @ViewChild('summaryGrid') private summaryGrid?: ElementRef<HTMLElement>;

  @ViewChild('topFiveSearchInput') private topFiveSearchInput?: ElementRef<HTMLInputElement>;

  @ViewChild('topFiveEditorSave') private topFiveEditorSave?: ElementRef<HTMLButtonElement>;

  @ViewChildren('profileGenreLabel') private profileGenreLabels!: QueryList<ElementRef<HTMLElement>>;

  private profileGenreLabelObserver: ResizeObserver | null = null;

  private profileGenreLabelChanges?: Subscription;

  protected readonly ratingScores = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

  protected readonly overviewRatingsDistribution = computed(() => {
    if (this.mode() === 'MOVIE') return this.summary()?.ratingsDistribution ?? [];
    return this.summary()?.episodeRatings?.distribution ?? [];
  });

  protected readonly ratingBarsView = computed(() => {
    const counts = new Map<number, number>();
    let maximum = 1;
    let total = 0;
    for (const { score, count } of this.overviewRatingsDistribution()) {
      if (!counts.has(score)) counts.set(score, count);
      maximum = Math.max(maximum, count);
      total += count;
    }
    const bars = this.ratingScores.map((score) => {
      const count = counts.get(score) ?? 0;
      const countLabel = this.copy.ratingCount.replace('{count}', String(count));
      return {
        score,
        countLabel,
        label: `${this.copy.rating} ${score}: ${countLabel}`,
        height: count ? `${Math.max(3, Math.round((count / maximum) * 100))}%` : '0%',
      };
    });
    return { total, bars };
  });

  protected readonly overviewRatingsSummary = computed(() => {
    if (this.mode() === 'MOVIE') return this.summary()?.ratingsSummary ?? null;
    return this.summary()?.episodeRatings ?? null;
  });

  protected readonly recentSeriesItems = computed<RecentSeriesCard[]>(() => {
    return (this.summary()?.recentActivity ?? [])
      .filter((activity) => String(activity.type ?? activity.content?.type ?? activity.card?.type ?? '').toUpperCase() === 'SERIES')
      .map((activity) => {
        const card = activity.card;
        const seriesTmdbId = activity.content?.tmdbId
          ?? activity.content?.seriesTmdbId
          ?? activity.tmdbId
          ?? activity.seriesTmdbId
          ?? card?.tmdbId
          ?? card?.seriesTmdbId;
        if (!card || !seriesTmdbId) return null;
        const hasOwnerWatched = activity.source !== 'DROPPED_ENTRY' || (activity.timesWatched ?? 0) > 0;
        const hasWatched = this.profileViewerWatched(
          card.viewerState?.watchStatus,
          this.isOwnProfile() ? hasOwnerWatched : null,
        );
        const lastWatchNumber = activity.timesWatched ?? card.viewerState?.lastWatchNumber ?? null;
        const currentWatchNumber = card.viewerState?.lastWatchNumber ?? activity.timesWatched ?? null;
        const watchedEpisodeCount = activity.watchedEpisodeCount ?? 0;
        return {
          activityId: activity.id,
          contentId: activity.content?.id ?? null,
          canShareReview: hasWatched === true,
          hasWatched,
          viewerRating: activity.score ?? this.profileViewerRating(card.viewerState?.myRating, null),
          seriesTmdbId: String(seriesTmdbId),
          title: card.title || this.copy.unavailable,
          posterPath: card.customPosterUrl || card.posterPath || null,
          backdropPath: card.backdropPath ?? null,
          releaseYear: card.releaseYear ?? null,
          watchedEpisodeCount,
          episodeCount: hasWatched === true ? activity.watchedEpisodeCount ?? null : card.numberOfEpisodes ?? null,
          lastWatchedDate: activity.activityDate ?? activity.watchedDate ?? activity.lastWatchedDate ?? null,
          score: activity.score ?? card.viewerState?.myRating ?? null,
          currentRatingVersion: card.viewerState?.currentRatingVersion ?? null,
          reviewIds: card.viewerState?.reviewIds ?? [],
          lastWatchNumber,
          canEditRating: lastWatchNumber !== null && lastWatchNumber === currentWatchNumber,
        };
      })
      .filter((item): item is RecentSeriesCard => item !== null)
      .sort((a, b) => (b.lastWatchedDate || '').localeCompare(a.lastWatchedDate || ''))
      .slice(0, 6);
  });

  protected readonly recentReviewComment = (review: ProfileDiaryPreview): string | null =>
    review.comment || null;

  protected recentReviewTitle(review: ProfileDiaryPreview): string {
    const type = review.content?.type?.toUpperCase();
    if (type === 'EPISODE' || type === 'SEASON') {
      return review.seriesTitle || this.recentReviewSeriesTitle(review) || review.card?.title || this.copy.unavailable;
    }
    return review.card?.title || this.copy.unavailable;
  }

  protected recentReviewPoster(review: ProfileDiaryPreview): string | null {
    return this.imageUrl(review.customPosterUrl || review.card?.posterPath);
  }

  protected recentReviewDate(review: ProfileDiaryPreview): string | null {
    const type = review.content?.type?.toUpperCase();
    return type === 'SERIES'
      ? review.activityDate || review.watchedDate || null
      : review.watchedDate || review.activityDate || null;
  }

  protected recentReviewContext(review: ProfileDiaryPreview): string {
    const content = review.content;
    const type = content?.type?.toUpperCase();
    const year = review.card?.releaseYear ? String(review.card.releaseYear) : '';
    if (type === 'EPISODE') {
      const coordinates = [
        content?.seasonNumber !== null && content?.seasonNumber !== undefined ? `S${content.seasonNumber}` : null,
        content?.episodeNumber !== null && content?.episodeNumber !== undefined ? `E${content.episodeNumber}` : null,
      ].filter(Boolean).join(' · ');
      return review.seriesTitle || this.recentReviewSeriesTitle(review)
        ? [coordinates, review.card?.title || ''].filter(Boolean).join(' · ')
        : coordinates;
    }
    if (type === 'SEASON') {
      const season = content?.seasonNumber !== null && content?.seasonNumber !== undefined
        ? `${this.copy.season} ${content.seasonNumber}`
        : this.copy.season;
      return [season, year].filter(Boolean).join(' · ');
    }
    return year;
  }

  protected readonly canToggleRecentReviewLike = (review: ProfileDiaryPreview): boolean =>
    this.recentReviewLikeSource(review) !== null && typeof review.likedByMe === 'boolean';

  protected isRecentReviewLikeBusy(reviewId: string): boolean {
    return this.recentReviewLikeBusyIds().has(reviewId);
  }

  protected toggleRecentReviewLike(review: ProfileDiaryPreview): void {
    const source = this.recentReviewLikeSource(review);
    if (!source || typeof review.likedByMe !== 'boolean' || this.isRecentReviewLikeBusy(review.id)) return;

    const liked = !review.likedByMe;
    this.updateRecentReviewLikeState(review.id, liked);
    this.recentReviewLikeBusyIds.update((current) => new Set(current).add(review.id));
    this.contentApi.setReviewLike(review.id, source, liked)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => this.finishRecentReviewLikeRequest(review.id),
        error: () => {
          this.updateRecentReviewLikeState(review.id, !liked);
          this.finishRecentReviewLikeRequest(review.id);
          this.toasts.error(this.copy.likeError);
        },
      });
  }

  private recentReviewLikeSource(review: ProfileDiaryPreview): ContentReviewSource | null {
    if (review.source === 'DIARY_ENTRY') return 'DIARY';
    if (review.source === 'CONTENT_REVIEW') return 'CONTENT_REVIEW';
    return null;
  }

  private updateRecentReviewLikeState(reviewId: string, liked: boolean): void {
    this.summary.update((summary) => summary ? {
      ...summary,
      recentReviews: summary.recentReviews.map((review) => {
        if (review.id !== reviewId || review.likedByMe === liked) return review;
        return {
          ...review,
          likedByMe: liked,
          likesCount: Math.max(0, (review.likesCount ?? 0) + (liked ? 1 : -1)),
        };
      }),
    } : summary);
  }

  private finishRecentReviewLikeRequest(reviewId: string): void {
    this.recentReviewLikeBusyIds.update((current) => {
      const next = new Set(current);
      next.delete(reviewId);
      return next;
    });
  }

  protected readonly profileHeroBackdrop = computed(() => {
    if (this.status() !== 'ready') return undefined;
    const profile = this.profile();
    if (!profile) return undefined;
    if (profile.banner) return profile.banner;
    return this.summary()?.recentReviews?.find(review => review.card?.backdropPath)?.card?.backdropPath
      ?? this.latestMovieReviewBackdropPath();
  });

  protected readonly shareModel = computed<ShareCardModel>(() => {
    const profile = this.profile();
    const heroBackdrop = this.profileHeroBackdrop();
    const contentType: ShareProfileContentType = this.mode() === 'MOVIE' ? 'MOVIE' : 'SERIES';
    const currentVariant = this.profileShareVariantFor(this.summary(), contentType);
    const profileContentVariants = {
      ...this.profileShareVariants(),
      [contentType]: this.profileShareVariants()[contentType] ?? currentVariant,
    };
    return {
      kind: 'profile',
      title: profile?.name || profile?.username || this.username(),
      subtitle: `@${profile?.username ?? this.username()}`,
      authorName: profile?.name || profile?.username || 'Watchwise',
      username: profile?.username || this.username(),
      avatarUrl: profile?.profilePicture,
      backgroundUrl: heroBackdrop === undefined
        ? null
        : this.imageUrl(heroBackdrop ?? 'https://image.tmdb.org/t/p/w{size}/dg3OindVAGZBjlT3xYKqIAdukPL.jpg', 'w1280'),
      description: profile?.description,
      items: currentVariant.items,
      recentItems: currentVariant.recentItems,
      profileContentType: contentType,
      profileContentVariants,
    };
  });

  protected readonly shareUrl = computed(() => this.absoluteProfileUrl('/users/' + encodeURIComponent(this.username())));

  protected listTargetForContent(content: {
    id?: string | null;
    type?: string | null;
    tmdbId?: string | null;
    seriesTmdbId?: string | null;
    seasonNumber?: number | null;
    episodeNumber?: number | null;
  } | null): ContentListTarget | null {
    if (!content) return null;
    const type = content.type?.toUpperCase();
    if (type === 'MOVIE' && content.tmdbId) return { type, tmdbId: content.tmdbId, contentId: content.id };
    if (type === 'SERIES' && (content.tmdbId || content.seriesTmdbId)) return { type, tmdbId: content.tmdbId || content.seriesTmdbId!, contentId: content.id };
    if (type === 'SEASON' && content.seriesTmdbId && content.seasonNumber != null) return { type, seriesTmdbId: content.seriesTmdbId, seasonNumber: content.seasonNumber, contentId: content.id };
    if (type === 'EPISODE' && content.seriesTmdbId && content.seasonNumber != null && content.episodeNumber != null) {
      return { type, seriesTmdbId: content.seriesTmdbId, seasonNumber: content.seasonNumber, episodeNumber: content.episodeNumber, contentId: content.id };
    }
    return null;
  }

  protected profileContentActionsFor(
    score: number | null | undefined,
    canShareReview = true,
    hasWatched: boolean | null = null,
  ): readonly ContentImageAction[] {
    const hasRating = score !== null && score !== undefined;
    const actions: ContentImageAction[] = [];
    if (hasRating) {
      actions.push({ id: 'edit-rating', label: this.homeCopy.editRating, icon: 'star' });
    } else if (hasWatched === true) {
      actions.push({ id: 'rate', label: this.homeCopy.rate, icon: 'star' });
    }
    if (hasWatched === false) actions.push({ id: 'mark-watched', label: this.homeCopy.markWatched, icon: 'check' });
    if (hasWatched === true) {
      actions.push({ id: 'rewatch', label: this.homeCopy.rewatch, icon: 'rewatch' });
      if (canShareReview) actions.push({ id: 'share-review', label: this.homeCopy.shareReview, icon: 'share' });
    }
    return actions;
  }

  protected profileDiaryActionsFor(entry: DiaryRecord): readonly ContentImageAction[] {
    const viewerState = this.profileViewerStateForDiaryEntry(entry);
    const fallbackWatched = this.isOwnProfile() ? true : null;
    const hasWatched = this.profileViewerWatched(viewerState?.watchStatus, fallbackWatched);
    const viewerRating = this.profileViewerRating(viewerState?.myRating, entry.score);
    return this.profileContentActionsFor(viewerRating, hasWatched === true, hasWatched);
  }

  protected profileRecentSeriesActionsFor(entry: RecentSeriesCard): readonly ContentImageAction[] {
    const actions = this.profileContentActionsFor(entry.viewerRating, entry.canShareReview, entry.hasWatched);
    return entry.canEditRating
      ? actions
      : actions.filter((action) => action.id !== 'rate' && action.id !== 'edit-rating');
  }

  private profileViewerStateForDiaryEntry(entry: DiaryRecord): ProfileContentCard['viewerState'] | null {
    const summary = this.summary();
    const activityCard = summary?.recentActivity.find((activity) =>
      activity.source === 'DIARY_ENTRY' && activity.id === entry.id,
    )?.card;
    if (activityCard?.viewerState) return activityCard.viewerState;
    const preview = [...(summary?.recentEpisodes ?? []), ...(summary?.recentReviews ?? [])]
      .find((item) => item.id === entry.id);
    return preview?.card?.viewerState ?? null;
  }

  private profileViewerWatched(status: string | null | undefined, fallback: boolean | null): boolean | null {
    if (status === 'WATCHED') return true;
    if (status === 'UNWATCHED' || status === 'PARTIALLY_WATCHED') return false;
    return fallback;
  }

  private profileViewerRating(viewerRating: number | null | undefined, fallback: number | null): number | null | undefined {
    if (viewerRating !== undefined) return viewerRating;
    return this.isOwnProfile() ? fallback : undefined;
  }

  private readonly searchApi = inject(SearchApiService);

  private readonly topFiveSearchRequests = new Subject<TopFiveSearchRequest | null>();

  protected readonly topFiveSearchOpener = signal<HTMLElement | null>(null);

  ngAfterViewInit(): void {
    if (typeof ResizeObserver !== 'undefined') {
      this.profileGenreLabelObserver = new ResizeObserver(() => this.updateProfileGenreMinimumWidths());
    }
    this.profileGenreLabelChanges = this.profileGenreLabels.changes.subscribe(() => this.observeProfileGenreLabels());
    this.observeProfileGenreLabels();
  }

  protected override chooseMode(mode: ProfileContentMode): void {
    if (this.mode() === mode) return;
    this.topFiveEditorOpen.set(false);
    this.topFiveEditorItems.set([]);
    this.resetTopFiveSearch();
    this.mode.set(mode);
    this.currentPage.set(1);
    const profile = this.profile();
    if (profile) this.loadSection(profile.id);
    this.syncProfileUrl(true);
  }

  protected openTopFiveEditor(event: Event): void {
    if (this.followState() !== 'SELF') return;
    this.topFiveEditorOpener.set(event.currentTarget as HTMLElement);
    this.topFiveEditorItems.set([...this.topFive()].sort((a, b) => a.position - b.position));
    this.topFiveEditorOpen.set(true);
  }

  protected closeTopFiveEditor(): void { if (!this.topFiveSaving()) this.cancelTopFiveEditor(); }

  protected cancelTopFiveEditor(): void {
    if (this.topFiveSaving()) return;
    this.resetTopFiveSearch();
    this.topFiveEditorItems.set([]);
    this.topFiveEditorOpen.set(false);
  }

  protected async saveTopFiveEditor(): Promise<void> {
    if (this.topFiveSaving() || this.followState() !== 'SELF') return;
    const userId = this.profile()?.id;
    if (!userId) return;

    const mode = this.mode();
    const type: TopFiveContentType = mode === 'MOVIE' ? 'MOVIE' : 'SERIES';
    const draft = this.topFiveEditorItems().map((entry, index) => ({ ...entry, position: index + 1 }));
    this.topFiveSaving.set(true);
    try {
      const savedEntries = await this.persistTopFiveDraft(type, draft);
      this.topFive.set(this.mergeResolvedTopFive(savedEntries, [...this.topFive(), ...draft]));
      this.resetTopFiveSearch();
      this.topFiveEditorItems.set([]);
      this.topFiveEditorOpen.set(false);
      try {
        await this.refreshTopFiveFromSummary(userId, mode);
      } catch {
        // The Top 5 write succeeded; a later Summary load will refresh card and watched state.
      }
      this.toasts.success(this.copy.topFiveSaveSuccess);
    } catch {
      this.toasts.error(this.copy.topFiveSaveError);
      try {
        await this.refreshTopFiveFromSummary(userId, mode);
      } catch {
        // Keep the editor draft available so the user can retry.
      }
    } finally {
      this.topFiveSaving.set(false);
    }
  }

  protected openTopFiveSearch(event: Event): void {
    if (this.topFiveEditorItems().length >= 5) return;
    this.topFiveSearchOpener.set(event.currentTarget as HTMLElement);
    this.topFiveSearchQuery.set('');
    this.topFiveSearchResults.set([]);
    this.topFiveSearchError.set(null);
    this.topFiveSearchLoading.set(false);
    this.topFiveSearchRequests.next(null);
    this.topFiveSearchOpen.set(true);
    requestAnimationFrame(() => this.topFiveSearchInput?.nativeElement.focus());
  }

  protected closeTopFiveSearch(): void {
    this.resetTopFiveSearch();
  }

  protected onTopFiveSearchInput(value: string): void {
    this.topFiveSearchQuery.set(value);
    this.topFiveSearchResults.set([]);
    this.topFiveSearchError.set(null);
    const query = value.trim();
    if (!this.topFiveSearchOpen() || query.length < 3) {
      this.topFiveSearchLoading.set(false);
      this.topFiveSearchRequests.next(null);
      return;
    }
    this.topFiveSearchLoading.set(true);
    this.topFiveSearchRequests.next({
      query,
      scope: this.mode() === 'EPISODE' ? 'SERIES' : 'MOVIE',
    });
  }

  protected preventTopFiveSearchSubmit(event: SubmitEvent): void { event.preventDefault(); }

  protected topFiveSearchPlaceholder(): string {
    return this.mode() === 'EPISODE' ? this.homeCopy.searchPlaceholderSeries : this.homeCopy.searchPlaceholderMovies;
  }

  protected isTopFiveSearchResultAdded(result: SearchContentView): boolean {
    return this.topFiveEditorItems().some((entry) => entry.content.type === result.type && entry.content.tmdbId === result.tmdbId);
  }

  protected selectTopFiveSearchResult(result: SearchContentView): void {
    if (this.isTopFiveSearchResultAdded(result) || this.topFiveEditorItems().length >= 5) return;
    const type = this.mode() === 'EPISODE' ? 'SERIES' : 'MOVIE';
    if (result.type !== type) return;
    const draftId = `draft:${type}:${result.tmdbId}`;
    const rating = resolveRating(null, result.voteAverage);
    const entry: ResolvedTopFive = {
      id: draftId,
      type,
      content: { id: draftId, tmdbId: result.tmdbId, type },
      position: this.topFiveEditorItems().length + 1,
      customPosterUrl: null,
      score: null,
      hasWatched: false,
      viewerHasWatched: null,
      card: null,
      title: result.title || this.copy.unavailable,
      posterPath: result.posterUrl ?? null,
      backdropPath: null,
      releaseYear: result.releaseYear ?? null,
      averageScore: rating.value,
      ratingSource: rating.source,
      viewerRating: null,
      viewerReview: null,
      contentType: type,
    };
    this.topFiveEditorItems.update((items) => [...items, { ...entry, position: items.length + 1 }]);
    this.topFiveSearchOpener.set(this.topFiveEditorSave?.nativeElement ?? this.topFiveSearchOpener());
    this.closeTopFiveSearch();
  }

  protected removeTopFiveEditorEntry(entryId: string): void {
    if (this.topFiveSaving()) return;
    const remaining = this.topFiveEditorItems().filter((entry) => entry.id !== entryId);
    this.topFiveEditorItems.set(remaining.map((entry, index) => ({ ...entry, position: index + 1 })));
  }

  protected dropTopFiveEntry(event: CdkDragDrop<ResolvedTopFive[]>): void {
    if (this.topFiveSaving()) return;
    if (event.previousContainer !== event.container) return;
    const reordered = [...this.topFiveEditorItems()];
    moveItemInArray(reordered, event.previousIndex, event.currentIndex);
    const ranked = reordered.map((entry, index) => ({ ...entry, position: index + 1 }));
    this.topFiveEditorItems.set(ranked);
  }

  private resetTopFiveSearch(): void {
    this.topFiveSearchRequests.next(null);
    this.topFiveSearchOpen.set(false);
    this.topFiveSearchQuery.set('');
    this.topFiveSearchLoading.set(false);
    this.topFiveSearchResults.set([]);
    this.topFiveSearchError.set(null);
  }

  private async persistTopFiveDraft(
    type: TopFiveContentType,
    draft: ResolvedTopFive[],
  ): Promise<TopFiveEntry[]> {
    let current: TopFiveEntry[] = this.topFive()
      .map(({ id, type: entryType, content, position, customPosterUrl, score }) => ({
        id, type: entryType, content, position, customPosterUrl, score,
      }))
      .sort((first, second) => first.position - second.position);
    const desiredKeys = new Set(draft.map((entry) => this.topFiveContentKey(entry)));

    for (const entry of [...current].reverse()) {
      if (desiredKeys.has(this.topFiveContentKey(entry))) continue;
      await firstValueFrom(this.profileApi.removeTopFive(type, entry.id));
      current = current
        .filter((item) => item.id !== entry.id)
        .map((item, index) => ({ ...item, position: index + 1 }));
    }

    for (let index = 0; index < draft.length; index += 1) {
      const entry = draft[index];
      const contentKey = this.topFiveContentKey(entry);
      const currentIndex = current.findIndex((item) => this.topFiveContentKey(item) === contentKey);
      if (currentIndex === index) continue;

      if (currentIndex >= 0) {
        const existing = current[currentIndex];
        await firstValueFrom(this.profileApi.removeTopFive(type, existing.id));
        current = current
          .filter((item) => item.id !== existing.id)
          .map((item, itemIndex) => ({ ...item, position: itemIndex + 1 }));
      }

      const created = await firstValueFrom(this.profileApi.addTopFive(type, {
        tmdbId: entry.content.tmdbId,
        position: index + 1,
        customPosterUrl: entry.customPosterUrl,
      }));
      current.splice(index, 0, created);
      current = current.map((item, itemIndex) => ({ ...item, position: itemIndex + 1 }));
    }

    return current;
  }

  private async refreshTopFiveFromSummary(userId: string, mode: ProfileContentMode): Promise<void> {
    const summary = await firstValueFrom(this.profileApi.getSummary(userId, mode));
    if (this.profile()?.id !== userId || this.mode() !== mode || this.section() !== 'profile') return;
    this.summary.set(summary);
    this.topFive.set(this.resolveTopFive(summary.top5 ?? []));
  }

  private topFiveContentKey(entry: Pick<TopFiveEntry, 'type' | 'content'>): string {
    return `${entry.type}:${entry.content.tmdbId}`;
  }

  private mergeResolvedTopFive(entries: TopFiveEntry[], candidates: ResolvedTopFive[]): ResolvedTopFive[] {
    return entries
      .map((entry) => {
        const candidate = candidates.find((item) => this.topFiveContentKey(item) === this.topFiveContentKey(entry));
        if (!candidate) {
          return {
            ...entry,
            hasWatched: false,
            viewerHasWatched: null,
            card: null,
            title: this.copy.unavailable,
            posterPath: entry.customPosterUrl,
            backdropPath: null,
            releaseYear: null,
            averageScore: null,
            ratingSource: 'none' as const,
            viewerRating: this.profileViewerRating(undefined, entry.score),
            viewerReview: null,
            contentType: entry.type,
          };
        }
        return {
          ...candidate,
          ...entry,
          title: candidate.title,
          posterPath: entry.customPosterUrl || candidate.posterPath,
          releaseYear: candidate.releaseYear,
          averageScore: candidate.averageScore,
          ratingSource: candidate.ratingSource,
          contentType: entry.type,
        };
      })
      .sort((first, second) => first.position - second.position);
  }

  private applyTopFiveSearchResult(result: TopFiveSearchResult): void {
    if (!result || !this.topFiveSearchOpen()) return;
    this.topFiveSearchLoading.set(false);
    if ('error' in result) {
      this.topFiveSearchError.set(this.topFiveSearchErrorMessage(result.error));
      return;
    }
    this.topFiveSearchResults.set(result.response.contents
      .filter((content) => content.type === result.request.scope)
      .slice(0, 5));
  }

  private topFiveSearchErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse && error.status === 401) return this.homeCopy.searchSessionError;
    if (error instanceof HttpErrorResponse && error.status === 429) return this.homeCopy.searchRateLimitError;
    return this.homeCopy.searchError;
  }

  private recentReviewSeriesTitle(review: ProfileDiaryPreview): string | null {
    const content = review.content;
    if (!content?.seriesTmdbId) return null;
    const seriesTmdbId = content.seriesTmdbId;

    if (content.type?.toUpperCase() === 'EPISODE') {
      const episode = this.recentEpisodeEntries().find((entry) =>
        entry.content.seriesTmdbId === seriesTmdbId
        && entry.content.seasonNumber === content.seasonNumber
        && entry.content.episodeNumber === content.episodeNumber,
      );
      if (episode?.seriesTitle) return episode.seriesTitle;
    }

    const series = (this.summary()?.recentActivity ?? []).find((activity) => {
      const type = String(activity.type ?? activity.content?.type ?? activity.card?.type ?? '').toUpperCase();
      const tmdbId = activity.content?.tmdbId
        ?? activity.content?.seriesTmdbId
        ?? activity.tmdbId
        ?? activity.seriesTmdbId
        ?? activity.card?.tmdbId
        ?? activity.card?.seriesTmdbId;
      return type === 'SERIES' && String(tmdbId ?? '') === seriesTmdbId;
    });
    return series?.card?.title || null;
  }

  protected handlePosterAction(entry: ResolvedTopFive, selection: ContentImageActionSelection): void {
    this.activePosterMenu.set(null);
    const target: ProfileActionContent = {
      type: entry.contentType,
      contentId: entry.content.id,
      tmdbId: entry.content.tmdbId,
      seriesTmdbId: entry.contentType === 'SERIES' ? entry.content.tmdbId : null,
      seasonNumber: null,
      episodeNumber: null,
      title: entry.title || this.copy.unavailable,
      subtitle: entry.releaseYear ? String(entry.releaseYear) : '',
      episodeCount: entry.card?.numberOfEpisodes ?? null,
      viewerState: {
        myRating: entry.viewerRating ?? null,
        myReview: entry.viewerReview ?? null,
        latestDiaryEntryId: null,
        currentRatingVersion: entry.card?.viewerState?.currentRatingVersion ?? null,
        reviewIds: [],
        lastWatchedDate: null,
        lastWatchNumber: entry.contentType === 'SERIES' ? entry.card?.viewerState?.lastWatchNumber ?? null : null,
        watchedInTheater: null,
        playsCount: null,
      },
    };
    if (selection.action.id === 'rewatch' || selection.action.id === 'mark-watched') {
      if (this.isOwnProfile()) this.openProfileWatchDialog(target, selection.event, selection.action.id === 'rewatch');
      return;
    }
    if (!['rate', 'edit-rating', 'share-review'].includes(selection.action.id)) return;
    const movieDiaryEntry = this.recentMovieEntries().find((item) => item.content.tmdbId === entry.content.tmdbId) ?? null;
    const summaryDiaryEntry = this.summary()?.recentReviews.find((item) => item.content?.type?.toUpperCase() === entry.contentType
      && item.content.tmdbId === entry.content.tmdbId && item.source === 'DIARY_ENTRY') ?? null;
    const matchingActivities = (this.summary()?.recentActivity ?? []).filter((item) => {
      const activityType = String(item.type ?? item.content?.type ?? item.card?.type ?? '').toUpperCase();
      const activityTmdbId = String(item.content?.tmdbId
        ?? item.content?.seriesTmdbId
        ?? item.tmdbId
        ?? item.seriesTmdbId
        ?? item.card?.tmdbId
        ?? item.card?.seriesTmdbId
        ?? '');
      return activityType === entry.contentType
        && activityTmdbId === entry.content.tmdbId
        && (item.source === 'DIARY_ENTRY' || item.source === 'SERIES_COMPLETION');
    });
    const activity = matchingActivities.find((item) => item.card?.viewerState?.currentRatingVersion != null)
      ?? matchingActivities.find((item) => item.source === 'SERIES_COMPLETION')
      ?? matchingActivities[0]
      ?? null;
    const cardViewerState = entry.card?.viewerState;
    const activityViewerState = activity?.card?.viewerState;
    const summaryReviewViewerState = summaryDiaryEntry?.card?.viewerState;
    const seriesPassNumber = entry.contentType === 'SERIES'
      ? cardViewerState?.lastWatchNumber ?? activity?.timesWatched ?? summaryDiaryEntry?.watchNumber ?? null
      : null;
    const review = entry.contentType === 'SERIES'
      ? this.profileContentReviewForPass('SERIES', entry.content.id, seriesPassNumber)
      : this.availableShareReviews().find(item => item.content.type.toUpperCase() === 'MOVIE'
        && item.content.tmdbId === entry.content.tmdbId) ?? null;
    const viewerPassReview = this.isOwnProfile() ? review : null;
    const reviewViewerState = review?.card?.viewerState;
    const reviewId = entry.contentType === 'SERIES'
      ? (viewerPassReview?.source === 'CONTENT_REVIEW' ? viewerPassReview.id : null)
      : null;
    const diaryEntryId = entry.contentType === 'MOVIE'
      ? movieDiaryEntry?.id
        ?? summaryDiaryEntry?.id
        ?? (activity?.source === 'DIARY_ENTRY' ? activity.id : null)
        ?? (review?.source === 'DIARY' ? review.id : null)
        ?? cardViewerState?.latestDiaryEntryId
        ?? null
      : null;
    const viewerState: ProfileActionViewerState = {
      myRating: entry.viewerRating ?? cardViewerState?.myRating ?? activityViewerState?.myRating ?? summaryReviewViewerState?.myRating ?? reviewViewerState?.myRating ?? null,
      myReview: entry.contentType === 'SERIES'
        ? viewerPassReview?.comment ?? null
        : movieDiaryEntry?.comment ?? summaryDiaryEntry?.comment ?? review?.comment ?? null,
      latestDiaryEntryId: diaryEntryId,
      currentRatingVersion: cardViewerState?.currentRatingVersion ?? activityViewerState?.currentRatingVersion ?? summaryReviewViewerState?.currentRatingVersion ?? reviewViewerState?.currentRatingVersion ?? null,
      reviewIds: reviewId ? [reviewId] : [],
      lastWatchedDate: movieDiaryEntry?.watchedDate ?? summaryDiaryEntry?.watchedDate ?? activity?.watchedDate ?? activity?.lastWatchedDate ?? cardViewerState?.lastWatchedDate ?? null,
      lastWatchNumber: entry.contentType === 'SERIES'
        ? this.isOwnProfile() ? seriesPassNumber : null
        : movieDiaryEntry?.watchNumber ?? summaryDiaryEntry?.watchNumber ?? activity?.timesWatched ?? cardViewerState?.lastWatchNumber ?? null,
      watchedInTheater: movieDiaryEntry?.watchedInTheater ?? cardViewerState?.watchedInTheater ?? null,
      playsCount: activity?.timesWatched ?? movieDiaryEntry?.watchNumber ?? summaryDiaryEntry?.watchNumber ?? cardViewerState?.playsCount ?? null,
    };
    if (selection.action.id === 'rate' || selection.action.id === 'edit-rating') {
      this.openProfileRatingDialog({
        ...target,
        diaryEntryId,
        reviewId,
        viewerState,
        initialValue: {
          score: viewerState.myRating,
          comment: viewerState.myReview ?? '',
          watchedDate: viewerState.lastWatchedDate,
          isRewatch: viewerState.lastWatchNumber === null ? undefined : viewerState.lastWatchNumber > 1,
          watchedInTheater: viewerState.watchedInTheater ?? undefined,
        },
      }, selection.event);
      return;
    }
    const openShareWithoutReview = () => {
      const user = this.session.user();
      this.openShareReviewDialog({
        title: target.title,
        subtitle: target.subtitle,
        rating: viewerState.myRating,
        review: viewerState.myReview,
        backgroundUrl: this.imageUrl(entry.backdropPath || entry.posterPath, 'w1280'),
        posterUrl: this.imageUrl(entry.posterPath, 'w780'),
        username: user?.username ?? null,
        avatarUrl: user?.profilePicture ?? null,
        selectionType: entry.contentType,
        tmdbId: entry.content.tmdbId,
      }, selection.event);
    };
    if (selection.action.id === 'share-review' && entry.contentType === 'SERIES' && !review && seriesPassNumber !== null) {
      const isCurrent = this.captureProfileContext();
      this.findProfileContentReviewForPass(entry.content.id, 'SERIES', seriesPassNumber, 1, this.profile()?.id)
        .pipe(catchError(() => of(null)), takeUntilDestroyed(this.destroyRef))
        .subscribe((loadedReview) => {
          if (!isCurrent()) return;
          if (loadedReview) this.openShareReviewDialog(this.shareReviewModelForDiaryEntry(loadedReview, true), selection.event);
          else openShareWithoutReview();
        });
      return;
    }
    if (review) {
      this.openShareReviewDialog(this.shareReviewModelForDiaryEntry(review, true), selection.event);
      return;
    }
    const userId = this.profile()?.id;
    if (entry.contentType === 'MOVIE' && !viewerState.myReview && userId) {
      const isCurrent = this.captureProfileContext();
      this.profileOverviewRequest?.add(this.diaryApi.getUserReviewsPage(userId, 1, 50, { type: 'MOVIE' })
        .pipe(catchError(() => of(null)))
        .subscribe(reviews => {
          if (!isCurrent()) return;
          const loaded = reviews?.content.find(item => item.content.tmdbId === entry.content.tmdbId);
          if (!loaded) {
            openShareWithoutReview();
            return;
          }
          this.profileShareReviews.update(current => current.some(item => item.id === loaded.id)
            ? current : [...current, loaded]);
          this.openShareReviewDialog(this.shareReviewModelForDiaryEntry(loaded, true), selection.event);
        }));
      return;
    }
    openShareWithoutReview();
  }

  protected handleRecentDiaryAction(entry: DiaryRecord, selection: ContentImageActionSelection): void {
    if (selection.action.id === 'share-review') {
      const isOwnProfile = !!this.profile()?.id && this.profile()?.id === this.session.user()?.id;
      this.openShareReviewDialog(this.shareReviewModelForDiaryEntry(
        entry,
        isOwnProfile,
      ), selection.event);
      return;
    }
    if (!this.isOwnProfile()) return;
    const target = this.profileActionContentForDiary(entry);
    if (!target) return;
    if (selection.action.id === 'rewatch' || selection.action.id === 'mark-watched') {
      this.openProfileWatchDialog(target, selection.event, selection.action.id === 'rewatch');
    } else if (selection.action.id === 'rate' || selection.action.id === 'edit-rating') {
      this.openProfileRatingDialog({
        ...target,
        diaryEntryId: entry.id,
        reviewId: null,
        initialValue: {
          score: entry.score,
          comment: entry.comment ?? '',
          watchedDate: entry.watchedDate,
          isRewatch: entry.watchNumber === null ? undefined : (entry.watchNumber ?? 0) > 1,
          watchedInTheater: undefined,
          watchedWith: entry.watchedWith?.flatMap((person) => person.id ? [person.id] : []),
        },
        companions: entry.watchedWith?.flatMap((person) => person.id ? [{
          id: person.id,
          name: person.name ?? null,
          username: person.username ?? '',
          profilePicture: person.profilePicture ?? null,
        }] : []),
        viewerState: {
          myRating: entry.score,
          myReview: entry.comment,
          latestDiaryEntryId: entry.id,
          currentRatingVersion: null,
          reviewIds: [],
          lastWatchedDate: entry.watchedDate,
          lastWatchNumber: entry.watchNumber,
          watchedInTheater: null,
          playsCount: entry.watchNumber,
        },
      }, selection.event);
    }
  }

  protected handleRecentSeriesAction(entry: RecentSeriesCard, selection: ContentImageActionSelection): void {
    if (selection.action.id === 'share-review') {
      const isOwnProfile = !!this.profile()?.id && this.profile()?.id === this.session.user()?.id;
      const fallback = () => this.openShareReviewDialog(this.shareReviewModelForSeriesCard(entry, isOwnProfile), selection.event);
      if (!isOwnProfile || entry.lastWatchNumber === null || !entry.contentId) {
        fallback();
        return;
      }
      const review = this.profileContentReviewForPass('SERIES', entry.contentId, entry.lastWatchNumber);
      if (review) {
        this.openShareReviewDialog(this.shareReviewModelForDiaryEntry(review, true), selection.event);
        return;
      }
      const isCurrent = this.captureProfileContext();
      this.findProfileContentReviewForPass(entry.contentId, 'SERIES', entry.lastWatchNumber)
        .pipe(catchError(() => of(null)), takeUntilDestroyed(this.destroyRef))
        .subscribe((loadedReview) => {
          if (!isCurrent()) return;
          if (loadedReview) this.openShareReviewDialog(this.shareReviewModelForDiaryEntry(loadedReview, true), selection.event);
          else fallback();
        });
      return;
    }
    if (!this.isOwnProfile()) return;
    if (!entry.canEditRating && (selection.action.id === 'rate' || selection.action.id === 'edit-rating')) return;
    const target: ProfileActionContent = {
      type: 'SERIES',
      contentId: entry.contentId,
      tmdbId: entry.seriesTmdbId,
      seriesTmdbId: entry.seriesTmdbId,
      seasonNumber: null,
      episodeNumber: null,
      title: entry.title,
      subtitle: entry.releaseYear ? String(entry.releaseYear) : '',
      episodeCount: entry.episodeCount,
      viewerState: {
        myRating: entry.viewerRating ?? null,
        myReview: null,
        latestDiaryEntryId: null,
        currentRatingVersion: entry.currentRatingVersion,
        reviewIds: entry.reviewIds,
        lastWatchedDate: entry.lastWatchedDate,
        lastWatchNumber: entry.lastWatchNumber,
        watchedInTheater: null,
        playsCount: null,
      },
    };
    if (selection.action.id === 'rewatch' || selection.action.id === 'mark-watched') {
      this.openProfileWatchDialog(target, selection.event, selection.action.id === 'rewatch');
    } else if ((selection.action.id === 'rate' || selection.action.id === 'edit-rating') && target.contentId) {
      const review = this.profileContentReviewForPass('SERIES', entry.contentId ?? '', entry.lastWatchNumber);
      const reviewId = review?.source === 'CONTENT_REVIEW' ? review.id : null;
      this.openProfileRatingDialog({
        ...target,
        reviewId,
        viewerState: {
          myRating: review?.score ?? entry.viewerRating ?? null,
          myReview: review?.comment ?? null,
          latestDiaryEntryId: null,
          currentRatingVersion: entry.currentRatingVersion ?? review?.card?.viewerState?.currentRatingVersion ?? null,
          reviewIds: reviewId ? [reviewId] : [],
          lastWatchedDate: entry.lastWatchedDate,
          lastWatchNumber: entry.lastWatchNumber,
          watchedInTheater: null,
          playsCount: null,
        },
        initialValue: { score: entry.viewerRating ?? review?.score ?? null, comment: review?.comment ?? '' },
      }, selection.event);
    }
  }

  private openShareReviewDialog(model: ShareReviewDialogModel, event?: MouseEvent): void {
    const menuTrigger = (event?.currentTarget as HTMLElement | null)
      ?.closest('.content-menu-anchor')
      ?.querySelector<HTMLElement>('.content-menu-trigger');
    this.shareReviewDialogReturnFocus.set(menuTrigger ?? (document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null));
    this.activePosterMenu.set(null);
    this.shareReviewDialogModel.set(model);
  }

  protected closeShareReviewDialog(): void {
    this.shareReviewDialogModel.set(null);
    const opener = this.shareReviewDialogReturnFocus();
    this.shareReviewDialogReturnFocus.set(null);
    if (opener) {
      window.setTimeout(() => {
        if (opener.isConnected) opener.focus();
      });
    }
  }

  private shareReviewModelForDiaryEntry(
    entry: Pick<DiaryRecord, 'content' | 'card' | 'comment' | 'score' | 'customPosterUrl' | 'seriesTitle'> | ProfileShareReviewRecord,
    includeReview: boolean,
  ): ShareReviewDialogModel {
    const type = entry.content.type.toUpperCase();
    const isEpisode = type === 'EPISODE';
    const coordinates = [
      entry.content.seasonNumber !== null ? `T${entry.content.seasonNumber}` : null,
      entry.content.episodeNumber !== null ? `E${entry.content.episodeNumber}` : null,
    ].filter(Boolean).join(' · ');
    const subtitle = isEpisode
      ? [entry.seriesTitle, coordinates].filter(Boolean).join(' · ')
      : type === 'SEASON'
        ? [coordinates ? `${this.copy.season} ${entry.content.seasonNumber}` : this.copy.season, entry.card?.releaseYear]
          .filter(Boolean).join(' · ')
        : entry.card?.releaseYear ? String(entry.card.releaseYear) : null;
    const posterPath = entry.customPosterUrl || entry.card?.customPosterUrl || entry.card?.posterPath || null;
    const posterUrl = this.imageUrl(posterPath, 'w780');
    const backdropUrl = this.imageUrl(entry.card?.backdropPath || posterPath, 'w1280') || posterUrl;
    const user = this.session.user();

    return {
      title: entry.card?.title || this.copy.unavailable,
      subtitle,
      rating: includeReview ? entry.score : null,
      review: includeReview ? entry.comment : null,
      backgroundUrl: backdropUrl,
      posterUrl: isEpisode ? backdropUrl : posterUrl,
      username: user?.username ?? null,
      avatarUrl: user?.profilePicture ?? null,
      selectionType: type === 'MOVIE' ? 'MOVIE' : 'SERIES',
      tmdbId: type === 'MOVIE'
        ? entry.content.tmdbId
        : entry.content.seriesTmdbId || entry.content.tmdbId,
      showPosterPicker: isEpisode ? false : undefined,
      posterPreserveAspectRatio: isEpisode,
    };
  }

  private shareReviewModelForSeriesCard(entry: RecentSeriesCard, includeRating: boolean): ShareReviewDialogModel {
    const user = this.session.user();
    return {
      title: entry.title,
      subtitle: entry.releaseYear ? String(entry.releaseYear) : null,
      rating: includeRating ? entry.score : null,
      review: null,
      backgroundUrl: this.imageUrl(entry.backdropPath || entry.posterPath, 'w1280'),
      posterUrl: this.imageUrl(entry.posterPath, 'w780'),
      username: user?.username ?? null,
      avatarUrl: user?.profilePicture ?? null,
      selectionType: 'SERIES',
      tmdbId: entry.seriesTmdbId,
    };
  }

  private profileActionContentForDiary(entry: DiaryRecord): ProfileActionContent | null {
    const content = entry.content;
    if (!content) return null;
    const type = content.type.toUpperCase();
    if (type !== 'MOVIE' && type !== 'SERIES' && type !== 'SEASON' && type !== 'EPISODE') return null;
    const title = entry.card?.title || entry.seriesTitle || this.copy.unavailable;
    const coordinates = [content.seasonNumber !== null ? `T${content.seasonNumber}` : null, content.episodeNumber !== null ? `E${content.episodeNumber}` : null].filter(Boolean).join(' · ');
    return {
      type,
      contentId: content.id,
      tmdbId: content.tmdbId,
      seriesTmdbId: content.seriesTmdbId,
      seasonNumber: content.seasonNumber,
      episodeNumber: content.episodeNumber,
      title: type === 'EPISODE' ? entry.seriesTitle || title : title,
      subtitle: type === 'EPISODE' ? [coordinates, title].filter(Boolean).join(' · ') : entry.card?.releaseYear ? String(entry.card.releaseYear) : '',
      companions: entry.watchedWith?.flatMap((person) => person.id ? [{
        id: person.id,
        name: person.name ?? null,
        username: person.username ?? '',
        profilePicture: person.profilePicture ?? null,
      }] : []),
    };
  }

  private openProfileRatingDialog(target: ProfileRatingDialogTarget, event: MouseEvent): void {
    this.profileRatingOpener.set(this.profileActionOpener(event));
    this.activePosterMenu.set(null);
    this.activateProfileRatingTarget(target);
  }

  private availableShareReviews(): ProfileShareReviewRecord[] {
    const recentReviews = this.summary()?.recentReviews ?? [];
    return [
      ...recentReviews.flatMap((review): ProfileShareReviewRecord[] => review.content ? [{
        id: review.id,
        source: review.source === 'CONTENT_REVIEW' ? 'CONTENT_REVIEW' : 'DIARY',
        content: review.content,
        card: review.card,
        comment: review.comment ?? null,
        score: review.score,
        watchNumber: review.watchNumber ?? null,
        customPosterUrl: review.customPosterUrl ?? null,
        seriesTitle: review.seriesTitle,
      }] : []),
      ...this.profileShareReviews(),
    ];
  }

  private profileContentReviewForPass(
    contentType: 'SERIES' | 'SEASON',
    contentId: string,
    watchNumber: number | null,
  ): ProfileShareReviewRecord | null {
    if (watchNumber === null) return null;
    return this.availableShareReviews().find((review) => review.source === 'CONTENT_REVIEW'
      && review.content.type.toUpperCase() === contentType
      && (review.content.id === contentId || review.content.tmdbId === contentId || review.content.seriesTmdbId === contentId)
      && review.watchNumber === watchNumber) ?? null;
  }

  protected saveProfileRating(submission: RatingDialogSubmission): void {
    const target = this.profileRatingTarget();
    const contentId = target?.contentId;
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
      next: (result) => {
        if (!isCurrent()) return;
        this.profileRatingSaving.set(false);
        this.closeProfileRatingDialog();
        this.toasts.success(this.homeCopy.ratingSaved);
        if (contentId) this.applyProfileRatingToTopFive(contentId, submission.score, this.profileRatingVersionFromResult(result));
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

  private profileRatingVersionFromResult(result: unknown): number | null {
    if (Array.isArray(result)) {
      for (const item of result) {
        const version = this.profileRatingVersionFromResult(item);
        if (version !== null) return version;
      }
      return null;
    }
    if (result && typeof result === 'object' && 'version' in result) {
      const version = (result as { version?: unknown }).version;
      return typeof version === 'number' && Number.isFinite(version) ? version : null;
    }
    return null;
  }

  private applyProfileRatingToTopFive(contentId: string, score: number | null, version: number | null): void {
    this.topFive.update((entries) => entries.map((entry) => entry.content.id === contentId
      ? {
        ...entry,
        score,
        viewerRating: score,
        card: entry.card ? {
          ...entry.card,
          viewerState: {
            ...entry.card.viewerState,
            myRating: score,
            currentRatingVersion: version ?? entry.card.viewerState?.currentRatingVersion ?? null,
          },
        } : null,
      }
      : entry));
    this.summary.update((summary) => summary ? {
      ...summary,
      top5: summary.top5.map((entry) => entry.content.id === contentId ? {
        ...entry,
        score,
        card: entry.card ? {
          ...entry.card,
          viewerState: {
            ...entry.card.viewerState,
            myRating: score,
            currentRatingVersion: version ?? entry.card.viewerState?.currentRatingVersion ?? null,
          },
        } : null,
      } : entry),
    } : summary);
  }

  protected episodeDetailRoute(entry: DiaryRecord): string[] | null {
    const { seriesTmdbId, seasonNumber, episodeNumber } = entry.content;
    if (!seriesTmdbId || seasonNumber === null || episodeNumber === null) return this.detailRoute(entry);
    return this.episodeRoute(seriesTmdbId, seasonNumber, episodeNumber);
  }

  protected episodeNavigationState(contentId: string | null | undefined): { contentId: string } | undefined {
    return episodeContentNavigationState(contentId);
  }

  protected episodeStill(entry: DiaryRecord): string | null {
    const key = this.episodeKey(entry);
    return this.imageUrl((key ? this.episodeStillPaths()[key] : null) || entry.card?.backdropPath || entry.seriesPosterPath || entry.card?.posterPath, 'w780');
  }

  protected profileGenrePercentage(count: number, items: readonly { count: number }[]): string {
    const total = items.reduce((sum, item) => sum + item.count, 0);
    return total ? Math.round((count / total) * 100) + '%' : '0%';
  }

  protected profileGenreWeight(count: number, items: readonly { count: number }[]): number {
    const total = items.reduce((sum, item) => sum + Math.max(1, item.count), 0);
    return total ? Math.max(1, count) / total : 0;
  }

  protected setProfileGenreHover(index: number): void {
    this.hoveredProfileGenreIndex.set(index);
  }

  protected clearProfileGenreHover(): void {
    this.hoveredProfileGenreIndex.set(null);
  }

  protected setHoveredOverviewRating(index: number): void {
    this.hoveredOverviewRatingIndex.set(index);
  }

  protected clearHoveredOverviewRating(): void {
    this.hoveredOverviewRatingIndex.set(null);
  }

  private observeProfileGenreLabels(): void {
    this.profileGenreLabelObserver?.disconnect();
    if (this.profileGenreLabels.length === 0) {
      this.profileGenreMinimumWidths.set([]);
      return;
    }
    this.profileGenreLabels.forEach((label) => this.profileGenreLabelObserver?.observe(label.nativeElement));
    if (!this.profileGenreLabelObserver) {
      window.requestAnimationFrame(() => this.updateProfileGenreMinimumWidths());
    }
  }

  private updateProfileGenreMinimumWidths(): void {
    const widths = this.profileGenreLabels
      .toArray()
      .map((label) => Math.ceil(label.nativeElement.getBoundingClientRect().width));
    const currentWidths = this.profileGenreMinimumWidths();
    if (widths.length !== currentWidths.length || widths.some((width, index) => width !== currentWidths[index])) {
      this.profileGenreMinimumWidths.set(widths);
    }
  }

  protected runtimeLabel(minutes: number | null | undefined): string {
    return minutes && minutes > 0 ? `${minutes} min` : '';
  }

  protected updateSummarySlide(event: Event): void {
    const grid = event.currentTarget as HTMLElement;
    const cards = Array.from(grid.querySelectorAll<HTMLElement>('.profile-summary-card'));
    if (!cards.length) return;
    const stride = cards.length > 1
      ? cards[1].getBoundingClientRect().left - cards[0].getBoundingClientRect().left
      : cards[0].getBoundingClientRect().width;
    if (stride > 0) this.summarySlide.set(Math.max(0, Math.min(cards.length - 1, Math.round(grid.scrollLeft / stride))));
  }

  protected selectSummarySlide(index: number): void {
    const grid = this.summaryGrid?.nativeElement;
    const card = grid?.querySelectorAll<HTMLElement>('.profile-summary-card')[index];
    if (!grid || !card) return;
    const gridBox = grid.getBoundingClientRect();
    const cardBox = card.getBoundingClientRect();
    const paddingLeft = Number.parseFloat(getComputedStyle(grid).paddingLeft) || 0;
    grid.scrollTo({ left: grid.scrollLeft + cardBox.left - gridBox.left - paddingLeft, behavior: 'smooth' });
    this.summarySlide.set(index);
  }

  protected asText(value: number): string {
    return String(value);
  }

  protected last30DayMinutes(): number {
    const profile = this.profile();
    if (!profile) return 0;
    return this.mode() === 'MOVIE'
      ? profile.minutesWatchedMoviesLast30Days ?? this.summary()?.watchTime.minutesWatchedLast30Days ?? 0
      : profile.minutesWatchedEpisodesLast30Days ?? this.summary()?.watchTime.minutesWatchedLast30Days ?? 0;
  }

  protected loadSection(userId: string, preserveExisting = false): void {
    this.sectionRequest?.unsubscribe();
    this.sectionRequest = undefined;
    const mode = this.mode();
    if (!preserveExisting) this.resetSectionData();
    this.overviewUserId = userId;
    this.profileOverviewLoading.set(!preserveExisting);

    this.profileOverviewRequest?.unsubscribe();
    const overviewRequest = new Subscription();
    this.profileOverviewRequest = overviewRequest;
    const isCurrent = (): boolean => this.profileOverviewRequest === overviewRequest
      && this.profile()?.id === userId && this.mode() === mode && this.section() === 'profile'
      && this.status() !== 'private' && this.status() !== 'error';

    overviewRequest.add(this.profileApi.getSummary(userId, mode).subscribe({
      next: (summary) => {
        if (!isCurrent()) return;
        this.summary.set(summary);
        this.topFive.set(this.resolveTopFive(summary.top5 ?? []));
        this.profileOverviewLoading.set(false);
        this.loadOverviewBackdrop(userId);
      },
      error: (error: unknown) => {
        if (!isCurrent()) return;
        this.profileOverviewLoading.set(false);
        if (preserveExisting) this.handleProfileActionError(error);
        else this.handleError(error);
      },
    }));

    if (mode === 'MOVIE') {
      overviewRequest.add(this.diaryApi.getDiaryPage(userId, { page: 1, size: 6, type: 'MOVIE', sortBy: 'NEWEST' })
        .pipe(catchError(() => of(null)))
        .subscribe((recentMovies) => {
          if (!isCurrent()) return;
          this.recentMovieEntries.set(recentMovies?.content ?? []);
        }));
    }

    if (mode === 'EPISODE') {
      overviewRequest.add(this.diaryApi.getDiaryPage(userId, { page: 1, size: 30, type: 'EPISODE', sortBy: 'NEWEST' })
        .pipe(catchError(() => of(null)))
        .subscribe((recentEpisodes) => {
          if (!isCurrent()) return;
          this.recentEpisodeEntries.set(recentEpisodes?.content ?? []);
          this.loadEpisodeStillPaths(recentEpisodes?.content ?? []);
        }));
    }
  }

  private loadOverviewBackdrop(userId: string): void {
    const path = this.profileHeroBackdrop();
    this.shell.overviewBackdrop.set(path);
    if (path !== undefined) {
      if (!this.profile()?.banner) this.latestMovieReviewBackdropPath.set(path);
      return;
    }
    if (this.backdropRequested) return;

    this.backdropRequested = true;
    this.backdropRequest = this.diaryApi.getUserReviewsPage(userId, 1, 1).pipe(
      catchError(() => of(null)),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(reviews => {
      if (this.overviewUserId !== userId || this.profile()?.id !== userId || this.status() !== 'ready') return;
      if (this.latestMovieReviewBackdropPath() === undefined) {
        this.latestMovieReviewBackdropPath.set(reviews?.content[0]?.card?.backdropPath ?? null);
      }
      this.shell.overviewBackdrop.set(this.profileHeroBackdrop());
    });
  }

  private profileShareVariantFor(
    summary: ProfileSummary | null,
    type: ShareProfileContentType,
  ): ShareProfileContentVariant {
    const recentItems = type === 'MOVIE'
      ? (summary?.recentReviews ?? []).slice(0, 5).map((entry) => ({
          title: entry.card?.title || this.copy.unavailable,
          imageUrl: this.imageUrl(entry.customPosterUrl || entry.card?.customPosterUrl || entry.card?.posterPath, 'w342'),
          rating: entry.score,
        }))
      : (summary?.recentActivity ?? [])
          .filter((entry) => String(entry.type ?? entry.content?.type ?? entry.card?.type ?? '').toUpperCase() === 'SERIES')
          .slice(0, 5)
          .map((entry) => ({
            title: entry.card?.title || this.copy.unavailable,
            imageUrl: this.imageUrl(entry.card?.customPosterUrl || entry.card?.posterPath, 'w342'),
            rating: entry.score,
          }));
    return {
      status: 'ready',
      items: this.resolveTopFive(summary?.top5 ?? []).slice(0, 5).map((entry) => ({
        title: entry.title || this.copy.unavailable,
        imageUrl: this.imageUrl(entry.posterPath, 'w342'),
      })),
      recentItems,
    };
  }

  private resolveTopFive(entries: ProfileSummaryTopFiveEntry[]): ResolvedTopFive[] {
    return entries.map((entry) => {
      const rating = resolveRating(entry.card?.stats?.averageScore ?? null, entry.card?.tmdbVoteAverage ?? null);
      return {
        ...entry,
        title: entry.card?.title ?? '',
        posterPath: entry.customPosterUrl || entry.card?.customPosterUrl || entry.card?.posterPath || null,
        backdropPath: entry.card?.backdropPath ?? null,
        releaseYear: entry.card?.releaseYear ?? null,
        averageScore: rating.value,
        ratingSource: rating.source,
        viewerHasWatched: this.isOwnProfile()
          ? entry.hasWatched
          : this.profileViewerWatched(entry.card?.viewerState?.watchStatus, null),
        viewerRating: entry.score ?? this.profileViewerRating(entry.card?.viewerState?.myRating, null),
        viewerReview: null,
        contentType: entry.type,
      };
    });
  }

  protected topFiveRatingLabel(entry: ResolvedTopFive): string {
    if (entry.averageScore === null) return '';
    const source = entry.ratingSource === 'tmdb' ? this.homeCopy.tmdbRating : this.homeCopy.communityAverage;
    return `${source} ${entry.averageScore.toFixed(1)}`;
  }

  private loadEpisodeStillPaths(entries: readonly DiaryRecord[]): void {
    this.episodeStillsRequest?.unsubscribe();
    const isCurrent = this.captureProfileContext();
    const latestEpisodes = entries.slice(0, 4);
    const seasons = new Map<string, { seriesTmdbId: string; seasonNumber: number }>();
    for (const entry of latestEpisodes) {
      const { seriesTmdbId, seasonNumber } = entry.content;
      if (!seriesTmdbId || seasonNumber === null) continue;
      seasons.set(`${seriesTmdbId}:${seasonNumber}`, { seriesTmdbId, seasonNumber });
    }
    if (!seasons.size) return;
    const requests = [...seasons.entries()].map(([key, season]) => this.contentApi
      .getSeasonEpisodes(season.seriesTmdbId, season.seasonNumber)
      .pipe(map((episodes) => [key, episodes] as const), catchError(() => of([key, []] as const))));
    this.episodeStillsRequest = forkJoin(requests)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((seasonEpisodes) => {
        if (!isCurrent() || this.mode() !== 'EPISODE') return;
        const paths: Record<string, string> = {};
        for (const entry of latestEpisodes) {
          const episodeKey = this.episodeKey(entry);
          const { seriesTmdbId, seasonNumber, episodeNumber } = entry.content;
          if (!episodeKey || !seriesTmdbId || seasonNumber === null || episodeNumber === null) continue;
          const seasonKey = `${seriesTmdbId}:${seasonNumber}`;
          const episodes = seasonEpisodes.find(([key]) => key === seasonKey)?.[1] ?? [];
          const stillPath = episodes.find((episode) => episode.episodeNumber === episodeNumber)?.stillUrl;
          if (stillPath) paths[episodeKey] = stillPath;
        }
        this.episodeStillPaths.set(paths);
      });
  }

  private episodeKey(entry: DiaryRecord): string | null {
    const { seriesTmdbId, seasonNumber, episodeNumber } = entry.content;
    return seriesTmdbId && seasonNumber !== null && episodeNumber !== null
      ? `${seriesTmdbId}:${seasonNumber}:${episodeNumber}`
      : null;
  }

  protected override resetSectionNavigation(): void {
    this.topFiveEditorOpen.set(false);
    this.topFiveEditorItems.set([]);
    this.topFiveEditorOpener.set(null);
  }
  constructor() {
    super();
    this.topFiveSearchRequests
      .pipe(
        switchMap((request) => request
          ? timer(300).pipe(
            switchMap(() => this.searchApi.search(request.query, request.scope).pipe(
              map((response): TopFiveSearchResult => ({ request, response })),
              catchError((error: unknown) => of({ request, error })),
            )),
          )
          : of(null)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((result) => this.applyTopFiveSearchResult(result));
    this.shell.openOverviewShare = this.openSharePreview.bind(this);
    this.start('profile');
  }
  protected resetSectionData(): void {
    this.profileOverviewRequest?.unsubscribe();
    this.profileShareVariants.set({});
    this.episodeStillsRequest?.unsubscribe();
    this.summary.set(null);
    if (this.profile()?.id !== this.overviewUserId || this.status() !== 'ready') {
      this.backdropRequest?.unsubscribe();
      this.backdropRequested = false;
      this.overviewUserId = null;
      this.latestMovieReviewBackdropPath.set(undefined);
      this.shell.overviewBackdrop.set(undefined);
      this.profileShareReviews.set([]);
    }
    this.recentMovieEntries.set([]);
    this.recentEpisodeEntries.set([]);
    this.recentReviewLikeBusyIds.set(new Set());
    this.episodeStillPaths.set({});
    this.topFive.set([]);
    this.resetWatchActions();
    this.shareReviewDialogModel.set(null);
  }
  override ngOnDestroy(): void {
    super.ngOnDestroy();
    this.profileOverviewRequest?.unsubscribe();
    this.episodeStillsRequest?.unsubscribe();
    this.profileGenreLabelChanges?.unsubscribe();
    this.profileGenreLabelObserver?.disconnect();
    this.shell.openOverviewShare = undefined;
    this.shell.overviewBackdrop.set(undefined);
  }
}
