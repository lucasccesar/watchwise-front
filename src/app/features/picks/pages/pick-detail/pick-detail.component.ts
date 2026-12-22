import { HttpErrorResponse } from '@angular/common/http';
import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { distinctUntilChanged, map, Subscription } from 'rxjs';
import { AuthSessionService } from '../../../../core/session/session.service';
import { ContentImageAction, ContentImageActionSelection, ContentImageActionsComponent, ContentListTarget } from '../../../../shared/components/content-image-actions/content-image-actions.component';
import { ShareCardModel, SharePreviewComponent } from '../../../../shared/components/share-preview/share-preview.component';
import { messageCatalog } from '../../../../shared/i18n/messages';
import { PicksApiService, PicksAnswer, PicksCommentPreview, PicksPickView, PicksTargetPreview } from '../../data-access/picks-api.service';
import { PageSkeletonComponent } from '../../../../shared/components/page-skeleton/page-skeleton.component';
import { CommentItemComponent } from '../../../../shared/components/comment-item/comment-item.component';
import { buildCommentTree } from '../../../../shared/components/comment-item/comment-tree';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { tmdbImageUrl } from '../../../../shared/utils/tmdb-image-url';
import { resolveRating } from '../../../../shared/utils/community-rating';
import { episodeContentNavigationState, episodeContentRoute } from '../../../../shared/utils/episode-content-route';

type PickVisibility = 'PUBLIC' | 'FOLLOWERS' | 'PRIVATE';

@Component({
  selector: 'app-pick-detail',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink, ContentImageActionsComponent, SharePreviewComponent, PageSkeletonComponent, CommentItemComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pick-detail.component.html',
  styleUrl: './pick-detail.component.css',
})
export class PickDetailComponent {
  protected readonly copy = messageCatalog['pt-BR'].pickDetailPage;
  protected readonly templateCopy = messageCatalog['pt-BR'].pickTemplatePage;
  protected readonly picksCopy = messageCatalog['pt-BR'].picksPage;
  protected readonly homeCopy = messageCatalog['pt-BR'].home;
  protected pickId = '';
  protected readonly pick = signal<PicksPickView | null>(null);
  protected readonly comments = signal<PicksCommentPreview[]>([]);
  protected readonly commentThreads = computed(() => buildCommentTree(this.comments()));
  protected readonly commentsTotal = signal(0);
  protected readonly commentsHasNext = signal(false);
  protected readonly commentsLoading = signal(false);
  protected readonly commentsLoadError = signal(false);
  protected readonly status = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly error = signal('');
  protected readonly likedBusy = signal(false);
  protected readonly commentText = signal('');
  protected readonly commentSpoiler = signal(false);
  protected readonly postingComment = signal(false);
  protected readonly selectedVisibility = signal<PickVisibility>('PUBLIC');
  protected readonly savingVisibility = signal(false);
  protected readonly sharePreviewOpen = signal(false);
  protected readonly openMenu = signal('');
  protected readonly imageActions: readonly ContentImageAction[] = [{ id: 'open', label: this.copy.answerUnavailable, icon: 'eye' }];
  protected readonly currentUserId = computed(() => this.session.user()?.id ?? null);
  protected readonly isOwner = computed(() => Boolean(this.pick()?.user.id && this.currentUserId() === this.pick()?.user.id));
  protected readonly totalAnswers = computed(() => this.pick()?.answers.filter((answer) => answer.isAnswered !== false && answer.target).length ?? 0);
  protected readonly shareModel = computed<ShareCardModel>(() => {
    const pick = this.pick();
    const items = (pick?.answers ?? [])
      .filter((answer) => answer.target && answer.isAnswered !== false)
      .map((answer) => ({ title: this.answerLabel(answer), label: answer.name, imageUrl: this.shareImage(answer) }));
    return {
      kind: 'picks',
      title: 'Minhas escolhas',
      subtitle: pick?.picksTemplate.name || this.copy.categories,
      authorName: pick?.user.name || pick?.user.username || 'Watchwise',
      username: pick?.user.username,
      avatarUrl: pick?.user.profilePicture,
      backgroundUrl: items.find((item) => item.imageUrl)?.imageUrl,
      description: pick?.picksTemplate.description,
      items,
    };
  });

  private readonly api = inject(PicksApiService);
  private readonly session = inject(AuthSessionService);
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastNotificationsService);
  private readonly destroyRef = inject(DestroyRef);
  private pickRequest?: Subscription;
  private commentsRequest?: Subscription;
  private commentWrite?: Subscription;
  private likeRequest?: Subscription;
  private commentsPage = 1;

  constructor() {
    inject(ActivatedRoute).paramMap.pipe(
      map(params => params.get('pickId') ?? ''),
      distinctUntilChanged(),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(id => {
      this.commentWrite?.unsubscribe();
      this.likeRequest?.unsubscribe();
      this.pickId = id;
      this.pick.set(null);
      this.likedBusy.set(false);
      this.savingVisibility.set(false);
      this.sharePreviewOpen.set(false);
      this.openMenu.set('');
      this.commentText.set('');
      this.commentSpoiler.set(false);
      this.postingComment.set(false);
      this.load();
    });
  }

  protected load(): void {
    this.pickRequest?.unsubscribe();
    this.commentsRequest?.unsubscribe();
    this.comments.set([]);
    this.commentsPage = 1;
    this.commentsHasNext.set(false);
    this.commentsLoading.set(true);
    this.commentsLoadError.set(false);
    this.commentsTotal.set(0);
    if (!this.pickId) { this.status.set('error'); this.error.set(this.copy.loadError); return; }
    this.status.set('loading'); this.error.set('');
    this.pickRequest = this.api.getPick(this.pickId)
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (pick) => {
        this.pick.set(pick);
        this.selectedVisibility.set(pick.visibility);
        this.status.set('ready');
      },
      error: (error: unknown) => { this.status.set('error'); this.error.set(error instanceof HttpErrorResponse && error.status === 0 ? this.copy.connectionError : this.copy.loadError); },
    });
    this.commentsRequest = this.api.getPickComments(this.pickId, 1, 30)
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: (comments) => {
          this.comments.set(comments.content);
          this.commentsPage = comments.page;
          this.commentsTotal.set(comments.totalElements);
          this.commentsHasNext.set(comments.hasNext);
          this.commentsLoading.set(false);
        },
        error: () => {
          this.commentsLoading.set(false);
          this.commentsLoadError.set(true);
        },
      });
  }

  protected loadMoreComments(): void {
    if (this.status() !== 'ready' || this.commentsLoading() || !this.commentsHasNext()) return;
    this.commentsLoading.set(true);
    this.commentsLoadError.set(false);
    const page = this.commentsPage + 1;
    const totalAtRequest = this.commentsTotal();
    const publicationInFlight = this.postingComment();
    this.commentsRequest = this.api.getPickComments(this.pickId, page, 30)
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: result => {
          this.comments.update(current => {
            const merged = new Map(current.map(comment => [comment.id, comment]));
            for (const comment of result.content) {
              if (!merged.has(comment.id)) merged.set(comment.id, comment);
            }
            return [...merged.values()];
          });
          this.commentsPage = page;
          this.commentsHasNext.set(result.hasNext);
          if (!publicationInFlight && !this.postingComment() && this.commentsTotal() === totalAtRequest) {
            this.commentsTotal.set(result.totalElements);
          }
          this.commentsLoading.set(false);
        },
        error: () => {
          this.commentsLoadError.set(true);
          this.commentsLoading.set(false);
        },
      });
  }

  protected templateRoute(): string[] { return ['/picks/templates', this.pick()?.picksTemplate.id ?? '']; }
  protected authorRoute(): string[] { return ['/users', this.pick()?.user.username ?? '']; }
  protected isLiked(): boolean { return Boolean(this.pick()?.isLikedByViewer); }
  protected toggleLike(): void {
    const pick = this.pick(); if (!pick || this.likedBusy()) return;
    this.likedBusy.set(true);
    const request = pick.isLikedByViewer ? this.api.unlikePick(pick.id) : this.api.likePick(pick.id);
    this.likeRequest = request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.pick.update((current) => current ? { ...current, isLikedByViewer: !current.isLikedByViewer, likesCount: Math.max(0, (current.likesCount ?? 0) + (current.isLikedByViewer ? -1 : 1)) } : current);
        this.likedBusy.set(false);
      },
      error: () => this.likedBusy.set(false),
    });
  }
  protected updateComment(event: Event): void { this.commentText.set((event.target as HTMLTextAreaElement).value); }
  protected updateSpoiler(event: Event): void { this.commentSpoiler.set((event.target as HTMLInputElement).checked); }
  protected postComment(event: Event): void {
    event.preventDefault(); const text = this.commentText().trim(); if (!text || this.postingComment()) return;
    this.postingComment.set(true);
    this.commentWrite = this.api.createPickComment(this.pickId, { text, containsSpoiler: this.commentSpoiler() })
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (comment) => {
        if (!this.comments().some(item => item.id === comment.id)) {
          this.comments.update(items => [comment, ...items]);
        }
        this.commentsTotal.update(total => total + 1);
        this.pick.update(current => current ? { ...current, commentsCount: current.commentsCount + 1 } : current);
        this.commentText.set('');
        this.commentSpoiler.set(false);
        this.postingComment.set(false);
      },
      error: () => { this.postingComment.set(false); this.toasts.error(this.copy.commentError); },
    });
  }
  protected changeVisibility(value: PickVisibility): void { this.selectedVisibility.set(value); }
  protected saveVisibility(): void {
    const pick = this.pick();
    const visibility = this.selectedVisibility();
    if (!pick || !this.isOwner() || this.savingVisibility() || pick.visibility === visibility) return;
    this.savingVisibility.set(true);
    this.api.updatePickVisibility(pick.id, visibility).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        if (this.pick()?.id !== pick.id) return;
        this.pick.update((current) => current ? { ...current, visibility } : current);
        this.savingVisibility.set(false);
        this.toasts.success(this.copy.visibilityUpdated);
      },
      error: () => {
        if (this.pick()?.id !== pick.id) return;
        this.savingVisibility.set(false);
        this.toasts.error(this.copy.visibilityError);
      },
    });
  }
  protected answeredLabel(): string { const item = this.pick(); return item ? this.copy.answered.replace('{answered}', String(item.answeredCategoriesCount)).replace('{total}', String(item.totalCategoriesCount)) : ''; }
  protected date(value: string): string { return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value)); }
  protected visibilityLabel(value: string): string { return value === 'PUBLIC' ? this.copy.public : value === 'FOLLOWERS' ? this.copy.followers : this.copy.private; }
  protected answerLabel(answer: PicksAnswer): string { return answer.preview?.contentCard?.title || answer.preview?.person?.name || this.copy.answerUnavailable; }
  protected answerImage(answer: PicksAnswer): string | null { const preview = answer.preview; return tmdbImageUrl(preview?.contentCard?.customPosterUrl || preview?.contentCard?.posterPath || preview?.person?.profileUrl || preview?.contextCard?.posterPath, 'w500'); }
  protected shareImage(answer: PicksAnswer): string | null {
    const path = this.answerImage(answer);
    return tmdbImageUrl(path, 'w500');
  }
  protected shareLink(): string { return `${window.location.origin}/picks/${encodeURIComponent(this.pickId)}`; }
  protected answerRating(answer: PicksAnswer): string | null { const card = answer.preview?.contentCard; const rating = resolveRating(card?.stats?.averageScore, card?.tmdbVoteAverage).value; return rating === null ? null : new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(rating); }
  protected answerRatingLabel(answer: PicksAnswer): string { const rating = this.answerRating(answer); if (!rating) return ''; const card = answer.preview?.contentCard; const source = resolveRating(card?.stats?.averageScore, card?.tmdbVoteAverage).source; return `${source === 'tmdb' ? this.homeCopy.tmdbRating : this.homeCopy.communityAverage}: ${rating}`; }
  protected answerMenuKey(answer: PicksAnswer): string { return `${this.pickId}:${answer.categoryId}`; }
  protected listTargetForAnswer(answer: PicksAnswer): ContentListTarget | null { return this.listTargetForContent(answer.preview?.contentCard); }
  protected listTargetForContent(content: PicksTargetPreview['contentCard'] | undefined): ContentListTarget | null {
    if (!content) return null;
    if (content.type === 'MOVIE' && content.tmdbId) return { type: 'MOVIE', tmdbId: content.tmdbId, contentId: content.contentId };
    if (content.type === 'SERIES' && (content.tmdbId || content.seriesTmdbId)) return { type: 'SERIES', tmdbId: content.tmdbId || content.seriesTmdbId!, contentId: content.contentId };
    if (content.type === 'SEASON' && content.seriesTmdbId && content.seasonNumber != null) return { type: 'SEASON', seriesTmdbId: content.seriesTmdbId, seasonNumber: content.seasonNumber, contentId: content.contentId };
    if (content.type === 'EPISODE' && content.seriesTmdbId && content.seasonNumber != null && content.episodeNumber != null) return { type: 'EPISODE', seriesTmdbId: content.seriesTmdbId, seasonNumber: content.seasonNumber, episodeNumber: content.episodeNumber, contentId: content.contentId };
    return null;
  }
  protected menuExpanded(answer: PicksAnswer): boolean { return this.openMenu() === this.answerMenuKey(answer); }
  protected toggleAnswerMenu(answer: PicksAnswer, event: MouseEvent): void { event.stopPropagation(); const key = this.answerMenuKey(answer); this.openMenu.update((current) => current === key ? '' : key); }
  protected answerAction(answer: PicksAnswer, event: ContentImageActionSelection): void {
    this.openMenu.set('');
    if (event.action.id !== 'open') return;
    const content = answer.preview?.contentCard;
    const route = this.answerRoute(answer);
    if (!route) return;
    if (content?.type === 'EPISODE') void this.router.navigate(route, { state: episodeContentNavigationState(content.contentId) });
    else void this.router.navigate(route);
  }
  protected answerRoute(answer: PicksAnswer): string[] | null {
    const content = answer.preview?.contentCard;
    const reference = answer.target?.content ?? answer.target?.contextContent;
    if (content?.tmdbId && content.type === 'MOVIE') return ['/content/movie', content.tmdbId];
    if (content?.tmdbId && content.type === 'SERIES') return ['/content/series', content.tmdbId];
    if (content?.type === 'EPISODE') return episodeContentRoute(content);
    if (content?.type === 'SEASON' && content.seriesTmdbId && content.seasonNumber !== null) return ['/content/series', content.seriesTmdbId, 'season', String(content.seasonNumber)];
    if (reference?.type === 'EPISODE') return episodeContentRoute(reference);
    if (content?.seriesTmdbId) return ['/content/series', content.seriesTmdbId];
    return null;
  }
  protected answerNavigationState(answer: PicksAnswer): { contentId: string } | undefined {
    const content = answer.preview?.contentCard;
    return content?.type === 'EPISODE' ? episodeContentNavigationState(content.contentId) : undefined;
  }
  protected optionActionLabel(answer: PicksAnswer): string { return this.templateCopy.optionActions.replace('{name}', this.answerLabel(answer)); }
  protected commentUser(comment: PicksCommentPreview): string { return comment.user.name || comment.user.username || this.copy.unknownUser; }
  protected initials(value: string): string { return value.trim().slice(0, 1).toLocaleUpperCase('pt-BR') || 'W'; }
  protected focusContent(event: MouseEvent): void { event.stopPropagation(); }
}
