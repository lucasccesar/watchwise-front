import { HttpErrorResponse } from '@angular/common/http';
import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink, ActivatedRoute } from '@angular/router';
import { distinctUntilChanged, finalize, map, shareReplay, Subscription } from 'rxjs';
import { ContentImageAction, ContentImageActionSelection, ContentImageActionsComponent, ContentListTarget } from '../../../../shared/components/content-image-actions/content-image-actions.component';
import { messageCatalog } from '../../../../shared/i18n/messages';
import { PicksApiService, PicksAnswer, PicksCommentPreview, PicksOptionView, PicksOptionViewPage, PicksTemplateDetail, PicksTemplatePickView } from '../../data-access/picks-api.service';
import { PageSkeletonComponent } from '../../../../shared/components/page-skeleton/page-skeleton.component';
import { CommentItemComponent } from '../../../../shared/components/comment-item/comment-item.component';
import { buildCommentTree } from '../../../../shared/components/comment-item/comment-tree';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { tmdbImageUrl } from '../../../../shared/utils/tmdb-image-url';
import { resolveRating } from '../../../../shared/utils/community-rating';
import { episodeContentNavigationState, episodeContentRoute } from '../../../../shared/utils/episode-content-route';

type PickTemplateStatus = 'loading' | 'ready' | 'error';
type CommunitySort = 'RECENT' | 'POPULAR';

@Component({
  selector: 'app-pick-template',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink, ContentImageActionsComponent, PageSkeletonComponent, CommentItemComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pick-template.component.html',
  styleUrl: './pick-template.component.css',
})
export class PickTemplateComponent {
  protected readonly copy = messageCatalog['pt-BR'].pickTemplatePage;
  protected readonly picksCopy = messageCatalog['pt-BR'].picksPage;
  protected readonly homeCopy = messageCatalog['pt-BR'].home;
  protected templateId = '';
  protected readonly status = signal<PickTemplateStatus>('loading');
  protected readonly detail = signal<PicksTemplateDetail | null>(null);
  protected readonly myPicks = signal<PicksTemplatePickView[]>([]);
  protected readonly myPicksStatus = signal<PickTemplateStatus>('loading');
  protected readonly communityPicks = signal<PicksTemplatePickView[]>([]);
  protected readonly communityStatus = signal<PickTemplateStatus>('loading');
  protected readonly comments = signal<PicksCommentPreview[]>([]);
  protected readonly commentsStatus = signal<PickTemplateStatus>('loading');
  protected readonly commentThreads = computed(() => buildCommentTree(this.comments()));
  protected readonly optionPages = signal<ReadonlyMap<string, PicksOptionViewPage>>(new Map());
  protected readonly optionViews = computed(() => new Map(
    [...this.optionPages()].map(([categoryId, page]) => [categoryId, page.content]),
  ));
  protected readonly loadingOptionPages = signal<ReadonlySet<string>>(new Set());
  protected readonly loadingOptionViews = signal<ReadonlySet<string>>(new Set());
  protected readonly communitySort = signal<CommunitySort>('RECENT');
  protected readonly likesBusy = signal(false);
  protected readonly busyPickIds = signal<ReadonlySet<string>>(new Set());
  protected readonly commentText = signal('');
  protected readonly commentSpoiler = signal(false);
  protected readonly postingComment = signal(false);
  protected readonly error = signal('');
  protected readonly optionActions: readonly ContentImageAction[] = [{ id: 'open-option', label: this.copy.openOption, icon: 'eye' }];
  protected readonly categoryGroups = computed(() => ({
    primary: (this.detail()?.categories ?? []).filter((category) => category.group === 'PRIMARY').sort((a, b) => a.displayOrder - b.displayOrder),
    secondary: (this.detail()?.categories ?? []).filter((category) => category.group === 'SECONDARY').sort((a, b) => a.displayOrder - b.displayOrder),
  }));

  private readonly api = inject(PicksApiService);
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastNotificationsService);
  private readonly destroyRef = inject(DestroyRef);
  private loading?: Subscription;
  private communityRefresh?: Subscription;
  private readonly optionPageRequests = new Map<string, Subscription>();
  private optionCategoryOrder: string[] = [];
  private templateLoaded = false;
  private initialSectionsPending = 0;

  constructor() {
    inject(ActivatedRoute).paramMap.pipe(
      map((params) => params.get('templateId') ?? ''),
      distinctUntilChanged(),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((templateId) => {
      this.templateId = templateId;
      this.communitySort.set('RECENT');
      this.activeOptionMenu.set('');
      this.likesBusy.set(false);
      this.busyPickIds.set(new Set());
      this.commentText.set('');
      this.commentSpoiler.set(false);
      this.postingComment.set(false);
      if (templateId) this.load();
      else {
        this.loading?.unsubscribe();
        this.communityRefresh?.unsubscribe();
        this.cancelOptionPages();
        void this.router.navigateByUrl('/picks');
      }
    });
  }

  protected load(): void {
    this.loading?.unsubscribe();
    this.communityRefresh?.unsubscribe();
    this.cancelOptionPages();
    this.status.set('loading'); this.error.set('');
    this.templateLoaded = false;
    this.initialSectionsPending = 3;
    this.detail.set(null);
    this.optionPages.set(new Map());
    this.myPicks.set([]); this.myPicksStatus.set('loading');
    this.communityPicks.set([]); this.communityStatus.set('loading');
    this.comments.set([]); this.commentsStatus.set('loading');
    this.loadingOptionViews.set(new Set());
    const template$ = this.api.getTemplate(this.templateId).pipe(
      shareReplay({ bufferSize: 1, refCount: true }),
    );
    this.loading = new Subscription();
    this.loading.add(template$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (template) => { this.detail.set(template); this.templateLoaded = true; this.completeInitialSection(); this.loadOptionViews(template); },
      error: (error: unknown) => this.failInitialLoad(error),
    }));
    this.loading.add(this.api.getMyTemplatePicks(this.templateId, 1, 10).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: mine => { this.myPicks.set(mine.content); this.myPicksStatus.set('ready'); this.completeInitialSection(); },
      error: error => { this.myPicksStatus.set('error'); this.failInitialLoad(error); },
    }));
    this.loading.add(this.api.getTemplatePicks(this.templateId, { page: 1, size: 10, sort: this.communitySort() }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: community => { this.communityPicks.set(community.content); this.communityStatus.set('ready'); this.completeInitialSection(); },
      error: error => { this.communityStatus.set('error'); this.failInitialLoad(error); },
    }));
    this.loading.add(this.api.getTemplateComments(this.templateId, 1, 20).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: comments => { this.comments.set(comments.content); this.commentsStatus.set('ready'); this.completeInitialSection(); },
      error: error => { this.commentsStatus.set('error'); this.failInitialLoad(error); },
    }));
  }

  protected refreshCommunity(sort: CommunitySort): void {
    this.communityRefresh?.unsubscribe();
    this.communitySort.set(sort);
    this.communityStatus.set('loading');
    this.communityRefresh = this.api.getTemplatePicks(this.templateId, { page: 1, size: 10, sort })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (page) => { this.communityPicks.set(page.content); this.communityStatus.set('ready'); },
        error: () => { this.communityStatus.set('error'); this.error.set(this.copy.communityLoadError); },
      });
  }
  protected template(): PicksTemplateDetail | null { return this.detail(); }
  protected creatorName(template: PicksTemplateDetail): string { return template.creator?.name || template.creator?.username || this.picksCopy.unknownCreator; }
  protected authorRoute(template: PicksTemplateDetail): string[] { return ['/users', template.creator?.username ?? '']; }
  protected answerTemplateRoute(): string[] { return ['/picks/templates', this.templateId, 'new']; }
  protected pickRoute(pick: PicksTemplatePickView): string[] { return ['/picks', pick.id]; }
  protected pickLabel(pick: PicksTemplatePickView): string { return this.copy.pickBy.replace('{username}', pick.user?.username ?? ''); }
  protected formatDate(value: string | null): string { return value ? new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value)) : ''; }
  protected visibilityLabel(value: string): string { return value === 'PUBLIC' ? this.copy.public : value === 'FOLLOWERS' ? this.copy.followers : this.copy.private; }
  protected answeredCount(pick: PicksTemplatePickView): string { return this.copy.answersCount.replace('{count}', String(pick.answeredCategoriesCount)); }
  protected isLiked(): boolean { return Boolean(this.detail()?.isLikedByViewer); }
  protected toggleLike(): void {
    const detail = this.detail(); if (!detail || this.likesBusy()) return;
    this.likesBusy.set(true);
    const request = detail.isLikedByViewer ? this.api.unlikeTemplate(detail.id) : this.api.likeTemplate(detail.id);
    request.subscribe({
      next: () => {
        if (this.templateId !== detail.id) return;
        this.detail.update((current) => current ? {
          ...current,
          isLikedByViewer: !current.isLikedByViewer,
          likesCount: Math.max(0, (current.likesCount ?? 0) + (current.isLikedByViewer ? -1 : 1)),
        } : current);
        this.likesBusy.set(false);
      },
      error: () => { if (this.templateId === detail.id) this.likesBusy.set(false); },
    });
  }
  protected togglePickLike(pick: PicksTemplatePickView): void {
    if (this.busyPickIds().has(pick.id)) return;
    this.busyPickIds.update((current) => new Set(current).add(pick.id));
    const request = pick.isLikedByViewer ? this.api.unlikePick(pick.id) : this.api.likePick(pick.id);
    const templateId = this.templateId;
    request.subscribe({
      next: () => {
        if (this.templateId !== templateId) return;
        this.busyPickIds.update((current) => { const next = new Set(current); next.delete(pick.id); return next; });
        this.communityPicks.update((items) => items.map((item) => item.id === pick.id ? {
          ...item,
          isLikedByViewer: !item.isLikedByViewer,
          likesCount: Math.max(0, (item.likesCount ?? 0) + (item.isLikedByViewer ? -1 : 1)),
        } : item));
      },
      error: () => {
        if (this.templateId === templateId) this.busyPickIds.update((current) => { const next = new Set(current); next.delete(pick.id); return next; });
      },
    });
  }
  protected optionPoster(option: PicksOptionView): string | null { const card = option.preview?.contentCard; return tmdbImageUrl(card?.customPosterUrl || card?.posterPath || option.preview?.person?.profileUrl, 'w342'); }
  protected optionRating(option: PicksOptionView): string | null {
    const card = option.preview?.contentCard;
    const value = resolveRating(card?.stats?.averageScore, card?.tmdbVoteAverage).value;
    return value === null || value === undefined ? null : new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value);
  }
  protected optionRatingLabel(option: PicksOptionView): string { const value = this.optionRating(option); if (!value) return ''; const card = option.preview?.contentCard; const source = resolveRating(card?.stats?.averageScore, card?.tmdbVoteAverage).source; return `${source === 'tmdb' ? this.homeCopy.tmdbRating : this.homeCopy.communityAverage}: ${value}`; }
  protected optionLabel(option: PicksOptionView): string { return option.preview?.contentCard?.title || option.preview?.person?.name || this.copy.optionUnavailable; }
  protected optionRoute(option: PicksOptionView): string[] | null {
    const card = option.preview?.contentCard;
    const reference = option.target.content ?? option.target.contextContent;
    if (card?.type === 'MOVIE' && card.tmdbId) return ['/content/movie', card.tmdbId];
    if (card?.type === 'SERIES' && card.tmdbId) return ['/content/series', card.tmdbId];
    if (card?.type === 'EPISODE') return episodeContentRoute(card);
    if (card?.type === 'SEASON' && card.seriesTmdbId && card.seasonNumber !== null) return ['/content/series', card.seriesTmdbId, 'season', String(card.seasonNumber)];
    if (reference?.type === 'EPISODE') return episodeContentRoute(reference);
    return null;
  }
  protected optionNavigationState(option: PicksOptionView): { contentId: string } | undefined {
    const card = option.preview?.contentCard;
    return card?.type === 'EPISODE' ? episodeContentNavigationState(card.contentId) : undefined;
  }
  protected optionMenuKey(option: PicksOptionView): string { return `${this.templateId}:${option.id}`; }
  protected optionMenuKeyFor(option: PicksOptionView): string { return this.activeOptionMenu() === this.optionMenuKey(option) ? this.optionMenuKey(option) : ''; }
  protected listTargetForOption(option: PicksOptionView): ContentListTarget | null {
    const content = option.preview.contentCard;
    if (!content) return null;
    if (content.type === 'MOVIE' && content.tmdbId) return { type: 'MOVIE', tmdbId: content.tmdbId, contentId: content.contentId };
    if (content.type === 'SERIES' && (content.tmdbId || content.seriesTmdbId)) return { type: 'SERIES', tmdbId: content.tmdbId || content.seriesTmdbId!, contentId: content.contentId };
    if (content.type === 'SEASON' && content.seriesTmdbId && content.seasonNumber != null) return { type: 'SEASON', seriesTmdbId: content.seriesTmdbId, seasonNumber: content.seasonNumber, contentId: content.contentId };
    if (content.type === 'EPISODE' && content.seriesTmdbId && content.seasonNumber != null && content.episodeNumber != null) return { type: 'EPISODE', seriesTmdbId: content.seriesTmdbId, seasonNumber: content.seasonNumber, episodeNumber: content.episodeNumber, contentId: content.contentId };
    return null;
  }
  protected readonly activeOptionMenu = signal('');
  protected toggleOptionMenu(option: PicksOptionView, event: MouseEvent): void { event.stopPropagation(); const key = this.optionMenuKey(option); this.activeOptionMenu.update((current) => current === key ? '' : key); }
  protected optionAction(option: PicksOptionView, selection: ContentImageActionSelection): void {
    this.activeOptionMenu.set('');
    if (selection.action.id !== 'open-option') return;
    const card = option.preview.contentCard;
    const route = this.optionRoute(option);
    if (!route) return;
    if (card?.type === 'EPISODE') void this.router.navigate(route, { state: episodeContentNavigationState(card.contentId) });
    else void this.router.navigate(route);
  }
  protected submitComment(event: Event): void {
    event.preventDefault(); const text = this.commentText().trim();
    if (!text || this.postingComment()) return;
    this.postingComment.set(true);
    const templateId = this.templateId;
    this.api.createTemplateComment(templateId, { text, containsSpoiler: this.commentSpoiler() }).subscribe({
      next: (comment) => {
        if (this.templateId !== templateId) return;
        this.comments.update((items) => [comment, ...items]); this.commentText.set(''); this.commentSpoiler.set(false); this.postingComment.set(false);
      },
      error: () => {
        if (this.templateId !== templateId) return;
        this.postingComment.set(false); this.toasts.error(this.copy.commentError);
      },
    });
  }
  protected updateComment(event: Event): void { this.commentText.set((event.target as HTMLTextAreaElement).value); }
  protected toggleSpoiler(event: Event): void { this.commentSpoiler.set((event.target as HTMLInputElement).checked); }
  protected commentUserName(comment: PicksCommentPreview): string { return comment.user?.name || comment.user?.username || this.copy.unknownUser; }
  protected commentTime(comment: PicksCommentPreview): string { return this.formatDate(comment.createdAt); }
  protected progressLabel(pick: PicksTemplatePickView): string { return this.copy.progress.replace('{answered}', String(pick.answeredCategoriesCount)).replace('{total}', String(pick.totalCategoriesCount)); }
  protected previewAnswers(pick: PicksTemplatePickView): PicksAnswer[] { return pick.answeredCategories.slice(0, 3); }

  protected loadMoreOptions(categoryId: string): void {
    const current = this.optionPages().get(categoryId);
    if (!current?.hasNext || this.loadingOptionPages().has(categoryId) || this.status() !== 'ready') return;

    this.loadingOptionPages.update(ids => new Set(ids).add(categoryId));
    const request = this.api.getTemplateOptionViews(this.templateId, categoryId, current.page + 1).pipe(
      takeUntilDestroyed(this.destroyRef),
      finalize(() => {
        this.optionPageRequests.delete(categoryId);
        this.loadingOptionPages.update(ids => {
          const remaining = new Set(ids);
          remaining.delete(categoryId);
          return remaining;
        });
      }),
    ).subscribe({
      next: page => {
        const loaded = new Set(current.content.map(option => option.id));
        const additional = page.content.filter(option => {
          if (loaded.has(option.id)) return false;
          loaded.add(option.id);
          return true;
        });
        this.optionPages.update(pages => new Map(pages).set(categoryId, {
          ...page,
          content: [...current.content, ...additional],
        }));
      },
      error: () => this.toasts.error(this.copy.optionsLoadError),
    });
    if (!request.closed) this.optionPageRequests.set(categoryId, request);
  }

  private cancelOptionPages(): void {
    for (const request of this.optionPageRequests.values()) request.unsubscribe();
  }

  private completeInitialSection(): void {
    this.initialSectionsPending = Math.max(0, this.initialSectionsPending - 1);
    if (this.templateLoaded && this.initialSectionsPending === 0) this.status.set('ready');
  }

  private failInitialLoad(error: unknown): void {
    this.loading?.unsubscribe();
    this.optionPages.set(new Map());
    this.detail.set(null);
    this.status.set('error');
    this.error.set(error instanceof HttpErrorResponse && error.status === 0 ? this.copy.connectionError : this.copy.loadError);
  }

  private loadOptionViews(template: PicksTemplateDetail): void {
    const fixed = template.categories.filter((category) => category.optionMode === 'FIXED' && category.options?.length);
    this.optionCategoryOrder = fixed.map((category) => category.id);
    this.loadingOptionViews.set(new Set(this.optionCategoryOrder));
    for (const category of fixed) {
      const request = this.api.getTemplateOptionViews(template.id, category.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: page => {
          this.optionPages.update(current => {
            const next = new Map(current).set(category.id, page);
            return new Map(this.optionCategoryOrder.filter(id => next.has(id)).map(id => [id, next.get(id)!]));
          });
          this.loadingOptionViews.update(ids => { const next = new Set(ids); next.delete(category.id); return next; });
        },
        error: () => {
          this.loadingOptionViews.update(ids => { const next = new Set(ids); next.delete(category.id); return next; });
          this.toasts.error(this.copy.optionsLoadError);
        },
      });
      this.loading?.add(request);
    }
  }
}
