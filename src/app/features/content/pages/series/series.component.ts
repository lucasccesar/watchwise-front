import { HttpErrorResponse } from '@angular/common/http';
import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import {
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  OnInit,
  Renderer2,
  ViewChild,
  computed,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DomSanitizer, Title } from '@angular/platform-browser';
import { combineLatest, forkJoin, Observable, Subscription, of, switchMap, throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { AuthSessionService } from '../../../../core/session/session.service';
import { DiaryApiService, IndividualSeriesProgress } from '../../../diary/data-access/diary-api.service';
import { ContentImageAction, ContentImageActionSelection, ContentImageActionsComponent, ContentListTarget } from '../../../../shared/components/content-image-actions/content-image-actions.component';
import {
  ContentApiService,
  ContentComment,
  ContentPageStats,
  ContentPageResult,
  ContentReview,
  MovieVideo,
  ReviewSort,
  SeriesDiaryBulkRequest,
  SeriesEpisodeSummary,
  SeriesPage,
  SeriesSeasonSummary,
  UserListPickerOption,
} from '../../data-access/content-api.service';
import { movieMessages } from '../../i18n/movie.messages';
import { getVideoPlatformLabel } from '../../utils/content-video.utils';
import { sortCrewByRole } from '../../utils/crew-order';
import { formatSeriesNumber, getReportedSeriesWatchProgress, getSeriesWatchProgress } from './series-page.utils';
import { canAddContentToWatchlist } from '../../../../shared/utils/content-watch-status';
import { PageSkeletonComponent } from '../../../../shared/components/page-skeleton/page-skeleton.component';
import { PostWatchRatingPromptComponent } from '../../../../shared/components/post-watch-rating-prompt/post-watch-rating-prompt.component';
import { ContentListSkeletonComponent } from '../../../../shared/components/content-list-skeleton/content-list-skeleton.component';
import { ResponsiveBannerComponent } from '../../../../shared/components/responsive-banner/responsive-banner.component';
import { CommentItemComponent } from '../../../../shared/components/comment-item/comment-item.component';
import { buildCommentTree } from '../../../../shared/components/comment-item/comment-tree';
import { ConfirmationDialogService } from '../../../../shared/components/confirmation-dialog/confirmation-dialog.service';
import { ToastNotificationsService, ToastNotificationType } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ModalFocusDirective } from '../../../../shared/directives/modal-focus.directive';
import { ModalScrollLockDirective } from '../../../../shared/directives/modal-scroll-lock.directive';
import { CheckIconComponent } from '../../../../shared/components/check-icon/check-icon.component';
import { messageCatalog } from '../../../../shared/i18n/messages';
import { ShareReviewDialogComponent, ShareReviewDialogModel } from '../../../../shared/components/share-review-dialog/share-review-dialog.component';
import { ContentPosterPickerComponent } from '../../../../shared/components/content-poster-picker/content-poster-picker.component';
import { WatchLogDialogComponent, WatchLogSubmission } from '../../../../shared/components/watch-log-dialog/watch-log-dialog.component';
import { episodeContentNavigationState, episodeContentRoute } from '../../../../shared/utils/episode-content-route';
import { tmdbImageUrl, type TmdbImageSize } from '../../../../shared/utils/tmdb-image-url';
import { resolveRating } from '../../../../shared/utils/community-rating';

type PageStatus = 'loading' | 'ready' | 'error';
type DialogState = 'bulk' | 'completed' | 'confirm-mark-dropped' | 'confirm-remove-history' | 'lists' | 'rating' | 'videos' | null;
type WatchDateMode = 'today' | 'specific' | 'release';
type RatingTarget =
  | { type: 'SERIES' }
  | { type: 'EPISODE'; episode: SeriesEpisodeSummary }
  | { type: 'SEASON'; season: SeriesSeasonSummary };
type EpisodeWatchTarget = { episode: SeriesEpisodeSummary; isRewatch: boolean };

@Component({
  selector: 'app-series-content',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink, ContentImageActionsComponent, PageSkeletonComponent, ContentListSkeletonComponent, PostWatchRatingPromptComponent, ResponsiveBannerComponent, CommentItemComponent, ModalFocusDirective, ModalScrollLockDirective, CheckIconComponent, ShareReviewDialogComponent, ContentPosterPickerComponent, WatchLogDialogComponent],
  templateUrl: './series.component.html',
})
export class SeriesComponent implements OnInit, OnDestroy {
  protected readonly copy = movieMessages['pt-BR'];
  protected readonly dialogCopy = messageCatalog['pt-BR'].home;
  protected readonly page = signal<SeriesPage | null>(null);
  protected readonly crew = computed(() => sortCrewByRole(this.page()?.details.crew ?? [], 'SERIES'));
  protected readonly progressRecord = signal<IndividualSeriesProgress | null>(null);
  protected readonly seriesPageRefreshPending = signal(false);
  protected readonly watchProgress = computed(() => this.calculateWatchProgress(this.page()));
  protected readonly pageStatus = signal<PageStatus>('loading');
  protected readonly pageError = signal('');
  protected readonly contentId = signal('');
  protected readonly tmdbId = signal('');
  protected readonly reviews = signal<ContentReview[]>([]);
  protected readonly comments = signal<ContentComment[]>([]);
  protected readonly reviewPage = signal<ContentPageResult<ContentReview> | null>(null);
  protected readonly commentPage = signal<ContentPageResult<ContentComment> | null>(null);
  protected readonly commentThreads = computed(() => buildCommentTree(this.comments()));
  protected readonly reviewStatus = signal<PageStatus>('loading');
  protected readonly commentStatus = signal<PageStatus>('loading');
  protected readonly reviewError = signal('');
  protected readonly commentError = signal('');
  protected readonly reviewSort = signal<ReviewSort>('POPULAR');
  protected readonly reviewCount = computed(() => this.page()?.visibleReviewsCount ?? 0);
  protected readonly remainingEpisodes = computed(() => this.calculateRemainingEpisodes());
  protected readonly dialog = signal<DialogState>(null);
  protected readonly selectedVideoKey = signal<string | null>(null);
  protected readonly videoPlaying = signal(false);
  protected readonly selectedVideo = computed(() => {
    const videos = this.page()?.details.videos ?? [];
    return videos.find((video) => video.key === this.selectedVideoKey()) ?? videos[0] ?? null;
  });
  protected readonly shareReviewOpen = signal(false);
  protected readonly shareModel = computed<ShareReviewDialogModel | null>(() => {
    const page = this.page();
    if (!page) return null;
    const user = this.session.user();
    return {
      title: page.details.title || this.copy.untitled,
      subtitle: page.details.releaseDate?.slice(0, 4) ?? null,
      rating: page.viewerState.myRating,
      review: page.viewerState.myReview,
      backgroundUrl: this.backdropUrl(),
      posterUrl: this.posterUrl(),
      username: user?.username ?? null,
      avatarUrl: user?.profilePicture ?? null,
      selectionType: 'SERIES',
      tmdbId: page.details.tmdbId || this.tmdbId() || null,
    };
  });
  protected readonly videoEmbedUrl = computed(() => {
    const video = this.selectedVideo();
    if (!video || !this.isYoutubeVideo(video)) return null;
    return this.sanitizer.bypassSecurityTrustResourceUrl(`https://www.youtube-nocookie.com/embed/${video.key}?autoplay=1`);
  });
  protected readonly actionPending = signal(false);
  protected readonly commentPending = signal(false);
  protected readonly commentDraft = signal('');
  protected readonly commentHasSpoiler = signal(false);
  protected readonly replyTo = signal<ContentComment | null>(null);
  protected readonly activeSeriesImageMenu = signal<string | null>(null);
  protected readonly detailsExpanded = signal(false);
  protected readonly castTab = signal<'cast' | 'crew'>('cast');
  protected readonly peoplePane = signal<'watched' | 'watching'>('watched');
  protected readonly providersExpanded = signal(false);
  protected readonly listsExpanded = signal(false);
  protected readonly userLists = signal<UserListPickerOption[]>([]);
  protected readonly userListsPage = signal<ContentPageResult<UserListPickerOption> | null>(null);
  protected readonly userListsStatus = signal<PageStatus>('loading');
  protected readonly userListsError = signal('');
  protected readonly watchDateMode = signal<WatchDateMode>('today');
  protected readonly watchDate = signal(this.localDate(new Date()));
  protected readonly ratingTarget = signal<RatingTarget | null>(null);
  protected readonly ratingReviewId = signal<string | null>(null);
  protected readonly episodeWatchTarget = signal<EpisodeWatchTarget | null>(null);
  protected readonly ratingScore = signal(0);
  protected readonly ratingReview = signal('');
  protected readonly ratingReviewLoading = signal(false);
  protected readonly ratingOptions = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  protected readonly episodes = computed(() => {
    const current = this.page();
    if (!current) return [];
    const summaries = current.details.recentEpisodes ?? [];
    const cards = current.sections.recentEpisodes ?? [];
    return (summaries.length ? summaries : cards.map((card) => ({
      seasonNumber: card.seasonNumber,
      episodeNumber: card.episodeNumber,
      name: card.title,
      airDate: card.releaseDate,
      runtime: card.runtimeMinutes,
      stillPath: card.posterPath,
    }))).slice(0, 4);
  });
  protected readonly seasons = computed(() => {
    const current = this.page();
    if (!current) return [];
    const summaries = current.details.seasons ?? [];
    const cards = current.sections.seasons ?? [];
    const items = summaries.length ? summaries : cards.map((card) => ({
      seasonNumber: card.seasonNumber,
      name: card.title,
      posterPath: card.posterPath,
      airDate: card.releaseDate,
      episodeCount: null,
      airedEpisodeCount: null,
    }));
    return items.filter((season) => season.seasonNumber !== 0);
  });

  private readonly document = inject(DOCUMENT);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly renderer = inject(Renderer2);
  private readonly title = inject(Title);
  private readonly subscriptions = new Subscription();
  private requests = new Subscription();
  protected modalOpener: HTMLElement | null = null;
  private stylesheet: HTMLLinkElement | null = null;
  private openShareReviewAfterLoad = false;
  private profileContentActionAfterLoad: 'rate' | 'rewatch' | null = null;
  private profileActionReturnUrl: string | null = null;
  private readonly toasts = inject(ToastNotificationsService);
  private readonly confirmation = inject(ConfirmationDialogService);

  @ViewChild('seriesDialog')
  private seriesDialog?: ElementRef<HTMLElement>;

  constructor(
    private readonly route: ActivatedRoute,
    private readonly router: Router,
    private readonly api: ContentApiService,
    private readonly diaryApi: DiaryApiService,
    protected readonly session: AuthSessionService,
  ) {}

  ngOnInit(): void {
    const navigationState = this.router.getCurrentNavigation()?.extras.state;
    const profileAction = navigationState?.['profileContentAction'];
    this.profileContentActionAfterLoad = profileAction === 'rate' || profileAction === 'rewatch' ? profileAction : null;
    this.profileActionReturnUrl = typeof navigationState?.['profileActionReturnUrl'] === 'string'
      ? navigationState['profileActionReturnUrl']
      : typeof navigationState?.['shareReturnUrl'] === 'string'
        ? navigationState['shareReturnUrl']
        : null;
    const openShareReview = navigationState?.['openShareReview'] === true;
    this.openShareReviewAfterLoad = openShareReview;
    this.loadStylesheet();
    this.subscriptions.add(combineLatest([this.route.paramMap, this.route.queryParamMap]).subscribe(([params, query]) => {
      this.loadSeries(params.get('tmdbId')?.trim() ?? '', query.get('contentId') ?? '');
    }));
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
    this.requests.unsubscribe();
    if (this.stylesheet) this.renderer.removeChild(this.document.head, this.stylesheet);
  }

  protected loadSeries(tmdbId: string, knownContentId = '', preserveExisting = false): void {
    this.requests.unsubscribe();
    this.requests = new Subscription();
    const keepCurrentPage = preserveExisting && this.page() !== null;
    if (!keepCurrentPage) {
      this.page.set(null);
      this.progressRecord.set(null);
      this.pageStatus.set('loading');
      this.contentId.set('');
      this.reviews.set([]);
      this.comments.set([]);
      this.reviewPage.set(null);
      this.commentPage.set(null);
      this.reviewStatus.set('loading');
      this.commentStatus.set('loading');
      this.listsExpanded.set(false);
      this.userLists.set([]);
      this.userListsPage.set(null);
    }
    this.pageError.set('');
    this.tmdbId.set(tmdbId);

    if (!tmdbId) {
      this.pageError.set('Esta série não foi encontrada.');
      this.pageStatus.set('error');
      return;
    }

    const reference$ = knownContentId ? of({ id: knownContentId }) : this.api.createSeriesReference(tmdbId);
    this.requests.add(reference$.subscribe({
      next: (reference) => {
        this.contentId.set(reference.id);
        this.requests.add(this.getSeriesProgressRecord(tmdbId).subscribe((progress) => {
          this.progressRecord.set(progress);
        }));
        this.requests.add(this.api.getSeriesPage(reference.id).subscribe({
          next: (page) => {
        if (page.details.type !== 'SERIES') {
          if (keepCurrentPage) {
            this.showToast('Esta série não foi encontrada.', 'warning');
            return;
          }
          this.pageError.set('Esta série não foi encontrada.');
          this.pageStatus.set('error');
          return;
        }
        this.page.set(page);
        this.tmdbId.set(page.details.tmdbId || tmdbId);
        this.title.setTitle(`${page.details.title?.trim() || 'Série'} | Watchwise`);
        this.pageStatus.set('ready');
        this.loadReviews(1);
        this.loadComments(1);
        if (this.openShareReviewAfterLoad) {
          this.openShareReviewAfterLoad = false;
          if (page.viewerState.watchStatus === 'WATCHED' || page.viewerState.lastWatchedDate) {
            this.openShareReview();
          } else {
            this.toasts.info(this.copy.shareReviewNeedsWatch);
            this.closeShareReview();
          }
        } else if (this.profileContentActionAfterLoad) {
          const action = this.profileContentActionAfterLoad;
          this.profileContentActionAfterLoad = null;
          if (action === 'rewatch') this.openSeriesWatch();
          else this.openRating({ type: 'SERIES' });
        }
          },
          error: (error: unknown) => {
        if (this.handleSessionError(error)) return;
        if (keepCurrentPage) {
          this.showToast(this.errorMessage(error), 'warning');
          return;
        }
        this.pageError.set(this.errorMessage(error));
        this.pageStatus.set('error');
          },
        }));
      },
      error: (error: unknown) => {
        if (this.handleSessionError(error)) return;
        if (keepCurrentPage) {
          this.showToast(this.errorMessage(error), 'warning');
          return;
        }
        this.pageError.set(this.errorMessage(error));
        this.pageStatus.set('error');
      },
    }));
  }

  protected reload(): void {
    this.loadSeries(this.tmdbId(), this.contentId(), true);
  }

  private refreshSeriesAfterDiaryChange(): void {
    const contentId = this.contentId();
    const tmdbId = this.tmdbId();
    if (!contentId || !tmdbId) {
      this.seriesPageRefreshPending.set(false);
      return;
    }

    this.seriesPageRefreshPending.set(true);
    this.requests.add(forkJoin({
      page: this.api.getSeriesPage(contentId),
      progress: this.getSeriesProgressRecord(tmdbId),
    }).subscribe({
      next: ({ page, progress }) => {
        this.seriesPageRefreshPending.set(false);
        if (page.details.type !== 'SERIES') return;
        this.page.set(page);
        this.progressRecord.set(progress);
        this.tmdbId.set(page.details.tmdbId || tmdbId);
        this.loadReviews(1);
        this.loadComments(1);
      },
      error: (error: unknown) => {
        this.seriesPageRefreshPending.set(false);
        if (this.handleSessionError(error)) return;
        this.showToast('As alterações foram salvas, mas não foi possível atualizar os dados da série.', 'warning');
      },
    }));
  }

  protected loadReviews(pageNumber: number): void {
    const contentId = this.contentId();
    if (!contentId) return;
    this.reviewStatus.set('loading');
    this.reviewError.set('');
    this.requests.add(this.api.getReviews(contentId, pageNumber, this.reviewSort()).subscribe({
      next: (response) => {
        this.reviewPage.set(response);
        this.reviews.update((current) => pageNumber === 1 ? response.content : [...current, ...response.content]);
        this.reviewStatus.set('ready');
      },
      error: (error: unknown) => {
        if (this.handleSessionError(error)) return;
        this.reviewError.set(this.errorMessage(error));
        this.reviewStatus.set('error');
      },
    }));
  }

  protected loadComments(pageNumber: number): void {
    const contentId = this.contentId();
    if (!contentId) return;
    this.commentStatus.set('loading');
    this.commentError.set('');
    this.requests.add(this.api.getComments(contentId, pageNumber).subscribe({
      next: (response) => {
        this.commentPage.set(response);
        this.comments.update((current) => pageNumber === 1 ? response.content : [...current, ...response.content]);
        this.commentStatus.set('ready');
      },
      error: (error: unknown) => {
        if (!this.handleSessionError(error)) this.commentError.set(this.errorMessage(error));
        this.commentStatus.set('error');
      },
    }));
  }

  protected changeReviewSort(sort: ReviewSort): void {
    if (sort === this.reviewSort()) return;
    this.reviewSort.set(sort);
    this.reviews.set([]);
    this.loadReviews(1);
  }

  protected imageUrl(path: string | null | undefined, size: TmdbImageSize = 'w500'): string | null {
    return tmdbImageUrl(path, size);
  }

  protected posterUrl(): string | null {
    const details = this.page()?.details;
    return this.imageUrl(details?.customPosterUrl || this.page()?.metadata.presentationPosterPath || details?.posterPath, 'w500');
  }

  protected applyCustomPoster(customPosterUrl: string): void {
    this.page.update((current) => current
      ? { ...current, details: { ...current.details, customPosterUrl } }
      : current);
  }

  protected backdropUrl(): string | null {
    return this.imageUrl(this.page()?.details.backdropPath, 'w1280');
  }

  protected formatNumber(value: number | null | undefined, maximumFractionDigits = 1): string {
    return formatSeriesNumber(value, maximumFractionDigits);
  }

  protected formatRating(value: number | null | undefined): string {
    return this.formatNumber(value, 1);
  }

  protected averageRating(stats: ContentPageStats): number | null {
    return resolveRating(stats.averageScore, stats.tmdbVoteAverage).value;
  }

  protected averageRatingCaption(stats: ContentPageStats): string {
    const rating = resolveRating(stats.averageScore, stats.tmdbVoteAverage);
    return rating.source === 'tmdb'
      ? this.copy.tmdbRating
      : this.copy.ratingsCount.replace('{count}', this.formatNumber(stats.ratingsCount, 0));
  }

  protected contentRatingLabel(stats: ContentPageStats | undefined): string {
    if (!stats) return '';
    const rating = resolveRating(stats.averageScore, stats.tmdbVoteAverage);
    if (rating.value === null) return '';
    const source = rating.source === 'tmdb' ? this.copy.tmdbRating : this.copy.averageRating;
    return `${source}: ${this.formatRating(rating.value)} de 10`;
  }

  protected formatDate(value: string | null | undefined): string {
    if (!value) return '';
    const [year, month, day] = value.slice(0, 10).split('-').map(Number);
    if (!year || !month || !day) return '';
    return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(year, month - 1, day));
  }

  protected formatRuntime(minutes: number | null | undefined): string {
    if (!minutes || minutes < 0) return '';
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (hours && rest) return `${hours}h ${rest}min`;
    return hours ? `${hours}h` : `${rest} min`;
  }

  protected ratingCount(score: number): number {
    return this.page()?.stats.ratingsDistribution.find((entry) => entry.score === score)?.count ?? 0;
  }

  protected ratingBarHeight(score: number): number {
    const distribution = this.page()?.stats.ratingsDistribution ?? [];
    const maximum = Math.max(1, ...distribution.map((entry) => entry.count));
    return Math.max(2, Math.round((this.ratingCount(score) / maximum) * 56));
  }

  protected personInitials(name: string | null | undefined): string {
    return (name ?? '').trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? '').join('').toUpperCase();
  }

  protected providerInitials(name: string): string {
    const first = name.trim().split(/\s+/)[0] ?? '';
    return first.endsWith('+') ? `${first.charAt(0)}+` : first.charAt(0).toUpperCase();
  }

  protected openSeriesWatch(event?: Event): void {
    this.captureDialogOpener(event);
    this.ratingTarget.set(null);
    this.watchDateMode.set('today');
    this.watchDate.set(this.localDate(new Date()));
    this.dialog.set('bulk');
    queueMicrotask(() => this.seriesDialog?.nativeElement.focus());
  }

  protected openWatchedOptions(event: Event): void {
    const row = (event.currentTarget as HTMLElement | null)?.closest('.movie-action-primary-row');
    const menu = row?.querySelector<HTMLDetailsElement>('.movie-mobile-more-actions');
    if (menu) menu.open = !menu.open;
  }

  protected openVideos(event?: Event): void {
    this.captureDialogOpener(event);
    this.selectedVideoKey.set(this.page()?.details.videos[0]?.key ?? null);
    this.videoPlaying.set(false);
    this.dialog.set('videos');
    queueMicrotask(() => this.seriesDialog?.nativeElement.focus());
  }

  protected selectVideo(video: MovieVideo): void {
    this.videoPlaying.set(false);
    this.selectedVideoKey.set(video.key);
  }

  protected playVideo(): void {
    if (this.videoEmbedUrl()) this.videoPlaying.set(true);
  }

  protected videoThumbnail(video: MovieVideo): string | null {
    return this.isYoutubeVideo(video) ? `https://i.ytimg.com/vi/${video.key}/hqdefault.jpg` : null;
  }

  protected videoPlatform(video: MovieVideo): string {
    return getVideoPlatformLabel(video);
  }

  private isYoutubeVideo(video: MovieVideo): boolean {
    if (!/^[a-zA-Z0-9_-]{11}$/.test(video.key)) return false;
    try {
      const hostname = new URL(video.url).hostname.toLowerCase();
      return hostname === 'youtube.com' || hostname === 'www.youtube.com' || hostname === 'youtu.be';
    } catch {
      return false;
    }
  }

  protected openSeasonWatch(season: SeriesSeasonSummary, event?: Event): void {
    this.captureDialogOpener(event);
    this.ratingTarget.set({ type: 'SEASON', season });
    this.watchDateMode.set('today');
    this.watchDate.set(this.localDate(new Date()));
    this.dialog.set('bulk');
    queueMicrotask(() => this.seriesDialog?.nativeElement.focus());
  }

  protected episodeMenuKey(episode: SeriesEpisodeSummary): string {
    return `episode-${episode.seasonNumber ?? 0}-${episode.episodeNumber ?? 0}`;
  }

  protected episodeRoute(episode: SeriesEpisodeSummary): string[] | null {
    return episodeContentRoute({
      seriesTmdbId: this.tmdbId(),
      seasonNumber: episode.seasonNumber,
      episodeNumber: episode.episodeNumber,
    });
  }

  protected episodeNavigationState(episode: SeriesEpisodeSummary): { contentId: string } | undefined {
    return episodeContentNavigationState(this.findEpisodeCard(episode)?.contentId);
  }

  protected openEpisodeShareReview(episode: SeriesEpisodeSummary): void {
    const route = this.episodeRoute(episode);
    if (!route) return;
    this.activeSeriesImageMenu.set(null);
    void this.router.navigate(route, {
      state: {
        openShareReview: true,
        shareReturnUrl: this.router.url,
        ...episodeContentNavigationState(this.findEpisodeCard(episode)?.contentId),
      },
    });
  }

  protected openSeasonShareReview(season: SeriesSeasonSummary): void {
    if (season.seasonNumber === null) return;
    this.activeSeriesImageMenu.set(null);
    void this.router.navigate(['/content/series', this.tmdbId(), 'season', String(season.seasonNumber)], {
      state: { openShareReview: true, shareReturnUrl: this.router.url },
    });
  }

  protected seasonMenuKey(season: SeriesSeasonSummary): string {
    return `season-${season.seasonNumber ?? 0}`;
  }

  protected imageActionsFor(isWatched: boolean, type: 'episode' | 'season', hasRating = false, canRemoveHistory = false): readonly ContentImageAction[] {
    if (!isWatched) {
      return [{ id: 'watch', label: this.copy.markWatched, icon: 'check' }];
    }

    const actions: ContentImageAction[] = [
      { id: 'rate', label: hasRating ? this.copy.editRating : this.copy.rate, icon: 'star' },
      { id: 'rewatch', label: this.copy.rewatch, icon: 'rewatch' },
      { id: 'share-review', label: this.copy.shareReview, icon: 'share' },
    ];
    if (type === 'episode' && canRemoveHistory) {
      actions.push({ id: 'remove-history', label: this.copy.removeEpisodeHistory, icon: 'trash' });
    }
    return actions;
  }

  protected episodeListTarget(episode: SeriesEpisodeSummary): ContentListTarget | null {
    if (episode.seasonNumber == null || episode.episodeNumber == null) return null;
    return { type: 'EPISODE', seriesTmdbId: this.tmdbId(), seasonNumber: episode.seasonNumber, episodeNumber: episode.episodeNumber };
  }

  protected seasonListTarget(season: SeriesSeasonSummary): ContentListTarget | null {
    return season.seasonNumber == null ? null : { type: 'SEASON', seriesTmdbId: this.tmdbId(), seasonNumber: season.seasonNumber };
  }

  protected toggleSeriesImageMenu(key: string, event: MouseEvent): void {
    event.stopPropagation();
    this.activeSeriesImageMenu.update((active) => active === key ? null : key);
  }

  protected episodeImageAction(episode: SeriesEpisodeSummary, selection: ContentImageActionSelection): void {
    this.activeSeriesImageMenu.set(null);
    if (selection.action.id === 'watch') this.openEpisodeWatchDialog(episode);
    else if (selection.action.id === 'rewatch') this.openEpisodeWatchDialog(episode, true);
    else if (selection.action.id === 'rate') this.openRating({ type: 'EPISODE', episode }, selection.event);
    else if (selection.action.id === 'share-review') this.openEpisodeShareReview(episode);
    else if (selection.action.id === 'remove-history') this.removeEpisodeHistory(episode);
  }

  protected episodeHasDiaryEntry(episode: SeriesEpisodeSummary): boolean {
    return this.findEpisodeDiaryEntryId(episode) !== null;
  }

  protected async removeEpisodeHistory(episode: SeriesEpisodeSummary): Promise<void> {
    const diaryEntryId = this.findEpisodeDiaryEntryId(episode);
    if (!diaryEntryId || this.actionPending()) return;
    const confirmed = await this.confirmation.requestConfirmation({
      message: this.copy.removeWatchConfirm,
      confirmLabel: this.copy.removeEpisodeHistory,
    });
    if (!confirmed || this.actionPending()) return;
    this.runAction(this.api.deleteDiaryEntry(diaryEntryId), () => {
      this.showToast(this.copy.episodeHistoryRemoved);
      this.refreshSeriesAfterDiaryChange();
    });
  }

  protected episodeWatchSubtitle(episode: SeriesEpisodeSummary): string {
    const season = episode.seasonNumber ?? 1;
    const number = episode.episodeNumber ?? 1;
    const episodeName = episode.name?.trim();
    return `T${season} · E${number}${episodeName ? ` · ${episodeName}` : ''}`;
  }

  protected saveEpisodeWatch(submission: WatchLogSubmission): void {
    const target = this.episodeWatchTarget();
    const tmdbId = this.tmdbId().trim();
    if (!target || !tmdbId || target.episode.seasonNumber === null || target.episode.episodeNumber === null) return;
    this.runAction(this.api.createSeriesDiaryEntry({
      content: {
        type: 'EPISODE',
        seriesTmdbId: tmdbId,
        seasonNumber: target.episode.seasonNumber,
        episodeNumber: target.episode.episodeNumber,
        runtimeMinutes: target.episode.runtime ?? undefined,
      },
      ...submission,
    }), () => {
      this.episodeWatchTarget.set(null);
      this.showToast(target.isRewatch ? 'Episódio registrado novamente.' : 'Episódio marcado como assistido.');
      this.refreshSeriesAfterDiaryChange();
    });
  }

  protected closeEpisodeWatchDialog(): void {
    if (!this.actionPending()) this.episodeWatchTarget.set(null);
  }

  protected seasonImageAction(season: SeriesSeasonSummary, selection: ContentImageActionSelection): void {
    this.activeSeriesImageMenu.set(null);
    if (selection.action.id === 'watch') this.openSeasonWatch(season, selection.event);
    else if (selection.action.id === 'rewatch') this.openSeasonWatch(season, selection.event);
    else if (selection.action.id === 'rate') this.openRating({ type: 'SEASON', season }, selection.event);
    else if (selection.action.id === 'share-review') this.openSeasonShareReview(season);
  }

  protected saveBulkWatch(): void {
    const tmdbId = this.tmdbId().trim();
    if (!tmdbId || this.actionPending()) return;
    const date = this.watchDateMode() === 'release' ? null : this.watchDate();
    let request: SeriesDiaryBulkRequest;
    const target = this.ratingTarget();
    if (target?.type === 'SEASON' && target.season.seasonNumber !== null) {
      request = { content: { type: 'SEASON', seriesTmdbId: tmdbId, seasonNumber: target.season.seasonNumber }, watchedDate: date };
    } else {
      request = { content: { type: 'SERIES', tmdbId }, watchedDate: date };
    }
    const completedWholeSeries = target?.type !== 'SEASON';
    this.runAction(this.api.createBulkSeriesDiaryEntry(request, crypto.randomUUID()), () => {
      if (completedWholeSeries) this.ratingTarget.set(null);
      this.dialog.set('completed');
      this.refreshSeriesAfterDiaryChange();
    });
  }

  protected openRating(target: RatingTarget, event?: Event): void {
    this.captureDialogOpener(event);
    this.ratingReviewLoading.set(false);
    this.ratingReviewId.set(null);
    this.ratingTarget.set(target);
    const series = this.page();
    this.ratingScore.set(target.type === 'SERIES'
      ? series?.viewerState.myRating ?? 0
      : target.type === 'SEASON'
        ? this.seasonMyRating(target.season) ?? 0
        : this.episodeMyRating(target.episode) ?? 0);
    if (target.type === 'SERIES') {
      this.ratingReview.set('');
      const contentId = series?.details.contentId;
      const userId = this.session.user()?.id;
      const passNumber = this.seriesReviewPassNumber();
      if (contentId && userId && passNumber !== null) {
        this.ratingReviewLoading.set(true);
        this.requests.add(this.findSeriesReview(contentId, (review) =>
          review.source === 'CONTENT_REVIEW'
          && review.reviewer.id === userId
          && review.watchNumber === passNumber,
        ).subscribe({
          next: (review) => {
            this.ratingReviewLoading.set(false);
            if (this.ratingTarget()?.type !== 'SERIES' || this.page()?.details.contentId !== contentId) return;
            this.ratingReviewId.set(review?.id ?? null);
            this.ratingReview.set(review?.comment ?? '');
          },
          error: (error: unknown) => {
            this.ratingReviewLoading.set(false);
            if (!this.handleSessionError(error)) this.showToast(this.errorMessage(error), 'error');
          },
        }));
      }
    } else if (target.type === 'EPISODE') {
      this.ratingReview.set(this.findEpisodeCard(target.episode)?.viewerState.myReview ?? '');
    } else {
      this.ratingReview.set('');
      const card = this.findSeasonCard(target.season);
      const userId = this.session.user()?.id;
      const passNumber = this.seasonReviewPassNumber(card);
      if (card?.contentId && userId && passNumber !== null) {
        this.ratingReviewLoading.set(true);
        this.requests.add(this.findSeasonReview(card.contentId, (review) =>
          review.source === 'CONTENT_REVIEW'
          && review.reviewer.id === userId
          && review.watchNumber === passNumber,
        ).subscribe({
          next: (review) => {
            this.ratingReviewLoading.set(false);
            const activeTarget = this.ratingTarget();
            const activeCard = activeTarget?.type === 'SEASON'
              ? this.findSeasonCard(activeTarget.season)
              : null;
            if (review && activeCard?.contentId === card.contentId && this.ratingReview() === '') {
              this.ratingReview.set(review.comment ?? '');
            }
          },
          error: (error: unknown) => {
            this.ratingReviewLoading.set(false);
            if (!this.handleSessionError(error)) this.showToast(this.errorMessage(error), 'error');
          },
        }));
      }
    }
    this.dialog.set('rating');
    queueMicrotask(() => this.seriesDialog?.nativeElement.focus());
  }

  protected completionTitle(): string {
    const target = this.ratingTarget();
    if (target?.type === 'SEASON') return `Você concluiu ${target.season.name || `Temporada ${target.season.seasonNumber ?? ''}`}`;
    return `Você concluiu ${this.page()?.details.title || this.copy.untitled}`;
  }

  protected completionRatingLabel(): string {
    const target = this.ratingTarget();
    return target?.type === 'SEASON'
      ? `Avaliar ${target.season.name || `temporada ${target.season.seasonNumber ?? ''}`}`
      : `Avaliar ${this.page()?.details.title || 'série'}`;
  }

  protected rateCompletedContent(event?: Event): void {
    if (this.seriesPageRefreshPending()) return;
    const target = this.ratingTarget();
    this.openRating(target?.type === 'SEASON' ? target : { type: 'SERIES' }, event);
  }

  protected updateRatingReview(event: Event): void {
    this.ratingReview.set((event.currentTarget as HTMLTextAreaElement).value);
  }

  protected ratingDialogSubtitle(): string {
    const target = this.ratingTarget();
    const seriesTitle = this.page()?.details.title || this.copy.untitled;
    if (target?.type === 'EPISODE') {
      return `${seriesTitle} · T${target.episode.seasonNumber ?? 0} · E${target.episode.episodeNumber ?? 0} · ${target.episode.name || 'Episódio'}`;
    }
    if (target?.type === 'SEASON') return `${seriesTitle} · Temporada ${target.season.seasonNumber ?? ''}`;
    if (target?.type === 'SERIES') {
      const seasons = this.page()?.details.numberOfSeasons ?? 0;
      const episodes = this.page()?.details.numberOfEpisodes ?? 0;
      return `${seriesTitle} · ${formatSeriesNumber(seasons)} temporadas · ${formatSeriesNumber(episodes)} episódios`;
    }
    return seriesTitle;
  }

  protected ratingDialogHeading(): string {
    return this.ratingScore() > 0 ? this.copy.editRating : this.copy.rate;
  }

  protected canSaveRating(): boolean {
    const target = this.ratingTarget();
    const existingRating = target?.type === 'SERIES'
      ? this.page()?.viewerState.myRating
      : target?.type === 'SEASON' ? this.findSeasonCard(target.season)?.viewerState.myRating : null;
    return !!target && !this.ratingReviewLoading()
      && (this.ratingScore() > 0 || this.ratingReview().trim().length > 0
        || ((target.type === 'SERIES' || target.type === 'SEASON') && this.ratingScore() === 0 && existingRating != null));
  }

  protected saveRating(): void {
    const target = this.ratingTarget();
    const score = this.ratingScore();
    const tmdbId = this.tmdbId().trim();
    if (!target || !this.canSaveRating() || !tmdbId) return;
    const currentPage = this.page();
    if (target.type === 'SERIES') {
      const contentId = currentPage?.details.contentId;
      if (!contentId) return;
      const comment = this.ratingReview().trim();
      const passNumber = this.seriesReviewPassNumber();
      if (comment && passNumber === null) {
        this.showToast('Conclua uma passada da série para publicar uma resenha.', 'warning');
        return;
      }
      const reviewId = this.ratingReviewId();
      const currentScore = currentPage.viewerState.myRating;
      const nextScore = score > 0 ? score : null;
      const ratingVersion = currentPage.viewerState.currentRatingVersion ?? null;
      if (nextScore !== null && currentScore !== null && (nextScore !== currentScore || (comment && !reviewId)) && ratingVersion === null) {
        this.showToast('Não foi possível carregar a versão atual desta avaliação. Tente novamente.', 'warning');
        return;
      }
      const requests: Observable<unknown>[] = [];
      if (comment) {
        if (reviewId) {
          if (comment !== (currentPage.viewerState.myReview ?? '').trim()) requests.push(this.api.updateContentReview(reviewId, comment));
          if (nextScore !== currentScore) requests.push(nextScore === null
            ? this.api.deleteMyContentRating(contentId)
            : this.api.setContentRating(contentId, nextScore, ratingVersion));
        } else {
          requests.push(this.api.createContentReview(contentId, {
            comment,
            ...(nextScore !== null ? { score: nextScore } : {}),
            ...(nextScore !== null && ratingVersion !== null ? { expectedRatingVersion: ratingVersion } : {}),
          }, crypto.randomUUID()));
          if (nextScore === null && currentScore !== null) requests.push(this.api.deleteMyContentRating(contentId));
        }
      } else {
        if (reviewId) requests.push(this.api.deleteContentReview(reviewId));
        if (nextScore !== currentScore) requests.push(nextScore === null
          ? this.api.deleteMyContentRating(contentId)
          : this.api.setContentRating(contentId, nextScore, ratingVersion));
      }
      if (!requests.length) return;
      this.runAction(forkJoin(requests), () => {
        this.closeDialog();
        this.showToast('Avaliação salva.');
        this.refreshSeriesAfterDiaryChange();
      });
      return;
    }
    if (target.type === 'SEASON') {
      this.saveSeasonRating(target, score);
      return;
    }
    const card = this.findEpisodeCard(target.episode);
    const comment = this.ratingReview().trim();
    const request = {
      ...(score > 0 ? { score } : {}),
      comment: comment || null,
    };
    const episodeRequest = card?.viewerState.latestDiaryEntryId
      ? this.api.updateDiaryEntry(card.viewerState.latestDiaryEntryId, request)
      : this.api.createSeriesDiaryEntry({
          content: { type: 'EPISODE', seriesTmdbId: tmdbId, seasonNumber: target.episode.seasonNumber ?? 1, episodeNumber: target.episode.episodeNumber ?? 1 },
          ...request,
          watchedDate: this.localDate(new Date()),
        });
    this.runAction(episodeRequest, () => {
      this.closeDialog();
      this.showToast('Avaliação salva.');
      this.refreshSeriesAfterDiaryChange();
    });
  }

  private saveSeasonRating(target: Extract<RatingTarget, { type: 'SEASON' }>, score: number): void {
    const season = this.findSeasonCard(target.season);
    if (!season?.contentId || season.seasonNumber === null || season.seasonNumber < 1) {
      this.showToast('Esta temporada não está disponível para avaliação.', 'warning');
      return;
    }

    const comment = this.ratingReview().trim();
    const passNumber = this.seasonReviewPassNumber(season);
    const userId = this.session.user()?.id;
    if (comment && passNumber === null) {
      this.showToast('Conclua uma passada da temporada para publicar uma resenha.', 'warning');
      return;
    }
    if (comment && !userId) {
      this.showToast('Entre na sua conta para publicar uma resenha.', 'warning');
      return;
    }

    const currentRating = season.viewerState.myRating;
    const ratingVersion = season.viewerState.currentRatingVersion ?? null;
    const nextScore = score > 0 ? score : null;
    if (nextScore !== null && currentRating !== null && nextScore !== currentRating && ratingVersion === null) {
      this.showToast('Não foi possível carregar a versão atual desta avaliação. Tente novamente.', 'warning');
      return;
    }
    const saveReviewAndRating = (existingReview: ContentReview | null): Observable<unknown> => {
      const actions: Observable<unknown>[] = [];
      if (comment) {
        if (existingReview) {
          if (existingReview.comment !== comment) actions.push(this.api.updateContentReview(existingReview.id, comment));
          if (nextScore !== currentRating) actions.push(nextScore === null
            ? this.api.deleteMyContentRating(season.contentId)
            : this.api.setContentRating(season.contentId, nextScore, ratingVersion));
        } else {
          actions.push(this.api.createContentReview(season.contentId, {
            comment,
            ...(nextScore !== null ? { score: nextScore } : {}),
            ...(nextScore !== null && ratingVersion !== null ? { expectedRatingVersion: ratingVersion } : {}),
          }, crypto.randomUUID()));
          if (nextScore === null && currentRating !== null) actions.push(this.api.deleteMyContentRating(season.contentId));
        }
      } else {
        if (existingReview) actions.push(this.api.deleteContentReview(existingReview.id));
        if (nextScore !== currentRating) actions.push(nextScore === null
          ? this.api.deleteMyContentRating(season.contentId)
          : this.api.setContentRating(season.contentId, nextScore, ratingVersion));
      }
      return actions.length ? forkJoin(actions) : of(null);
    };

    const request = passNumber !== null && userId
      ? this.findSeasonReview(season.contentId, (review) =>
          review.source === 'CONTENT_REVIEW'
          && review.reviewer.id === userId
          && review.watchNumber === passNumber,
        ).pipe(switchMap(saveReviewAndRating))
      : score > 0 && score !== currentRating
        ? this.api.setContentRating(season.contentId, score, ratingVersion)
        : score === 0 && currentRating !== null
          ? this.api.deleteMyContentRating(season.contentId)
        : of(null);

    this.runAction(request, () => {
      this.closeDialog();
      this.showToast('Avaliação salva.');
      this.refreshSeriesAfterDiaryChange();
    });
  }

  protected openEpisodeWatchDialog(episode: SeriesEpisodeSummary, isRewatch = false): void {
    if (episode.seasonNumber === null || episode.episodeNumber === null) return;
    this.episodeWatchTarget.set({ episode, isRewatch });
  }

  protected toggleListsPanel(event?: Event): void {
    if (window.matchMedia('(max-width: 800px)').matches) {
      this.openLists(event);
      return;
    }
    const expanded = !this.listsExpanded();
    this.listsExpanded.set(expanded);
    if (expanded && !this.userListsPage()) this.loadUserLists(1);
  }

  protected openLists(event?: Event, keepMenuOpen = false): void {
    this.captureDialogOpener(event, !keepMenuOpen);
    this.dialog.set('lists');
    this.loadUserLists(1);
    queueMicrotask(() => this.seriesDialog?.nativeElement.focus());
  }

  protected goToListCreate(): void {
    void this.router.navigateByUrl('/lists/create');
  }

  protected loadUserLists(pageNumber: number): void {
    const userId = this.session.user()?.id;
    const contentId = this.contentId();
    if (!userId || !contentId) {
      this.userListsStatus.set('error');
      this.userListsError.set(this.copy.listLoadError);
      return;
    }
    this.userListsStatus.set('loading');
    this.userListsError.set('');
    this.requests.add(this.api.getListPickerOptions(contentId, pageNumber).subscribe({
      next: (response) => {
        this.userListsPage.set(response);
        this.userLists.update((current) => pageNumber === 1 ? response.content : [...current, ...response.content]);
        this.userListsStatus.set('ready');
      },
      error: (error: unknown) => {
        if (!this.handleSessionError(error)) this.userListsError.set(this.errorMessage(error));
        this.userListsStatus.set('error');
      },
    }));
  }

  protected toggleSeriesInList(list: UserListPickerOption): void {
    if (this.actionPending() || (list.containsContent !== true && !this.canAddContentToList(list))) return;
    if (list.containsContent) {
      this.runAction(this.findSeriesItemInList(list.id, this.contentId(), 1).pipe(
        switchMap((itemId) => itemId ? this.api.removeListItem(list.id, itemId) : throwError(() => new Error('List item not found'))),
      ), () => {
        this.showToast('Série removida da lista.');
        this.updateSeriesListMembership(list, false);
      });
      return;
    }
    this.runAction(this.api.addSeriesToList(list.id, this.tmdbId()), () => {
      this.showToast('Série adicionada à lista.');
      this.updateSeriesListMembership(list, true);
    });
  }

  private updateSeriesListMembership(list: UserListPickerOption, containsContent: boolean): void {
    const updateList = (current: UserListPickerOption): UserListPickerOption => {
      if (current.id !== list.id) return current;
      const wasInList = current.containsContent === true;
      const countDelta = Number(containsContent) - Number(wasInList);
      return {
        ...current,
        containsContent,
        ...(current.itemsCount === undefined ? {} : { itemsCount: Math.max(0, current.itemsCount + countDelta) }),
      };
    };

    this.userLists.update((current) => current.map(updateList));
    this.userListsPage.update((current) => current
      ? { ...current, content: current.content.map(updateList) }
      : current);
    this.page.update((current) => {
      if (!current) return current;
      const lists = current.viewerState.lists.filter((item) => item.listId !== list.id);
      if (containsContent) lists.push({ listId: list.id, name: list.name, visibility: list.visibility });
      return { ...current, viewerState: { ...current.viewerState, lists } };
    });
  }

  private refreshSeriesViewerState(): void {
    const contentId = this.contentId();
    if (!contentId) return;
    this.requests.add(this.api.getSeriesPage(contentId).subscribe({
      next: (page) => this.page.update((current) => current
        ? { ...current, viewerState: page.viewerState }
        : current),
      error: (error: unknown) => {
        if (!this.handleSessionError(error)) this.showToast(this.errorMessage(error), 'error');
      },
    }));
  }

  protected canAddContentToList(list: UserListPickerOption): boolean {
    return list.itemScope === null || list.itemScope === 'MOVIE_OR_SERIES';
  }

  protected loadMoreLists(): void {
    const current = this.userListsPage();
    if (current?.hasNext) this.loadUserLists(current.page + 1);
  }

  protected toggleWatchlist(): void {
    const series = this.page();
    const viewer = series?.viewerState;
    if (!series || !viewer || this.actionPending()) return;
    if (viewer.inWatchlist) {
      if (!viewer.watchlistEntryId) {
        this.showToast(this.copy.actionUnavailable, 'warning');
        this.reload();
        return;
      }
      this.runAction(this.api.removeSeriesFromWatchlist(viewer.watchlistEntryId), () => this.reload());
      return;
    }
    if (!this.canShowSeriesWatchlistAction(series)) return;
    this.runAction(this.api.addSeriesToWatchlist(this.tmdbId()), () => {
      this.showToast(this.copy.contentUpdated);
      this.reload();
    }, (error) => {
      if (error instanceof HttpErrorResponse && error.status === 409 &&
        error.error?.message === 'Content already has watched activity') {
        this.showToast('Não é possível adicionar esta série à watchlist porque ela já tem episódios assistidos.', 'warning');
        this.reload();
        return;
      }
      this.showToast(this.errorMessage(error), 'error');
    });
  }

  protected canShowSeriesWatchlistAction(series: SeriesPage): boolean {
    if (series.viewerState.inWatchlist) return true;
    return canAddContentToWatchlist(series.viewerState.watchStatus)
      && this.watchedEpisodeCount() === 0
      && !this.seriesIsWatched(series);
  }

  protected toggleDropped(event?: Event): void {
    const series = this.page();
    if (!series || this.actionPending()) return;
    if (series.viewerState.dropped) {
      this.runAction(this.api.removeSeriesDropped(this.tmdbId()), () => this.reload());
      return;
    }
    this.captureDialogOpener(event);
    this.dialog.set('confirm-mark-dropped');
    queueMicrotask(() => this.seriesDialog?.nativeElement.focus());
  }

  protected confirmMarkDropped(): void {
    if (!this.page() || this.actionPending()) return;
    this.runAction(this.api.markSeriesDropped(this.tmdbId()), () => {
      this.closeDialog();
      this.reload();
    });
  }

  protected submitComment(): void {
    const text = this.commentDraft().trim();
    const contentId = this.contentId();
    if (!text || text.length > 280 || !contentId || this.commentPending()) return;
    this.commentPending.set(true);
    this.commentError.set('');
    this.requests.add(this.api.createComment(contentId, {
      text,
      parentCommentId: this.replyTo()?.id ?? null,
      containsSpoiler: this.commentHasSpoiler(),
    }).subscribe({
      next: () => {
        this.commentPending.set(false);
        this.commentDraft.set('');
        this.commentHasSpoiler.set(false);
        this.replyTo.set(null);
        this.loadComments(1);
        this.reload();
      },
      error: (error: unknown) => {
        this.commentPending.set(false);
        if (!this.handleSessionError(error)) this.showToast(this.errorMessage(error), 'error');
      },
    }));
  }

  protected toggleCommentLike(comment: ContentComment): void {
    this.runAction(this.api.setCommentLike(comment.id, !comment.likedByMe), () => this.loadComments(1));
  }

  protected toggleReviewLike(review: ContentReview): void {
    this.runAction(this.api.setReviewLike(review.id, review.source, !review.likedByMe), () => this.loadReviews(1));
  }

  protected async deleteComment(comment: ContentComment): Promise<void> {
    if (comment.user.id !== this.session.user()?.id) return;
    const confirmed = await this.confirmation.requestConfirmation({
      message: this.copy.commentDeleteConfirm,
      confirmLabel: this.copy.commentDelete,
    });
    if (!confirmed || comment.user.id !== this.session.user()?.id) return;
    this.runAction(this.api.deleteComment(comment.id), () => this.loadComments(1));
  }

  protected setReplyTo(comment: ContentComment): void {
    this.replyTo.set(comment);
    this.document.getElementById('series-comment-input')?.focus();
  }

  protected clearReply(): void {
    this.replyTo.set(null);
  }

  protected commentAuthorName(comment: ContentComment): string {
    return comment.user.name || `@${comment.user.username}`;
  }

  protected reviewerName(review: ContentReview): string {
    return review.reviewer.name || `@${review.reviewer.username}`;
  }

  protected onCommentInput(event: Event): void {
    this.commentDraft.set((event.target as HTMLTextAreaElement).value);
  }

  protected loadMoreReviews(): void {
    const current = this.reviewPage();
    if (current?.hasNext) this.loadReviews(current.page + 1);
  }

  protected loadMoreComments(): void {
    const current = this.commentPage();
    if (current?.hasNext) this.loadComments(current.page + 1);
  }

  protected commentsFor(parentId: string | null): ContentComment[] {
    return this.comments().filter((comment) => comment.parentCommentId === parentId);
  }

  protected setCastTab(tab: 'cast' | 'crew'): void {
    this.castTab.set(tab);
  }

  protected castTabKeydown(event: KeyboardEvent): void {
    const tabs = ['cast', 'crew'] as const;
    const currentIndex = tabs.indexOf(this.castTab());
    let nextIndex = currentIndex;
    if (event.key === 'ArrowLeft') nextIndex = (currentIndex + tabs.length - 1) % tabs.length;
    else if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabs.length - 1;
    else return;

    event.preventDefault();
    const nextTab = tabs[nextIndex];
    this.setCastTab(nextTab);
    queueMicrotask(() => this.document.getElementById(`series-${nextTab}-tab`)?.focus());
  }

  protected toggleDetails(): void {
    this.detailsExpanded.update((value) => !value);
  }

  protected closeDialog(): void {
    const returnUrl = this.profileActionReturnUrl;
    this.profileActionReturnUrl = null;
    this.dialog.set(null);
    this.videoPlaying.set(false);
    this.ratingTarget.set(null);
    this.ratingReviewId.set(null);
    this.ratingReviewLoading.set(false);
    this.modalOpener?.focus();
    this.modalOpener = null;
    if (returnUrl) void this.router.navigateByUrl(returnUrl, { replaceUrl: true });
  }

  protected closeMobileActions(): void {
    const menu = this.document.querySelector<HTMLDetailsElement>('.movie-mobile-more-actions[open]');
    if (!menu) return;
    menu.open = false;
    menu.querySelector<HTMLElement>('summary')?.focus();
  }

  protected episodeRatingsMapRoute(): string[] | null {
    const username = this.session.user()?.username;
    const tmdbId = this.tmdbId();
    return username && tmdbId ? ['/users', username, 'episode-ratings-map', tmdbId] : null;
  }

  protected openEpisodeRatingsMap(): void {
    const route = this.episodeRatingsMapRoute();
    if (!route) return;
    this.closeMobileActions();
    void this.router.navigate(route);
  }

  protected openShareReview(event?: Event): void {
    this.captureDialogOpener(event);
    this.shareReviewOpen.set(true);
  }

  protected closeShareReview(): void {
    const returnUrl = this.profileActionReturnUrl;
    this.profileActionReturnUrl = null;
    this.shareReviewOpen.set(false);
    this.modalOpener?.focus();
    this.modalOpener = null;
    if (returnUrl) void this.router.navigateByUrl(returnUrl, { replaceUrl: true });
  }

  protected clearSeriesHistory(event?: Event): void {
    const series = this.page();
    const tmdbId = this.tmdbId();
    if (!series || !tmdbId || this.actionPending()) return;
    this.captureDialogOpener(event);
    this.dialog.set('confirm-remove-history');
    queueMicrotask(() => this.seriesDialog?.nativeElement.focus());
  }

  protected confirmClearSeriesHistory(): void {
    const tmdbId = this.tmdbId();
    if (!this.page() || !tmdbId || this.actionPending()) return;
    this.runAction(this.diaryApi.deleteSeriesDiaryHistory(tmdbId), () => {
      this.closeDialog();
      this.showToast(this.copy.seriesHistoryRemoved);
      this.reload();
    });
  }

  protected confirmMarkDroppedText(): string {
    return this.copy.markDroppedConfirm.replace('{title}', this.page()?.details.title || this.copy.untitled);
  }

  protected onSeriesCardMenuToggle(event: Event): void {
    const details = event.currentTarget as HTMLDetailsElement;
    const menu = details.querySelector<HTMLElement>('.movie-mobile-more-menu');
    if (!menu) return;
    if (!details.open || window.innerWidth > 800) {
      menu.removeAttribute('style');
      return;
    }

    queueMicrotask(() => {
      const trigger = details.querySelector<HTMLElement>('summary');
      if (!details.open || !trigger) return;
      const triggerRect = trigger.getBoundingClientRect();
      const menuWidth = menu.offsetWidth;
      const menuHeight = menu.offsetHeight;
      const left = Math.max(12, Math.min(triggerRect.right - menuWidth, window.innerWidth - menuWidth - 12));
      const top = Math.max(12, Math.min(triggerRect.bottom + 8, window.innerHeight - menuHeight - 12));
      Object.assign(menu.style, { position: 'fixed', top: `${top}px`, right: 'auto', left: `${left}px` });
    });
  }

  private calculateRemainingEpisodes(): number {
    const current = this.page();
    if (!current) return 0;
    const detailProgress = getReportedSeriesWatchProgress(
      current.viewerState.watchedEpisodeCount, current.viewerState.releasedEpisodeCount,
    );
    if (detailProgress) return detailProgress.totalEpisodeCount - detailProgress.watchedEpisodeCount;

    const apiRemaining = this.progressRecord()?.remainingEpisodeCount;
    if (apiRemaining != null) return Math.max(0, apiRemaining);

    const progress = this.watchProgress();
    return Math.max(0, progress.totalEpisodeCount - progress.watchedEpisodeCount);
  }

  private calculateWatchProgress(series: SeriesPage | null): { watchedEpisodeCount: number; totalEpisodeCount: number; percentage: number } {
    if (!series) return { watchedEpisodeCount: 0, totalEpisodeCount: 0, percentage: 0 };

    const reportedProgress = getReportedSeriesWatchProgress(
      series.viewerState.watchedEpisodeCount,
      series.viewerState.releasedEpisodeCount,
    );
    if (reportedProgress) return reportedProgress;

    const savedProgress = this.progressRecord();

    const regularSeasons = series.details.seasons.filter(
      (season) => season.seasonNumber !== null && season.seasonNumber > 0,
    );
    const seasons = regularSeasons.map((season) => {
      const card = series.sections.seasons.find((entry) => entry.seasonNumber === season.seasonNumber);
      const progress = savedProgress?.seasonProgress.find((entry) => entry.seasonNumber === season.seasonNumber);
      return {
        watchStatus: card?.viewerState.watchStatus,
        watchedEpisodeCount: Math.max(
          card?.viewerState.watchedEpisodeCount ?? 0,
          progress?.watchedEpisodeCount ?? 0,
        ),
        totalEpisodeCount: [
          card?.viewerState.releasedEpisodeCount,
          season.airedEpisodeCount,
          progress?.totalEpisodeCount,
          season.episodeCount,
        ].find((count): count is number => count != null && count > 0) ?? 0,
      };
    });
    const episodeStates = new Map<string, boolean>();
    for (const episode of [...series.sections.episodes, ...series.sections.recentEpisodes]) {
      const { seasonNumber, episodeNumber } = episode;
      if (seasonNumber === null || seasonNumber <= 0 || episodeNumber === null || episodeNumber <= 0) continue;
      const key = `${seasonNumber}:${episodeNumber}`;
      episodeStates.set(
        key,
        (episodeStates.get(key) ?? false) ||
          episode.viewerState.watchStatus === 'WATCHED' ||
          Boolean(episode.viewerState.lastWatchedDate),
      );
    }
    const seasonTotal = seasons.reduce((count, season) => count + (season.totalEpisodeCount ?? 0), 0);

    const totalEpisodeCount = [
      series.viewerState.releasedEpisodeCount,
      savedProgress?.totalReleasedEpisodeCount,
      savedProgress?.totalEpisodeCount,
      seasonTotal,
    ].find((count): count is number => count != null && count > 0) ?? 0;

    return {
      ...getSeriesWatchProgress(
        savedProgress?.watchedPercentage === 100 ? 'WATCHED' : series.viewerState.watchStatus,
        Math.max(
          series.viewerState.watchedEpisodeCount ?? 0,
          savedProgress?.watchedEpisodeCount ?? 0,
        ),
        totalEpisodeCount,
        seasons,
        [...episodeStates.values()].filter(Boolean).length,
      ),
      totalEpisodeCount: totalEpisodeCount ?? 0,
    };
  }

  private getSeriesProgressRecord(tmdbId: string): Observable<IndividualSeriesProgress | null> {
    if (!this.session.user()?.id) return of(null);

    return this.diaryApi.getMySeriesProgress(tmdbId).pipe(catchError(() => of(null)));
  }

  protected dateLabel(value: string | null | undefined): string {
    return value ? this.formatDate(value) : '—';
  }

  protected providerLabel(type: 'flatrate' | 'rent' | 'buy'): string {
    return type === 'flatrate' ? this.copy.subscription : type === 'rent' ? this.copy.rent : this.copy.buy;
  }

  protected bulkDialogTitle(): string {
    const target = this.ratingTarget();
    const series = this.page();
    if (target?.type === 'SEASON') {
      return this.seasonIsWatched(target.season)
        ? `Registrar ${target.season.name || 'temporada'} novamente`
        : `Marcar ${target.season.name || 'temporada'} como assistida`;
    }
    return series && this.seriesIsWatched(series)
      ? `Registrar ${series.details.title || 'série'} novamente`
      : `Marcar ${series?.details.title || 'série'} como assistida`;
  }

  protected bulkTargetName(): string {
    const target = this.ratingTarget();
    return target?.type === 'SEASON'
      ? target.season.name || 'Temporada'
      : this.page()?.details.title || 'Série';
  }

  protected bulkEpisodeCount(): number {
    const series = this.page();
    const target = this.ratingTarget();
    if (target?.type === 'SEASON') {
      const total = this.seasonEpisodeTotal(target.season);
      const watched = this.seasonWatched(target.season);
      return this.seasonIsWatched(target.season) ? total : Math.max(0, total - watched);
    }
    if (!series) return 0;
    return this.seriesIsWatched(series)
      ? this.totalWatchedEpisodeCount()
      : this.remainingEpisodes();
  }

  protected bulkIsRepeatWatch(): boolean {
    const target = this.ratingTarget();
    if (target?.type === 'SEASON') return this.seasonIsWatched(target.season);
    const series = this.page();
    return !!series && this.seriesIsWatched(series);
  }

  protected seasonProgress(season: SeriesSeasonSummary): number {
    if (this.seasonIsWatched(season)) return 100;
    const total = this.seasonEpisodeTotal(season);
    const watched = this.seasonWatched(season);
    return total > 0 ? Math.min(100, Math.round((watched / total) * 100)) : 0;
  }

  protected seasonWatched(season: SeriesSeasonSummary): number {
    const series = this.page();
    const card = series?.sections.seasons.find((entry) => entry.seasonNumber === season.seasonNumber);
    const progress = this.progressRecord()?.seasonProgress.find((entry) => entry.seasonNumber === season.seasonNumber);
    const observedEpisodes = new Set(
      [...(series?.sections.episodes ?? []), ...(series?.sections.recentEpisodes ?? [])]
        .filter((episode) => episode.seasonNumber === season.seasonNumber
          && episode.episodeNumber !== null
          && (episode.viewerState.watchStatus === 'WATCHED' || Boolean(episode.viewerState.lastWatchedDate)))
        .map((episode) => `${episode.seasonNumber}:${episode.episodeNumber}`),
    );

    // Summary/card counts can lag behind the watched episode cards; use the
    // strongest available count so a stale zero does not hide real progress.
    return Math.max(
      0,
      card?.viewerState.watchedEpisodeCount ?? 0,
      progress?.watchedEpisodeCount ?? 0,
      observedEpisodes.size,
    );
  }

  private seasonEpisodeTotal(season: SeriesSeasonSummary): number {
    const card = this.page()?.sections.seasons.find((entry) => entry.seasonNumber === season.seasonNumber);
    const progress = this.progressRecord()?.seasonProgress.find((entry) => entry.seasonNumber === season.seasonNumber);
    return [
      card?.viewerState.releasedEpisodeCount,
      season.airedEpisodeCount,
      progress?.totalEpisodeCount,
      season.episodeCount,
    ].find((count): count is number => count != null && count > 0) ?? 0;
  }

  protected seasonScore(season: SeriesSeasonSummary): number | null {
    const stats = this.page()?.sections.seasons.find((entry) => entry.seasonNumber === season.seasonNumber)?.stats;
    return stats ? resolveRating(stats.averageScore, stats.tmdbVoteAverage).value : null;
  }

  protected seriesIsWatched(series: SeriesPage): boolean {
    const reportedProgress = getReportedSeriesWatchProgress(
      series.viewerState.watchedEpisodeCount,
      series.viewerState.releasedEpisodeCount,
    );
    if (reportedProgress) {
      return reportedProgress.totalEpisodeCount > 0
        && reportedProgress.watchedEpisodeCount >= reportedProgress.totalEpisodeCount;
    }
    return series.viewerState.watchStatus === 'WATCHED'
      || this.calculateWatchProgress(series).percentage >= 100;
  }

  protected seriesLastWatchedDate(series: SeriesPage): string | null {
    const dates = [
      this.progressRecord()?.lastWatchedDate,
      series.viewerState.lastWatchedDate,
      ...[...series.sections.episodes, ...series.sections.recentEpisodes]
        .map((episode) => episode.viewerState.lastWatchedDate),
    ].filter((date): date is string => Boolean(date));

    return dates.sort((left, right) => right.localeCompare(left))[0] ?? null;
  }

  protected seasonMyRating(season: SeriesSeasonSummary): number | null {
    return this.page()?.sections.seasons.find((entry) => entry.seasonNumber === season.seasonNumber)?.viewerState.myRating ?? null;
  }

  protected seasonLastWatchedDate(season: SeriesSeasonSummary): string | null {
    const series = this.page();
    if (!series) return null;
    const cardDate = series.sections.seasons.find((entry) => entry.seasonNumber === season.seasonNumber)?.viewerState.lastWatchedDate;
    if (cardDate) return cardDate;
    const progress = this.progressRecord();
    if (progress?.lastWatchedSeasonNumber === season.seasonNumber && progress.lastWatchedDate) {
      return progress.lastWatchedDate;
    }
    return [...series.sections.episodes, ...series.sections.recentEpisodes]
      .filter((episode) => episode.seasonNumber === season.seasonNumber && episode.viewerState.lastWatchedDate)
      .map((episode) => episode.viewerState.lastWatchedDate as string)
      .sort((left, right) => right.localeCompare(left))[0] ?? null;
  }

  protected seasonIsWatched(season: SeriesSeasonSummary): boolean {
    return this.page()?.sections.seasons.find((entry) => entry.seasonNumber === season.seasonNumber)
      ?.viewerState.watchStatus === 'WATCHED';
  }

  protected episodeIsWatched(episode: SeriesEpisodeSummary): boolean {
    const card = this.findEpisodeCard(episode);
    return card?.viewerState.watchStatus === 'WATCHED' || Boolean(card?.viewerState.lastWatchedDate);
  }

  protected episodeRatingValue(episode: SeriesEpisodeSummary): string | null {
    const stats = this.findEpisodeCard(episode)?.stats;
    if (!stats) return null;
    const score = resolveRating(stats.averageScore, stats.tmdbVoteAverage).value;
    return score === null ? null : this.formatRating(score);
  }

  protected episodeRatingLabel(episode: SeriesEpisodeSummary): string {
    return this.contentRatingLabel(this.findEpisodeCard(episode)?.stats);
  }

  protected seasonRatingLabel(season: SeriesSeasonSummary): string {
    const stats = this.page()?.sections.seasons.find((entry) => entry.seasonNumber === season.seasonNumber)?.stats;
    return this.contentRatingLabel(stats);
  }

  protected episodeMyRating(episode: SeriesEpisodeSummary): number | null {
    return this.findEpisodeCard(episode)?.viewerState.myRating ?? null;
  }

  protected episodeLastWatchedDate(episode: SeriesEpisodeSummary): string | null {
    return this.findEpisodeCard(episode)?.viewerState.lastWatchedDate ?? null;
  }

  private findEpisodeCard(episode: SeriesEpisodeSummary): SeriesPage['sections']['episodes'][number] | undefined {
    const sections = this.page()?.sections;
    if (!sections) return undefined;
    const matches = [...sections.recentEpisodes, ...sections.episodes].filter((entry) =>
      entry.seasonNumber === episode.seasonNumber && entry.episodeNumber === episode.episodeNumber,
    );
    return matches.find((entry) => Boolean(entry.viewerState.lastWatchedDate))
      ?? matches.find((entry) => entry.viewerState.watchStatus === 'WATCHED')
      ?? matches.find((entry) => entry.viewerState.myRating !== null)
      ?? matches[0];
  }

  private findSeasonCard(season: SeriesSeasonSummary): SeriesPage['sections']['seasons'][number] | undefined {
    return this.page()?.sections.seasons.find((card) =>
      card.type === 'SEASON' && card.seasonNumber === season.seasonNumber,
    );
  }

  private seasonReviewPassNumber(
    season: SeriesPage['sections']['seasons'][number] | undefined,
  ): number | null {
    if (!season || season.type !== 'SEASON') return null;
    const passNumber = season.viewerState.lastWatchNumber ?? season.viewerState.playsCount;
    return passNumber !== null && passNumber > 0 ? passNumber : null;
  }

  private seriesReviewPassNumber(): number | null {
    const state = this.page()?.viewerState;
    const passNumber = state?.lastWatchNumber ?? state?.playsCount;
    return passNumber != null && passNumber > 0 ? passNumber : null;
  }

  private findSeriesReview(
    contentId: string,
    predicate: (review: ContentReview) => boolean,
    pageNumber = 1,
  ): Observable<ContentReview | null> {
    return this.api.getReviews(contentId, pageNumber, 'RECENT').pipe(switchMap((response) => {
      const review = response.content.find(predicate);
      return review || !response.hasNext
        ? of(review ?? null)
        : this.findSeriesReview(contentId, predicate, pageNumber + 1);
    }));
  }

  private findSeasonReview(
    contentId: string,
    predicate: (review: ContentReview) => boolean,
    pageNumber = 1,
  ): Observable<ContentReview | null> {
    return this.api.getReviews(contentId, pageNumber, 'RECENT').pipe(switchMap((response) => {
      const review = response.content.find(predicate);
      return review || !response.hasNext
        ? of(review ?? null)
        : this.findSeasonReview(contentId, predicate, pageNumber + 1);
    }));
  }

  private findEpisodeDiaryEntryId(episode: SeriesEpisodeSummary): string | null {
    const sections = this.page()?.sections;
    if (!sections) return null;
    return [...sections.recentEpisodes, ...sections.episodes].find((entry) =>
      entry.seasonNumber === episode.seasonNumber
      && entry.episodeNumber === episode.episodeNumber
      && Boolean(entry.viewerState.latestDiaryEntryId),
    )?.viewerState.latestDiaryEntryId ?? null;
  }

  protected watchedPercentage(): number {
    return this.watchProgress().percentage;
  }

  protected watchedEpisodeCount(): number {
    return this.watchProgress().watchedEpisodeCount;
  }

  protected totalWatchedEpisodeCount(): number {
    return this.watchProgress().totalEpisodeCount;
  }

  @HostListener('document:keydown', ['$event'])
  protected onDocumentKeydown(event: KeyboardEvent): void {
    if (this.dialog() && event.key === 'Escape') {
      event.preventDefault();
      this.closeDialog();
      return;
    }
    if (event.key === 'Escape') {
      const openImageMenu = this.activeSeriesImageMenu();
      if (openImageMenu) {
        const trigger = this.document.querySelector<HTMLElement>(`app-content-image-actions[data-menu-key="${openImageMenu}"] .content-menu-trigger`);
        this.activeSeriesImageMenu.set(null);
        trigger?.focus();
        event.preventDefault();
        return;
      }
      const menu = this.document.querySelector<HTMLDetailsElement>(
        '.movie-mobile-more-actions[open], .series-card-more-actions[open]',
      );
      if (menu) {
        menu.open = false;
        menu.querySelector<HTMLElement>('summary')?.focus();
        event.preventDefault();
        return;
      }
    }
    if (!this.dialog()) return;
    if (event.key !== 'Tab') return;
    const root = this.seriesDialog?.nativeElement;
    if (!root) return;
    const focusable = Array.from(root.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled])'));
    if (!focusable.length) return;
    if (event.shiftKey && this.document.activeElement === focusable[0]) {
      event.preventDefault();
      focusable.at(-1)?.focus();
    } else if (!event.shiftKey && this.document.activeElement === focusable.at(-1)) {
      event.preventDefault();
      focusable[0].focus();
    }
  }

  @HostListener('document:click', ['$event'])
  protected onDocumentClick(event: MouseEvent): void {
    if (event.target instanceof Element && event.target.closest('.series-modal-backdrop')) return;
    const target = event.target;
    if (!(target instanceof Node)) return;
    const menus = this.document.querySelectorAll<HTMLDetailsElement>(
      '.movie-mobile-more-actions[open], .series-card-more-actions[open]',
    );
    const isWatchedMenuTrigger = target instanceof Element
      && target.closest('[data-ww-watched-menu-trigger]') !== null;
    menus.forEach((menu) => {
      if (!menu.contains(target) && !isWatchedMenuTrigger) menu.open = false;
    });
    const activeImageMenu = this.activeSeriesImageMenu();
    if (activeImageMenu && (!(target instanceof Element) || !target.closest(`app-content-image-actions[data-menu-key="${activeImageMenu}"]`))) {
      this.activeSeriesImageMenu.set(null);
    }
  }

  private captureDialogOpener(event?: Event, closeMenu = true): void {
    const target = event?.currentTarget;
    if (!(target instanceof HTMLElement)) return;
    const menu = target.closest<HTMLDetailsElement>('.movie-mobile-more-actions');
    this.modalOpener = menu?.querySelector<HTMLElement>('summary') ?? target;
    if (menu && closeMenu) menu.open = false;
  }

  private runAction<T>(request: Observable<T>, success: () => void, failure?: (error: unknown) => void): void {
    if (this.actionPending()) return;
    this.actionPending.set(true);
    this.requests.add(request.subscribe({
      next: () => {
        this.actionPending.set(false);
        success();
      },
      error: (error: unknown) => {
        this.actionPending.set(false);
        if (this.handleSessionError(error)) return;
        if (failure) failure(error);
        else this.showToast(this.errorMessage(error), 'error');
      },
    }));
  }

  private findSeriesItemInList(listId: string, contentId: string, pageNumber: number): Observable<string | null> {
    return this.api.getListItems(listId, pageNumber, 'SERIES').pipe(switchMap((response) => {
      const item = response.items.find((candidate) => candidate.content?.id === contentId);
      if (item) return of(item.id);
      return response.itemsHasNext ? this.findSeriesItemInList(listId, contentId, pageNumber + 1) : of(null);
    }));
  }

  private handleSessionError(error: unknown): boolean {
    if (!(error instanceof HttpErrorResponse) || error.status !== 401) return false;
    this.session.clear();
    void this.router.navigateByUrl('/login');
    return true;
  }

  private errorMessage(error: unknown): string {
    if (!(error instanceof HttpErrorResponse)) return 'Não foi possível carregar a série.';
    if (error.status === 0) return 'Não foi possível conectar à API. Verifique sua conexão e tente novamente.';
    if (error.status === 400) return 'Confira os dados e tente novamente.';
    if (error.status === 403) return 'A API não autorizou esta ação.';
    if (error.status === 404) return 'Esta série não foi encontrada.';
    if (error.status === 429) return 'Muitas ações em pouco tempo. Aguarde e tente novamente.';
    if (error.status === 502) return 'Os dados desta série estão temporariamente indisponíveis.';
    return 'Não foi possível concluir esta ação.';
  }

  private showToast(message: string, type: ToastNotificationType = 'success'): void {
    this.toasts[type](message);
  }

  private localDate(date: Date): string {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  private loadStylesheet(): void {
    const stylesheet = this.renderer.createElement('link') as HTMLLinkElement;
    this.renderer.setAttribute(stylesheet, 'rel', 'stylesheet');
    this.renderer.setAttribute(stylesheet, 'href', '/styles/movie-content.css');
    this.renderer.appendChild(this.document.head, stylesheet);
    this.stylesheet = stylesheet;
  }
}
