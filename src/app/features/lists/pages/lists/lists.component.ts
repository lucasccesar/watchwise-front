import { ListOrderLayoutComponent } from '../../components/list-order-layout/list-order-layout.component';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, ViewChild, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { readViewOption, readViewPage, writeViewQuery } from '../../../../shared/utils/view-query-state';
import { CdkDrag, CdkDropList, type CdkDragDrop } from '@angular/cdk/drag-drop';
import { finalize, Subscription } from 'rxjs';
import { ListsApiService, ListCardPreview, ListItemType, ListOrderItem, ListSource, UserListCard } from '../../data-access/lists-api.service';
import { OrderSessionController } from '../../data-access/order-session.controller';
import { AuthSessionService } from '../../../../core/session/session.service';
import { listDetailPageMessages, listsMessages } from '../../../../shared/i18n/catalogs/lists.messages';
import { homeMessages } from '../../../../shared/i18n/catalogs/home.messages';
import { ModalFocusDirective } from '../../../../shared/directives/modal-focus.directive';
import { TooltipWhenTruncatedDirective } from '../../../../shared/directives/tooltip-when-truncated.directive';
import { ShareCardModel, SharePreviewComponent } from '../../../../shared/components/share-preview/share-preview.component';
import { ResponsiveBannerComponent } from '../../../../shared/components/responsive-banner/responsive-banner.component';
import { ListSkeletonComponent } from '../../../../shared/components/page-skeleton/skeletons/list-skeleton.component';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { CheckIconComponent } from '../../../../shared/components/check-icon/check-icon.component';
import { tmdbImageUrl } from '../../../../shared/utils/tmdb-image-url';

type ListMenu = 'source' | 'type' | 'sort' | null;
type ListsPageSource = Exclude<ListSource, 'ALL'>;
type ListSort = 'updatedAt' | 'rank' | 'name' | 'likesCount' | 'itemsCount' | 'commentsCount';

@Component({
  selector: 'app-lists',
  standalone: true,
  imports: [ListOrderLayoutComponent, RouterLink, CdkDrag, CdkDropList, ResponsiveBannerComponent, ListSkeletonComponent, ModalFocusDirective, TooltipWhenTruncatedDirective, SharePreviewComponent, CheckIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './lists.component.html',
  styleUrl: './lists.component.css',
})
export class ListsComponent implements OnDestroy {
  @ViewChild('reorderSentinel') set reorderSentinel(ref: ElementRef<HTMLElement> | undefined) {
    this.orderSession.observe(ref?.nativeElement);
  }

  @ViewChild('activeListCardMenu') set activeListCardMenu(ref: ElementRef<HTMLElement> | undefined) {
    const menu = ref?.nativeElement;
    const view = menu?.ownerDocument.defaultView;
    const trigger = menu?.previousElementSibling;
    if (!menu || !view || !trigger) return;
    const navigation = menu.ownerDocument.querySelector<HTMLElement>('.mobile-bottom-navigation');
    const navigationTop = navigation?.getBoundingClientRect().top ?? view.innerHeight;
    const visibleBottom = navigationTop > 0 ? Math.min(navigationTop, view.innerHeight) : view.innerHeight;
    const menuBounds = menu.getBoundingClientRect();
    menu.classList.toggle('list-card-menu--above',
      menuBounds.bottom > visibleBottom && trigger.getBoundingClientRect().top >= menuBounds.height);
  }

  protected readonly copy = listsMessages;
  protected readonly detailCopy = listDetailPageMessages;
  protected readonly homeCopy = homeMessages;
  private readonly route = inject(ActivatedRoute);
  protected readonly isCommunity = this.route.snapshot.data['mode'] === 'community';
  protected readonly status = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly error = signal('');
  protected readonly heroBackdropPath = signal<string | null | undefined>(undefined);
  protected readonly heroBackdropLoading = signal(true);
  protected readonly heroBackdropFailed = signal(false);
  protected readonly pageData = signal<import('../../data-access/lists-api.service').UserListCardPage | null>(null);
  protected readonly page = signal(1);
  protected readonly source = signal<ListsPageSource>('OWNED');
  protected readonly itemType = signal<ListItemType | null>(null);
  protected readonly sort = signal<ListSort>(this.isCommunity ? 'likesCount' : 'rank');
  protected readonly sortDirection = signal<'asc' | 'desc'>(this.isCommunity ? 'desc' : 'asc');
  protected readonly activeMenu = signal<ListMenu>(null);
  protected readonly activeCardMenu = signal<string | null>(null);
  protected readonly sharePreviewTarget = signal<UserListCard | null>(null);
  protected readonly sharePreviewReturnFocusTarget = signal<HTMLElement | null>(null);
  protected readonly deleteListTarget = signal<UserListCard | null>(null);
  protected readonly deleteListReturnFocusTarget = signal<HTMLElement | null>(null);
  protected readonly deletingList = signal(false);
  protected readonly likingListIds = signal<ReadonlySet<string>>(new Set());
  protected readonly activePreviewListId = signal<string | null>(null);
  protected readonly activePreviewIndex = signal<number | null>(null);
  protected readonly reorderMode = signal(false);
  protected readonly reorderDragStartDelay = { touch: 150, mouse: 0 };
  protected readonly totalPages = computed(() => Math.max(1, this.pageData()?.totalPages ?? 1));
  protected readonly pageNumbers = computed(() => Array.from({ length: this.totalPages() }, (_, index) => index + 1));
  private readonly api = inject(ListsApiService);
  private readonly session = inject(AuthSessionService);
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastNotificationsService);
  private readonly orderSession = new OrderSessionController<ListOrderItem>({
    fetchPage: (cursor) => this.api.getOwnedListOrder(cursor),
    saveMoves: (request) => this.api.updateOwnedListOrder(request),
    onConflict: () => this.toasts.error(this.copy.reorderConflict),
    onSaveError: () => this.toasts.error(this.copy.reorderError),
    onSaved: (complete) => {
      if (!complete) {
        this.toasts.success(this.copy.orderSavedContinue);
        return;
      }
      this.toasts.success(this.copy.orderSaved);
      this.finishReorderMode();
      this.load(true);
    },
  });
  protected readonly reorderDraft = this.orderSession.draft;
  protected readonly orderCursor = this.orderSession.nextCursor;
  protected readonly reorderLoading = this.orderSession.loading;
  protected readonly reorderError = this.orderSession.error;
  protected readonly selectedOrderId = this.orderSession.selectedId;
  protected readonly savingOrder = this.orderSession.saving;
  protected readonly reorderHasChanges = this.orderSession.hasChanges;
  private request?: Subscription;
  private deleteRequest?: Subscription;
  private deleteOutcomeUnknownFor?: string;
  private previousReorderState: { source: ListsPageSource; itemType: ListItemType | null; sort: ListSort; direction: 'asc' | 'desc'; page: number } | null = null;

  constructor() {
    let viewInitialized = false;
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe(query => {
      const defaultSort = this.isCommunity ? 'likesCount' : 'rank';
      const source = this.isCommunity ? 'OWNED' :
        readViewOption(query.get('source'), ['OWNED', 'LIKED'] as const, 'OWNED');
      const sorts = source === 'OWNED' && !this.isCommunity
        ? ['updatedAt', 'rank', 'name', 'likesCount', 'itemsCount', 'commentsCount'] as const
        : ['name', 'likesCount', 'itemsCount', 'commentsCount'] as const;
      const page = readViewPage(query.get('page'));
      const itemType = readViewOption(query.get('type'), ['MOVIE', 'SERIES', 'SEASON', 'EPISODE', 'LIST'] as const);
      const sort = readViewOption(query.get('sort'), sorts, source === 'LIKED' ? 'likesCount' : defaultSort);
      const direction = sort === 'rank' ? 'asc' :
        readViewOption(query.get('direction'), ['asc', 'desc'] as const, this.isCommunity || source === 'LIKED' ? 'desc' : 'asc');
      if (this.reorderMode()) {
        this.previousReorderState = { source, itemType, sort, direction, page };
        return;
      }
      if (viewInitialized && this.page() === page && this.source() === source && this.itemType() === itemType
        && this.sort() === sort && this.sortDirection() === direction) return;
      viewInitialized = true;
      this.page.set(page);
      this.source.set(source);
      this.itemType.set(itemType);
      this.sort.set(sort);
      this.sortDirection.set(direction);
      this.load();
    });
  }

  ngOnDestroy(): void {
    this.request?.unsubscribe();
    this.deleteRequest?.unsubscribe();
    this.orderSession.clear();
  }

  protected onHeroBackdropLoaded(): void {
    this.heroBackdropLoading.set(false);
  }

  protected onHeroBackdropError(): void {
    this.heroBackdropFailed.set(true);
    this.heroBackdropLoading.set(false);
  }

  protected load(preserveExisting = false): void {
    if (!this.session.user()) {
      void this.router.navigateByUrl('/login');
      return;
    }
    this.request?.unsubscribe();
    const keepCurrentView = preserveExisting && this.status() === 'ready' && this.pageData() !== null;
    if (!keepCurrentView) {
      this.status.set('loading');
      this.heroBackdropPath.set(undefined);
      this.heroBackdropLoading.set(true);
      this.heroBackdropFailed.set(false);
      this.error.set('');
    }
    const options = { page: this.page(), itemType: this.itemType() ?? undefined };
    const selectedSort = this.sort();
    const omitDefaultSort = selectedSort === 'updatedAt' && this.isCommunity;
    const request = this.isCommunity
      ? this.api.getCommunityLists({ ...options, sortBy: this.communitySort() })
      : this.api.getMyLists({
          ...options,
          source: this.source(),
          sortBy: omitDefaultSort ? undefined : selectedSort,
          sortDirection: this.sortDirection(),
        });
    this.request = request.subscribe({
      next: (page) => {
        const lastPage = Math.max(1, page.totalPages);
        if (options.page > lastPage) {
          void writeViewQuery(this.router, this.route, { page: lastPage === 1 ? null : lastPage }, true);
          return;
        }
        const backdropPath = page.backdropPath ?? null;
        if (!keepCurrentView || backdropPath !== this.heroBackdropPath()) {
          this.heroBackdropPath.set(backdropPath);
          this.heroBackdropLoading.set(backdropPath === null || Boolean(backdropPath?.trim()));
          this.heroBackdropFailed.set(false);
        }
        this.pageData.set(page);
        this.status.set('ready');
      },
      error: (error: unknown) => {
        if (keepCurrentView) {
          this.toasts.error(this.homeCopy.genericError);
          return;
        }
        this.heroBackdropLoading.set(false);
        this.status.set('error');
        this.error.set(error instanceof HttpErrorResponse && error.status === 0 ? this.homeCopy.actionConnectionError : this.homeCopy.genericError);
      },
    });
  }

  protected retryLoad(): void {
    if (this.reorderMode()) this.loadMoreOrder();
    else this.load();
  }

  protected selectSource(source: ListsPageSource): void {
    const needsNewSort = source === 'LIKED' && (this.sort() === 'rank' || this.sort() === 'updatedAt');
    this.updateFilters(needsNewSort ? { source, sort: 'likesCount', direction: 'desc' } : { source });
  }
  protected selectType(type: ListItemType | null): void { this.updateFilters({ type }); }
  protected selectSort(sort: ListSort): void {
    if ((sort === 'rank' || sort === 'updatedAt') && (this.isCommunity || this.source() !== 'OWNED')) return;
    this.updateFilters(sort === 'rank' ? { sort, direction: 'asc' } : { sort });
  }
  protected toggleDirection(): void { this.updateFilters({ direction: this.sortDirection() === 'asc' ? 'desc' : 'asc' }); }
  protected toggleMenu(menu: Exclude<ListMenu, null>): void { this.activeMenu.update((active) => active === menu ? null : menu); }
  protected toggleCardMenu(id: string): void { this.activeCardMenu.update((active) => active === id ? null : id); }
  protected openSharePreview(list: UserListCard, event: MouseEvent): void {
    event.stopPropagation();
    this.sharePreviewReturnFocusTarget.set(this.cardMenuTrigger(event));
    this.activeCardMenu.set(null);
    this.sharePreviewTarget.set(list);
  }
  protected closeSharePreview(): void { this.sharePreviewTarget.set(null); }
  protected shareModel(list: UserListCard): ShareCardModel {
    const items = list.previewCards.slice(0, 5).map((card) => ({
      title: card.title || this.copy.titleUnavailable,
      label: card.title || this.copy.titleUnavailable,
      imageUrl: this.previewPoster(card),
    }));
    const previewItems = items.length ? items : list.nestedListPreviews.slice(0, 5).map((nested) => ({ title: nested.name, label: nested.name, imageUrl: null }));
    return {
      kind: 'list',
      title: list.name,
      subtitle: `Lista de @${list.user.username}`,
      description: list.description,
      authorName: list.user.name || list.user.username,
      username: list.user.username,
      avatarUrl: list.user.profilePicture,
      backgroundUrl: previewItems.find((item) => item.imageUrl)?.imageUrl,
      itemCount: list.itemsCount,
      items: previewItems,
    };
  }
  protected shareUrl(list: UserListCard): string { return `${window.location.origin}/lists/${encodeURIComponent(list.id)}`; }
  protected editList(list: UserListCard): void {
    if (!list.ownedByMe) return;
    this.activeCardMenu.set(null);
    void this.router.navigate(['/lists', list.id, 'edit']);
  }
  protected requestDeleteList(list: UserListCard, event: MouseEvent): void {
    event.stopPropagation();
    if (!list.ownedByMe || this.deletingList()) return;
    this.deleteListReturnFocusTarget.set(this.cardMenuTrigger(event));
    this.activeCardMenu.set(null);
    this.deleteOutcomeUnknownFor = undefined;
    this.deleteListTarget.set(list);
  }
  protected cancelDeleteList(): void {
    if (this.deletingList()) return;
    this.deleteOutcomeUnknownFor = undefined;
    this.deleteListTarget.set(null);
  }
  protected confirmDeleteList(): void {
    const list = this.deleteListTarget();
    if (!list?.ownedByMe || this.deletingList()) return;
    this.deletingList.set(true);
    this.deleteRequest = this.api.deleteList(list.id).subscribe({
      next: () => this.finishListDeletion(list.id, false),
      error: (error: unknown) => {
        if (error instanceof HttpErrorResponse) {
          if (error.status === 404 && error.error?.status === 404 && this.deleteOutcomeUnknownFor === list.id) {
            this.finishListDeletion(list.id, true);
            return;
          }
          if (error.status === 0 || error.status >= 500) this.deleteOutcomeUnknownFor = list.id;
        }
        this.deletingList.set(false);
        this.toasts.error(this.detailCopy.actionError);
      },
    });
  }

  private finishListDeletion(listId: string, recovered: boolean): void {
    this.deletingList.set(false);
    this.deleteOutcomeUnknownFor = undefined;
    this.deleteListTarget.set(null);
    if (recovered) this.toasts.info(this.copy.deleteListUnavailable);
    else this.toasts.success(this.copy.deleteListSuccess);
    const cards = this.pageData()?.content;
    if (this.page() > 1 && cards?.length === 1 && cards[0].id === listId) {
      this.decrementPage();
    }
    this.load(true);
  }

  protected toggleListLike(list: UserListCard): void {
    if (this.likingListIds().has(list.id)) return;

    const liked = !list.likedByMe;
    this.likingListIds.update((ids) => new Set([...ids, list.id]));
    this.api.setLiked(list.id, liked).pipe(
      finalize(() => this.likingListIds.update((ids) => {
        const next = new Set(ids);
        next.delete(list.id);
        return next;
      })),
    ).subscribe({
      next: () => {
        const refreshForMembership = this.source() === 'LIKED' && !liked;
        const refreshForSort = this.sort() === 'likesCount';
        if (refreshForMembership || refreshForSort) {
          if (refreshForMembership && this.page() > 1 && this.pageData()?.content.length === 1) {
            this.decrementPage();
          }
          this.load(true);
          return;
        }

        this.pageData.update((page) => page ? {
          ...page,
          content: page.content.map((card) => card.id === list.id ? {
            ...card,
            likedByMe: liked,
            likesCount: Math.max(0, card.likesCount + (liked ? 1 : -1)),
          } : card),
        } : page);
      },
      error: () => this.toasts.error(this.copy.likeError),
    });
  }
  protected activatePreview(listId: string, index: number, event: PointerEvent): void {
    if (event.pointerType === 'touch') return;
    this.activePreviewListId.set(listId);
    this.activePreviewIndex.set(index);
  }
  protected clearActivePreview(listId: string): void {
    if (this.activePreviewListId() !== listId) return;
    this.activePreviewListId.set(null);
    this.activePreviewIndex.set(null);
  }
  protected goToPage(page: number): void {
    const next = Math.max(1, Math.min(this.totalPages(), page));
    if (next !== this.page()) void writeViewQuery(this.router, this.route, { page: next === 1 ? null : next }, false);
  }

  protected onReorderButtonClick(): void {
    if (this.reorderMode()) this.saveReorder();
    else this.toggleReorder();
  }

  protected toggleReorder(): void {
    if (this.reorderMode()) {
      this.cancelReorder();
      return;
    }

    this.previousReorderState = {
      source: this.source(),
      itemType: this.itemType(),
      sort: this.sort(),
      direction: this.sortDirection(),
      page: this.page(),
    };
    this.reorderMode.set(true);
    this.activeMenu.set(null);
    this.activeCardMenu.set(null);
    this.source.set('OWNED');
    this.itemType.set(null);
    this.sort.set('rank');
    this.sortDirection.set('asc');
    this.page.set(1);
    if (!this.session.user()) {
      void this.router.navigateByUrl('/login');
      return;
    }
    this.request?.unsubscribe();
    this.orderSession.start();
  }

  protected cancelReorder(): void {
    if (this.savingOrder()) return;
    this.finishReorderMode();
    this.load();
  }

  protected saveReorder(): void {
    this.orderSession.save();
  }

  protected moveList(listId: string, offset: number): void {
    const fromIndex = this.reorderDraft().findIndex((list) => list.id === listId);
    this.orderSession.move(fromIndex, fromIndex + offset);
  }

  protected dropList(event: CdkDragDrop<ListOrderItem[]>): void {
    if (event.previousContainer !== event.container) return;
    this.orderSession.drop(event.previousIndex, event.currentIndex);
  }

  protected loadMoreOrder(): void {
    this.orderSession.loadMore();
  }

  protected selectOrDropAfter(id: string): void {
    this.orderSession.selectOrDropAfter(id);
  }

  protected typeLabel(): string {
    if (!this.itemType()) return this.copy.allTypes;
    const labels: Record<ListItemType, string> = { MOVIE: this.copy.movies, SERIES: this.copy.series, SEASON: this.copy.seasons, EPISODE: this.copy.episodes, LIST: this.copy.nestedLists };
    return labels[this.itemType()!];
  }

  protected sourceLabel(): string {
    const labels: Record<ListsPageSource, string> = { OWNED: this.copy.myLists, LIKED: this.copy.likedLists };
    return labels[this.source()];
  }

  protected sortLabel(): string {
    const labels: Record<ListSort, string> = {
      updatedAt: this.copy.sortRecent,
      rank: this.copy.sortDefault,
      name: this.copy.sortName,
      likesCount: this.copy.sortLikes,
      itemsCount: this.copy.sortItems,
      commentsCount: this.copy.sortComments,
    };
    return labels[this.sort()];
  }

  protected currentCount(): number { return this.pageData()?.totalElements ?? 0; }
  protected listCountLabel(): string { return this.copy.listCount.replace('{count}', new Intl.NumberFormat('pt-BR').format(this.currentCount())); }
  protected itemCountLabel(list: UserListCard): string { return this.copy.itemCount.replace('{count}', new Intl.NumberFormat('pt-BR').format(list.itemsCount)); }
  protected visibilityLabel(list: UserListCard): string {
    return list.visibility === 'PRIVATE' ? this.copy.private : list.visibility === 'FOLLOWERS' ? this.copy.followers : this.copy.public;
  }
  protected updatedLabel(value: string): string { return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value)); }

  protected listRoute(list: UserListCard): string[] { return ['/lists', list.id]; }

  protected previewPoster(card: ListCardPreview): string | null { return this.imageUrl(card.customPosterUrl || card.posterPath); }
  protected orderThumbnailUrl(item: ListOrderItem): string | null { return this.imageUrl(item.thumbnailUrl); }
  protected previewRoute(card: ListCardPreview): string[] | null {
    const id = card.tmdbId || card.seriesTmdbId;
    if (!id) return null;
    if (card.type === 'MOVIE') return ['/content/movie', id];
    if (card.type === 'SERIES') return ['/content/series', id];
    return null;
  }
  protected copyLink(list: UserListCard, event?: MouseEvent): void {
    event?.stopPropagation();
    void navigator.clipboard.writeText(this.shareUrl(list))
      .then(() => this.toasts.success(this.copy.copied))
      .catch(() => this.toasts.error(this.detailCopy.actionError));
    this.activeCardMenu.set(null);
  }

  private imageUrl(path: string | null | undefined): string | null {
    return tmdbImageUrl(path, 'w500');
  }

  private cardMenuTrigger(event: MouseEvent): HTMLElement | null {
    return (event.currentTarget as HTMLElement).closest('.list-card-menu-wrap')?.querySelector<HTMLElement>('.list-card-more') ?? null;
  }

  private communitySort(): 'name' | 'likesCount' | 'itemsCount' | 'commentsCount' {
    const sort = this.sort();
    if (sort === 'itemsCount') return 'itemsCount';
    if (sort === 'commentsCount') return 'commentsCount';
    if (sort === 'name') return 'name';
    return 'likesCount';
  }

  private decrementPage(): void {
    const nextPage = this.page() - 1;
    this.page.set(nextPage);
    void writeViewQuery(this.router, this.route, { page: nextPage === 1 ? null : nextPage }, true);
  }

  private finishReorderMode(): void {
    this.orderSession.clear();
    this.reorderMode.set(false);
    const previous = this.previousReorderState;
    this.previousReorderState = null;
    if (!previous) return;
    this.source.set(previous.source);
    this.itemType.set(previous.itemType);
    this.sort.set(previous.sort);
    this.sortDirection.set(previous.direction);
    this.page.set(previous.page);
  }

  private updateFilters(params: Record<string, string | null>): void {
    this.activeMenu.set(null);
    void writeViewQuery(this.router, this.route, params, true);
  }
}
