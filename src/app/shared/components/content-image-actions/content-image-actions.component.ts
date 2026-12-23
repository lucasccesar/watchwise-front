import { applyPickerMembershipChange, extractCreatedListItemId, resolvePickerItemId } from '../../../features/content/utils/list-picker-membership.utils';
import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  EventEmitter,
  Inject,
  Input,
  OnDestroy,
  Output,
  signal,
  ViewChild,
} from '@angular/core';
import { CdkConnectedOverlay, CdkOverlayOrigin, ConnectedPosition } from '@angular/cdk/overlay';
import { Router } from '@angular/router';
import { Observable, Subscription, map, of, switchMap, throwError } from 'rxjs';
import { SessionLifecycleService } from '../../../core/session/session-lifecycle.service';
import { AuthSessionService } from '../../../core/session/session.service';
import { ContentApiService, ContentPageResult, UserListDetailItem, UserListPickerOption } from '../../../features/content/data-access/content-api.service';
import { trendingMessages } from '../../i18n/catalogs/trending.messages';
import { ToastNotificationsService } from '../toast-notifications/toast-notifications.service';
import { CheckIconComponent } from '../check-icon/check-icon.component';
import { ModalFocusDirective } from '../../directives/modal-focus.directive';

export type ContentImageActionIcon = 'check' | 'star' | 'eye' | 'trash' | 'ban' | 'rewatch' | 'share' | 'bookmark' | 'bookmark-filled' | 'list';

export interface ContentImageAction {
  id: string;
  label: string;
  icon: ContentImageActionIcon;
  disabled?: boolean;
}

export interface ContentImageActionSelection {
  action: ContentImageAction;
  event: MouseEvent;
  trigger: HTMLButtonElement | null;
}

export type ContentListTarget =
  | { type: 'MOVIE'; tmdbId: string; contentId?: string | null }
  | { type: 'SERIES'; tmdbId: string; contentId?: string | null }
  | { type: 'SEASON'; seriesTmdbId: string; seasonNumber: number; contentId?: string | null }
  | { type: 'EPISODE'; seriesTmdbId: string; seasonNumber: number; episodeNumber: number; contentId?: string | null };

@Component({
  selector: 'app-content-image-actions',
  standalone: true,
  imports: [CdkConnectedOverlay, CdkOverlayOrigin, CheckIconComponent, ModalFocusDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './content-image-actions.component.html',
  styleUrl: './content-image-actions.component.css',
})
export class ContentImageActionsComponent implements OnDestroy {
  private static nextMenuId = 0;
  protected readonly menuId = `content-image-actions-menu-${++ContentImageActionsComponent.nextMenuId}`;
  protected readonly menuTriggerId = `${this.menuId}-trigger`;

  @Input() ratingValue: string | null = null;
  @Input() ratingLabel = '';
  @Input() optionsLabel = '';
  @Input() expanded: boolean | undefined;
  @Input() actions: readonly ContentImageAction[] = [];
  @Input() listTarget: ContentListTarget | null = null;

  @Output() readonly toggle = new EventEmitter<MouseEvent>();
  @Output() readonly menuDismissed = new EventEmitter<void>();
  @Output() readonly actionSelected =
    new EventEmitter<ContentImageActionSelection>();

  protected readonly internalExpanded = signal(false);
  protected readonly menuPositions: ConnectedPosition[] = [
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 4 },
    { originX: 'end', originY: 'top', overlayX: 'end', overlayY: 'bottom', offsetY: -4 },
    { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
    { originX: 'start', originY: 'top', overlayX: 'start', overlayY: 'bottom', offsetY: -4 },
  ];
  protected readonly menuViewportMargin = { top: 72, right: 12, bottom: 12, left: 12 };
  protected readonly listPickerOpen = signal(false);
  protected readonly listPickerPosition = signal<{ top: number; left: number } | null>(null);
  protected readonly userLists = signal<UserListPickerOption[]>([]);
  protected readonly userListsPage = signal<ContentPageResult<UserListPickerOption> | null>(null);
  protected readonly listStatus = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly listError = signal('');
  protected readonly listLoadingMore = signal(false);
  protected readonly busyListId = signal<string | null>(null);
  protected readonly listCopy = trendingMessages;
  protected readonly listSkeletonRows = [0, 1, 2];

  @ViewChild('trigger')
  private trigger?: ElementRef<HTMLButtonElement>;

  private listRequests = new Subscription();
  private readonly resolvedListContentId = signal('');

  constructor(
    private readonly element: ElementRef<HTMLElement>,
    private readonly contentApi: ContentApiService,
    private readonly session: AuthSessionService,
    private readonly router: Router,
    private readonly toasts: ToastNotificationsService,
    private readonly lifecycle: SessionLifecycleService,
    @Inject(DOCUMENT) private readonly document: Document,
  ) {}

  ngOnDestroy(): void {
    this.listRequests.unsubscribe();
  }

  protected menuActions(): readonly ContentImageAction[] {
    const actions = [...this.actions];
    if (this.listTarget && !actions.some((action) => action.id === 'add-to-list')) {
      actions.push({ id: 'add-to-list', label: this.listCopy.addToList, icon: 'list' });
    }

    const regularActions = actions.filter((action) => !this.isRemovalAction(action));
    const removalActions = actions.filter((action) => this.isRemovalAction(action));
    return [...regularActions, ...removalActions];
  }

  protected isRemovalAction(action: ContentImageAction): boolean {
    return action.icon === 'trash'
      || /(?:^|[-_])(remove|delete|clear)(?:[-_]|$)/i.test(action.id)
      || /\b(remove|remover|excluir|apagar|deletar|delete|clear)\b/i.test(action.label);
  }

  protected menuExpanded(): boolean {
    return this.expanded ?? this.internalExpanded();
  }

  protected toggleMenu(event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    if (this.expanded === undefined) this.internalExpanded.update((expanded) => !expanded);
    this.toggle.emit(event);
  }

  protected dismissMenuOutsideClick(event: MouseEvent): void {
    if (typeof Node !== 'undefined' && event.target instanceof Node
      && this.element.nativeElement.contains(event.target)) return;
    this.dismissMenu();
  }

  protected dismissMenuOnOverlayEscape(event: KeyboardEvent): void {
    if (!this.menuExpanded() || this.listPickerOpen() || event.key !== 'Escape'
      || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    this.dismissMenu();
    this.trigger?.nativeElement.focus();
  }

  private dismissMenu(): void {
    if (!this.menuExpanded()) return;
    if (this.expanded === undefined) this.internalExpanded.set(false);
    else if (this.menuDismissed.observed) this.menuDismissed.emit();
    else this.trigger?.nativeElement.click();
  }

  protected selectAction(action: ContentImageAction, event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    if (action.id === 'add-to-list' && this.listTarget) {
      this.openListPicker(event);
      return;
    }
    if (this.listPickerOpen()) this.closeListPicker(false);
    if (this.expanded === undefined) this.internalExpanded.set(false);
    this.actionSelected.emit({ action, event, trigger: this.trigger?.nativeElement ?? null });
  }

  protected canToggleList(list: UserListPickerOption): boolean {
    if (list.containsContent) return true;
    const scope = list.itemScope;
    const type = this.listTarget?.type;
    if (type === 'MOVIE' || type === 'SERIES') return scope === null || scope === 'MOVIE_OR_SERIES' || scope === 'MIXED';
    if (type === 'SEASON') return scope === null || scope === 'SEASON' || scope === 'MIXED';
    if (type === 'EPISODE') return scope === null || scope === 'EPISODE' || scope === 'MIXED';
    return false;
  }

  protected toggleList(list: UserListPickerOption): void {
    const target = this.listTarget;
    const userId = this.session.user()?.id;
    if (!target || !userId || this.busyListId() || !this.canToggleList(list)) return;
    const removing = list.containsContent === true;
    this.busyListId.set(list.id);
    const request: Observable<unknown> = removing
      ? resolvePickerItemId(list, () => {
          const resolvedId = this.resolvedListContentId();
          const contentId = resolvedId ? of(resolvedId) : this.contentReference(target);
          return contentId.pipe(switchMap(id => this.findListItem(list.id, id, target.type)));
        }).pipe(switchMap(itemId => itemId
          ? this.contentApi.removeListItem(list.id, itemId)
          : throwError(() => new Error(this.listCopy.listItemNotFound))))
      : this.addListItem(list.id, target);
    this.listRequests.add(request.subscribe({
      next: (created) => {
        this.busyListId.set(null);
        this.updateListMembership(list.id, !removing, extractCreatedListItemId(created));
        this.closeListPicker();
        this.toasts.success(removing ? this.listCopy.listRemoved : this.listCopy.listAdded);
      },
      error: (error: unknown) => {
        this.busyListId.set(null);
        if (this.handleSessionError(error)) return;
        this.listError.set(this.listCopy.actionError);
        this.toasts.error(this.listCopy.actionError);
      },
    }));
  }

  protected loadMoreLists(): void {
    const page = this.userListsPage();
    if (!page?.hasNext || this.listLoadingMore()) return;
    this.loadLists(page.page + 1);
  }

  protected handlePickerClick(event: MouseEvent): void {
    event.stopPropagation();
    if (!(event.target instanceof Element && event.target.closest('label'))) {
      event.preventDefault();
    }
  }

  protected retryLists(): void {
    if (this.resolvedListContentId()) {
      this.loadLists(1);
      return;
    }
    const target = this.listTarget;
    const userId = this.session.user()?.id;
    if (!target || !userId) return;
    this.listStatus.set('loading');
    this.listError.set('');
    this.loadReference(target, userId);
  }

  protected goToListCreate(): void {
    this.closeListPicker(false);
    void this.router.navigateByUrl('/lists/create');
  }

  protected closeListPicker(restoreFocus = true): void {
    if (this.busyListId()) return;
    this.listPickerOpen.set(false);
    this.listPickerPosition.set(null);
    this.listLoadingMore.set(false);
    this.listError.set('');
    this.listRequests.unsubscribe();
    this.listRequests = new Subscription();
    if (restoreFocus) this.trigger?.nativeElement.focus();
  }

  private openListPicker(event: MouseEvent): void {
    const target = this.listTarget;
    const userId = this.session.user()?.id;
    if (!target) return;
    if (!userId) {
      void this.router.navigateByUrl('/login');
      return;
    }
    const viewportWidth = this.document.defaultView?.innerWidth ?? 1024;
    const viewportHeight = this.document.defaultView?.innerHeight ?? 768;
    const rect = this.trigger?.nativeElement.getBoundingClientRect() ?? (event.currentTarget as HTMLElement).getBoundingClientRect();
    const width = Math.min(264, viewportWidth - 24);
    const height = Math.min(420, viewportHeight - 32);
    const top = rect.bottom + 8 + height > viewportHeight ? Math.max(16, rect.top - height - 8) : rect.bottom + 8;
    this.listPickerPosition.set({ top, left: Math.max(12, Math.min(rect.right - width, viewportWidth - width - 12)) });
    this.dismissMenu();
    this.listPickerOpen.set(true);
    this.listStatus.set('loading');
    this.listError.set('');
    this.userLists.set([]);
    this.userListsPage.set(null);
    this.listRequests.unsubscribe();
    this.listRequests = new Subscription();
    this.resolvedListContentId.set('');
    this.loadReference(target, userId);
  }

  private loadReference(target: ContentListTarget, userId: string): void {
    this.listRequests.add(this.contentReference(target).subscribe({
      next: (contentId) => {
        this.resolvedListContentId.set(contentId);
        this.loadLists(1, userId, contentId);
      },
      error: (error: unknown) => {
        if (this.handleSessionError(error)) return;
        this.listStatus.set('error');
        this.listError.set(this.listCopy.listLoadError);
      },
    }));
  }

  private contentReference(target: ContentListTarget): Observable<string> {
    if (target.contentId) return of(target.contentId);
    if (target.type === 'MOVIE') return this.contentApi.createMovieReference(target.tmdbId).pipe(map((reference) => reference.id));
    if (target.type === 'SERIES') return this.contentApi.createSeriesReference(target.tmdbId).pipe(map((reference) => reference.id));
    if (target.type === 'SEASON') return this.contentApi.createSeasonReference(target.seriesTmdbId, target.seasonNumber).pipe(map((reference) => reference.id));
    return this.contentApi.createEpisodeReference(target.seriesTmdbId, target.seasonNumber, target.episodeNumber).pipe(map((reference) => reference.id));
  }

  private addListItem(listId: string, target: ContentListTarget): Observable<{ id?: string }> {
    if (target.type === 'MOVIE') return this.contentApi.addMovieToList(listId, target.tmdbId);
    if (target.type === 'SERIES') return this.contentApi.addSeriesToList(listId, target.tmdbId);
    if (target.type === 'SEASON') return this.contentApi.addSeasonToList(listId, target.seriesTmdbId, target.seasonNumber);
    return this.contentApi.addEpisodeToList(listId, target.seriesTmdbId, target.seasonNumber, target.episodeNumber);
  }

  private findListItem(listId: string, contentId: string, type: ContentListTarget['type'], page = 1): Observable<string | null> {
    return this.contentApi.getListItems(listId, page, type).pipe(switchMap((response) => {
      const match = response.items.find((item: UserListDetailItem) => item.content?.id === contentId);
      if (match) return of(match.id);
      return response.itemsHasNext ? this.findListItem(listId, contentId, type, page + 1) : of(null);
    }));
  }

  private updateListMembership(listId: string, containsContent: boolean, itemId: string | null): void {
    const update = (list: UserListPickerOption): UserListPickerOption => list.id === listId
      ? applyPickerMembershipChange(list, containsContent, itemId)
      : list;
    this.userLists.update((lists) => lists.map(update));
    this.userListsPage.update((page) => page ? { ...page, content: page.content.map(update) } : page);
  }

  private loadLists(page = 1, userId = this.session.user()?.id, contentId = this.resolvedListContentId()): void {
    if (!userId || !contentId) return;
    this.listStatus.set('loading');
    this.listError.set('');
    if (page > 1) this.listLoadingMore.set(true);
    this.listRequests.add(this.contentApi.getListPickerOptions(contentId, page).subscribe({
      next: (response) => {
        this.userListsPage.set(response);
        this.userLists.update((lists) => page === 1 ? response.content : [...lists, ...response.content]);
        this.listStatus.set('ready');
        this.listLoadingMore.set(false);
      },
      error: (error: unknown) => {
        this.listLoadingMore.set(false);
        if (this.handleSessionError(error)) return;
        this.listStatus.set('error');
        this.listError.set(this.listCopy.listLoadError);
      },
    }));
  }

  private handleSessionError(error: unknown): boolean {
    if (!(error instanceof HttpErrorResponse) || error.status !== 401) return false;
    this.closeListPicker(false);
    if (this.session.user()) this.lifecycle.clearAll({ navigateToLogin: true });
    return true;
  }
}
