import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { readViewOption, readViewPage, writeViewQuery } from '../../../../shared/utils/view-query-state';
import { safeCssUrl } from '../../../../shared/utils/safe-css-url';
import { forkJoin, Observable, of, Subscription } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';
import { AuthSessionService } from '../../../../core/session/session.service';
import { retryKeyFor, type RequestRetryKey } from '../../../../core/publication/request-retry-key';
import {
  DiaryApiService,
  DiaryRecord,
  DiaryReviewsSummary,
  DiaryTimelineCompletionItem,
  DiaryTimelineItem,
  DiaryTimelinePage,
} from '../../data-access/diary-api.service';
import { ContentApiService, type SeriesDiaryBulkRequest } from '../../../content/data-access/content-api.service';
import {
  HomeRecentlyWatched,
} from '../../../home/data-access/home-api.service';
import {
  ContentImageAction,
  ContentImageActionSelection,
  ContentImageActionsComponent,
  ContentListTarget,
} from '../../../../shared/components/content-image-actions/content-image-actions.component';
import { messageCatalog } from '../../../../shared/i18n/messages';
import { episodeContentNavigationState, episodeContentRoute } from '../../../../shared/utils/episode-content-route';
import { ResponsiveBannerComponent } from '../../../../shared/components/responsive-banner/responsive-banner.component';
import { CheckIconComponent } from '../../../../shared/components/check-icon/check-icon.component';
import { filterDiaryEntries, localDiaryDay, type DiarySort, type DiaryTypeFilter } from './diary-filtering';
import { tmdbImageUrl } from '../../../../shared/utils/tmdb-image-url';
import { ShareReviewDialogComponent, ShareReviewDialogModel } from '../../../../shared/components/share-review-dialog/share-review-dialog.component';
import { ConfirmationDialogService } from '../../../../shared/components/confirmation-dialog/confirmation-dialog.service';
import { movieMessages } from '../../../content/i18n/movie.messages';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { WatchLogDialogComponent, WatchLogSubmission } from '../../../../shared/components/watch-log-dialog/watch-log-dialog.component';
import { RatingDialogComponent, RatingDialogSubmission, type RatingDialogCompanion, type RatingDialogContentType, type RatingDialogLabels, type RatingDialogValue } from '../../../../shared/components/rating-dialog/rating-dialog.component';
import { SeriesBulkWatchDialogComponent, type SeriesBulkWatchSubmission } from '../../../../shared/components/series-bulk-watch-dialog/series-bulk-watch-dialog.component';
import { PostWatchRatingFlowComponent, type PostWatchRatingSaved, type PostWatchRatingTarget } from '../../../../shared/components/post-watch-rating-flow/post-watch-rating-flow.component';

type DiaryFilter = 'type' | 'rating' | 'date' | 'sort' | null;

interface DiaryDayGroup {
  key: string;
  date: Date;
  entries: DiaryTimelineEntry[];
}

interface DiaryPaginationItem {
  key: string;
  page: number | null;
}

interface DiaryReviewCompanion {
  id: string | null;
  name: string | null;
  username: string | null;
  profilePicture: string | null;
}

interface DiaryGridEntry extends HomeRecentlyWatched {
  reviewSource: 'DIARY' | 'CONTENT_REVIEW';
  seriesCustomPosterUrl: string | null;
  seriesPosterPath: string | null;
  likesCount: number;
  likedByMe: boolean;
  commentsCount: number;
  comment: string | null;
  watchedInTheater: boolean | null;
  watchNumber: number | null;
  companions: DiaryReviewCompanion[];
  watchedWithIds: string[];
  derivedCompletion?: boolean;
  currentRatingVersion?: number | null;
  ratingReviewId?: string | null;
  sourceEntries?: DiaryGridEntry[];
}

interface DiaryGroupedGridEntry {
  kind: 'GROUPED';
  id: string;
  content: {
    type: string;
    tmdbId: string | null;
    seriesTmdbId: string | null;
    seasonNumber: null;
    episodeNumber: null;
    runtimeMinutes: number | null;
  };
  watchedDate: string;
  score: number | null;
  watchedInTheater: boolean | null;
  seriesTitle: string | null;
  customPosterUrl: string | null;
  seriesCustomPosterUrl: string | null;
  seriesPosterPath: string | null;
  backdropPath: string | null;
  groupType: 'SERIES' | 'SEASON';
  ratingContentId: string | null;
  seasonCount: number;
  seasonNumbers: number[];
  seasonEpisodeCounts: Array<{ seasonNumber: number; episodeCount: number }>;
  episodeCount: number;
  totalRuntimeMinutes: number | null;
  watchNumber: number | null;
  memberEntries: DiaryGridEntry[];
}

type DiaryTimelineEntry = DiaryGridEntry | DiaryGroupedGridEntry;

@Component({
  selector: 'app-diary',
  standalone: true,
  imports: [RouterLink, ContentImageActionsComponent, ResponsiveBannerComponent, CheckIconComponent, ShareReviewDialogComponent, WatchLogDialogComponent, RatingDialogComponent, SeriesBulkWatchDialogComponent, PostWatchRatingFlowComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './diary.component.html',
  styleUrl: './diary.component.css',
})
export class DiaryComponent implements OnDestroy {
  protected readonly safeCssUrl = safeCssUrl;
  protected readonly copy = messageCatalog['pt-BR'].diaryPage;
  protected readonly homeCopy = messageCatalog['pt-BR'].home;
  protected readonly route = inject(ActivatedRoute);
  protected readonly status = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly summary = signal<DiaryReviewsSummary | null>(null);
  protected readonly heroBackdropPath = signal<string | null | undefined>(undefined);
  protected readonly heroBackdropLoading = signal(true);
  protected readonly heroBackdropFailed = signal(false);
  protected readonly diaryEntries = signal<DiaryGridEntry[]>([]);
  protected readonly serverTotalElements = signal(0);
  protected readonly serverTotalPages = signal(1);
  protected readonly cursorLoading = signal(false);
  protected readonly summaryLoading = signal(true);
  protected readonly loadingPlaceholders = Array.from({ length: 12 }, (_, index) => index);
  protected readonly reviewLoadingPlaceholders = [0, 1, 2];
  protected readonly busyReviewLikeIds = signal<ReadonlySet<string>>(new Set());
  protected readonly activeFilter = signal<DiaryFilter>(null);
  protected readonly typeFilter = signal<DiaryTypeFilter>('all');
  protected readonly ratingMin = signal(1);
  protected readonly ratingMax = signal(10);
  protected readonly ratingScale = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
  protected readonly ratingApplied = computed(() => this.ratingMin() > 1 || this.ratingMax() < 10);
  protected readonly sortOrder = signal<DiarySort>('newest');
  protected readonly dateFrom = signal('');
  protected readonly dateTo = signal('');
  protected readonly selectedDateShortcut = signal<'week' | 'month' | 'year' | 'all' | null>('all');
  protected readonly theaterOnly = signal(false);
  protected readonly grouped = signal(true);
  protected readonly page = signal(1);
  protected readonly pageSize = 30;
  protected readonly reviewsPageSize = 15;
  protected readonly isReviewsPage = this.route.snapshot.data['mode'] === 'reviews';
  protected readonly currentPageSize = computed(() => this.isReviewsPage ? this.reviewsPageSize : this.pageSize);
  private readonly activeDiaryFilters = computed(() => ({
    type: this.typeFilter(), ratingMin: this.ratingMin(), ratingMax: this.ratingMax(),
    dateFrom: this.dateFrom(), dateTo: this.dateTo(),
    theaterOnly: this.theaterOnly(), sort: this.sortOrder(),
  }));
  protected readonly entries = computed<DiaryTimelineEntry[]>(() => this.isReviewsPage
    ? this.diaryEntries()
    : this.filteredTimelineEntries());
  protected readonly visibleEntries = computed(() => this.entries());
  protected readonly visibleReviewEntries = this.diaryEntries.asReadonly();
  protected readonly groups = computed(() => this.groupByDay(this.visibleEntries()));
  protected readonly displayGroups = computed<DiaryDayGroup[]>(() => this.grouped() ? this.groups() : [
    { key: 'flat', date: new Date(0), entries: this.visibleEntries() },
  ]);
  protected readonly typeOptions: readonly { value: DiaryTypeFilter; label: string }[] = [
    { value: 'all', label: this.copy.all }, { value: 'movies', label: this.copy.movies },
    { value: 'series', label: this.copy.seriesPlural }, { value: 'seasons', label: this.copy.seasons },
    { value: 'episodes', label: this.copy.episodes },
  ];
  protected readonly historyTypeOptions = this.typeOptions;
  protected readonly sortOptions: readonly { value: DiarySort; label: string }[] = [
    { value: 'newest', label: this.copy.newest }, { value: 'oldest', label: this.copy.oldest },
    { value: 'highest', label: this.copy.highestRated }, { value: 'lowest', label: this.copy.lowestRated },
  ];
  protected readonly totalPlays = computed(() => this.serverTotalElements());
  protected readonly totalPages = computed(() => Math.max(1, this.serverTotalPages()));
  protected readonly paginationItems = computed<DiaryPaginationItem[]>(() => {
    const total = this.totalPages();
    const current = this.page();
    let pages: Array<number | null>;

    if (total <= 5) pages = Array.from({ length: total }, (_, index) => index + 1);
    else if (current <= 3) pages = [1, 2, 3, null, total];
    else if (current >= total - 2) pages = [1, null, total - 2, total - 1, total];
    else pages = [1, null, current - 1, current, current + 1, null, total];

    return pages.map((page, index) => ({ key: page === null ? `ellipsis-${index}` : `page-${page}`, page }));
  });
  protected readonly shareCopy = movieMessages['pt-BR'];
  protected readonly shareReviewTarget = signal<DiaryGridEntry | null>(null);
  protected readonly shareReviewOpener = signal<HTMLElement | null>(null);
  protected readonly watchAgainTarget = signal<DiaryTimelineEntry | null>(null);
  protected readonly watchAgainOpener = signal<HTMLElement | null>(null);
  protected readonly watchAgainSaving = signal(false);
  private bulkRewatchRetryKey?: RequestRetryKey;
  protected readonly postWatchRatingTarget = signal<PostWatchRatingTarget | null>(null);
  protected readonly ratingDialogEntry = signal<DiaryGridEntry | null>(null);
  protected readonly ratingDialogInitialValue = computed<Partial<RatingDialogValue>>(() => {
    const entry = this.ratingDialogEntry();
    if (!entry) return {};
    return {
      score: entry.score,
      comment: entry.comment ?? '',
      watchedDate: entry.watchedDate,
      watchedInTheater: entry.watchedInTheater ?? undefined,
      isRewatch: entry.watchNumber === null ? undefined : entry.watchNumber > 1,
      watchedWith: entry.watchedWithIds,
    };
  });
  protected readonly ratingDialogFriends = computed<RatingDialogCompanion[]>(() => {
    const entry = this.ratingDialogEntry();
    return entry?.companions.filter((person): person is DiaryReviewCompanion & { id: string } => Boolean(person.id)).map((person) => ({
      id: person.id,
      name: person.name,
      username: person.username ?? '',
      profilePicture: person.profilePicture,
    })) ?? [];
  });

  protected ratingDialogType(entry: DiaryGridEntry): RatingDialogContentType {
    const type = entry.content.type;
    return type === 'SERIES' || type === 'SEASON' || type === 'EPISODE' ? type : 'MOVIE';
  }
  protected readonly ratingDialogOpener = signal<HTMLElement | null>(null);
  protected readonly ratingDialogSaving = signal(false);
  protected readonly ratingDialogLoading = signal(false);
  protected readonly ratingDialogLoadError = signal('');
  protected readonly shareReviewModel = computed<ShareReviewDialogModel | null>(() => {
    const entry = this.shareReviewTarget();
    if (!entry) return null;
    const type = (entry.content.type ?? '').toUpperCase();
    const user = this.session.user();
    const posterUrl = this.poster(entry);
    const backdropUrl = tmdbImageUrl(entry.card?.backdropPath, 'w1280') || posterUrl;
    const year = entry.card?.releaseYear ?? entry.card?.releaseDate?.slice(0, 4) ?? null;
    const episodeCoordinates = [
      entry.content.seasonNumber !== null ? `T${entry.content.seasonNumber}` : null,
      entry.content.episodeNumber !== null ? `E${entry.content.episodeNumber}` : null,
    ].filter(Boolean).join(' · ');
    return {
      title: type === 'EPISODE' ? this.episodeTitle(entry) : this.title(entry),
      subtitle: type === 'EPISODE'
        ? [entry.seriesTitle, episodeCoordinates].filter(Boolean).join(' · ') || null
        : year ? String(year) : null,
      subtitleBelowTitle: type === 'EPISODE',
      rating: entry.score,
      review: entry.comment,
      backgroundUrl: backdropUrl,
      posterUrl: type === 'EPISODE' ? backdropUrl : posterUrl,
      username: user?.username ?? null,
      avatarUrl: user?.profilePicture ?? null,
      selectionType: type === 'MOVIE' ? 'MOVIE' : 'SERIES',
      tmdbId: type === 'MOVIE' ? entry.content.tmdbId : entry.content.seriesTmdbId || entry.content.tmdbId,
      showPosterPicker: type === 'EPISODE' ? false : undefined,
      posterPreserveAspectRatio: type === 'EPISODE',
    };
  });
  protected readonly diaryActionPending = signal(false);

  private readonly session = inject(AuthSessionService);
  private readonly diaryApi = inject(DiaryApiService);
  private readonly contentApi = inject(ContentApiService);
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastNotificationsService);
  private readonly confirmation = inject(ConfirmationDialogService);
  private request?: Subscription;
  private diaryRequest?: Subscription;
  private actionRequests = new Subscription();
  private filterOpener?: HTMLButtonElement;
  private ratingDrag?: { pointerId: number; track: HTMLElement; handle: 'min' | 'max' | null };

  constructor() {
    this.restoreViewPreferences();
    let initialized = false;
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(query => {
      const page = readViewPage(query.get('page'));
      const type = readViewOption(query.get('type'), ['all', 'movies', 'series', 'seasons', 'episodes'] as const, 'all');
      const sort = readViewOption(query.get('sort'), ['newest', 'oldest', 'highest', 'lowest'] as const, 'newest');
      const minimum = Math.min(10, readViewPage(query.get('scoreFrom')));
      const maximum = Math.max(minimum, Math.min(10, readViewPage(query.get('scoreTo') ?? '10')));
      const dateFrom = this.queryDate(query.get('from'));
      const dateTo = this.queryDate(query.get('to'));
      const theater = this.isReviewsPage && query.get('theater') === 'true';
      if (initialized && page === this.page() && type === this.typeFilter() && sort === this.sortOrder()
          && minimum === this.ratingMin() && maximum === this.ratingMax()
          && dateFrom === this.dateFrom() && dateTo === this.dateTo() && theater === this.theaterOnly()) return;
      this.page.set(page);
      this.typeFilter.set(type);
      this.sortOrder.set(sort);
      this.ratingMin.set(minimum);
      this.ratingMax.set(maximum);
      this.dateFrom.set(dateFrom);
      this.dateTo.set(dateTo);
      this.selectedDateShortcut.set(dateFrom || dateTo ? null : 'all');
      this.theaterOnly.set(theater);
      if (initialized) this.reloadServerPage(page);
      else {
        initialized = true;
        this.load();
      }
    });
  }

  ngOnDestroy(): void {
    this.request?.unsubscribe();
    this.diaryRequest?.unsubscribe();
    this.actionRequests.unsubscribe();
  }

  protected onHeroBackdropLoaded(): void {
    this.heroBackdropLoading.set(false);
  }

  protected onHeroBackdropError(): void {
    this.heroBackdropFailed.set(true);
    this.heroBackdropLoading.set(false);
  }

  protected load(preserveExisting = false): void {
    const user = this.session.user();
    if (!user) {
      void this.router.navigateByUrl('/login');
      return;
    }
    const keepCurrentView = preserveExisting && this.status() === 'ready';
    this.request?.unsubscribe();
    this.diaryRequest?.unsubscribe();
    this.cursorLoading.set(false);
    if (!keepCurrentView) {
      this.status.set('loading');
      this.heroBackdropPath.set(undefined);
      this.heroBackdropLoading.set(true);
      this.heroBackdropFailed.set(false);
      this.errorMessage.set('');
    }
    this.summaryLoading.set(this.summary() === null);
    this.request = this.diaryApi.getReviewsSummary(user.id).subscribe({
      next: summary => {
        if (this.session.user()?.id !== user.id) return;
        this.summary.set(summary);
        this.summaryLoading.set(false);
        const backdropPath = summary.latestWatchedBackdropPath;
        this.heroBackdropPath.set(backdropPath);
        this.heroBackdropLoading.set(backdropPath === null || Boolean(backdropPath.trim()));
        this.heroBackdropFailed.set(false);
      },
      error: () => {
        if (this.session.user()?.id === user.id) {
          this.summaryLoading.set(false);
          this.heroBackdropLoading.set(false);
        }
      },
    });
    this.diaryRequest = this.readServerPage(user.id, this.page()).subscribe({
      next: page => {
        if (this.session.user()?.id !== user.id) return;
        this.applyServerPage(page);
        this.cursorLoading.set(false);
        this.status.set('ready');
      },
      error: (error: unknown) => {
        if (this.session.user()?.id !== user.id) return;
        if (keepCurrentView) {
          this.toasts.error(this.homeCopy.genericError);
          return;
        }
        this.heroBackdropLoading.set(false);
        this.status.set('error');
        this.errorMessage.set(error instanceof HttpErrorResponse && error.status === 0
          ? this.homeCopy.actionConnectionError
          : this.homeCopy.genericError);
      },
    });
  }

  protected setTypeFilter(value: DiaryTypeFilter): void {
    this.typeFilter.set(value);
    this.closeFilter();
    this.page.set(1);
    this.commitDiaryFilters();
  }

  protected updateRating(handle: 'min' | 'max', event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = Number(input.value);
    if (!Number.isFinite(value)) return;
    this.setRatingValue(handle, value);
    input.value = String(handle === 'min' ? this.ratingMin() : this.ratingMax());
  }

  private setRatingValue(handle: 'min' | 'max', value: number): void {
    const clamped = Math.min(10, Math.max(1, Math.round(value)));
    if (handle === 'min') this.ratingMin.set(Math.min(clamped, this.ratingMax()));
    else this.ratingMax.set(Math.max(clamped, this.ratingMin()));
    this.page.set(1);
  }

  protected startRatingDrag(event: PointerEvent): void {
    if (event.button !== 0) return;
    const track = event.currentTarget as HTMLElement;
    const value = this.ratingValueAtPointer(track, event.clientX);
    // At coincident thumbs, let the first useful movement select the endpoint.
    const handle = this.ratingMin() === this.ratingMax() ? null
      : Math.abs(value - this.ratingMin()) <= Math.abs(value - this.ratingMax()) ? 'min' : 'max';
    this.ratingDrag = { pointerId: event.pointerId, track, handle };
    track.setPointerCapture(event.pointerId);
    event.preventDefault();
    this.moveRatingDrag(event);
  }

  protected moveRatingDrag(event: PointerEvent): void {
    const drag = this.ratingDrag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const value = this.ratingValueAtPointer(drag.track, event.clientX);
    if (!drag.handle) {
      if (value < this.ratingMin()) drag.handle = 'min';
      else if (value > this.ratingMax()) drag.handle = 'max';
      else return;
    }
    this.setRatingValue(drag.handle, value);
    const input = drag.track.querySelector<HTMLInputElement>(`[data-rating-handle="${drag.handle}"]`);
    if (input) {
      input.value = String(drag.handle === 'min' ? this.ratingMin() : this.ratingMax());
      input.focus({ preventScroll: true });
    }
    event.preventDefault();
  }

  protected endRatingDrag(event: PointerEvent): void {
    if (this.ratingDrag?.pointerId === event.pointerId) {
      this.ratingDrag = undefined;
      this.commitDiaryFilters();
    }
  }

  protected commitRatingFilter(): void {
    this.commitDiaryFilters();
  }

  private ratingValueAtPointer(track: HTMLElement, clientX: number): number {
    const bounds = track.getBoundingClientRect();
    // Native 18px thumbs travel between centers 9px inside each track edge.
    return Math.round(1 + Math.min(1, Math.max(0, (clientX - bounds.left - 9) / Math.max(1, bounds.width - 18))) * 9);
  }

  protected resetRating(): void {
    this.ratingMin.set(1);
    this.ratingMax.set(10);
    this.page.set(1);
    this.commitDiaryFilters();
  }

  protected toggleFilter(filter: Exclude<DiaryFilter, null>, event?: Event): void {
    if (event) this.filterOpener = event.currentTarget as HTMLButtonElement;
    this.activeFilter.update((current) => current === filter ? null : filter);
  }

  protected closeFilter(event?: Event): void {
    if (!this.activeFilter()) return;
    this.activeFilter.set(null);
    event?.preventDefault();
    this.filterOpener?.focus();
  }

  protected updateDate(value: 'from' | 'to', event: Event): void {
    const date = (event.target as HTMLInputElement).value;
    this.selectedDateShortcut.set(null);
    if (value === 'from') this.dateFrom.set(date);
    else this.dateTo.set(date);
    this.page.set(1);
    this.commitDiaryFilters();
  }

  protected setDateShortcut(shortcut: 'week' | 'month' | 'year' | 'all'): void {
    this.selectedDateShortcut.set(shortcut);
    const today = new Date();
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    if (shortcut === 'week' || shortcut === 'month') start.setDate(start.getDate() - (shortcut === 'week' ? 6 : 29));
    if (shortcut === 'year') start.setMonth(0, 1);
    this.dateFrom.set(shortcut === 'all' ? '' : localDiaryDay(start.toISOString()));
    this.dateTo.set(shortcut === 'all' ? '' : localDiaryDay(today.toISOString()));
    this.page.set(1);
    this.closeFilter();
    this.commitDiaryFilters();
  }

  protected ratingSummary(): string {
    return this.ratingApplied()
      ? `${this.ratingMin()}–${this.ratingMax()}`
      : `${this.copy.any} (1–10)`;
  }

  protected setSort(value: DiarySort): void {
    this.sortOrder.set(value);
    this.closeFilter();
    this.page.set(1);
    this.commitDiaryFilters();
  }

  protected typeFilterLabel(): string {
    return this.copy.typeFilter.replace('{value}', this.typeOptions.find(option => option.value === this.typeFilter())!.label);
  }

  protected reviewContext(entry: DiaryGridEntry): string {
    const type = entry.content.type?.toUpperCase();
    if (type === 'EPISODE') return [this.episodeCoordinates(entry), this.episodeTitle(entry)].filter(Boolean).join(' · ');
    if (type === 'SEASON') {
      const season = entry.content.seasonNumber === null ? this.copy.season : `${this.copy.season} ${entry.content.seasonNumber}`;
      return [season, entry.card?.releaseYear ? String(entry.card.releaseYear) : ''].filter(Boolean).join(' · ');
    }
    return entry.card?.releaseYear ? String(entry.card.releaseYear) : '';
  }

  protected reviewWatchedDate(entry: Pick<DiaryGridEntry, 'watchedDate'>): string {
    const day = localDiaryDay(entry.watchedDate);
    if (!day) return this.copy.dateUnavailable;
    const [year, month, date] = day.split('-').map(Number);
    return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' })
      .format(new Date(year, month - 1, date));
  }

  protected reviewCompanionNames(entry: DiaryGridEntry): string {
    return entry.companions
      .map(companion => companion.name || companion.username)
      .filter((name): name is string => Boolean(name))
      .join(', ');
  }

  protected isReviewLikeBusy(id: string): boolean {
    return this.busyReviewLikeIds().has(id);
  }

  protected toggleReviewLike(entry: DiaryGridEntry): void {
    if (this.isReviewLikeBusy(entry.id)) return;

    const nextLiked = !entry.likedByMe;
    this.updateReviewLikeState(entry.id, nextLiked);
    this.busyReviewLikeIds.update((current) => new Set(current).add(entry.id));
    this.contentApi.setReviewLike(entry.id, entry.reviewSource, nextLiked).subscribe({
      next: () => this.finishReviewLikeRequest(entry.id),
      error: () => {
        this.updateReviewLikeState(entry.id, !nextLiked);
        this.finishReviewLikeRequest(entry.id);
      },
    });
  }

  private updateReviewLikeState(id: string, liked: boolean): void {
    this.diaryEntries.update((entries) => entries.map((entry) => {
      if (entry.id !== id || entry.likedByMe === liked) return entry;
      return {
        ...entry,
        likedByMe: liked,
        likesCount: Math.max(0, entry.likesCount + (liked ? 1 : -1)),
      };
    }));
  }

  private finishReviewLikeRequest(id: string): void {
    this.busyReviewLikeIds.update((current) => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
  }

  protected sortLabel(): string {
    return this.copy.sortFilter.replace('{value}', this.sortOptions.find(option => option.value === this.sortOrder())!.label);
  }

  protected toggleTheaterFilter(): void {
    this.theaterOnly.update((value) => !value);
    this.page.set(1);
    this.commitDiaryFilters();
  }

  protected toggleGrouping(): void {
    this.grouped.update(value => !value);
    this.persistViewPreferences();
  }

  protected groupWeekdayLabel(group: DiaryDayGroup): string {
    if (group.key === 'unknown') return this.copy.dateUnavailable;
    return new Intl.DateTimeFormat('pt-BR', { weekday: 'long' }).format(group.date);
  }

  protected groupDateLabel(group: DiaryDayGroup): string {
    if (group.key === 'unknown') return '';
    return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' }).format(group.date);
  }

  protected groupSummary(group: DiaryDayGroup): string {
    const runtime = group.entries.reduce((sum, item) => sum + (this.isGroupedEntry(item)
      ? item.totalRuntimeMinutes ?? 0
      : item.card?.runtimeMinutes ?? 0), 0);
    const plays = group.entries.reduce((sum, item) => sum + (this.isGroupedEntry(item)
      ? Math.max(item.episodeCount, item.memberEntries.length, item.seasonCount, 1)
      : 1), 0);
    const playLabel = plays === 1 ? this.copy.playSingular : this.copy.playPlural;
    const duration = runtime > 0 ? ` · ${this.formatDuration(runtime)}` : '';
    return `${plays} ${playLabel}${duration}`;
  }

  protected isGroupedEntry(entry: DiaryTimelineEntry): entry is DiaryGroupedGridEntry {
    return 'kind' in entry && entry.kind === 'GROUPED';
  }

  protected groupedTitle(entry: DiaryGroupedGridEntry): string {
    return entry.seriesTitle || this.copy.titleUnavailable;
  }

  protected groupedPoster(entry: DiaryGroupedGridEntry): string | null {
    return tmdbImageUrl(entry.seriesCustomPosterUrl || entry.customPosterUrl || entry.seriesPosterPath, 'w342');
  }

  protected groupedBackdrop(entry: DiaryGroupedGridEntry): string | null {
    return tmdbImageUrl(entry.backdropPath, 'w1280');
  }

  protected groupedRoute(entry: DiaryGroupedGridEntry): string[] | null {
    return entry.content.tmdbId ? ['/content/series', entry.content.tmdbId] : null;
  }

  protected groupedTypeLabel(entry: DiaryGroupedGridEntry): string {
    if (entry.groupType === 'SERIES') return this.copy.seriesGroup;
    if (entry.groupType === 'SEASON') return entry.seasonCount > 1 ? this.copy.seasons : this.copy.season;
    return entry.episodeCount > 1 ? this.copy.episodes : this.copy.episode;
  }

  protected groupedMetadata(entry: DiaryGroupedGridEntry): string {
    return this.groupedMetadataParts(entry).join(' · ');
  }

  protected groupedRuntimeLabel(entry: DiaryGroupedGridEntry): string | null {
    if (entry.totalRuntimeMinutes !== null) return this.formatDuration(entry.totalRuntimeMinutes);
    return entry.episodeCount > 0 ? this.copy.groupRuntimeUnavailable : null;
  }

  protected groupedMetadataParts(entry: DiaryGroupedGridEntry): string[] {
    const format = new Intl.NumberFormat('pt-BR');
    if (entry.seasonEpisodeCounts.length > 0) {
      const episodeLabel = this.copy.groupEpisodes.replace('{count}', '').trim();
      const parts: string[] = [];
      const seasonEpisodeCounts = [...entry.seasonEpisodeCounts]
        .sort((a, b) => a.seasonNumber - b.seasonNumber);
      const visibleSeasonCount = seasonEpisodeCounts.length > 4 ? 3 : seasonEpisodeCounts.length;
      seasonEpisodeCounts.slice(0, visibleSeasonCount).forEach(({ seasonNumber, episodeCount }) => {
        const unit = episodeCount === 1 ? episodeLabel.replace(/s$/, '') : episodeLabel;
        parts.push(`${this.copy.season} ${format.format(seasonNumber)}: ${format.format(episodeCount)} ${unit}`);
      });
      if (seasonEpisodeCounts.length > 4) {
        const hiddenSeasonCounts = seasonEpisodeCounts.slice(visibleSeasonCount);
        const hiddenEpisodeCount = hiddenSeasonCounts.reduce((total, season) => total + season.episodeCount, 0);
        const hiddenSeasonsLabel = this.copy.groupSeasons.replace('{count}', format.format(hiddenSeasonCounts.length));
        const episodeUnit = hiddenEpisodeCount === 1 ? episodeLabel.replace(/s$/, '') : episodeLabel;
        const hiddenEpisodesLabel = `${format.format(hiddenEpisodeCount)} ${episodeUnit}`;
        const summary = new Intl.ListFormat('pt-BR', { type: 'conjunction' })
          .format([hiddenSeasonsLabel, hiddenEpisodesLabel]);
        parts.push('', `+${summary}`);
      }
      return parts;
    }

    const parts: string[] = [];
    const seasonNumbers = [...new Set(entry.seasonNumbers.filter(Number.isInteger))].sort((a, b) => a - b);
    if (seasonNumbers.length > 0) parts.push(this.groupedSeasonNumbersLabel(seasonNumbers));
    else if (entry.seasonCount > 0) parts.push(this.copy.groupSeasons.replace('{count}', format.format(entry.seasonCount)));
    if (entry.episodeCount > 0) parts.push(this.copy.groupEpisodes.replace('{count}', format.format(entry.episodeCount)));
    return parts;
  }

  protected groupedScrimStops(metadataParts: readonly string[]): {
    topOpacity: string;
    softPosition: string;
    softOpacity: string;
    strongPosition: string;
    opaquePosition: string;
  } {
    const visibleLines = metadataParts.filter(part => part.trim().length > 0).length;
    const additionalLines = Math.max(0, visibleLines - 2);
    const rise = Math.min(36, additionalLines * 6);
    const topOpacity = Math.min(66, 45 + additionalLines * 3);
    const strongPosition = Math.max(24, 55 - rise);

    return {
      topOpacity: `${topOpacity}%`,
      softPosition: `${Math.max(6, 30 - rise * 0.5)}%`,
      softOpacity: `${Math.min(76, topOpacity + 10)}%`,
      strongPosition: `${strongPosition}%`,
      opaquePosition: `${Math.max(strongPosition + 30, 75 - rise * 0.4)}%`,
    };
  }

  private groupedSeasonNumbersLabel(seasonNumbers: number[]): string {
    const formatted = seasonNumbers.map(number => new Intl.NumberFormat('pt-BR').format(number));
    const enumeration = formatted.length === 1
      ? formatted[0]
      : `${formatted.slice(0, -1).join(', ')} e ${formatted[formatted.length - 1]}`;
    return `${this.copy.season} ${enumeration}`;
  }

  protected groupedHasReview(entry: DiaryGroupedGridEntry): boolean {
    return entry.memberEntries.some(member => Boolean(member.comment?.trim()));
  }

  protected groupedHasPartial(entry: DiaryGroupedGridEntry): boolean {
    return entry.memberEntries.some(member => member.card?.previewStatus === 'PARTIAL');
  }

  protected groupedLikesCount(entry: DiaryGroupedGridEntry): number {
    return entry.memberEntries.reduce((total, member) => total + member.likesCount, 0);
  }

  protected groupedCommentsCount(entry: DiaryGroupedGridEntry): number {
    return entry.memberEntries.reduce((total, member) => total + member.commentsCount, 0);
  }

  protected groupedDate(entry: DiaryGroupedGridEntry): string {
    return this.reviewWatchedDate(entry);
  }

  protected groupedLabel(entry: DiaryGroupedGridEntry): string {
    return [this.groupedTitle(entry), this.groupedTypeLabel(entry), this.groupedMetadata(entry), this.groupedRuntimeLabel(entry), this.groupedDate(entry)]
      .filter(Boolean).join(', ');
  }

  protected title(entry: HomeRecentlyWatched): string {
    if (entry.content.type?.toUpperCase() === 'EPISODE') {
      return entry.seriesTitle || this.copy.titleUnavailable;
    }
    if (entry.content.type?.toUpperCase() === 'SEASON') {
      return entry.seriesTitle || entry.card?.title || this.copy.titleUnavailable;
    }
    return entry.card?.title || entry.seriesTitle || this.copy.titleUnavailable;
  }

  protected episodeTitle(entry: HomeRecentlyWatched): string {
    return entry.content.type?.toUpperCase() === 'EPISODE'
      ? entry.card?.title || this.copy.titleUnavailable
      : '';
  }

  protected episodeCoordinates(entry: HomeRecentlyWatched): string {
    if (entry.content.type?.toUpperCase() !== 'EPISODE') return '';
    return [
      entry.content.seasonNumber !== null ? `S${entry.content.seasonNumber}` : null,
      entry.content.episodeNumber !== null ? `E${entry.content.episodeNumber}` : null,
    ].filter(Boolean).join(' · ');
  }

  protected runtimeLabel(entry: HomeRecentlyWatched): string {
    const runtime = entry.card?.runtimeMinutes ?? entry.content.runtimeMinutes;
    return runtime ? `${runtime} ${this.copy.minutes}` : '';
  }

  protected entryLabel(entry: HomeRecentlyWatched): string {
    const isEpisode = entry.content.type?.toUpperCase() === 'EPISODE';
    const details = isEpisode
      ? [this.episodeCoordinates(entry), this.episodeTitle(entry), this.runtimeLabel(entry)]
      : [this.runtimeLabel(entry), entry.card?.releaseYear ? String(entry.card.releaseYear) : ''];
    return [this.typeLabel(entry), this.title(entry), ...details].filter(Boolean).join(', ');
  }

  protected poster(entry: DiaryGridEntry): string | null {
    const type = entry.content.type?.toUpperCase();
    const customPoster = entry.customPosterUrl || entry.card?.customPosterUrl;
    const seriesCustomPoster = entry.seriesCustomPosterUrl;
    const seriesPoster = type === 'EPISODE' || type === 'SEASON' || type === 'SERIES'
      ? entry.seriesPosterPath
      : null;
    const path = type === 'SERIES'
      ? seriesCustomPoster || customPoster || seriesPoster || entry.card?.posterPath
      : seriesPoster || customPoster || entry.card?.posterPath;
    return tmdbImageUrl(path, 'w342');
  }

  protected typeLabel(entry: HomeRecentlyWatched): string {
    const type = entry.content.type?.toUpperCase();
    if (type === 'EPISODE') return this.copy.episode;
    if (type === 'SEASON') return this.copy.season;
    if (type === 'SERIES') return this.copy.series;
    return this.copy.movie;
  }

  protected contentRoute(entry: HomeRecentlyWatched): string[] | null {
    const type = entry.content.type?.toUpperCase();
    if (type === 'EPISODE') return episodeContentRoute(entry.content);
    if (this.isReviewsPage) {
      const reviewEntry = entry as DiaryGridEntry;
      if (reviewEntry.reviewSource === 'CONTENT_REVIEW') {
        const seriesTmdbId = entry.content.seriesTmdbId
          || (type === 'SERIES' ? entry.content.tmdbId : null);
        if (seriesTmdbId && (type === 'SERIES' || type === 'SEASON')) {
          return ['/content/series', seriesTmdbId];
        }
      }
      return ['/diary/entry', entry.id];
    }
    if (type === 'MOVIE' && entry.content.tmdbId) return ['/content/movie', entry.content.tmdbId];
    if (type === 'SERIES' && entry.content.seriesTmdbId) return ['/content/series', entry.content.seriesTmdbId];
    if (type === 'SEASON' && entry.content.seriesTmdbId && entry.content.seasonNumber !== null) {
      return ['/content/series', entry.content.seriesTmdbId, 'season', String(entry.content.seasonNumber)];
    }
    if (type === 'EPISODE' && entry.content.seriesTmdbId && entry.content.seasonNumber !== null && entry.content.episodeNumber !== null) {
      return ['/content/series', entry.content.seriesTmdbId, 'season', String(entry.content.seasonNumber), 'episode', String(entry.content.episodeNumber)];
    }
    return null;
  }

  protected episodeNavigationState(type: string | null | undefined, contentId: string | null | undefined): { contentId: string } | undefined {
    return type === 'EPISODE' ? episodeContentNavigationState(contentId) : undefined;
  }

  protected imageRating(entry: HomeRecentlyWatched): string | null {
    const score = entry.card?.tmdbVoteAverage;
    return score === null || score === undefined ? null : this.formatScore(score);
  }

  protected imageRatingLabel(entry: HomeRecentlyWatched): string {
    const score = this.imageRating(entry);
    return score ? `${this.homeCopy.tmdbRating}: ${score}` : '';
  }

  protected posterActionsFor(entry: DiaryTimelineEntry): readonly ContentImageAction[] {
    const records = this.actionRecords(entry);
    const ratingRecords = records.filter((record) => !this.isSeriesOrSeason(record.content.type) || this.isCurrentRatingPass(record));
    const canEditEntryRating = this.isGroupedEntry(entry) || !this.isSeriesOrSeason(entry.content.type)
      || this.isCurrentRatingPass(entry);
    const hasRating = this.isGroupedEntry(entry)
      ? ratingRecords.some((record) => record.score !== null)
      : canEditEntryRating && (entry.derivedCompletion ? entry.score !== null : records.some((record) => record.score !== null));
    const hasWatched = this.isGroupedEntry(entry)
      ? records.some((record) => record.reviewSource === 'DIARY' || (record.watchNumber ?? 0) > 0)
      : entry.derivedCompletion ? (entry.watchNumber ?? 0) > 0
        : records.some((record) => record.reviewSource === 'DIARY' || (record.watchNumber ?? 0) > 0);
    const actions: ContentImageAction[] = [];
    if (hasRating) {
      actions.push({ id: 'edit-rating', label: this.copy.editRatingAction, icon: 'star' });
    } else if (hasWatched && (this.isGroupedEntry(entry) ? ratingRecords.length > 0 : canEditEntryRating)) {
      actions.push({ id: 'rate', label: this.homeCopy.rate, icon: 'star' });
    }
    if (hasWatched) {
      actions.push(
        { id: 'watch-again', label: this.copy.watchAgainAction, icon: 'rewatch' },
        { id: 'share-review', label: this.copy.shareReviewAction, icon: 'share' },
      );
    }
    actions.push(
      {
        id: 'remove-history',
        label: this.copy.removeHistoryAction,
        icon: 'trash',
        disabled: this.isReviewsPage || records.length === 0 || (!this.isGroupedEntry(entry) && !!entry.derivedCompletion)
          || records.some((record) => record.reviewSource !== 'DIARY'),
      },
    );
    return actions;
  }

  protected listTargetForEntry(entry: DiaryTimelineEntry): ContentListTarget | null {
    const record = this.representativeEntry(entry);
    const content = record?.content;
    if (!content) return null;
    if (content.type === 'MOVIE' && content.tmdbId) return { type: 'MOVIE', tmdbId: content.tmdbId, contentId: content.id };
    if (content.type === 'SERIES' && (content.tmdbId || content.seriesTmdbId)) return { type: 'SERIES', tmdbId: content.tmdbId || content.seriesTmdbId!, contentId: content.id };
    if (content.type === 'SEASON' && content.seriesTmdbId && content.seasonNumber != null) {
      return { type: 'SEASON', seriesTmdbId: content.seriesTmdbId, seasonNumber: content.seasonNumber, contentId: content.id };
    }
    if (content.type === 'EPISODE' && content.seriesTmdbId && content.seasonNumber != null && content.episodeNumber != null) {
      return { type: 'EPISODE', seriesTmdbId: content.seriesTmdbId, seasonNumber: content.seasonNumber, episodeNumber: content.episodeNumber, contentId: content.id };
    }
    return null;
  }

  protected handlePosterAction(entry: DiaryTimelineEntry, selection: ContentImageActionSelection): void {
    const target = this.representativeEntry(entry);
    if (selection.action.id === 'watch-again') {
      this.openWatchAgainDialog(entry, selection.event);
      return;
    }
    if (selection.action.id === 'rate' || selection.action.id === 'edit-rating') {
      const ratingTarget = !this.isGroupedEntry(entry) && entry.derivedCompletion
        ? entry
        : this.actionRecords(entry).find((record) => (!this.isSeriesOrSeason(record.content.type) || this.isCurrentRatingPass(record))
          && record.score !== null)
          ?? this.actionRecords(entry).find((record) => !this.isSeriesOrSeason(record.content.type) || this.isCurrentRatingPass(record))
          ?? null;
      if (ratingTarget) this.openRatingDialog(ratingTarget, selection.event);
      return;
    }
    if (selection.action.id === 'share-review') {
      const shareTarget = !this.isGroupedEntry(entry) && entry.derivedCompletion ? entry : target;
      if (!shareTarget) return;
      const actionButton = selection.event.currentTarget as HTMLElement;
      this.shareReviewOpener.set(actionButton.closest('app-content-image-actions')?.querySelector<HTMLElement>('.content-menu-trigger') ?? null);
      this.shareReviewTarget.set(shareTarget);
      return;
    }
    if (selection.action.id === 'remove-history') this.removeHistory(entry);
  }

  private openWatchAgainDialog(entry: DiaryTimelineEntry, event: MouseEvent): void {
    if (this.diaryActionPending()) return;
    const records = this.actionRecords(entry);
    if (!this.derivedRewatchContent(entry) && !records.some((record) => this.canRewatchRecord(record))) return;
    this.watchAgainTarget.set(entry);
    this.watchAgainOpener.set(this.menuTriggerFor(event));
  }

  protected saveWatchAgain(submission: WatchLogSubmission): void {
    const target = this.watchAgainTarget();
    if (!target || this.watchAgainSaving()) return;
    const requests = this.actionRecords(target)
      .map((record) => this.createRewatchRequest(record, submission))
      .filter((request): request is Observable<unknown> => request !== null);
    if (!requests.length) return;
    this.watchAgainSaving.set(true);
    this.actionRequests.add(forkJoin(requests).subscribe({
      next: () => {
        this.watchAgainSaving.set(false);
        this.closeWatchAgainDialog();
        this.toasts.success(this.copy.watchAgainSaved);
        this.load(true);
      },
      error: () => {
        this.watchAgainSaving.set(false);
        this.toasts.error(this.homeCopy.genericError);
      },
    }));
  }

  protected watchAgainUsesSeriesBulkDialog(entry: DiaryTimelineEntry): boolean {
    return this.isGroupedEntry(entry)
      || ['SERIES', 'SEASON'].includes((entry.content.type ?? '').toUpperCase());
  }

  protected watchAgainBulkScope(entry: DiaryTimelineEntry): 'SERIES' | 'SEASON' {
    if (this.isGroupedEntry(entry)) return entry.groupType === 'SERIES' ? 'SERIES' : 'SEASON';
    return entry.content.type?.toUpperCase() === 'SEASON' ? 'SEASON' : 'SERIES';
  }

  protected watchAgainBulkEpisodeCount(entry: DiaryTimelineEntry): number | null {
    if (this.isGroupedEntry(entry)) return entry.episodeCount;
    const records = this.actionRecords(entry);
    return records.length || null;
  }

  protected watchAgainBulkNote(entry: DiaryTimelineEntry): string | null {
    if (!this.isGroupedEntry(entry)) return null;
    return `Os ${new Intl.NumberFormat('pt-BR').format(entry.episodeCount)} episódios selecionados serão adicionados novamente ao seu Diário.`;
  }

  protected saveWatchAgainBulk(submission: SeriesBulkWatchSubmission): void {
    const target = this.watchAgainTarget();
    if (!target || this.watchAgainSaving()) return;
    const derivedContent = this.derivedRewatchContent(target);
    const requests = this.actionRecords(target)
      .map((record) => {
        const releaseDate = record.card?.releaseDate?.slice(0, 10) ?? null;
        const watchedDate = submission.dateMode === 'release'
          ? releaseDate ?? this.localToday()
          : submission.watchedDate ?? this.localToday();
        return this.createRewatchRequest(record, { watchedDate, isRewatch: true });
      })
      .filter((request): request is Observable<unknown> => request !== null);
    if (derivedContent) {
      const request: SeriesDiaryBulkRequest = {
        content: derivedContent,
        watchedDate: submission.dateMode === 'release' ? null : submission.watchedDate ?? this.localToday(),
      };
      requests.push(this.requestBulkRewatch(request));
    }
    if (!requests.length) return;
    this.watchAgainSaving.set(true);
    this.actionRequests.add(forkJoin(requests).subscribe({
      next: () => {
        this.watchAgainSaving.set(false);
        const opener = this.watchAgainOpener();
        this.closeWatchAgainDialog();
        this.toasts.success(this.copy.watchAgainSaved);
        this.load(true);
        const ratingTarget = this.postWatchRatingTargetFor(target, opener);
        if (ratingTarget) this.postWatchRatingTarget.set(ratingTarget);
      },
      error: () => {
        this.watchAgainSaving.set(false);
        this.toasts.error(this.homeCopy.genericError);
      },
    }));
  }

  protected watchAgainBulkTitle(entry: DiaryTimelineEntry): string {
    return `Registrar ${this.watchAgainTitle(entry)} novamente`;
  }

  private postWatchRatingTargetFor(entry: DiaryTimelineEntry, returnFocusTarget = this.watchAgainOpener()): PostWatchRatingTarget | null {
    if (this.isGroupedEntry(entry)) {
      if (!entry.ratingContentId) return null;
      if (entry.groupType === 'SERIES') {
        return {
          type: 'SERIES',
          contentId: entry.ratingContentId,
          title: this.groupedTitle(entry),
          subtitle: this.watchAgainSubtitle(entry),
          returnFocusTarget,
        };
      }
      return entry.groupType === 'SEASON' && entry.seasonNumbers.length === 1 ? {
        type: 'SEASON',
        contentId: entry.ratingContentId,
        title: this.groupedTitle(entry),
        subtitle: this.watchAgainSubtitle(entry),
        returnFocusTarget,
      } : null;
    }
    if (entry.content.type !== 'SERIES' && entry.content.type !== 'SEASON') return null;
    if (!entry.content.id) return null;
    return {
      type: entry.content.type,
      contentId: entry.content.id,
      title: this.watchAgainTitle(entry),
      subtitle: this.watchAgainSubtitle(entry),
      returnFocusTarget,
    };
  }

  protected handlePostWatchRatingSaved(_event: PostWatchRatingSaved): void {
    this.postWatchRatingTarget.set(null);
    this.load(true);
  }

  protected watchAgainBulkSubtitle(entry: DiaryTimelineEntry): string {
    const count = this.watchAgainBulkEpisodeCount(entry);
    return [this.watchAgainSubtitle(entry), count ? `${new Intl.NumberFormat('pt-BR').format(count)} episódios` : null]
      .filter(Boolean).join(' · ');
  }

  private localToday(): string {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  }

  protected closeWatchAgainDialog(): void {
    if (this.watchAgainSaving()) return;
    this.bulkRewatchRetryKey = undefined;
    this.watchAgainTarget.set(null);
    this.restoreFocus(this.watchAgainOpener);
  }

  private openRatingDialog(entry: DiaryGridEntry, event: MouseEvent): void {
    this.ratingDialogEntry.set(entry);
    this.ratingDialogOpener.set(this.menuTriggerFor(event));
    this.ratingDialogLoadError.set('');
    this.ratingDialogLoading.set(false);
    if (!entry.derivedCompletion && entry.reviewSource === 'CONTENT_REVIEW'
      && this.isSeriesOrSeason(entry.content.type) && entry.content.id && this.isCurrentRatingPass(entry)) {
      this.loadCurrentContentRating(entry);
    }
  }

  protected ratingDialogLabels(entry: DiaryGridEntry): Partial<RatingDialogLabels> {
    return this.isSeriesOrSeason(entry.content.type)
      ? { remove: movieMessages['pt-BR'].removeRating }
      : {};
  }

  protected canRemoveRatingEntry(entry: DiaryGridEntry): boolean {
    if (entry.score === null) return false;
    if (this.isSeriesOrSeason(entry.content.type)) {
      return this.isCurrentRatingPass(entry)
        && (entry.derivedCompletion || (entry.reviewSource === 'CONTENT_REVIEW' && Boolean(entry.content.id)));
    }
    return entry.reviewSource === 'DIARY';
  }

  protected canClearRating(entry: DiaryGridEntry): boolean {
    return !this.isSeriesOrSeason(entry.content.type) || this.isCurrentRatingPass(entry);
  }

  protected retryRatingDialogLoad(): void {
    const entry = this.ratingDialogEntry();
    if (entry) this.loadCurrentContentRating(entry);
  }

  private loadCurrentContentRating(entry: DiaryGridEntry): void {
    const contentId = entry.content.id;
    if (!contentId) return;
    this.ratingDialogLoading.set(true);
    this.ratingDialogLoadError.set('');
    this.actionRequests.add(this.contentApi.getMyContentRating(contentId).subscribe({
      next: (rating) => {
        if (this.ratingDialogEntry() !== entry) return;
        this.ratingDialogLoading.set(false);
        this.ratingDialogEntry.set({
          ...entry,
          score: rating.score,
          currentRatingVersion: rating.version,
        });
      },
      error: () => {
        if (this.ratingDialogEntry() !== entry) return;
        this.ratingDialogLoading.set(false);
        this.ratingDialogLoadError.set(movieMessages['pt-BR'].ratingVersionUnavailable);
      },
    }));
  }

  private isSeriesOrSeason(type: string | null | undefined): boolean {
    return type === 'SERIES' || type === 'SEASON';
  }

  private isLatestCompletionPass(entry: DiaryGridEntry): boolean {
    if (!entry.derivedCompletion || !entry.content.id || entry.watchNumber === null) return false;
    const latestWatchNumber = this.diaryEntries()
      .filter((record) => record.content.id === entry.content.id && record.content.type === entry.content.type)
      .reduce((latest, record) => Math.max(latest, record.watchNumber ?? 0), 0);
    return latestWatchNumber === entry.watchNumber;
  }

  private isCurrentRatingPass(entry: DiaryGridEntry): boolean {
    if (!this.isSeriesOrSeason(entry.content.type)) return true;
    if (entry.derivedCompletion) return this.isLatestCompletionPass(entry);
    const contentId = entry.content.id;
    const watchNumber = entry.watchNumber;
    if (!contentId || watchNumber === null) return false;
    const latestRecordWatchNumber = this.diaryEntries()
      .filter((record) => record.content.id === contentId && record.content.type === entry.content.type)
      .reduce((latest, record) => Math.max(latest, record.watchNumber ?? 0), 0);
    return latestRecordWatchNumber > 0 && latestRecordWatchNumber === watchNumber;
  }

  protected saveRatingDialog(submission: RatingDialogSubmission): void {
    const entry = this.ratingDialogEntry();
    if (!entry || this.ratingDialogSaving() || this.ratingDialogLoading() || this.ratingDialogLoadError()) return;
    if (this.isSeriesOrSeason(entry.content.type) && !this.isCurrentRatingPass(entry)) return;
    if (this.isSeriesOrSeason(entry.content.type)
      && submission.score !== null && entry.score !== null
      && submission.score !== entry.score && entry.currentRatingVersion == null) {
      this.toasts.error(movieMessages['pt-BR'].ratingVersionUnavailable);
      return;
    }
    this.ratingDialogSaving.set(true);
    const request = entry.derivedCompletion
      ? this.saveDerivedCompletionRating(entry, submission)
      : entry.reviewSource !== 'CONTENT_REVIEW'
      ? this.contentApi.updateDiaryEntry(entry.id, {
          score: submission.score,
          comment: submission.comment || null,
          watchedDate: submission.watchedDate,
          isRewatch: submission.isRewatch,
          watchedInTheater: submission.watchedInTheater,
          watchedWith: submission.watchedWith,
        })
      : submission.comment
        ? this.contentApi.updateContentReview(entry.id, submission.comment)
        : this.contentApi.deleteContentReview(entry.id);
    const scoreChanged = submission.score !== entry.score;
    const ratingRequest = !entry.derivedCompletion && entry.reviewSource === 'CONTENT_REVIEW'
      && this.isSeriesOrSeason(entry.content.type) && scoreChanged && entry.content.id
      ? submission.score === null
        ? this.contentApi.deleteMyContentRating(entry.content.id)
        : this.contentApi.setContentRating(entry.content.id, submission.score, entry.currentRatingVersion ?? null)
      : null;
    const saving = ratingRequest ? forkJoin([request, ratingRequest]) : request;
    this.actionRequests.add(saving.subscribe({
      next: () => {
        this.ratingDialogSaving.set(false);
        this.closeRatingDialog();
        this.toasts.success(this.copy.ratingSaved);
        this.load(true);
      },
      error: () => {
        this.ratingDialogSaving.set(false);
        this.toasts.error(this.homeCopy.genericError);
      },
    }));
  }

  protected async removeRatingEntry(): Promise<void> {
    const entry = this.ratingDialogEntry();
    if (!entry || !this.canRemoveRatingEntry(entry) || this.ratingDialogSaving()) return;
    const removeContentRating = this.isSeriesOrSeason(entry.content.type);
    const confirmed = await this.confirmation.requestConfirmation({
      message: removeContentRating ? movieMessages['pt-BR'].removeRatingConfirm : movieMessages['pt-BR'].removeWatchConfirm,
      confirmLabel: removeContentRating ? movieMessages['pt-BR'].removeRating : movieMessages['pt-BR'].removeWatch,
    });
    if (!confirmed || this.ratingDialogSaving()) return;
    this.ratingDialogSaving.set(true);
    const request = removeContentRating && entry.content.id
      ? this.contentApi.deleteMyContentRating(entry.content.id)
      : this.contentApi.deleteDiaryEntry(entry.id);
    this.actionRequests.add(request.subscribe({
      next: () => {
        this.ratingDialogSaving.set(false);
        this.closeRatingDialog();
        this.toasts.success(removeContentRating ? movieMessages['pt-BR'].ratingRemoved : this.copy.removeHistorySuccess);
        this.load(true);
      },
      error: () => {
        this.ratingDialogSaving.set(false);
        this.toasts.error(this.homeCopy.genericError);
      },
    }));
  }

  protected closeRatingDialog(): void {
    if (this.ratingDialogSaving()) return;
    this.ratingDialogEntry.set(null);
    this.ratingDialogLoading.set(false);
    this.ratingDialogLoadError.set('');
    this.restoreFocus(this.ratingDialogOpener);
  }

  private saveDerivedCompletionRating(entry: DiaryGridEntry, submission: RatingDialogSubmission): Observable<unknown> {
    const contentId = entry.content.id;
    if (!contentId) return of(null);
    const comment = submission.comment.trim();
    const score = submission.score;
    const ratingChanged = score !== entry.score;
    const reviewId = entry.ratingReviewId;
    const requests: Observable<unknown>[] = [];

    if (reviewId) {
      if (comment && comment !== (entry.comment ?? '').trim()) {
        requests.push(this.contentApi.updateContentReview(reviewId, comment));
      } else if (!comment) {
        requests.push(this.contentApi.deleteContentReview(reviewId));
      }
      if (ratingChanged) {
        if (score === null) requests.push(this.contentApi.deleteMyContentRating(contentId));
        else requests.push(this.contentApi.setContentRating(contentId, score, entry.currentRatingVersion ?? null));
      }
    } else if (comment) {
      requests.push(this.contentApi.createContentReview(contentId, {
        comment,
        ...(score !== null ? {
          score,
          ...(entry.currentRatingVersion !== null && entry.currentRatingVersion !== undefined
            ? { expectedRatingVersion: entry.currentRatingVersion }
            : {}),
        } : {}),
      }, crypto.randomUUID()));
      if (score === null && entry.score !== null) requests.push(this.contentApi.deleteMyContentRating(contentId));
    } else if (ratingChanged) {
      if (score === null) requests.push(this.contentApi.deleteMyContentRating(contentId));
      else requests.push(this.contentApi.setContentRating(contentId, score, entry.currentRatingVersion ?? null));
    }

    return requests.length ? forkJoin(requests) : of(null);
  }

  protected ratingDialogTitle(entry: DiaryGridEntry): string {
    return this.homeCopy.editRating;
  }

  protected ratingDialogSubtitle(entry: DiaryGridEntry): string {
    return entry.content.type === 'EPISODE'
      ? [entry.seriesTitle, this.episodeCoordinates(entry), this.episodeTitle(entry)].filter(Boolean).join(' · ')
      : entry.card?.releaseYear ? String(entry.card.releaseYear) : this.typeLabel(entry);
  }

  protected watchAgainTitle(entry: DiaryTimelineEntry): string {
    return this.isGroupedEntry(entry) ? this.groupedTitle(entry) : this.title(entry);
  }

  protected watchAgainSubtitle(entry: DiaryTimelineEntry): string {
    if (this.isGroupedEntry(entry)) return this.groupedTypeLabel(entry);
    if (entry.content.type === 'EPISODE') return [this.episodeCoordinates(entry), this.episodeTitle(entry)].filter(Boolean).join(' · ');
    return entry.card?.releaseYear ? String(entry.card.releaseYear) : this.typeLabel(entry);
  }

  protected watchAgainAllowsRating(entry: DiaryTimelineEntry): boolean {
    if (this.watchAgainUsesSeriesBulkDialog(entry)) return false;
    return this.actionRecords(entry).every((record) => {
      const type = (record.content.type ?? '').toUpperCase();
      return type === 'MOVIE' || type === 'EPISODE';
    });
  }

  protected watchAgainRatingType(entry: DiaryTimelineEntry): 'MOVIE' | 'EPISODE' {
    return this.actionRecords(entry)[0]?.content.type === 'EPISODE' ? 'EPISODE' : 'MOVIE';
  }

  protected watchAgainFriends(entry: DiaryTimelineEntry): RatingDialogCompanion[] {
    const friends = new Map<string, RatingDialogCompanion>();
    for (const record of this.actionRecords(entry)) {
      for (const person of record.companions) {
        if (!person.id || friends.has(person.id)) continue;
        friends.set(person.id, {
          id: person.id,
          name: person.name,
          username: person.username ?? '',
          profilePicture: person.profilePicture,
        });
      }
    }
    return [...friends.values()];
  }

  private menuTriggerFor(event: MouseEvent): HTMLElement | null {
    return (event.currentTarget as HTMLElement | null)?.closest('app-content-image-actions')
      ?.querySelector<HTMLElement>('.content-menu-trigger') ?? null;
  }

  private restoreFocus(target: { (): HTMLElement | null; set(value: HTMLElement | null): void }): void {
    const opener = target();
    target.set(null);
    if (opener) window.setTimeout(() => opener.isConnected && opener.focus());
  }

  protected closeShareReviewPreview(): void {
    this.shareReviewTarget.set(null);
    this.shareReviewOpener()?.focus();
    this.shareReviewOpener.set(null);
  }

  private actionRecords(entry: DiaryTimelineEntry): DiaryGridEntry[] {
    if (this.isGroupedEntry(entry)) return entry.memberEntries;
    if (entry.derivedCompletion) return entry.sourceEntries ?? [];
    return [entry];
  }

  private representativeEntry(entry: DiaryTimelineEntry): DiaryGridEntry | null {
    if (!this.isGroupedEntry(entry)) {
      if (entry.derivedCompletion) {
        return entry.sourceEntries?.find(record => Boolean(record.comment?.trim()) || record.score !== null)
          ?? entry.sourceEntries?.[0]
          ?? null;
      }
      return entry;
    }
    return entry.memberEntries.find(record => Boolean(record.comment?.trim()) || record.score !== null)
      ?? entry.memberEntries[0]
      ?? {
        id: entry.id,
        reviewSource: 'DIARY',
        seriesCustomPosterUrl: entry.seriesCustomPosterUrl,
        seriesPosterPath: entry.seriesPosterPath,
        content: { id: null, tmdbId: entry.content.tmdbId, type: 'SERIES', seriesTmdbId: entry.content.seriesTmdbId, seasonNumber: null, episodeNumber: null, runtimeMinutes: entry.totalRuntimeMinutes },
        watchedDate: entry.watchedDate,
        watchNumber: entry.watchNumber ?? 1,
        customPosterUrl: null,
        seriesTitle: entry.seriesTitle,
        companions: [],
        watchedWithIds: [],
        companionProfilePictures: [],
        card: null,
        score: entry.score,
        likesCount: 0,
        likedByMe: false,
        commentsCount: 0,
        comment: null,
        watchedInTheater: entry.watchedInTheater,
      };
  }

  private canRewatchRecord(entry: DiaryGridEntry): boolean {
    const type = (entry.content.type ?? '').toUpperCase();
    if (type === 'MOVIE') return Boolean(entry.content.tmdbId);
    if (type === 'EPISODE') return Boolean(entry.content.seriesTmdbId && entry.content.seasonNumber !== null && entry.content.episodeNumber !== null);
    if (type === 'SERIES') return Boolean(entry.content.tmdbId || entry.content.seriesTmdbId);
    if (type === 'SEASON') return Boolean(entry.content.seriesTmdbId && entry.content.seasonNumber !== null);
    return false;
  }

  private derivedRewatchContent(entry: DiaryTimelineEntry): SeriesDiaryBulkRequest['content'] | null {
    if (this.isGroupedEntry(entry) || !entry.derivedCompletion || (entry.sourceEntries?.length ?? 0) > 0) return null;
    const { type, tmdbId, seriesTmdbId, seasonNumber } = entry.content;
    const seriesId = tmdbId || seriesTmdbId;
    if (type === 'SERIES' && seriesId) return { type, tmdbId: seriesId };
    if (type === 'SEASON' && seriesTmdbId && seasonNumber != null) return { type, seriesTmdbId, seasonNumber };
    return null;
  }

  private createRewatchRequest(entry: DiaryGridEntry, submission: WatchLogSubmission): Observable<unknown> | null {
    const type = (entry.content.type ?? '').toUpperCase();
    const watchedDate = submission.watchedDate;
    if (type === 'MOVIE' && entry.content.tmdbId) {
      return this.contentApi.createDiaryEntry({
        content: { type: 'MOVIE', tmdbId: entry.content.tmdbId },
        watchedDate,
        isRewatch: submission.isRewatch,
        watchedInTheater: submission.watchedInTheater,
        watchedWith: submission.watchedWith,
        score: submission.score,
        comment: submission.comment || null,
      });
    }
    if (type === 'EPISODE' && entry.content.seriesTmdbId && entry.content.seasonNumber !== null && entry.content.episodeNumber !== null) {
      return this.contentApi.createSeriesDiaryEntry({
        content: { type: 'EPISODE', seriesTmdbId: entry.content.seriesTmdbId, seasonNumber: entry.content.seasonNumber, episodeNumber: entry.content.episodeNumber },
        watchedDate,
        isRewatch: submission.isRewatch,
        score: submission.score,
        comment: submission.comment || null,
      });
    }
    const seriesTmdbId = entry.content.seriesTmdbId || entry.content.tmdbId;
    if (type === 'SERIES' && seriesTmdbId) return this.requestBulkRewatch({ content: { type, tmdbId: seriesTmdbId }, watchedDate });
    if (type === 'SEASON' && seriesTmdbId && entry.content.seasonNumber !== null) {
      return this.requestBulkRewatch({ content: { type, seriesTmdbId, seasonNumber: entry.content.seasonNumber }, watchedDate });
    }
    return null;
  }

  private requestBulkRewatch(request: SeriesDiaryBulkRequest): Observable<unknown> {
    this.bulkRewatchRetryKey = retryKeyFor(request, this.bulkRewatchRetryKey);
    return this.contentApi.createBulkSeriesDiaryEntry(request, this.bulkRewatchRetryKey.key);
  }

  private async removeHistory(entry: DiaryTimelineEntry): Promise<void> {
    if (this.diaryActionPending()) return;
    const records = this.actionRecords(entry).filter(record => record.reviewSource === 'DIARY');
    if (!records.length) return;
    const confirmed = await this.confirmation.requestConfirmation({
      message: this.copy.removeHistoryConfirm.replace('{count}', String(records.length)),
      confirmLabel: this.copy.removeHistoryAction,
    });
    if (!confirmed || this.diaryActionPending()) return;
    this.diaryActionPending.set(true);
    this.actionRequests.add(forkJoin(records.map(record => this.contentApi.deleteDiaryEntry(record.id))).subscribe({
      next: () => {
        this.diaryActionPending.set(false);
        this.toasts.success(this.copy.removeHistorySuccess);
        this.load(true);
      },
      error: () => {
        this.diaryActionPending.set(false);
        this.toasts.error(this.homeCopy.genericError);
      },
    }));
  }

  protected goToPage(page: number): void {
    const nextPage = Math.min(this.totalPages(), Math.max(1, page));
    if (nextPage === this.page() || this.cursorLoading()) return;
    void writeViewQuery(this.router, this.route, { page: nextPage === 1 ? null : nextPage }, false);
  }

  protected formatScore(value: number): string {
    return new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
  }

  protected formatUserScore(value: number): string {
    return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 }).format(value);
  }

  protected formatDuration(minutes: number): string {
    const hours = Math.floor(minutes / 60);
    const remaining = minutes % 60;
    return hours ? `${hours}h ${remaining}min` : `${remaining} min`;
  }

  protected statsNumber(value: number | null | undefined): string {
    return new Intl.NumberFormat('pt-BR').format(value ?? 0);
  }

  protected statsDuration(minutes: number | null | undefined): string {
    const total = Math.max(0, minutes ?? 0);
    const days = Math.floor(total / 1440);
    const hours = Math.floor((total % 1440) / 60);
    const remainingMinutes = total % 60;

    if (days > 0) {
      return `${this.statsNumber(days)}${this.homeCopy.dayShort} ${this.statsNumber(hours)}${this.homeCopy.hourShort}`;
    }
    if (hours > 0) {
      return `${this.statsNumber(hours)}${this.homeCopy.hourShort} ${this.statsNumber(remainingMinutes)}${this.homeCopy.minuteShort}`;
    }
    return `${this.statsNumber(remainingMinutes)}${this.homeCopy.minuteShort}`;
  }

  protected statsHoursLabel(minutes: number | null | undefined): string {
    const hours = Math.floor(Math.max(0, minutes ?? 0) / 60);
    const label = hours === 1 ? this.homeCopy.hourSingular : this.homeCopy.hours;
    return `${this.statsNumber(hours)} ${label}`;
  }

  protected seriesCountLabel(count: number): string {
    return this.copy.fromSeries.replace('{count}', new Intl.NumberFormat('pt-BR').format(count));
  }

  protected moviePlaysLabel(count: number): string {
    return this.copy.moviePlays.replace('{count}', new Intl.NumberFormat('pt-BR').format(count));
  }

  protected showingLabel(): string {
    const format = new Intl.NumberFormat('pt-BR');
    return (this.isReviewsPage ? this.copy.showingReviews : this.copy.showingCount)
      .replace('{shown}', format.format(this.visibleEntries().length))
      .replace('{total}', format.format(this.totalPlays()));
  }

  private readServerPage(userId: string, pageNumber: number): Observable<DiaryTimelinePage> {
    const typeFilter = this.typeFilter();
    const filters = {
      type: typeFilter === 'all' ? undefined : ({
        movies: 'MOVIE',
        series: 'SERIES',
        seasons: 'SEASON',
        episodes: 'EPISODE',
      } as const)[typeFilter],
      dateFrom: this.dateFrom() || undefined,
      dateTo: this.dateTo() || undefined,
      scoreFrom: this.ratingApplied() ? this.ratingMin() : undefined,
      scoreTo: this.ratingApplied() ? this.ratingMax() : undefined,
      sortBy: ({ newest: 'NEWEST', oldest: 'OLDEST', highest: 'RATING_DESC', lowest: 'RATING_ASC' } as const)[this.sortOrder()],
    };
    const reviewFilters = { ...filters, theaterOnly: this.theaterOnly() };
    const readPage = (page: number): Observable<DiaryTimelinePage> => {
      if (this.isReviewsPage) {
        return this.diaryApi.getReviewsPage(userId, page, this.reviewsPageSize, reviewFilters).pipe(map((response) => ({
          ...response,
          content: response.content.map((entry) => ({ kind: 'PERSISTED_ENTRY' as const, entry })),
        })));
      }
      return this.diaryApi.getDiaryTimelinePage(userId, {
        page,
        size: this.pageSize,
        ...filters,
      });
    };

    return readPage(pageNumber).pipe(switchMap(response => {
      const lastPage = Math.max(1, response.totalPages);
      return pageNumber > lastPage ? readPage(lastPage) : of(response);
    }));
  }

  private applyServerPage(result: DiaryTimelinePage): void {
    this.diaryEntries.set(result.content.map((item) => this.toTimelineGridEntry(item)));
    this.serverTotalElements.set(result.totalElements);
    this.serverTotalPages.set(Math.max(1, result.totalPages));
    if (this.page() !== result.page && result.page >= 1) {
      this.page.set(result.page);
      void writeViewQuery(this.router, this.route, { page: result.page === 1 ? null : result.page }, true);
    }
  }

  private queryDate(value: string | null): string {
    return value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) ? value : '';
  }

  private commitDiaryFilters(): void {
    void writeViewQuery(this.router, this.route, {
      page: this.page() === 1 ? null : this.page(),
      type: this.typeFilter() === 'all' ? null : this.typeFilter(),
      sort: this.sortOrder() === 'newest' ? null : this.sortOrder(),
      from: this.dateFrom() || null,
      to: this.dateTo() || null,
      scoreFrom: this.ratingMin() === 1 ? null : this.ratingMin(),
      scoreTo: this.ratingMax() === 10 ? null : this.ratingMax(),
      theater: this.theaterOnly() ? 'true' : null,
    }, true);
    this.reloadServerPage(this.page());
  }

  private reloadServerPage(pageNumber: number): void {
    const user = this.session.user();
    if (!user) return;
    if (this.status() !== 'ready') {
      this.load();
      return;
    }
    this.diaryRequest?.unsubscribe();
    this.cursorLoading.set(true);
    this.diaryRequest = this.readServerPage(user.id, pageNumber).subscribe({
      next: (result) => {
        if (this.session.user()?.id !== user.id) return;
        this.applyServerPage(result);
        this.cursorLoading.set(false);
      },
      error: () => {
        if (this.session.user()?.id !== user.id) return;
        this.cursorLoading.set(false);
        this.toasts.error(this.homeCopy.genericError);
      },
    });
  }

  private restoreViewPreferences(): void {
    const userId = this.session.user()?.id;
    if (this.isReviewsPage || !userId) return;
    try {
      if (typeof localStorage === 'undefined') return;
      const serialized = localStorage.getItem(`watchwise:diary-view:${userId}`);
      if (!serialized) return;
      const preferences: unknown = JSON.parse(serialized);
      if (!preferences || typeof preferences !== 'object') return;
      const values = preferences as { grouped?: unknown };
      if (typeof values.grouped === 'boolean') this.grouped.set(values.grouped);
    } catch {
      // Keep the default view if storage is unavailable or contains invalid data.
    }
  }

  private persistViewPreferences(): void {
    const userId = this.session.user()?.id;
    if (this.isReviewsPage || !userId) return;
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(`watchwise:diary-view:${userId}`, JSON.stringify({
        grouped: this.grouped(),
      }));
    } catch {
      // Keep the in-memory view if storage is unavailable.
    }
  }


  private filteredTimelineEntries(): DiaryTimelineEntry[] {
    return filterDiaryEntries(this.diaryEntries(), this.activeDiaryFilters(), true);
  }

  private groupByDay(entries: DiaryTimelineEntry[]): DiaryDayGroup[] {
    const map = new Map<string, DiaryDayGroup>();
    for (const entry of entries) {
      const day = localDiaryDay(entry.watchedDate);
      const key = day || 'unknown';
      let group = map.get(key);
      if (!group) {
        const [year, month, date] = day.split('-').map(Number);
        group = { key, date: day ? new Date(year, month - 1, date) : new Date(0), entries: [] };
        map.set(key, group);
      }
      group.entries.push(entry);
    }
    return [...map.values()];
  }

  private toGridEntry(record: DiaryRecord): DiaryGridEntry {
    const content = record.content;
    const card = record.card;
    const viewer = this.session.user();
    const viewerUsername = viewer?.username.trim().toLowerCase();
    const companions = (record.watchedWith ?? []).filter(user =>
      (!viewer?.id || user.id !== viewer.id)
      && (!viewerUsername || user.username?.trim().toLowerCase() !== viewerUsername),
    );
    return {
      id: record.id,
      reviewSource: record.reviewSource ?? 'DIARY',
      seriesCustomPosterUrl: record.seriesCustomPosterUrl ?? null,
      seriesPosterPath: record.seriesPosterPath ?? null,
      content: {
        id: content.id,
        tmdbId: content.tmdbId,
        type: content.type,
        seriesTmdbId: content.seriesTmdbId,
        seasonNumber: content.seasonNumber,
        episodeNumber: content.episodeNumber,
        runtimeMinutes: content.runtimeMinutes,
      },
      watchedDate: record.watchedDate || record.createdAt.slice(0, 10),
      watchNumber: record.watchNumber,
      customPosterUrl: record.customPosterUrl,
      seriesTitle: record.seriesTitle ?? null,
      companions: companions.map(user => ({
        id: user.id ?? null,
        name: user.name ?? null,
        username: user.username ?? null,
        profilePicture: user.profilePicture ?? null,
      })),
      watchedWithIds: companions.flatMap((user) => user.id ? [user.id] : []),
      companionProfilePictures: companions
        .map((user) => user.profilePicture)
        .filter((picture): picture is string => Boolean(picture)),
      card: card ? {
        contentId: content.id,
        type: content.type,
        tmdbId: content.tmdbId,
        seriesTmdbId: content.seriesTmdbId,
        seasonNumber: content.seasonNumber,
        episodeNumber: content.episodeNumber,
        title: card.title,
        posterPath: card.posterPath,
        backdropPath: card.backdropPath ?? null,
        customPosterUrl: card.customPosterUrl,
        releaseDate: card.releaseDate,
        releaseYear: card.releaseYear,
        runtimeMinutes: card.runtimeMinutes,
        totalRuntimeMinutes: null,
        numberOfSeasons: null,
        numberOfEpisodes: null,
        tmdbVoteAverage: card.tmdbVoteAverage ?? null,
        genres: null,
        previewStatus: card.previewStatus ?? null,
      } : null,
      score: record.score,
      currentRatingVersion: card?.viewerState?.currentRatingVersion ?? null,
      ratingReviewId: record.reviewSource === 'CONTENT_REVIEW' ? record.id : null,
      likesCount: record.likesCount,
      likedByMe: record.likedByMe,
      commentsCount: record.commentsCount,
      comment: record.comment,
      watchedInTheater: record.watchedInTheater,
    };
  }

  private toTimelineGridEntry(item: DiaryTimelineItem): DiaryGridEntry {
    if (item.kind === 'PERSISTED_ENTRY') return this.toGridEntry(item.entry);
    return this.toDerivedCompletionGridEntry(item);
  }

  private toDerivedCompletionGridEntry(item: DiaryTimelineCompletionItem): DiaryGridEntry {
    const completion = item.completion;
    const watchedDate = completion.watchedDate || completion.orderedAt?.slice(0, 10) || null;
    const review = completion.reviewPreviews.find((preview) =>
      preview.watchNumber === completion.watchNumber && Boolean(preview.id && preview.comment?.trim()),
    ) ?? completion.reviewPreviews.find((preview) =>
      preview.watchNumber === completion.watchNumber && Boolean(preview.id),
    ) ?? null;
    const seriesCard = item.seriesCard ?? (completion.content.type === 'SERIES' ? item.card : null);
    const record: DiaryRecord = {
      id: completion.completionKey,
      reviewSource: 'DIARY',
      seriesTitle: seriesCard?.title ?? null,
      seriesCustomPosterUrl: seriesCard?.customPosterUrl ?? null,
      seriesPosterPath: seriesCard?.posterPath ?? null,
      content: completion.content,
      card: item.card,
      comment: review?.comment ?? null,
      score: completion.currentScore,
      watchedDate,
      createdAt: completion.orderedAt ?? (watchedDate ? `${watchedDate}T00:00:00Z` : '1970-01-01T00:00:00Z'),
      watchedInTheater: null,
      customPosterUrl: item.card?.customPosterUrl ?? null,
      watchNumber: completion.watchNumber,
      likesCount: 0,
      commentsCount: 0,
      likedByMe: false,
      watchedWith: [],
    };
    return {
      ...this.toGridEntry(record),
      derivedCompletion: true,
      currentRatingVersion: completion.currentRatingVersion,
      ratingReviewId: review?.id ?? null,
      sourceEntries: [],
    };
  }
}
