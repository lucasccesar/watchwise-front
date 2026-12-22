import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink, type ParamMap } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { EMPTY, Observable, Subject, combineLatest, of } from 'rxjs';
import { catchError, map, switchMap } from 'rxjs/operators';
import {
  ContentApiService,
  ContentPageResult,
  FollowingUser,
} from '../../../content/data-access/content-api.service';
import { ProfileApiService } from '../../data-access/profile-api.service';
import { SearchApiService } from '../../../search-content/data-access/search-api.service';
import { AuthSessionService } from '../../../../core/session/session.service';
import { FeedSkeletonComponent } from '../../../../shared/components/page-skeleton/skeletons/feed-skeleton.component';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { connectionsPageMessages } from '../../../../shared/i18n/catalogs/profile.messages';
import { ProfileShellState } from '../../state/profile-shell.state';

type ConnectionsMode = 'followers' | 'following';

@Component({
  selector: 'app-profile-connections',
  standalone: true,
  imports: [RouterLink, FeedSkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './connections.component.html',
  styleUrl: './connections.component.css',
})
export class ConnectionsComponent {
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router, { optional: true });
  private readonly contentApi = inject(ContentApiService);
  private readonly profileApi = inject(ProfileApiService);
  private readonly searchApi = inject(SearchApiService);
  private readonly session = inject(AuthSessionService);
  private readonly toasts = inject(ToastNotificationsService);
  private readonly shellState = inject(ProfileShellState, { optional: true });
  private readonly pageRequests = new Subject<number>();
  private routeKey: string | null = null;
  private requestedPage = 1;

  protected readonly copy = connectionsPageMessages;
  protected readonly mode = signal<ConnectionsMode>('followers');
  protected readonly username = signal('');
  protected readonly page = signal<ContentPageResult<FollowingUser> | null>(null);
  protected readonly status = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly unfollowingId = signal<string | null>(null);
  protected readonly errorMessage = signal('');
  protected readonly isOwnProfile = computed(() =>
    this.session.user()?.username.toLocaleLowerCase('pt-BR') === this.username().toLocaleLowerCase('pt-BR'),
  );
  protected readonly profileBackRoute = computed(() => this.username() ? ['/users', this.username()] : ['/home']);
  protected readonly canUnfollow = computed(() => this.mode() === 'following' && this.isOwnProfile());
  protected readonly emptyTitle = computed(() => {
    if (this.mode() === 'followers') return this.copy.emptyFollowers;
    if (this.isOwnProfile()) return this.copy.emptyOwnFollowing;
    return this.copy.emptyOtherFollowing.replace('{username}', this.username());
  });
  protected readonly emptyDescription = computed(() => {
    if (this.mode() === 'followers') return this.copy.emptyFollowersDescription;
    if (this.isOwnProfile()) return this.copy.emptyOwnFollowingDescription;
    return this.copy.emptyOtherFollowingDescription.replace('{username}', this.username());
  });

  constructor() {
    this.pageRequests
      .pipe(
        switchMap((pageNumber) => {
          this.requestedPage = pageNumber;
          this.status.set('loading');
          this.errorMessage.set('');
          return this.loadForUsername(this.username(), this.mode(), pageNumber);
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((result) => {
        if (!result) {
          this.status.set('error');
          return;
        }
        this.page.set(result);
        this.status.set('ready');
      });

    const queryParamMap = this.route.queryParamMap ?? of(this.route.snapshot?.queryParamMap ?? null);
    const ownerParamMap = this.route.parent?.paramMap ?? this.route.paramMap;
    combineLatest([ownerParamMap, this.route.data, queryParamMap])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(([params, data, query]) => {
        const username = params.get('username') ?? '';
        const mode: ConnectionsMode = data['connectionsMode'] === 'following' ? 'following' : 'followers';
        const nextRouteKey = `${username}|${mode}`;
        const nextPage = this.parsePage(query);
        const routeChanged = this.routeKey !== nextRouteKey;
        this.username.set(username);
        this.mode.set(mode);
        if (routeChanged) {
          this.routeKey = nextRouteKey;
          this.page.set(null);
          this.requestPage(nextPage);
          return;
        }
        if (nextPage !== this.requestedPage) this.requestPage(nextPage);
      });
  }

  protected title(): string {
    return this.mode() === 'followers' ? this.copy.followers : this.copy.following;
  }

  protected description(): string {
    return this.mode() === 'followers'
      ? this.copy.followersDescription.replace('{username}', this.username())
      : this.copy.followingDescription.replace('{username}', this.username());
  }

  protected retry(): void {
    this.requestPage(this.page()?.page ?? this.requestedPage);
  }

  protected goToPage(pageNumber: number): void {
    const current = this.page();
    if (!current || pageNumber < 1 || pageNumber > current.totalPages || pageNumber === current.page) return;
    this.requestPage(pageNumber);
    this.syncUrl(pageNumber, false);
  }

  protected unfollow(user: FollowingUser): void {
    if (!this.canUnfollow() || this.unfollowingId()) return;
    this.unfollowingId.set(user.id);
    this.profileApi.setFollow(user.id, false)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        catchError(() => {
          this.unfollowingId.set(null);
          this.toasts.error(this.copy.unfollowError);
          return EMPTY;
        }),
      )
      .subscribe(() => {
        const current = this.page();
        this.unfollowingId.set(null);
        if (!current || !this.canUnfollow()) return;
        if (current.hasNext || current.page !== this.requestedPage || !current.content.some(entry => entry.id === user.id)) {
          this.requestPage(this.requestedPage);
          return;
        }
        if (current.content.length === 1 && current.page > 1) {
          this.goToPage(current.page - 1);
          return;
        }
        const totalElements = Math.max(0, current.totalElements - 1);
        const totalPages = Math.ceil(totalElements / Math.max(1, current.size));
        this.page.set({
          ...current,
          content: current.content.filter((entry) => entry.id !== user.id),
          totalElements,
          totalPages,
          hasNext: current.page < totalPages,
        });
      });
  }

  private loadForUsername(
    username: string,
    mode: ConnectionsMode,
    pageNumber: number,
  ): Observable<ContentPageResult<FollowingUser> | null> {
    return this.resolveUserId(username).pipe(
      switchMap((userId) => {
        if (!userId) return of(null);
        const request = mode === 'followers'
          ? this.contentApi.getFollowers(userId, pageNumber)
          : this.contentApi.getFollowing(userId, pageNumber);
        return request;
      }),
      catchError(() => {
        this.errorMessage.set(this.copy.loadRetryError);
        return of(null);
      }),
    );
  }

  private requestPage(pageNumber: number): void {
    this.pageRequests.next(pageNumber);
  }

  private parsePage(query: ParamMap | null): number {
    const page = Number(query?.get('page'));
    return Number.isInteger(page) && page > 0 ? page : 1;
  }

  private syncUrl(pageNumber: number, replaceUrl: boolean): void {
    if (!this.router || typeof this.router.navigate !== 'function') return;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { page: pageNumber > 1 ? pageNumber : null },
      replaceUrl,
    });
  }

  private resolveUserId(username: string): Observable<string | null> {
    const normalizedUsername = username.toLocaleLowerCase('pt-BR');
    return this.session.ensureUser().pipe(
      switchMap((viewer) => {
        if (viewer?.username.toLocaleLowerCase('pt-BR') === normalizedUsername) return of(viewer.id);
        const viewerId = viewer?.id ?? null;
        const cached = this.shellState?.connectionId(viewerId, username);
        if (cached) return of(cached);
        return this.searchApi.search(username, 'USER').pipe(
          map(results => {
            const id = results.users.find(user => user.username.toLocaleLowerCase('pt-BR') === normalizedUsername)?.id ?? null;
            if (id) this.shellState?.rememberConnectionId(viewerId, username, id);
            return id;
          }),
        );
      }),
    );
  }
}
