import { applyPickerMembershipChange, extractCreatedListItemId, resolvePickerItemId } from '../../../content/utils/list-picker-membership.utils';
import { DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, HostListener, OnDestroy, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { readViewOption, readViewPage, writeViewQuery } from '../../../../shared/utils/view-query-state';
import { Observable, Subscription, of, switchMap, throwError } from 'rxjs';
import { AuthSessionService } from '../../../../core/session/session.service';
import { ContentApiService } from '../../../content/data-access/content-api.service';
import { ContentImageAction, ContentImageActionSelection, ContentImageActionsComponent } from '../../../../shared/components/content-image-actions/content-image-actions.component';
import { watchlistMessages } from '../../../../shared/i18n/catalogs/watchlist.messages';
import { homeMessages } from '../../../../shared/i18n/catalogs/home.messages';
import { trendingMessages } from '../../../../shared/i18n/catalogs/trending.messages';
import { ResponsiveBannerComponent } from '../../../../shared/components/responsive-banner/responsive-banner.component';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ModalFocusDirective } from '../../../../shared/directives/modal-focus.directive';
import { ContentPageResult, UserListDetailItem, UserListPickerOption } from '../../../content/data-access/content-api.service';
import { WatchlistApiService, WatchlistCard, WatchlistContentType, WatchlistSort, WatchlistStatus, WatchlistView } from '../../data-access/watchlist-api.service';
import { CheckIconComponent } from '../../../../shared/components/check-icon/check-icon.component';
import { RatingDialogComponent, type RatingDialogSubmission, type RatingDialogValue } from '../../../../shared/components/rating-dialog/rating-dialog.component';
import { SeriesBulkWatchDialogComponent, type SeriesBulkWatchSubmission } from '../../../../shared/components/series-bulk-watch-dialog/series-bulk-watch-dialog.component';
import { PostWatchRatingFlowComponent, type PostWatchRatingSaved, type PostWatchRatingTarget } from '../../../../shared/components/post-watch-rating-flow/post-watch-rating-flow.component';
import { retryKeyFor, type RequestRetryKey } from '../../../../core/publication/request-retry-key';
import { formatPtBrShortDate } from '../../../../shared/utils/formatters';
import { toLocalDateKey } from '../../../../shared/utils/date';
import { tmdbImageUrl } from '../../../../shared/utils/tmdb-image-url';

type WatchlistSyncCause = 'confirmed' | 'uncertain';
type WatchlistSyncState = 'current' | 'updating' | 'confirmed-read-failed' | 'uncertain-read-failed' | 'uncertain-checked';

type WatchlistMenu = 'genre' | 'sort' | 'visibility' | null;
type WatchlistUpcomingMode = 'ALL' | 'FADE' | 'HIDE';

@Component({
  selector: 'app-watchlist',
  standalone: true,
  imports: [DecimalPipe, RouterLink, ContentImageActionsComponent, ResponsiveBannerComponent, ModalFocusDirective, CheckIconComponent, RatingDialogComponent, SeriesBulkWatchDialogComponent, PostWatchRatingFlowComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './watchlist.component.html',
  styleUrl: './watchlist.component.css',
})
export class WatchlistComponent implements OnDestroy {
  protected readonly copy = watchlistMessages;
  protected readonly homeCopy = homeMessages;
  protected readonly trendingCopy = trendingMessages;
  protected readonly status = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly error = signal('');
  protected readonly syncState = signal<WatchlistSyncState>('current');
  protected readonly readPending = signal(false);
  protected readonly loadingPlaceholders = Array.from({ length: 12 }, (_, index) => index);
  protected readonly view = signal<WatchlistView | null>(null);
  protected readonly heroBackdropPath = signal<string | null | undefined>(undefined);
  protected readonly heroBackdropLoading = signal(true);
  protected readonly heroBackdropFailed = signal(false);
  protected readonly viewMode = signal<'AUTO' | 'GRID' | 'LIST'>('AUTO');
  protected readonly mobileFiltersOpen = signal(false);
  protected readonly type = signal<WatchlistContentType | null>(null);
  protected readonly genre = signal<string | null>(null);
  protected readonly filterStatus = signal<WatchlistStatus>('ALL');
  protected readonly upcomingMode = signal<WatchlistUpcomingMode>('ALL');
  protected readonly sort = signal<WatchlistSort>('DATE_ADDED');
  protected readonly direction = signal<'ASC' | 'DESC'>('DESC');
  protected readonly page = signal(1);
  protected readonly pageSize = 18;
  protected readonly activeMenu = signal<WatchlistMenu>(null);
  protected readonly busyId = signal<string | null>(null);
  protected readonly posterMenuOpener = signal<HTMLElement | null>(null);
  protected readonly watchDialogCard = signal<WatchlistCard | null>(null);
  protected readonly watchDialogRewatch = computed(() => this.watchDialogCard()?.card.viewerState?.watchStatus === 'WATCHED');
  protected readonly watchDialogSaving = signal(false);
  protected readonly postWatchRatingTarget = signal<PostWatchRatingTarget | null>(null);
  private bulkWatchRetryKey?: RequestRetryKey;
  protected readonly listDialogCard = signal<WatchlistCard | null>(null);
  protected readonly listPickerPosition = signal<{ top: number; right: number } | null>(null);
  protected readonly listDialogOpener = signal<HTMLElement | null>(null);
  protected readonly listSkeletonRows = [0, 1, 2];
  protected readonly listContentId = signal('');
  protected readonly userLists = signal<UserListPickerOption[]>([]);
  protected readonly userListsPage = signal<ContentPageResult<UserListPickerOption> | null>(null);
  protected readonly userListsStatus = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly userListsLoadingMore = signal(false);
  protected readonly userListsError = signal('');
  protected readonly busyListId = signal<string | null>(null);
  protected readonly totalPages = computed(() => Math.max(1, this.view()?.totalPages ?? 1));
  protected readonly displayedPage = computed(() => this.view()?.page ?? this.page());
  protected readonly pageNumbers = computed(() => {
    const last = this.totalPages();
    const current = this.displayedPage();
    return [...new Set([1, current - 1, current, current + 1, last])]
      .filter((page) => page >= 1 && page <= last).sort((left, right) => left - right);
  });
  protected readonly visibleItems = computed(() => {
    const items = this.view()?.content ?? [];
    return this.upcomingMode() === 'HIDE' ? items.filter((item) => item.status !== 'UPCOMING') : items;
  });
  protected readonly genreOptions = computed(() =>
    [...new Set(this.view()?.availableGenres ?? [])].sort((a, b) => a.localeCompare(b, 'pt-BR')));
  private readonly session = inject(AuthSessionService);
  private readonly api = inject(WatchlistApiService);
  private readonly contentApi = inject(ContentApiService);
  private readonly router = inject(Router);
  private readonly activatedRoute = inject(ActivatedRoute);
  private readonly toasts = inject(ToastNotificationsService);
  private request?: Subscription;
  private loadGeneration = 0;
  private destroyed = false;
  private pendingSync: WatchlistSyncCause | null = null;
  private listRequests = new Subscription();
  private cardActionRequests = new Subscription();

  constructor() {
    this.activatedRoute.queryParamMap.pipe(takeUntilDestroyed()).subscribe(query => {
      this.upcomingMode.set(readViewOption(query.get('upcoming'), ['ALL', 'FADE', 'HIDE'] as const, 'ALL'));
      this.viewMode.set(readViewOption(query.get('view'), ['AUTO', 'GRID', 'LIST'] as const, 'AUTO'));
      const type = readViewOption(query.get('type'), ['MOVIE', 'SERIES'] as const);
      const genre = query.get('genre')?.trim() || null;
      const status = readViewOption(query.get('status'), ['ALL', 'NEW', 'IN_PROGRESS', 'UPCOMING'] as const, 'ALL');
      const sort = readViewOption(query.get('sort'), ['DATE_ADDED', 'RELEASE_DATE', 'RUNTIME', 'RATING', 'TITLE'] as const, 'DATE_ADDED');
      const direction = readViewOption(query.get('direction'), ['ASC', 'DESC'] as const, 'DESC');
      const page = readViewPage(query.get('page'));
      if (this.loadGeneration > 0 && type === this.type() && genre === this.genre()
          && status === this.filterStatus() && sort === this.sort() && direction === this.direction()
          && page === this.page()) return;
      this.type.set(type);
      this.genre.set(genre);
      this.filterStatus.set(status);
      this.sort.set(sort);
      this.direction.set(direction);
      this.page.set(page);
      this.load(this.view() !== null);
    });
  }

  protected onHeroBackdropLoaded(): void {
    this.heroBackdropLoading.set(false);
  }

  protected onHeroBackdropError(): void {
    this.heroBackdropFailed.set(true);
    this.heroBackdropLoading.set(false);
  }

  protected updatedAt(): string {
    const date = this.view()?.content[0]?.createdAt;
    return date ? this.dateLabel(date) : '';
  }

  protected isMovieWatchlistItem(item: WatchlistCard): boolean {
    return item.card.type === 'MOVIE';
  }

  protected selectMobileType(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.selectType(value === 'ALL' ? null : value as WatchlistContentType);
  }

  protected selectMobileGenre(event: Event): void {
    this.selectGenre((event.target as HTMLSelectElement).value || null);
  }

  protected selectMobileSort(event: Event): void {
    this.selectSort((event.target as HTMLSelectElement).value as WatchlistSort);
  }

  protected selectMobileDirection(event: Event): void {
    this.updateFilters({ direction: (event.target as HTMLSelectElement).value });
  }

  protected selectMobileStatus(event: Event): void {
    this.selectStatus((event.target as HTMLSelectElement).value as WatchlistStatus);
  }

  protected selectMobileUpcomingMode(event: Event): void {
    this.setUpcomingMode((event.target as HTMLSelectElement).value as WatchlistUpcomingMode);
  }

  protected selectViewMode(event: Event): void {
    this.updateFilters({ view: (event.target as HTMLSelectElement).value });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.request?.unsubscribe();
    this.listRequests.unsubscribe();
    this.cardActionRequests.unsubscribe();
  }

  protected load(preserveExisting = false, repairPage = true): void {
    if (this.destroyed) return;
    const user = this.session.user();
    if (!user) {
      void this.router.navigateByUrl('/login');
      return;
    }
    const keepCurrentView = preserveExisting && this.status() === 'ready' && this.view() !== null;
    this.request?.unsubscribe();
    const generation = ++this.loadGeneration;
    const requestedPage = this.page();
    this.readPending.set(true);
    if (this.pendingSync) this.syncState.set('updating');
    if (!keepCurrentView) {
      this.status.set('loading');
      this.heroBackdropPath.set(undefined);
      this.heroBackdropLoading.set(true);
      this.heroBackdropFailed.set(false);
      this.error.set('');
    }
    const request = this.api.getView(user.id, {
      type: this.type(),
      genre: this.genre(),
      status: this.filterStatus(),
      sort: this.sort(),
      direction: this.direction(),
      page: requestedPage,
      size: this.pageSize,
      includeGenreOptions: true,
    }).subscribe({
      next: (view) => {
        if (generation !== this.loadGeneration || this.destroyed) return;
        const lastPage = Math.max(1, view.totalPages);
        if (requestedPage > lastPage) {
          this.page.set(lastPage);
          if (repairPage) {
            void writeViewQuery(this.router, this.activatedRoute, { page: lastPage === 1 ? null : lastPage }, true);
            this.load(keepCurrentView, false);
          } else {
            this.failLoad(null, keepCurrentView);
          }
          return;
        }
        if (view.availableGenres) {
          const genres = view.availableGenres;
          const selectedGenre = this.genre();
          if (selectedGenre && !genres.some(
            (genre) => genre.toLocaleLowerCase('pt-BR') === selectedGenre.toLocaleLowerCase('pt-BR'),
          )) {
            this.genre.set(null);
            this.page.set(1);
            void writeViewQuery(this.router, this.activatedRoute, { genre: null, page: null }, true);
            this.load(keepCurrentView, repairPage);
            return;
          }
        }
        const backdropPath = view.backdropPath ?? null;
        this.heroBackdropPath.set(backdropPath);
        this.heroBackdropLoading.set(backdropPath === null || Boolean(backdropPath?.trim()));
        this.heroBackdropFailed.set(false);
        this.view.set(view);
        this.status.set('ready');
        this.readPending.set(false);
        this.syncState.set(this.pendingSync === 'uncertain' ? 'uncertain-checked' : 'current');
        this.pendingSync = null;
      },
      error: (error: unknown) => {
        if (generation === this.loadGeneration && !this.destroyed) this.failLoad(error, keepCurrentView);
      },
    });
    if (generation === this.loadGeneration) this.request = request;
  }

  private failLoad(error: unknown, keepCurrentView: boolean): void {
    this.readPending.set(false);
    if (this.pendingSync) {
      this.syncState.set(this.pendingSync === 'confirmed' ? 'confirmed-read-failed' : 'uncertain-read-failed');
    }
    const denied = error instanceof HttpErrorResponse && [401, 403, 404].includes(error.status);
    if (keepCurrentView && !denied) {
      if (!this.pendingSync) this.toasts.error(this.homeCopy.genericError);
      return;
    }
    if (denied) this.view.set(null);
    this.heroBackdropLoading.set(false);
    this.status.set('error');
    this.error.set(error instanceof HttpErrorResponse && error.status === 0
      ? this.homeCopy.actionConnectionError
      : this.homeCopy.genericError);
  }

  protected retrySynchronization(): void {
    if (this.readPending()) return;
    if (this.syncState() === 'uncertain-checked') this.pendingSync = 'uncertain';
    this.load(true);
  }

  private synchronizeAfterWrite(cause: WatchlistSyncCause): void {
    this.pendingSync = cause;
    this.load(true);
  }

  private writeSynchronizationPending(): boolean {
    const state = this.syncState();
    return state === 'updating' || state === 'confirmed-read-failed' || state === 'uncertain-read-failed';
  }

  private writeOutcomeIsUncertain(error: unknown): boolean {
    return !(error instanceof HttpErrorResponse) || ![400, 401, 403, 422, 429].includes(error.status);
  }

  protected selectType(type: WatchlistContentType | null): void {
    this.updateFilters({ type });
  }

  protected selectGenre(genre: string | null): void {
    this.updateFilters({ genre });
  }

  protected selectStatus(status: WatchlistStatus): void {
    this.updateFilters({ status });
  }

  protected selectSort(sort: WatchlistSort): void {
    this.updateFilters({ sort });
  }

  protected toggleDirection(): void {
    this.updateFilters({ direction: this.direction() === 'DESC' ? 'ASC' : 'DESC' });
  }

  private updateFilters(params: Record<string, string | null>): void {
    this.activeMenu.set(null);
    void writeViewQuery(this.router, this.activatedRoute, params, true);
  }

  protected toggleMenu(menu: Exclude<WatchlistMenu, null>): void {
    this.activeMenu.update((active) => active === menu ? null : menu);
  }

  protected posterActionsFor(item: WatchlistCard): readonly ContentImageAction[] {
    const watched = item.card.viewerState?.watchStatus === 'WATCHED';
    const busy = this.busyId() === item.id || this.busyListId() !== null || this.watchDialogSaving();
    const writeBlocked = busy || this.writeSynchronizationPending();
    return [
      {
        id: 'mark-watched',
        label: watched ? this.trendingCopy.watchAgain : this.trendingCopy.markWatched,
        icon: watched ? 'rewatch' : 'check',
        disabled: writeBlocked || this.isUpcoming(item),
      },
      { id: 'remove-watchlist', label: this.copy.remove, icon: 'bookmark-filled', disabled: writeBlocked },
      { id: 'add-to-list', label: this.trendingCopy.addToList, icon: 'list', disabled: busy },
    ];
  }

  protected goToPage(page: number): void {
    const target = Math.max(1, Math.min(this.totalPages(), page));
    if (target === this.page()) return;
    void writeViewQuery(this.router, this.activatedRoute, { page: target === 1 ? null : target }, false);
  }

  protected title(item: WatchlistCard): string {
    return item.card.title || this.copy.titleUnavailable;
  }

  protected poster(item: WatchlistCard): string | null {
    return this.imageUrl(item.card.customPosterUrl || item.card.posterPath);
  }

  protected cardRating(item: WatchlistCard): { label: string; value: string } | null {
    if (this.isUpcoming(item)) return null;
    const communityScore = item.card.stats?.averageScore;
    const score = communityScore ?? item.card.tmdbVoteAverage;
    if (score === null || score === undefined) return null;
    return {
      label: communityScore === null || communityScore === undefined
        ? this.homeCopy.tmdbRating
        : this.homeCopy.communityAverage,
      value: new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(score),
    };
  }

  protected route(item: WatchlistCard): string[] | null {
    const tmdbId = item.card.tmdbId || item.card.seriesTmdbId;
    if (!tmdbId) return null;
    return item.card.type === 'MOVIE' ? ['/content/movie', tmdbId] : ['/content/series', tmdbId];
  }

  protected handlePosterAction(item: WatchlistCard, selection: ContentImageActionSelection): void {
    if (selection.action.id === 'mark-watched') {
      this.openWatchedDialog(item, selection.event);
      return;
    }
    if (selection.action.id === 'add-to-list') {
      this.openAddToList(item, selection.event);
      return;
    }
    if (selection.action.id !== 'remove-watchlist' || this.busyId() || this.busyListId()
      || this.watchDialogSaving() || this.writeSynchronizationPending()) return;
    this.busyId.set(item.id);
    const remove = item.card.type === 'MOVIE'
      ? this.contentApi.removeFromWatchlist(item.id)
      : this.contentApi.removeSeriesFromWatchlist(item.id);
    this.cardActionRequests.add(remove.subscribe({
      next: () => {
        this.busyId.set(null);
        this.toasts.success(this.trendingCopy.watchlistRemoved);
        this.synchronizeAfterWrite('confirmed');
      },
      error: (error: unknown) => {
        this.busyId.set(null);
        if (this.handleSessionError(error)) return;
        if (this.writeOutcomeIsUncertain(error)) this.synchronizeAfterWrite('uncertain');
        else this.toasts.error(this.copy.removeError);
      },
    }));
  }

  protected openWatchedDialog(item: WatchlistCard, event?: MouseEvent): void {
    if (this.busyId() || this.busyListId() || this.isUpcoming(item) || this.writeSynchronizationPending()) return;
    if (!this.session.user()?.id) {
      void this.router.navigateByUrl('/login');
      return;
    }
    const action = event?.currentTarget as HTMLElement | null;
    this.posterMenuOpener.set(action?.closest('.content-menu-anchor')
      ?.querySelector<HTMLElement>('.content-menu-trigger') ?? null);
    this.watchDialogCard.set(item);
    this.watchDialogSaving.set(false);
  }

  protected closeWatchedDialog(): void {
    if (this.watchDialogSaving()) return;
    this.watchDialogCard.set(null);
    this.bulkWatchRetryKey = undefined;
    this.posterMenuOpener()?.focus();
    this.posterMenuOpener.set(null);
  }

  protected readonly watchDialogInitialValue = computed<Partial<RatingDialogValue>>(() => ({
    watchedDate: this.watchDialogCard() ? toLocalDateKey() : null,
    isRewatch: this.watchDialogRewatch(),
  }));
  protected readonly watchDialogLabels = { save: this.homeCopy.save, saving: this.homeCopy.saving };

  protected saveWatchedCard(submission: RatingDialogSubmission): void {
    const item = this.watchDialogCard();
    const tmdbId = item ? this.tmdbId(item) : null;
    if (item?.card.type !== 'MOVIE' || !tmdbId || this.watchDialogSaving()) return;
    const isRewatch = submission.isRewatch ?? this.watchDialogRewatch();
    const request = this.contentApi.createDiaryEntry({
      content: { type: 'MOVIE', tmdbId },
      watchedDate: submission.watchedDate ?? toLocalDateKey(),
      watchedInTheater: submission.watchedInTheater ?? false,
      isRewatch,
      score: submission.score,
      comment: submission.comment.trim() || null,
      watchedWith: submission.watchedWith ?? [],
    });
    this.watchDialogSaving.set(true);
    this.cardActionRequests.add(request.subscribe({
      next: () => {
        this.watchDialogSaving.set(false);
        this.toasts.success(isRewatch ? this.trendingCopy.watchAgainSuccess : this.trendingCopy.markWatchedSuccess);
        this.closeWatchedDialog();
        this.synchronizeAfterWrite('confirmed');
      },
      error: (error: unknown) => {
        this.watchDialogSaving.set(false);
        if (this.handleSessionError(error)) return;
        if (this.writeOutcomeIsUncertain(error)) {
          this.closeWatchedDialog();
          this.synchronizeAfterWrite('uncertain');
        } else {
          this.toasts.error(this.trendingCopy.actionError);
        }
      },
    }));
  }

  protected seriesWatchEpisodeCount(item: WatchlistCard): number | null {
    const total = item.card.numberOfEpisodes;
    if (item.card.viewerState?.watchStatus === 'WATCHED') {
      return item.card.viewerState.watchedEpisodeCount ?? total;
    }
    const released = item.card.viewerState?.releasedEpisodeCount ?? total;
    return released === null ? null : Math.max(0, released - (item.card.viewerState?.watchedEpisodeCount ?? 0));
  }

  protected saveSeriesWatchedCard(submission: SeriesBulkWatchSubmission): void {
    const item = this.watchDialogCard();
    const tmdbId = item ? this.tmdbId(item) : null;
    if (!item || item.card.type !== 'SERIES' || !tmdbId || this.watchDialogSaving()) return;
    const isRewatch = this.watchDialogRewatch();
    this.watchDialogSaving.set(true);
    const body = { content: { type: 'SERIES' as const, tmdbId }, watchedDate: submission.watchedDate };
    this.bulkWatchRetryKey = retryKeyFor(body, this.bulkWatchRetryKey);
    this.cardActionRequests.add(this.contentApi.createBulkSeriesDiaryEntry(body, this.bulkWatchRetryKey.key).subscribe({
      next: () => {
        const returnFocusTarget = this.posterMenuOpener();
        this.watchDialogSaving.set(false);
        this.toasts.success(isRewatch ? this.trendingCopy.watchAgainSuccess : this.trendingCopy.markWatchedSuccess);
        this.closeWatchedDialog();
        this.synchronizeAfterWrite('confirmed');
        if (item.card.contentId) {
          this.postWatchRatingTarget.set({
            type: 'SERIES',
            contentId: item.card.contentId,
            title: this.title(item),
            subtitle: this.homeCopy.series,
            returnFocusTarget,
          });
        }
      },
      error: (error: unknown) => {
        this.watchDialogSaving.set(false);
        if (this.handleSessionError(error)) return;
        if (this.writeOutcomeIsUncertain(error)) {
          this.closeWatchedDialog();
          this.synchronizeAfterWrite('uncertain');
        } else {
          this.toasts.error(this.trendingCopy.actionError);
        }
      },
    }));
  }

  protected handlePostWatchRatingSaved(_event: PostWatchRatingSaved): void {
    this.postWatchRatingTarget.set(null);
    this.load(true);
  }

  protected openAddToList(item: WatchlistCard, event?: MouseEvent): void {
    const userId = this.session.user()?.id;
    const tmdbId = this.tmdbId(item);
    if (!userId) {
      void this.router.navigateByUrl('/login');
      return;
    }
    if (this.busyId() || this.busyListId() || (!item.card.contentId && !tmdbId)) return;

    const action = event?.currentTarget as HTMLElement | null;
    const poster = action?.closest<HTMLElement>('.tr-poster');
    if (action && poster) {
      const actionBounds = action.getBoundingClientRect();
      const posterBounds = poster.getBoundingClientRect();
      this.listPickerPosition.set({
        top: actionBounds.bottom - posterBounds.top + 8,
        right: Math.max(0, posterBounds.right - actionBounds.right),
      });
    } else {
      this.listPickerPosition.set(null);
    }
    const menuTrigger = action?.closest('.content-menu-anchor')
      ?.querySelector<HTMLElement>('.content-menu-trigger') ?? null;
    if (event) this.listDialogOpener.set(menuTrigger);
    this.listDialogCard.set(item);
    this.listContentId.set('');
    this.userLists.set([]);
    this.userListsPage.set(null);
    this.userListsStatus.set('loading');
    this.userListsLoadingMore.set(false);
    this.userListsError.set('');
    this.listRequests.unsubscribe();
    this.listRequests = new Subscription();
    if (item.card.contentId) {
      this.listContentId.set(item.card.contentId);
      this.loadUserLists(1);
      return;
    }
    if (!tmdbId) return;
    const referenceRequest = item.card.type === 'MOVIE'
      ? this.contentApi.createMovieReference(tmdbId)
      : this.contentApi.createSeriesReference(tmdbId);
    this.listRequests.add(referenceRequest.subscribe({
      next: (reference) => {
        this.listContentId.set(reference.id);
        this.loadUserLists(1);
      },
      error: (error: unknown) => {
        if (this.handleSessionError(error)) return;
        this.userListsStatus.set('error');
        this.userListsError.set(this.trendingCopy.listLoadError);
      },
    }));
  }

  protected canAddToList(list: UserListPickerOption): boolean {
    return list.itemScope === null || list.itemScope === 'MOVIE_OR_SERIES';
  }

  protected canToggleList(list: UserListPickerOption): boolean {
    return list.containsContent === true || this.canAddToList(list);
  }

  protected addCardToList(list: UserListPickerOption): void {
    const item = this.listDialogCard();
    const removing = list.containsContent === true;
    const tmdbId = item ? this.tmdbId(item) : null;
    if (!item || !tmdbId || (!removing && !this.canAddToList(list)) || this.busyListId()) return;
    this.busyListId.set(list.id);
    const request: Observable<unknown> = removing
      ? resolvePickerItemId(list, () => this.findCardInList(list.id, item)).pipe(
          switchMap((itemId) => itemId
            ? this.contentApi.removeListItem(list.id, itemId)
            : throwError(() => new Error('O conteúdo indicado não foi encontrado na lista.'))),
        )
      : item.card.type === 'MOVIE'
        ? this.contentApi.addMovieToList(list.id, tmdbId)
        : this.contentApi.addSeriesToList(list.id, tmdbId);
    this.listRequests.add(request.subscribe({
      next: (created) => {
        this.busyListId.set(null);
        const itemId = extractCreatedListItemId(created);
        const update = (candidate: UserListPickerOption) => candidate.id === list.id
          ? applyPickerMembershipChange(candidate, !removing, itemId)
          : candidate;
        this.userLists.update(lists => lists.map(update));
        this.userListsPage.update(page => page ? { ...page, content: page.content.map(update) } : page);
        this.closeListDialog();
        this.toasts.success(removing ? this.trendingCopy.listRemoved : this.trendingCopy.listAdded);
      },
      error: (error: unknown) => {
        this.busyListId.set(null);
        if (this.handleSessionError(error)) return;
        this.toasts.error(this.trendingCopy.actionError);
      },
    }));
  }

  protected loadMoreUserLists(): void {
    const page = this.userListsPage();
    if (!page?.hasNext || this.userListsLoadingMore()) return;
    this.loadUserLists(page.page + 1);
  }

  protected retryUserLists(): void {
    const item = this.listDialogCard();
    if (!item) return;
    if (this.listContentId()) this.loadUserLists(1);
    else this.openAddToList(item);
  }

  protected closeListDialog(): void {
    if (this.busyListId()) return;
    this.listDialogCard.set(null);
    this.listPickerPosition.set(null);
    this.listDialogOpener.set(null);
    this.listRequests.unsubscribe();
    this.listRequests = new Subscription();
  }

  protected goToListCreate(): void {
    void this.router.navigateByUrl('/lists/create');
  }

  @HostListener('document:click', ['$event'])
  protected dismissListPicker(event: MouseEvent): void {
    if (!this.listDialogCard()) return;
    const target = event.target;
    if (target instanceof Element && target.closest('.watchlist-list-picker, .content-menu-anchor')) return;
    this.closeListDialog();
  }

  protected sortLabel(): string {
    const labels: Record<WatchlistSort, string> = {
      DATE_ADDED: this.copy.sortDateAdded,
      RELEASE_DATE: this.copy.sortReleaseDate,
      RUNTIME: this.copy.sortRuntime,
      RATING: this.copy.sortRating,
      TITLE: this.copy.sortTitle,
    };
    return labels[this.sort()];
  }

  protected statusLabel(): string {
    const labels: Record<WatchlistStatus, string> = {
      ALL: this.copy.all,
      NEW: this.copy.new,
      IN_PROGRESS: this.copy.inProgress,
      UPCOMING: this.copy.upcoming,
    };
    return labels[this.filterStatus()];
  }

  protected upcomingModeLabel(): string {
    if (this.upcomingMode() === 'FADE') return this.copy.fadeUpcoming;
    if (this.upcomingMode() === 'HIDE') return this.copy.hideUpcoming;
    return this.copy.all;
  }

  protected setUpcomingMode(mode: WatchlistUpcomingMode): void {
    this.updateFilters({ upcoming: mode });
  }

  protected isUpcoming(item: WatchlistCard): boolean {
    return item.status === 'UPCOMING';
  }

  protected cardMeta(item: WatchlistCard): string {
    if (this.isUpcoming(item) && item.releaseDate) {
      return `${this.trendingCopy.releaseDatePrefix} ${this.releaseDateLong(item.releaseDate)}`;
    }
    return [item.card.releaseYear, ...(item.card.genres ?? []).slice(0, 2)].filter(Boolean).join(' · ');
  }

  protected releaseDateShort(value: string): string {
    const [year, month, day] = value.slice(0, 10).split('-').map(Number);
    return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short' }).format(new Date(year, month - 1, day));
  }

  private releaseDateLong(value: string): string {
    const [year, month, day] = value.slice(0, 10).split('-').map(Number);
    return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' })
      .format(new Date(year, month - 1, day));
  }

  protected runtimeLabel(item: WatchlistCard): string {
    if (item.card.type === 'SERIES') {
      const episodes = item.card.numberOfEpisodes;
      return episodes ? `${episodes} ${this.copy.episodesShort}` : '';
    }
    const minutes = item.card.runtimeMinutes;
    if (minutes === null || minutes === undefined || minutes <= 0) return '';
    const hours = Math.floor(minutes / 60);
    const remainder = minutes % 60;
    return hours ? `${hours}h${remainder ? ` ${remainder}min` : ''}` : `${remainder}min`;
  }

  private tmdbId(item: WatchlistCard): string | null {
    return item.card.tmdbId || item.card.seriesTmdbId || null;
  }

  private loadUserLists(pageNumber: number): void {
    const userId = this.session.user()?.id;
    const contentId = this.listContentId();
    if (!userId || !contentId) {
      this.userListsStatus.set('error');
      this.userListsError.set(this.trendingCopy.listLoadError);
      return;
    }

    if (pageNumber === 1) {
      this.userListsStatus.set('loading');
      this.userListsError.set('');
      this.userLists.set([]);
    } else {
      this.userListsLoadingMore.set(true);
    }

    this.listRequests.add(this.contentApi.getListPickerOptions(contentId, pageNumber).subscribe({
      next: (response) => {
        this.userListsPage.set(response);
        this.userLists.update((lists) => pageNumber === 1 ? response.content : [...lists, ...response.content]);
        this.userListsStatus.set('ready');
        this.userListsLoadingMore.set(false);
      },
      error: (error: unknown) => {
        this.userListsLoadingMore.set(false);
        if (this.handleSessionError(error)) return;
        this.userListsStatus.set(pageNumber === 1 ? 'error' : 'ready');
        this.userListsError.set(this.trendingCopy.listLoadError);
      },
    }));
  }

  private findCardInList(listId: string, item: WatchlistCard, pageNumber = 1): Observable<string | null> {
    const tmdbId = this.tmdbId(item);
    if (!tmdbId) return of(null);
    return this.contentApi.getListItems(listId, pageNumber, item.card.type).pipe(
      switchMap((page) => {
        const match = page.items.find((listItem: UserListDetailItem) =>
          listItem.content?.type === item.card.type && listItem.content.tmdbId === tmdbId,
        );
        if (match) return of(match.id);
        return page.itemsHasNext ? this.findCardInList(listId, item, pageNumber + 1) : of(null);
      }),
    );
  }

  private handleSessionError(error: unknown): boolean {
    if (error instanceof HttpErrorResponse && error.status === 401) {
      this.session.clear();
      void this.router.navigateByUrl('/login');
      return true;
    }
    return false;
  }

  private imageUrl(path: string | null | undefined): string | null {
    return tmdbImageUrl(path, 'w500');
  }

  protected dateLabel(value: string | null): string {
    return formatPtBrShortDate(value, this.copy.dateUnknown);
  }

  protected runtimeTotal(minutes: number): string {
    const day = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    const remainder = minutes % 60;
    if (day) return `${day}d ${hours}h`;
    return hours ? `${hours}h ${remainder}min` : `${remainder} min`;
  }

  protected pageLabel(): string {
    return this.copy.pageLabel
      .replace('{page}', String(this.view()?.page ?? this.page()))
      .replace('{total}', String(this.totalPages()));
  }
}
