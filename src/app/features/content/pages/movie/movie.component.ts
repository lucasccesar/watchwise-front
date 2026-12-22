import { HttpErrorResponse } from '@angular/common/http';
import { DOCUMENT } from '@angular/common';
import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  OnDestroy,
  OnInit,
  Renderer2,
  computed,
  inject,
  signal,
} from '@angular/core';
import {
  FormBuilder,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { DomSanitizer, Title } from '@angular/platform-browser';
import { catchError, combineLatest, Observable, of, Subscription, switchMap, throwError } from 'rxjs';
import { AuthSessionService } from '../../../../core/session/session.service';
import {
  ContentApiService,
  ContentComment,
  DiaryEntryRecord,
  FollowingPage,
  FollowingUser,
  ContentPage,
  ContentPageResult,
  ContentReview,
  MovieVideo,
  ContentPageStats,
  ReviewSort,
  UserListPickerOption,
} from '../../data-access/content-api.service';
import { movieMessages } from '../../i18n/movie.messages';
import { getVideoPlatformLabel } from '../../utils/content-video.utils';
import { sortCrewByRole } from '../../utils/crew-order';
import { PageSkeletonComponent } from '../../../../shared/components/page-skeleton/page-skeleton.component';
import { ContentListSkeletonComponent } from '../../../../shared/components/content-list-skeleton/content-list-skeleton.component';
import { ResponsiveBannerComponent } from '../../../../shared/components/responsive-banner/responsive-banner.component';
import { CommentItemComponent } from '../../../../shared/components/comment-item/comment-item.component';
import { buildCommentTree } from '../../../../shared/components/comment-item/comment-tree';
import { ShareReviewDialogComponent, ShareReviewDialogModel } from '../../../../shared/components/share-review-dialog/share-review-dialog.component';
import { ConfirmationDialogService } from '../../../../shared/components/confirmation-dialog/confirmation-dialog.service';
import { ContentPosterPickerComponent } from '../../../../shared/components/content-poster-picker/content-poster-picker.component';
import { ToastNotificationsService, ToastNotificationType } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ModalFocusDirective } from '../../../../shared/directives/modal-focus.directive';
import { CheckIconComponent } from '../../../../shared/components/check-icon/check-icon.component';
import { tmdbImageUrl, type TmdbImageSize } from '../../../../shared/utils/tmdb-image-url';
import { resolveRating } from '../../../../shared/utils/community-rating';

type PageStatus = 'loading' | 'ready' | 'error';
type DialogState = 'watch' | 'videos' | 'lists' | 'share' | null;
type WatchMode = 'new' | 'edit' | 'again';
type WatchForm = FormGroup<{
  watchedDate: FormControl<string>;
  score: FormControl<number>;
  comment: FormControl<string>;
  watchedInTheater: FormControl<boolean>;
  isRewatch: FormControl<boolean>;
  watchedWith: FormControl<string[]>;
}>;

@Component({
  selector: 'app-movie-content',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, NgTemplateOutlet, PageSkeletonComponent, ContentListSkeletonComponent, ResponsiveBannerComponent, ShareReviewDialogComponent, ContentPosterPickerComponent, CommentItemComponent, ModalFocusDirective, CheckIconComponent],
  templateUrl: './movie.component.html',
  styleUrl: './movie.component.css',
})
export class MovieComponent implements OnInit, OnDestroy {
  protected readonly copy = movieMessages['pt-BR'];
  protected readonly page = signal<ContentPage | null>(null);
  protected readonly crew = computed(() => sortCrewByRole(this.page()?.details.crew ?? [], 'MOVIE'));
  protected readonly pageStatus = signal<PageStatus>('loading');
  protected readonly pageError = signal('');
  protected readonly contentId = signal('');
  protected readonly tmdbId = signal('');
  protected readonly reviews = signal<ContentReview[]>([]);
  protected readonly comments = signal<ContentComment[]>([]);
  protected readonly commentThreads = computed(() => buildCommentTree(this.comments()));
  protected readonly reviewPage = signal<ContentPageResult<ContentReview> | null>(null);
  protected readonly commentPage = signal<ContentPageResult<ContentComment> | null>(null);
  protected readonly reviewStatus = signal<PageStatus>('loading');
  protected readonly commentStatus = signal<PageStatus>('loading');
  protected readonly reviewError = signal('');
  protected readonly commentError = signal('');
  protected readonly reviewSort = signal<ReviewSort>('RECENT');
  protected readonly reviewCount = computed(() => this.page()?.visibleReviewsCount ?? 0);
  protected readonly dialog = signal<DialogState>(null);
  protected readonly watchMode = signal<WatchMode>('new');
  protected readonly isEditingWatchDialog = computed(() => this.dialog() === 'watch' && this.watchMode() === 'edit');
  protected readonly watchCalendarOpen = signal(false);
  protected readonly watchCalendarMonth = signal(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  protected readonly watchDate = signal(this.localDate(new Date()));
  protected readonly calendarWeekdays = this.copy.calendarWeekdays.split(' ');
  protected readonly watchCalendarMonthLabel = computed(() => new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' }).format(this.watchCalendarMonth()));
  protected readonly canAdvanceWatchCalendar = computed(() => {
    const month = this.watchCalendarMonth();
    const today = new Date();
    return month.getFullYear() * 12 + month.getMonth() < today.getFullYear() * 12 + today.getMonth();
  });
  protected readonly watchCalendarDays = computed(() => {
    const month = this.watchCalendarMonth();
    const start = new Date(month.getFullYear(), month.getMonth(), 1 - new Date(month.getFullYear(), month.getMonth(), 1).getDay());
    return Array.from({ length: 42 }, (_, index) => {
      const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index);
      const key = this.localDate(date);
      return {
        date: key,
        day: date.getDate(),
        inMonth: date.getMonth() === month.getMonth(),
        selected: key === this.watchDate(),
        disabled: key > this.maxWatchedDate,
        ariaLabel: new Intl.DateTimeFormat('pt-BR', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(`${key}T12:00:00Z`)),
      };
    });
  });
  protected readonly actionPending = signal(false);
  protected readonly commentPending = signal(false);
  protected readonly commentDraft = signal('');
  protected readonly commentHasSpoiler = signal(false);
  protected readonly replyTo = signal<ContentComment | null>(null);
  protected readonly userLists = signal<UserListPickerOption[]>([]);
  protected readonly listsExpanded = signal(false);
  protected readonly userListsPage = signal<ContentPageResult<UserListPickerOption> | null>(null);
  protected readonly userListsStatus = signal<PageStatus>('loading');
  protected readonly userListsError = signal('');
  protected readonly following = signal<FollowingUser[]>([]);
  protected readonly followingPage = signal<FollowingPage | null>(null);
  protected readonly followingStatus = signal<PageStatus>('loading');
  protected readonly followingError = signal('');
  protected readonly watchDetailsLoading = signal(false);
  protected readonly watchDetailsReady = signal(true);
  protected readonly watchDetailsError = signal('');
  protected readonly editingDiaryEntry = signal<DiaryEntryRecord | null>(null);
  protected readonly peopleTab = signal<'cast' | 'crew'>('cast');
  protected readonly selectedVideoKey = signal<string | null>(null);
  protected readonly videoPlaying = signal(false);
  protected readonly selectedVideo = computed(() => {
    const videos = this.page()?.details.videos ?? [];
    return videos.find((video) => video.key === this.selectedVideoKey()) ?? videos[0] ?? null;
  });
  protected readonly videoEmbedUrl = computed(() => {
    const video = this.selectedVideo();
    if (!video || !this.isYoutubeVideo(video)) return null;
    return this.sanitizer.bypassSecurityTrustResourceUrl(`https://www.youtube-nocookie.com/embed/${video.key}?autoplay=1`);
  });
  protected readonly detailsExpanded = signal(false);
  protected readonly ratingOptions = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  protected readonly maxWatchedDate: string;
  protected readonly watchForm: WatchForm;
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
      selectionType: 'MOVIE',
      tmdbId: page.details.tmdbId || this.tmdbId() || null,
    };
  });

  private readonly subscriptions = new Subscription();
  private requestSubscriptions = new Subscription();
  private watchHydrationSubscription = new Subscription();
  private reviewsRequest?: Subscription;
  private commentsRequest?: Subscription;
  private listsRequest?: Subscription;
  private followingRequest?: Subscription;
  protected modalOpener: HTMLElement | null = null;
  private movieStylesheet: HTMLLinkElement | null = null;
  private openShareReviewAfterLoad = false;
  private profileContentActionAfterLoad: 'rate' | 'rewatch' | null = null;
  private shareReturnUrl: string | null = null;
  private readonly document = inject(DOCUMENT);
  private readonly renderer = inject(Renderer2);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly title = inject(Title);
  private readonly toasts = inject(ToastNotificationsService);
  private readonly confirmation = inject(ConfirmationDialogService);


  constructor(
    private readonly route: ActivatedRoute,
    private readonly router: Router,
    private readonly api: ContentApiService,
    protected readonly session: AuthSessionService,
    formBuilder: FormBuilder,
  ) {
    this.maxWatchedDate = this.localDate(new Date());
    this.watchForm = formBuilder.nonNullable.group({
      watchedDate: [this.maxWatchedDate, Validators.required],
      score: [0, [Validators.min(0), Validators.max(10)]],
      comment: ['', Validators.maxLength(20000)],
      watchedInTheater: [false],
      isRewatch: [false],
      watchedWith: [[] as string[]],
    });
  }

  ngOnInit(): void {
    this.loadMovieStylesheet();
    this.subscriptions.add(
      combineLatest([this.route.paramMap, this.route.queryParamMap]).subscribe(
        ([params, queryParams]) => {
          this.readNavigationState();
          const tmdbId = params.get('tmdbId')?.trim() ?? '';
          const contentId = queryParams.get('contentId')?.trim() ?? '';
          this.loadMovie(tmdbId, contentId);
        },
      ),
    );
  }

  ngOnDestroy(): void {
    this.subscriptions.unsubscribe();
    this.requestSubscriptions.unsubscribe();
    this.watchHydrationSubscription.unsubscribe();
    this.reviewsRequest?.unsubscribe();
    this.commentsRequest?.unsubscribe();
    this.listsRequest?.unsubscribe();
    this.followingRequest?.unsubscribe();
    if (this.movieStylesheet) {
      this.renderer.removeChild(this.document.head, this.movieStylesheet);
    }
  }

  private readNavigationState(): void {
    const state = this.router.getCurrentNavigation()?.extras.state;
    this.openShareReviewAfterLoad = state?.['openShareReview'] === true;
    const profileAction = state?.['profileContentAction'];
    this.profileContentActionAfterLoad = profileAction === 'rate' || profileAction === 'rewatch' ? profileAction : null;
    const returnUrl = typeof state?.['profileActionReturnUrl'] === 'string' ? state['profileActionReturnUrl'] : state?.['shareReturnUrl'];
    this.shareReturnUrl = typeof returnUrl === 'string'
      && returnUrl.startsWith('/') && !returnUrl.startsWith('//') && !returnUrl.includes('\\') && !/[\u0000-\u001f\u007f]/.test(returnUrl)
      ? returnUrl : null;
  }

  protected loadMovie(tmdbId: string, knownContentId = '', preserveExisting = false): void {
    this.requestSubscriptions.unsubscribe();
    this.requestSubscriptions = new Subscription();
    this.reviewsRequest?.unsubscribe();
    this.commentsRequest?.unsubscribe();
    this.actionPending.set(false);
    this.commentPending.set(false);
    const keepCurrentPage = preserveExisting && this.page() !== null;
    if (!keepCurrentPage) {
      this.listsRequest?.unsubscribe();
      this.resetDialog();
      this.page.set(null);
      this.pageStatus.set('loading');
      this.contentId.set('');
      this.commentDraft.set('');
      this.commentHasSpoiler.set(false);
      this.replyTo.set(null);
      this.listsExpanded.set(false);
      this.userListsPage.set(null);
      this.userLists.set([]);
      this.userListsStatus.set('loading');
      this.reviews.set([]);
      this.comments.set([]);
      this.reviewPage.set(null);
      this.commentPage.set(null);
      this.reviewStatus.set('loading');
      this.commentStatus.set('loading');
    }
    this.pageError.set('');
    this.tmdbId.set(tmdbId);

    if (!tmdbId) {
      this.pageStatus.set('error');
      this.pageError.set(this.copy.notFound);
      return;
    }

    const resolveByTmdbId = () => this.api.createMovieReference(tmdbId).pipe(
      switchMap((reference) => this.api.getPage(reference.id)),
    );
    const page$ = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(knownContentId)
      ? this.api.getPage(knownContentId).pipe(
          catchError((error: unknown) => {
            if (error instanceof HttpErrorResponse && (error.status === 400 || error.status === 404)) {
              return of(null);
            }
            return throwError(() => error);
          }),
          switchMap((page) => {
            // The API builds this URL from the persisted movie reference.
            const matchesRoute = page?.details.type === 'MOVIE'
              && page.details.contentId.toLowerCase() === knownContentId.toLowerCase()
              && page.metadata.tmdbUrl === `https://www.themoviedb.org/movie/${tmdbId}`;
            return matchesRoute ? of(page) : resolveByTmdbId();
          }),
        )
      : resolveByTmdbId();

    this.requestSubscriptions.add(
      page$
        .subscribe({
          next: (page) => {
            if (page.details.type !== 'MOVIE') {
              if (keepCurrentPage) {
                this.showToast(this.copy.notFound, 'warning');
                return;
              }
              this.pageStatus.set('error');
              this.pageError.set(this.copy.notFound);
              return;
            }
            this.contentId.set(page.details.contentId);
            this.page.set(page);
            this.title.setTitle(`${page.details.title?.trim() || this.copy.untitled} | Watchwise`);
            this.tmdbId.set(page.details.tmdbId || tmdbId);
            this.pageStatus.set('ready');
            this.loadReviews(1);
            this.loadComments(1);
            if (this.openShareReviewAfterLoad) {
              this.openShareReviewAfterLoad = false;
              if (page.viewerState.latestDiaryEntryId) this.openShareDialog();
              else {
                this.toasts.info(this.copy.shareReviewNeedsWatch);
                this.closeDialog();
              }
            } else if (this.profileContentActionAfterLoad) {
              const action = this.profileContentActionAfterLoad;
              this.profileContentActionAfterLoad = null;
              if (action === 'rewatch') this.openWatchDialog('again');
              else this.openWatchDialog(page.viewerState.latestDiaryEntryId ? 'edit' : 'new');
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
        }),
    );
  }

  protected reload(): void {
    const contentId = this.contentId();
    if (contentId) {
      this.loadMovie(this.tmdbId(), contentId, true);
    } else {
      this.loadMovie(this.tmdbId(), '', true);
    }
  }

  protected loadReviews(pageNumber: number): void {
    this.reviewsRequest?.unsubscribe();
    const contentId = this.contentId();
    if (!contentId) return;
    this.reviewStatus.set('loading');
    this.reviewError.set('');
    this.reviewsRequest = this.api.getReviews(contentId, pageNumber, this.reviewSort()).subscribe({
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
    });
  }

  protected loadComments(pageNumber: number): void {
    this.commentsRequest?.unsubscribe();
    const contentId = this.contentId();
    if (!contentId) return;
    this.commentStatus.set('loading');
    this.commentError.set('');
    this.commentsRequest = this.api.getComments(contentId, pageNumber).subscribe({
      next: (response) => {
        this.commentPage.set(response);
        this.comments.update((current) => pageNumber === 1 ? response.content : [...current, ...response.content]);
        this.commentStatus.set('ready');
      },
      error: (error: unknown) => {
        if (this.handleSessionError(error)) return;
        this.commentError.set(this.errorMessage(error));
        this.commentStatus.set('error');
      },
    });
  }

  protected changeReviewSort(sort: ReviewSort): void {
    if (sort === this.reviewSort()) return;
    this.reviewSort.set(sort);
    this.reviews.set([]);
    this.loadReviews(1);
  }

  protected openWatchDialog(mode: WatchMode, event?: Event): void {
    this.watchHydrationSubscription.unsubscribe();
    this.watchHydrationSubscription = new Subscription();
    this.captureDialogOpener(event);
    this.watchMode.set(mode);
    const viewer = this.page()?.viewerState;
    const editing = mode === 'edit';
    this.watchForm.reset({
      watchedDate: editing && viewer?.lastWatchedDate ? viewer.lastWatchedDate : this.localDate(new Date()),
      score: editing ? (viewer?.myRating ?? 0) : 0,
      comment: editing ? (viewer?.myReview ?? '') : '',
      watchedInTheater: editing ? (viewer?.watchedInTheater ?? false) : false,
      isRewatch: mode === 'again' || (viewer?.playsCount ?? 0) > 1,
      watchedWith: [],
    });
    this.watchDate.set(this.watchForm.controls.watchedDate.value);
    const selected = new Date(`${this.watchDate()}T12:00:00Z`);
    this.watchCalendarMonth.set(new Date(selected.getUTCFullYear(), selected.getUTCMonth(), 1));
    this.watchCalendarOpen.set(false);
    this.watchDetailsLoading.set(editing);
    this.watchDetailsReady.set(!editing);
    this.watchDetailsError.set('');
    this.editingDiaryEntry.set(null);
    this.following.set([]);
    this.followingPage.set(null);
    this.loadFollowing(1);
    this.dialog.set('watch');

    if (editing && viewer?.latestDiaryEntryId) {
      this.loadDiaryEntryForEdit(viewer.latestDiaryEntryId);
    } else if (!editing) {
      this.watchDetailsLoading.set(false);
    } else {
      this.watchDetailsLoading.set(false);
      this.watchDetailsError.set(this.copy.diaryLoadError);
    }
  }

  protected openWatchedOptions(event: Event): void {
    const row = (event.currentTarget as HTMLElement | null)?.closest('.movie-action-primary-row');
    const menu = row?.querySelector<HTMLDetailsElement>('.movie-mobile-more-actions');
    if (menu) menu.open = !menu.open;
  }

  protected retryDiaryEntryLoad(): void {
    const diaryEntryId = this.page()?.viewerState.latestDiaryEntryId;
    if (diaryEntryId) this.loadDiaryEntryForEdit(diaryEntryId);
  }

  protected toggleWatchCalendar(): void {
    this.watchCalendarOpen.update((open) => !open);
  }

  protected changeWatchCalendarMonth(offset: number): void {
    const current = this.watchCalendarMonth();
    const next = new Date(current.getFullYear(), current.getMonth() + offset, 1);
    if (next > new Date(new Date().getFullYear(), new Date().getMonth(), 1)) return;
    this.watchCalendarMonth.set(next);
  }

  protected selectWatchDate(date: string): void {
    this.watchForm.controls.watchedDate.setValue(date);
    this.watchDate.set(date);
    this.watchCalendarOpen.set(false);
  }

  protected watchDateLabel(): string {
    return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${this.watchDate()}T12:00:00Z`));
  }

  protected setWatchScore(score: number): void {
    this.watchForm.controls.score.setValue(this.watchForm.controls.score.value === score && !(this.watchMode() === 'edit' && this.editingDiaryEntry()?.score != null) ? 0 : score);
  }

  protected loadFollowing(pageNumber: number): void {
    this.followingRequest?.unsubscribe();
    const userId = this.session.user()?.id;
    if (!userId) {
      this.followingStatus.set('error');
      this.followingError.set(this.copy.followingLoadError);
      return;
    }

    this.followingStatus.set('loading');
    this.followingError.set('');
    this.followingRequest = this.api.getFollowing(userId, pageNumber).subscribe({
      next: (response) => {
        this.followingPage.set(response);
        this.following.update((current) => pageNumber === 1 ? response.content : [...current, ...response.content]);
        this.followingStatus.set('ready');
      },
      error: (error: unknown) => {
        if (this.handleSessionError(error)) return;
        this.followingError.set(this.errorMessage(error));
        this.followingStatus.set('error');
      },
    });
  }

  protected loadMoreFollowing(): void {
    if (this.followingStatus() === 'loading') return;
    const page = this.followingPage();
    if (page?.hasNext) this.loadFollowing(page.page + 1);
  }

  protected toggleWatchedWith(userId: string, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    const selected = this.watchForm.controls.watchedWith.value;
    const next = checked
      ? [...new Set([...selected, userId])]
      : selected.filter((selectedId) => selectedId !== userId);
    this.watchForm.controls.watchedWith.setValue(next);
  }

  protected isWatchedWithSelected(userId: string): boolean {
    return this.watchForm.controls.watchedWith.value.includes(userId);
  }

  protected setPeopleTab(tab: 'cast' | 'crew'): void {
    this.peopleTab.set(tab);
  }

  protected personInitials(name: string): string {
    return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] ?? '').join('').toUpperCase();
  }

  protected peopleTabKeydown(event: KeyboardEvent): void {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const tab = event.key === 'Home' || event.key === 'ArrowLeft' ? 'cast' : 'crew';
    this.setPeopleTab(tab);
    queueMicrotask(() => this.document.getElementById(`movie-${tab}-tab`)?.focus());
  }

  protected openVideos(event?: Event): void {
    this.modalOpener = event?.currentTarget instanceof HTMLElement ? event.currentTarget : null;
    this.selectedVideoKey.set(this.page()?.details.videos[0]?.key ?? null);
    this.videoPlaying.set(false);
    this.dialog.set('videos');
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

  protected openShareDialog(event?: Event): void {
    this.captureDialogOpener(event);
    this.dialog.set('share');
  }

  protected openLists(event?: Event, keepMenuOpen = false): void {
    this.captureDialogOpener(event, !keepMenuOpen);
    this.dialog.set('lists');
    this.loadUserLists(1);
  }

  protected openListsFromMobileMenu(event: Event): void {
    this.openLists(event, true);
  }

  protected goToListCreate(): void {
    void this.router.navigateByUrl('/lists/create');
  }

  protected toggleListsPanel(event: Event): void {
    if (window.matchMedia('(max-width: 800px)').matches) {
      this.openLists(event);
      return;
    }
    const expanded = !this.listsExpanded();
    this.listsExpanded.set(expanded);
    if (expanded && !this.userListsPage()) this.loadUserLists(1);
  }

  protected loadUserLists(pageNumber: number): void {
    this.listsRequest?.unsubscribe();
    const userId = this.session.user()?.id;
    const contentId = this.contentId();
    if (!userId || !contentId) {
      this.userListsStatus.set('error');
      this.userListsError.set(this.copy.listLoadError);
      return;
    }

    this.userListsStatus.set('loading');
    this.userListsError.set('');
    this.listsRequest = this.api.getListPickerOptions(contentId, pageNumber).subscribe({
      next: (response) => {
        this.userListsPage.set(response);
        this.userLists.update((current) => pageNumber === 1 ? response.content : [...current, ...response.content]);
        this.userListsStatus.set('ready');
      },
      error: (error: unknown) => {
        if (this.handleSessionError(error)) return;
        this.userListsError.set(this.errorMessage(error));
        this.userListsStatus.set('error');
      },
    });
  }

  protected toggleMovieInList(list: UserListPickerOption): void {
    if (
      this.actionPending() ||
      (list.containsContent !== true && !this.canAddContentToList(list))
    ) return;

    if (list.containsContent) {
      const removal = this.findMovieItemInList(list.id, this.contentId(), 1).pipe(
        switchMap((itemId) =>
          itemId ? this.api.removeListItem(list.id, itemId) : throwError(() => new Error('List item not found')),
        ),
      );
      this.runAction(removal, () => {
        this.showToast(this.copy.listRemoved);
        this.updateMovieListMembership(list, false);
      });
      return;
    }

    this.runAction(this.api.addMovieToList(list.id, this.tmdbId()), () => {
      this.showToast(this.copy.listAdded);
      this.updateMovieListMembership(list, true);
    });
  }

  private updateMovieListMembership(list: UserListPickerOption, containsContent: boolean): void {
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

  protected canAddContentToList(list: UserListPickerOption): boolean {
    return list.itemScope === null || list.itemScope === 'MOVIE_OR_SERIES';
  }

  protected loadMoreLists(): void {
    if (this.userListsStatus() === 'loading') return;
    const current = this.userListsPage();
    if (current?.hasNext) this.loadUserLists(current.page + 1);
  }

  protected closeDialog(): void {
    const returnUrl = this.shareReturnUrl;
    this.shareReturnUrl = null;
    this.resetDialog();
    if (returnUrl) void this.router.navigateByUrl(returnUrl, { replaceUrl: true });
  }

  private resetDialog(): void {
    this.watchCalendarOpen.set(false);
    this.videoPlaying.set(false);
    this.watchHydrationSubscription.unsubscribe();
    this.followingRequest?.unsubscribe();
    this.watchDetailsLoading.set(false);
    this.watchDetailsReady.set(true);
    this.watchDetailsError.set('');
    this.dialog.set(null);
    this.modalOpener = null;
  }

  private captureDialogOpener(event?: Event, closeMenu = true): void {
    const target = event?.currentTarget;
    if (!(target instanceof HTMLElement)) {
      this.modalOpener = null;
      return;
    }
    const menu = target.closest<HTMLDetailsElement>('.movie-mobile-more-actions');
    this.modalOpener = menu?.querySelector<HTMLElement>('summary') ?? target;
    if (menu && closeMenu) menu.open = false;
  }

  protected saveWatch(): void {
    if (this.isScoreClearUnsupported()) {
      return;
    }
    if (!this.watchDetailsReady() || this.watchForm.invalid || this.actionPending()) {
      this.watchForm.markAllAsTouched();
      return;
    }
    const details = this.page()?.details;
    if (!details) return;
    const movieTmdbId = this.tmdbId().trim();
    if (!movieTmdbId) {
      this.showToast(this.copy.invalid, 'warning');
      return;
    }

    const value = this.watchForm.getRawValue();
    const releaseDate = this.page()?.details.releaseDate;
    if (
      value.watchedDate > this.maxWatchedDate ||
      (releaseDate && value.watchedDate < releaseDate)
    ) {
      this.showToast(this.copy.invalid, 'warning');
      return;
    }
    const request = {
      watchedDate: value.watchedDate,
      score: value.score > 0 ? value.score : null,
      comment: value.comment.trim(),
      watchedInTheater: value.watchedInTheater,
      isRewatch: value.isRewatch,
      watchedWith: value.watchedWith,
    };
    const diaryEntryId = this.page()?.viewerState.latestDiaryEntryId;
    const saving = this.watchMode() === 'edit' && diaryEntryId
      ? this.api.updateDiaryEntry(diaryEntryId, request)
      : this.api.createDiaryEntry({
          ...request,
          content: { type: 'MOVIE', tmdbId: movieTmdbId },
        });

    this.runAction(saving, () => {
      this.closeDialog();
      this.showToast(this.copy.saved);
      this.reload();
    });
  }

  protected async deleteWatch(): Promise<void> {
    const diaryEntryId = this.page()?.viewerState.latestDiaryEntryId;
    if (!diaryEntryId || this.actionPending()) return;
    const confirmed = await this.confirmation.requestConfirmation({
      message: this.copy.removeWatchConfirm,
      confirmLabel: this.copy.removeWatch,
    });
    if (!confirmed || this.actionPending()) return;
    this.runAction(this.api.deleteDiaryEntry(diaryEntryId), () => {
      this.closeDialog();
      this.showToast(this.copy.removed);
      this.reload();
    });
  }

  protected toggleWatchlist(): void {
    const viewer = this.page()?.viewerState;
    if (!viewer || this.actionPending()) return;
    if (viewer.inWatchlist && viewer.watchlistEntryId) {
      this.runAction(this.api.removeFromWatchlist(viewer.watchlistEntryId), () => this.reload());
      return;
    }
    this.runAction(this.api.addToWatchlist(this.tmdbId()), () => {
      this.showToast(this.copy.contentUpdated);
      this.reload();
    });
  }

  protected toggleDropped(): void {
    if (this.actionPending()) return;
    const dropped = this.page()?.viewerState.dropped;
    const action = dropped
      ? this.api.removeDropped(this.tmdbId())
      : this.api.markDropped(this.tmdbId());
    this.runAction(action, () => {
      this.showToast(this.copy.contentUpdated);
      this.reload();
    });
  }

  protected submitComment(): void {
    const text = this.commentDraft().trim();
    const contentId = this.contentId();
    if (!text || text.length > 280 || !contentId || this.commentPending()) return;
    this.commentError.set('');
    this.commentPending.set(true);
    this.requestSubscriptions.add(
      this.api
        .createComment(contentId, {
          text,
          parentCommentId: this.replyTo()?.id ?? null,
          containsSpoiler: this.commentHasSpoiler(),
        })
        .subscribe({
          next: () => {
            this.commentPending.set(false);
            this.commentDraft.set('');
            this.commentHasSpoiler.set(false);
            this.replyTo.set(null);
            this.showToast(this.copy.commentPosted);
            this.loadComments(1);
            this.refreshPageStats();
          },
          error: (error: unknown) => {
            this.commentPending.set(false);
            if (this.handleSessionError(error)) return;
            this.showToast(this.errorMessage(error), 'error');
          },
        }),
    );
  }

  protected onCommentInput(event: Event): void {
    this.commentDraft.set((event.target as HTMLTextAreaElement).value);
  }

  protected setCommentSpoiler(event: Event): void {
    this.commentHasSpoiler.set((event.target as HTMLInputElement).checked);
  }

  protected async deleteComment(comment: ContentComment): Promise<void> {
    if (!this.isOwnComment(comment)) return;
    const confirmed = await this.confirmation.requestConfirmation({
      message: this.copy.commentDeleteConfirm,
      confirmLabel: this.copy.commentDelete,
    });
    if (!confirmed || !this.isOwnComment(comment)) return;
    this.runAction(this.api.deleteComment(comment.id), () => this.loadComments(1));
  }

  protected toggleCommentLike(comment: ContentComment): void {
    this.runAction(this.api.setCommentLike(comment.id, !comment.likedByMe), () => this.loadComments(1));
  }

  protected toggleReviewLike(review: ContentReview): void {
    this.runAction(
      this.api.setReviewLike(review.id, review.source, !review.likedByMe),
      () => this.loadReviews(1),
    );
  }

  protected setReplyTo(comment: ContentComment): void {
    this.replyTo.set(comment);
    document.getElementById('movie-comment-input')?.focus();
  }

  protected clearReply(): void {
    this.replyTo.set(null);
  }

  protected imageUrl(path: string | null | undefined, size: TmdbImageSize = 'w500'): string | null {
    return tmdbImageUrl(path, size);
  }

  protected posterUrl(): string | null {
    const details = this.page()?.details;
    return this.imageUrl(details?.customPosterUrl || details?.posterPath, 'w500');
  }

  protected applyCustomPoster(customPosterUrl: string): void {
    this.page.update((current) => current
      ? { ...current, details: { ...current.details, customPosterUrl } }
      : current);
  }

  protected backdropUrl(): string | null {
    return this.imageUrl(this.page()?.details.backdropPath, 'w1280');
  }

  protected toggleDetails(): void {
    this.detailsExpanded.update((expanded) => !expanded);
  }

  protected crewNamesForRole(movie: ContentPage, role: 'director' | 'writer' | 'producer'): string {
    const keywords: Record<typeof role, string[]> = {
      director: ['director'],
      writer: ['writer', 'screenplay', 'story'],
      producer: ['producer'],
    };
    const names = movie.details.crew
      .filter((person) => person.jobs.some((job) => keywords[role].some((keyword) => job.toLowerCase().includes(keyword))))
      .map((person) => person.name)
      .filter((name, index, allNames) => allNames.indexOf(name) === index);
    if (names.length <= 3) return names.join(', ');
    return `${names.slice(0, 3).join(', ')} + ${names.length - 3}`;
  }

  protected languageName(language: string): string {
    const names: Record<string, string> = {
      de: 'Alemão',
      en: 'Inglês',
      es: 'Espanhol',
      fr: 'Francês',
      it: 'Italiano',
      ja: 'Japonês',
      ko: 'Coreano',
      pt: 'Português',
      zh: 'Chinês',
    };
    const normalized = language.toLowerCase().split('-')[0];
    return names[normalized] ?? language;
  }

  protected providerInitials(name: string): string {
    const first = name.trim().split(/\s+/)[0] ?? '';
    return first.endsWith('+') ? `${first.charAt(0)}+` : first.charAt(0).toUpperCase();
  }

  protected formatDate(value: string | null | undefined): string {
    if (!value) return '';
    const [year, month, day] = value.slice(0, 10).split('-').map(Number);
    if (!year || !month || !day) return '';
    return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' }).format(
      new Date(year, month - 1, day),
    );
  }

  protected formatRuntime(minutes: number | null | undefined): string {
    if (!minutes || minutes < 0) return '';
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    if (hours && rest) return this.copy.runtime.replace('{hours}', String(hours)).replace('{minutes}', String(rest));
    if (hours) return this.copy.hours.replace('{hours}', String(hours));
    return this.copy.minutes.replace('{minutes}', String(rest));
  }

  protected formatNumber(value: number | null | undefined, maximumFractionDigits = 1): string {
    if (value === null || value === undefined) return '—';
    return new Intl.NumberFormat('pt-BR', { maximumFractionDigits }).format(value);
  }

  protected formatRating(value: number | null | undefined): string {
    if (value === null || value === undefined) return '—';
    return new Intl.NumberFormat('pt-BR', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }).format(value);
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

  protected ratingBarHeight(score: number): number {
    const distribution = this.page()?.stats.ratingsDistribution ?? [];
    const count = distribution.find((item) => item.score === score)?.count ?? 0;
    const largest = Math.max(...distribution.map((item) => item.count), 0);
    return largest ? Math.max(2, (count / largest) * 56) : 2;
  }

  protected ratingCount(score: number): number {
    return this.page()?.stats.ratingsDistribution.find((item) => item.score === score)?.count ?? 0;
  }

  protected dateLabel(value: string | null | undefined, template: string): string {
    return template.replace('{date}', this.formatDate(value) || '—');
  }

  protected reviewerName(review: ContentReview): string {
    return review.reviewer.name?.trim() || `@${review.reviewer.username}`;
  }

  protected commentAuthorName(comment: ContentComment): string {
    return comment.user.name?.trim() || `@${comment.user.username}`;
  }

  protected isScoreClearUnsupported(): boolean {
    const originalScore = this.editingDiaryEntry()?.score;
    return this.watchMode() === 'edit' && originalScore !== null && originalScore !== undefined && this.watchForm.controls.score.value === 0;
  }

  protected providerLabel(type: 'flatrate' | 'rent' | 'buy'): string {
    if (type === 'rent') return this.copy.rent;
    if (type === 'buy') return this.copy.buy;
    return this.copy.subscription;
  }

  protected reviewSortChanged(event: Event): void {
    const value = (event.target as HTMLSelectElement).value as ReviewSort;
    this.changeReviewSort(value);
  }

  protected nextReviews(): void {
    if (this.reviewStatus() === 'loading') return;
    const page = this.reviewPage();
    if (page?.hasNext) this.loadReviews(page.page + 1);
  }

  protected nextComments(): void {
    if (this.commentStatus() === 'loading') return;
    const page = this.commentPage();
    if (page?.hasNext) this.loadComments(page.page + 1);
  }

  protected isOwnComment(comment: ContentComment): boolean {
    return this.session.user()?.id === comment.user.id;
  }

  protected canSubmitComment(): boolean {
    const text = this.commentDraft().trim();
    return Boolean(text) && text.length <= 280 && !this.commentPending();
  }

  protected retriesReviews(): void {
    this.loadReviews(1);
  }

  protected retriesComments(): void {
    this.loadComments(1);
  }

  @HostListener('document:keydown.escape', ['$event'])
  protected onDocumentKeydown(event: Event): void {
    if (this.dialog() || event.defaultPrevented) return;
    const menu = this.document.querySelector<HTMLDetailsElement>('.movie-mobile-more-actions[open]');
    if (!menu) return;
    menu.open = false;
    menu.querySelector<HTMLElement>('summary')?.focus();
    event.preventDefault();
  }

  @HostListener('document:click', ['$event'])
  protected onDocumentClick(event: MouseEvent): void {
    if (event.target instanceof Element && event.target.closest('.movie-modal-backdrop')) return;
    const menu = this.document.querySelector<HTMLDetailsElement>('.movie-mobile-more-actions[open]');
    const isWatchedMenuTrigger = event.target instanceof Element
      && event.target.closest('[data-ww-watched-menu-trigger]') !== null;
    if (menu && event.target instanceof Node && !menu.contains(event.target) && !isWatchedMenuTrigger) menu.open = false;
  }

  private runAction<T>(request: Observable<T>, success: () => void): void {
    if (this.actionPending()) return;
    this.actionPending.set(true);
    this.requestSubscriptions.add(
      request.subscribe({
        next: () => {
          this.actionPending.set(false);
          success();
        },
        error: (error: unknown) => {
          this.actionPending.set(false);
          if (this.handleSessionError(error)) return;
          this.showToast(this.errorMessage(error), 'error');
        },
      }),
    );
  }

  private refreshPageStats(): void {
    const contentId = this.contentId();
    if (!contentId) return;
    this.requestSubscriptions.add(
      this.api.getPage(contentId).subscribe({
        next: (page) => this.page.set(page),
        error: (error: unknown) => {
          if (!this.handleSessionError(error)) this.showToast(this.errorMessage(error), 'error');
        },
      }),
    );
  }

  private findMovieItemInList(
    listId: string,
    contentId: string,
    pageNumber: number,
  ): Observable<string | null> {
    return this.api.getListItems(listId, pageNumber).pipe(
      switchMap((response) => {
        const item = response.items.find((candidate) => candidate.content?.id === contentId);
        if (item) return of(item.id);
        return response.itemsHasNext
          ? this.findMovieItemInList(listId, contentId, pageNumber + 1)
          : of(null);
      }),
    );
  }

  private applyDiaryEntry(entry: DiaryEntryRecord): void {
    this.editingDiaryEntry.set(entry);
    this.watchForm.reset({
      watchedDate: entry.watchedDate || this.maxWatchedDate,
      score: entry.score ?? 0,
      comment: entry.comment ?? '',
      watchedInTheater: entry.watchedInTheater ?? false,
      isRewatch: (this.page()?.viewerState.playsCount ?? 0) > 1,
      watchedWith: entry.watchedWith?.map((user) => user.id) ?? [],
    });
    this.watchDate.set(this.watchForm.controls.watchedDate.value);
    const selected = new Date(`${this.watchDate()}T12:00:00Z`);
    this.watchCalendarMonth.set(new Date(selected.getUTCFullYear(), selected.getUTCMonth(), 1));
  }

  private loadDiaryEntryForEdit(diaryEntryId: string): void {
    this.watchDetailsLoading.set(true);
    this.watchDetailsReady.set(false);
    this.watchDetailsError.set('');
    this.watchHydrationSubscription.add(
      this.api.getDiaryEntry(diaryEntryId).subscribe({
        next: (entry) => {
          this.applyDiaryEntry(entry);
          this.watchDetailsLoading.set(false);
          this.watchDetailsReady.set(true);
        },
        error: (error: unknown) => {
          this.watchDetailsLoading.set(false);
          this.watchDetailsError.set(this.copy.diaryLoadError);
          this.handleSessionError(error);
        },
      }),
    );
  }

  private handleSessionError(error: unknown): boolean {
    if (!(error instanceof HttpErrorResponse) || error.status !== 401) return false;
    this.session.clear();
    void this.router.navigateByUrl('/login');
    return true;
  }

  private errorMessage(error: unknown): string {
    if (!(error instanceof HttpErrorResponse)) return this.copy.loadError;
    if (error.status === 0) return this.copy.connectionError;
    if (error.status === 400) return this.copy.invalid;
    if (error.status === 403) return this.copy.forbidden;
    if (error.status === 404) return this.copy.notFound;
    if (error.status === 429) return this.copy.rateLimited;
    if (error.status === 502) return this.copy.unavailable;
    return this.copy.actionUnavailable;
  }

  private showToast(message: string, type: ToastNotificationType = 'success'): void {
    this.toasts[type](message);
  }

  private localDate(date: Date): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  private loadMovieStylesheet(): void {
    const stylesheet = this.renderer.createElement('link') as HTMLLinkElement;
    this.renderer.setAttribute(stylesheet, 'rel', 'stylesheet');
    this.renderer.setAttribute(
      stylesheet,
      'href',
      new URL('styles/movie-content.css', this.document.baseURI).href,
    );
    this.renderer.appendChild(this.document.head, stylesheet);
    this.movieStylesheet = stylesheet;
  }
}
