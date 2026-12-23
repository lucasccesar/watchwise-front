import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { EMPTY, Observable, Subscription, catchError, expand, finalize, from, map, mergeMap, of, reduce, switchMap, toArray } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AppShellStateService } from '../../../../core/ui/app-shell-state.service';
import { AuthSessionService } from '../../../../core/session/session.service';
import {
  NotificationView,
  NotificationViewPage,
  NotificationsApiService,
  NotificationTargetType,
  WatchwiseNotificationType,
} from '../../data-access/notifications-api.service';
import { notificationsMessages } from '../../../../shared/i18n/catalogs/notifications.messages';
import { episodeContentNavigationState, episodeContentRoute } from '../../../../shared/utils/episode-content-route';
import { ResponsiveBannerComponent } from '../../../../shared/components/responsive-banner/responsive-banner.component';
import { FeedSkeletonComponent } from '../../../../shared/components/page-skeleton/skeletons/feed-skeleton.component';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { readViewOption, readViewPage, writeViewQuery } from '../../../../shared/utils/view-query-state';
import { parseTimestampSafe, toLocalDateKey } from '../../../../shared/utils/date';
import { formatPtBrLongWeekdayDate, formatPtBrNumber } from '../../../../shared/utils/formatters';

type NotificationFilter = 'all' | 'unread' | 'read';
type LoadStatus = 'loading' | 'ready' | 'error';
type FollowDecision = 'accepted' | 'declined';

interface NotificationGroup {
  key: string;
  label: string;
  items: NotificationView[];
}

@Component({
  selector: 'app-notifications',
  standalone: true,
  imports: [RouterLink, ResponsiveBannerComponent, FeedSkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './notifications.component.html',
  styleUrl: './notifications.component.css',
})
export class NotificationsComponent {
  protected readonly copy = notificationsMessages;
  protected readonly filter = signal<NotificationFilter>('all');
  protected readonly status = signal<LoadStatus>('loading');
  protected readonly notifications = signal<NotificationView[]>([]);
  protected readonly totalCount = signal(0);
  protected readonly unreadCount = signal(0);
  protected readonly filteredCount = signal(0);
  protected readonly page = signal(1);
  protected readonly hasNext = signal(false);
  protected readonly loadingMore = signal(false);
  protected readonly markingAllRead = signal(false);
  protected readonly loadError = signal('');
  protected readonly heroBackdropPath = signal<string | null | undefined>(undefined);
  protected readonly followDecisions = signal<ReadonlyMap<string, FollowDecision>>(new Map());
  protected readonly groups = computed(() => this.groupByDay(this.notifications()));

  private readonly destroyRef = inject(DestroyRef);
  private readonly shellState = inject(AppShellStateService);
  private readonly session = inject(AuthSessionService);
  private readonly toasts = inject(ToastNotificationsService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly busyNotificationIds = new Set<string>();
  private pageRequest?: Subscription;
  private requestedPage = 1;
  private unreadPageShifted = false;

  constructor(private readonly api: NotificationsApiService) {}

  ngOnInit(): void {
    if (this.session.user()) {
      this.api.getBannerBackdrop()
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({ next: (summary) => this.heroBackdropPath.set(summary.latestWatchedBackdropPath),
          error: () => this.heroBackdropPath.set(null) });
    }
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(query => {
      const filter = readViewOption(query.get('filter'), ['all', 'read', 'unread'] as const, 'all');
      const page = readViewPage(query.get('page'));
      if (filter === this.filter() && page === this.requestedPage && page === this.page() && this.status() === 'ready') return;
      const append = filter === this.filter() && this.status() === 'ready' && page === this.page() + 1;
      this.filter.set(filter);
      this.requestedPage = page;
      this.load(append, append);
    });
  }

  protected setFilter(filter: NotificationFilter): void {
    if (this.filter() === filter) return;
    void writeViewQuery(this.router, this.route, { filter: filter === 'all' ? null : filter }, true);
  }

  protected retry(): void {
    this.load();
  }

  protected loadMore(): void {
    if (!this.hasNext() || this.loadingMore()) return;
    void writeViewQuery(this.router, this.route, { page: this.page() + 1 }, false);
  }

  protected markRead(item: NotificationView): void {
    if (item.isRead || this.busyNotificationIds.has(item.id)) return;
    this.busyNotificationIds.add(item.id);
    this.api.markAsRead(item.id)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.busyNotificationIds.delete(item.id)),
      )
      .subscribe({
        next: () => this.markNotificationReadLocally(item.id),
        error: () => this.toasts.error(this.copy.actionError),
      });
  }

  protected markAllRead(): void {
    if (!this.unreadCount() || this.markingAllRead()) return;
    this.markingAllRead.set(true);
    this.unreadPages()
      .pipe(
        switchMap(ids => from(ids).pipe(
          mergeMap(id => this.api.markAsRead(id).pipe(
            map(() => true),
            catchError(() => of(false)),
          ), 4),
          toArray(),
        )),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: results => {
          this.markingAllRead.set(false);
          if (results.some(ok => !ok)) this.toasts.error(this.copy.actionError);
          this.load(true);
        },
        error: () => {
          this.markingAllRead.set(false);
          this.toasts.error(this.copy.actionError);
        },
      });
  }

  protected decideFollow(item: NotificationView, decision: FollowDecision): void {
    const requesterId = item.latestActor?.id;
    if (!requesterId || this.followDecisions().has(item.id) || this.busyNotificationIds.has(item.id)) return;
    this.busyNotificationIds.add(item.id);
    const request = decision === 'accepted'
      ? this.api.acceptFollowRequest(requesterId)
      : this.api.rejectFollowRequest(requesterId);
    request.pipe(
      switchMap(() => item.isRead ? of(true) : this.api.markAsRead(item.id).pipe(
        map(() => true),
        catchError(() => of(false)),
      )),
      takeUntilDestroyed(this.destroyRef),
      finalize(() => this.busyNotificationIds.delete(item.id)),
    ).subscribe({
      next: (markedRead) => {
        this.followDecisions.update((current) => new Map(current).set(item.id, decision));
        this.toasts.success(decision === 'accepted' ? this.copy.acceptedMessage : this.copy.declinedMessage);
        if (markedRead) this.markNotificationReadLocally(item.id);
      },
      error: () => this.toasts.error(this.copy.actionError),
    });
  }

  private markNotificationReadLocally(id: string): void {
    const existing = this.notifications().find(item => item.id === id);
    if (!existing || existing.isRead) return;
    if (this.filter() === 'unread') {
      this.notifications.update(items => items.filter(item => item.id !== id));
      this.filteredCount.update(count => Math.max(0, count - 1));
      this.hasNext.set(this.notifications().length < this.filteredCount());
      this.unreadPageShifted = true;
    } else {
      this.notifications.update(items => items.map(item => item.id === id ? { ...item, isRead: true } : item));
    }
    this.unreadCount.update(count => Math.max(0, count - 1));
    this.shellState.hasUnreadNotifications.set(this.unreadCount() > 0);
  }

  protected followDecision(id: string): FollowDecision | null {
    return this.followDecisions().get(id) ?? null;
  }

  protected actorName(item: NotificationView): string {
    return item.latestActor?.name || item.latestActor?.username || item.person?.name || this.fallbackActor(item.type);
  }

  protected message(item: NotificationView): string {
    const more = Math.max(0, (item.interactionCount ?? 1) - 1);
    switch (item.type) {
      case 'FOLLOW_REQUEST': return this.copy.followRequest;
      case 'NEW_FOLLOWER': return this.copy.newFollower;
      case 'FOLLOW_REQUEST_ACCEPTED': return this.copy.followAccepted;
      case 'RELEASE': return this.copy.newMovie;
      case 'ANNOUNCED_DATE': return this.copy.announcedDate;
      case 'CANCELLED': return this.copy.cancelled;
      case 'RENEWED': return this.copy.renewed;
      case 'NEW_EPISODE': return this.copy.newEpisode;
      case 'FOLLOWED_PERSON_NEW_CREDIT': return this.copy.personCredit;
      case 'LIKE_RECEIVED': return more ? this.copy.likedReviewMore.replace('{count}', String(more)) : this.copy.likedReview;
      case 'COMMENT_RECEIVED': return more ? this.copy.commentedReviewMore.replace('{count}', String(more)) : this.copy.commentedReview;
      case 'REPORT_RESOLVED': return this.copy.reportResolved;
    }
  }

  protected title(item: NotificationView): string | null {
    return item.contentCard?.title
      || item.targetPreview?.contentCard?.title
      || item.targetPreview?.title
      || item.person?.name
      || null;
  }

  protected contentMetadata(item: NotificationView): string | null {
    const content = item.content;
    if (content?.type === 'EPISODE' || content?.type === 'SEASON') {
      if (content.seasonNumber !== null && content.episodeNumber !== null) {
        return this.copy.episodeMeta
          .replace('{season}', String(content.seasonNumber))
          .replace('{episode}', String(content.episodeNumber));
      }
    }
    const releaseDate = item.contentCard?.releaseDate;
    if (releaseDate && (item.type === 'RELEASE' || item.type === 'ANNOUNCED_DATE')) {
      const date = new Date(`${releaseDate}T12:00:00`);
      if (Number.isFinite(date.getTime())) {
        return this.copy.comingOn.replace('{date}', new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long' }).format(date));
      }
    }
    if (item.type === 'ANNOUNCED_DATE') return this.copy.dateUnavailable;
    if (item.type === 'RELEASE' || item.type === 'NEW_EPISODE') return this.copy.outNow;
    return item.targetPreview?.excerpt ?? null;
  }

  protected itemRoute(item: NotificationView): string[] | null {
    const targetRoute = this.targetRoute(
      item.targetType ?? item.targetPreview?.targetType ?? null,
      item.targetId ?? item.targetPreview?.targetId ?? null,
      item,
    );
    if (targetRoute) return targetRoute;

    const content = item.content;
    if (content?.type === 'MOVIE' && content.tmdbId) return ['/content/movie', content.tmdbId];
    if (content?.type && content.type !== 'MOVIE') {
      const seriesId = content.seriesTmdbId || content.tmdbId;
      if (seriesId && content.type === 'EPISODE' && content.seasonNumber !== null && content.episodeNumber !== null) {
        return episodeContentRoute({ seriesTmdbId: seriesId, seasonNumber: content.seasonNumber, episodeNumber: content.episodeNumber });
      }
      if (seriesId) return ['/content/series', seriesId];
    }
    const username = item.latestActor?.username;
    return username ? ['/users', username] : null;
  }

  protected itemRouteState(item: NotificationView): { contentId: string } | undefined {
    const card = item.targetPreview?.contentCard ?? item.contentCard;
    const isEpisodeTarget = card?.type === 'EPISODE' || item.content?.type === 'EPISODE';
    return isEpisodeTarget ? episodeContentNavigationState(card?.contentId ?? item.content?.id) : undefined;
  }

  protected episodeRoute(item: NotificationView): string[] | null {
    const card = item.targetPreview?.contentCard ?? item.contentCard;
    if (card?.type === 'EPISODE') {
      const route = episodeContentRoute(card);
      if (route) return route;
    }
    const content = item.content;
    return content?.type === 'EPISODE' ? episodeContentRoute(content) : null;
  }

  protected contentScore(item: NotificationView): number | null {
    return item.targetPreview?.score ?? null;
  }

  protected relativeTime(value: string): string {
    const date = new Date(value);
    const elapsedMinutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60_000));
    if (!Number.isFinite(elapsedMinutes) || elapsedMinutes < 1) return this.copy.justNow;
    if (elapsedMinutes < 60) return `${elapsedMinutes} min ${this.copy.ago}`;
    const hours = Math.floor(elapsedMinutes / 60);
    if (hours < 24) return `${hours} h ${this.copy.ago}`;
    const days = Math.floor(hours / 24);
    if (days === 1) return this.copy.yesterday;
    if (days < 7) return `${days} dias ${this.copy.ago}`;
    return new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short' }).format(date);
  }

  protected summaryLabel(count: number): string {
    return count === 1
      ? this.copy.totalCountOne
      : this.copy.totalCount.replace('{count}', this.formatCount(count));
  }

  protected unreadLabel(count: number): string {
    return count === 1
      ? this.copy.unreadCountOne
      : this.copy.unreadCount.replace('{count}', this.formatCount(count));
  }

  protected shownLabel(): string {
    return this.copy.showing
      .replace('{shown}', this.formatCount(this.notifications().length))
      .replace('{total}', this.formatCount(this.filteredCount()));
  }

  protected formatCount(value: number | null | undefined): string {
    return formatPtBrNumber(value);
  }

  protected hasMore(): boolean {
    return this.hasNext();
  }

  protected markReadLabel(item: NotificationView): string {
    return `${this.copy.markRead}: ${this.actorName(item)} ${this.message(item)}`;
  }

  protected followResult(id: string): string | null {
    const decision = this.followDecision(id);
    if (decision === 'accepted') return this.copy.acceptedMessage;
    if (decision === 'declined') return this.copy.declinedMessage;
    return null;
  }

  private load(preserveExisting = false, append = false): void {
    this.pageRequest?.unsubscribe();
    const keepCurrentView = preserveExisting && this.status() === 'ready';
    if (!keepCurrentView) {
      this.page.set(1);
      this.status.set('loading');
      this.notifications.set([]);
      this.loadError.set('');
    }
    const criteria = this.readFilter();
    const size = 20;
    const end = this.requestedPage;
    // Unread items shift between server pages after a local removal.
    const start = append && this.unreadPageShifted
      ? Math.min(end, Math.floor(this.notifications().length / size) + 1)
      : append ? end : 1;
    this.unreadPageShifted = false;
    let first = !append;
    this.loadingMore.set(append);
    this.pageRequest = this.api.getView({ page: start, size, ...criteria })
      .pipe(
        expand(result => result.hasNext && result.page < end
          ? this.api.getView({ page: result.page + 1, size, ...criteria }) : EMPTY),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (result) => {
          this.applyPage(result, first);
          first = false;
          this.loadingMore.set(result.hasNext && result.page < end);
          if (!result.hasNext && result.page < end) {
            this.requestedPage = result.page;
            void writeViewQuery(this.router, this.route, { page: result.page > 1 ? result.page : null }, true);
          }
        },
        error: () => {
          this.loadingMore.set(false);
          if (append && start < end) this.unreadPageShifted = true;
          if (keepCurrentView) {
            this.toasts.error(this.copy.loadError);
            return;
          }
          this.status.set('error');
          this.loadError.set(this.copy.loadError);
        },
      });
  }

  private applyPage(result: NotificationViewPage, replace: boolean): void {
    this.notifications.update(current => {
      if (replace) return result.content;
      const byId = new Map(current.map(item => [item.id, item]));
      for (const item of result.content) {
        if (!byId.has(item.id)) byId.set(item.id, item);
      }
      return [...byId.values()];
    });
    this.totalCount.set(result.totalNotifications);
    this.unreadCount.set(result.unreadNotifications);
    this.filteredCount.set(result.totalElements);
    this.page.set(result.page);
    this.hasNext.set(result.hasNext);
    this.status.set('ready');
    this.shellState.hasUnreadNotifications.set(result.unreadNotifications > 0);
  }

  private readFilter(): { isRead?: boolean } {
    if (this.filter() === 'unread') return { isRead: false };
    if (this.filter() === 'read') return { isRead: true };
    return {};
  }

  private unreadPages(): Observable<string[]> {
    return this.api.getView({ page: 1, size: 50, isRead: false }).pipe(
      expand((result) => result.hasNext
        ? this.api.getView({ page: result.page + 1, size: 50, isRead: false })
        : EMPTY),
      reduce((ids, result) => {
        for (const item of result.content) {
          if (!item.isRead) ids.add(item.id);
        }
        return ids;
      }, new Set<string>()),
      map(ids => [...ids]),
    );
  }

  private targetRoute(type: NotificationTargetType | null, id: string | null, item: NotificationView): string[] | null {
    if (!type || !id) return null;
    if (type === 'DIARY_ENTRY') return ['/diary/entry', id];
    if (type === 'CONTENT_REVIEW' || type === 'DROPPED_ENTRY') {
      const card = item.targetPreview?.contentCard;
      const contentId = card?.tmdbId || card?.seriesTmdbId;
      if (!card?.type || !contentId) return null;
      if (card.type === 'EPISODE') return episodeContentRoute(card);
      if (card.type === 'SEASON' && card.seriesTmdbId && card.seasonNumber !== null) return ['/content/series', card.seriesTmdbId, 'season', String(card.seasonNumber)];
      return card.type === 'MOVIE'
        ? ['/content/movie', contentId]
        : ['/content/series', card.seriesTmdbId || contentId];
    }
    if (type === 'USER_LIST') return ['/lists', id];
    if (type === 'PICK') return ['/picks', id];
    if (type === 'PICKS_TEMPLATE') return ['/picks/templates', id];
    return null;
  }

  private groupByDay(items: NotificationView[]): NotificationGroup[] {
    const now = new Date();
    const todayKey = toLocalDateKey(now);
    const yesterdayDate = new Date(now);
    yesterdayDate.setDate(yesterdayDate.getDate() - 1);
    const yesterdayKey = toLocalDateKey(yesterdayDate);
    const groups = new Map<string, NotificationGroup>();
    for (const item of items) {
      const date = parseTimestampSafe(item.createdAt);
      const key = date ? toLocalDateKey(date) : 'unknown';
      let group = groups.get(key);
      if (!group) {
        const label = !date ? this.copy.notificationDateUnavailable
          : key === todayKey ? this.copy.today
          : key === yesterdayKey ? this.copy.yesterday
          : formatPtBrLongWeekdayDate(date);
        group = { key, label, items: [] };
        groups.set(key, group);
      }
      group.items.push(item);
    }
    return [...groups.values()];
  }

  private fallbackActor(type: WatchwiseNotificationType): string {
    if (type === 'RELEASE' || type === 'ANNOUNCED_DATE' || type === 'CANCELLED' || type === 'RENEWED' || type === 'NEW_EPISODE') return this.copy.titleUpdate;
    if (type === 'REPORT_RESOLVED') return this.copy.moderationTeam;
    return this.copy.communityMember;
  }
}
