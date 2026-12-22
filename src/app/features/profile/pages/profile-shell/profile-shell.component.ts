import { DecimalPipe, DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, ViewEncapsulation, computed, inject, signal, viewChild, type ElementRef } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { Observable, Subscription, catchError, filter, map, of, switchMap } from 'rxjs';
import { AuthSessionService } from '../../../../core/session/session.service';
import { SessionLifecycleService } from '../../../../core/session/session-lifecycle.service';
import { ProfileSkeletonComponent } from '../../../../shared/components/page-skeleton/skeletons/profile-skeleton.component';
import { ResponsiveBannerComponent } from '../../../../shared/components/responsive-banner/responsive-banner.component';
import { SharePreviewComponent, type ShareCardModel } from '../../../../shared/components/share-preview/share-preview.component';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { profileMessages } from '../../../../shared/i18n/catalogs/profile.messages';
import { tmdbImageUrl } from '../../../../shared/utils/tmdb-image-url';
import { SearchApiService, type SearchUserView } from '../../../search-content/data-access/search-api.service';
import { ProfileApiService, type ProfileIdentity } from '../../data-access/profile-api.service';
import { ProfileShellState, normalizeProfileUsername, type ProfileFollowState, type ProfileShellSection, type ResolvedProfile } from '../../state/profile-shell.state';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PROFILE_BANNER = 'https://image.tmdb.org/t/p/w{size}/dg3OindVAGZBjlT3xYKqIAdukPL.jpg';
const PRIVATE_BANNER = 'https://image.tmdb.org/t/p/w{size}/sFEYsEfzTx7hhjetlNrme8B5OUo.jpg';
const TABS = [
  { key: 'profile', section: 'profile', path: '' },
  { key: 'progress', section: 'progress', path: 'progress' },
  { key: 'episodeRatingsMap', section: 'episode-ratings-map', path: 'episode-ratings-map' },
] as const;

function followState(ownedByViewer?: boolean, status?: 'ACCEPTED' | 'PENDING' | null): ProfileFollowState {
  if (ownedByViewer) return 'SELF';
  if (status === 'ACCEPTED') return 'FOLLOWING';
  return status === 'PENDING' ? 'PENDING' : 'NOT_FOLLOWING';
}

@Component({
  selector: 'app-profile-shell',
  standalone: true,
  imports: [DecimalPipe, RouterLink, RouterOutlet, ProfileSkeletonComponent, ResponsiveBannerComponent, SharePreviewComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  templateUrl: './profile-shell.component.html',
  styleUrls: ['./profile-loading-skeleton.css', './profile-shared.css', './profile-shell.component.css'],
})
export class ProfileShellComponent {
  protected readonly state = inject(ProfileShellState);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly session = inject(AuthSessionService);
  private readonly lifecycle = inject(SessionLifecycleService);
  private readonly profileApi = inject(ProfileApiService);
  private readonly searchApi = inject(SearchApiService);
  private readonly toasts = inject(ToastNotificationsService);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private lookup?: Subscription;
  private followRequest?: Subscription;
  private routeKey: string | null = null;
  private lookupStarted = false;

  protected readonly copy = profileMessages;
  protected readonly username = this.state.username;
  protected readonly section = this.state.activeSection;
  protected readonly profile = this.state.identity;
  protected readonly foundUser = this.state.foundUser;
  protected readonly status = this.state.status;
  protected readonly followState = this.state.followState;
  protected readonly followsViewer = this.state.followsViewer;
  protected readonly connections = computed(() => this.section() === 'followers' || this.section() === 'following');
  protected readonly isEpisodeMapNavigation = computed(() =>
    this.section() === 'episode-ratings-map' || this.section() === 'episode-ratings-map-show',
  );
  protected readonly tabs = TABS;
  protected readonly profileMenuOpen = signal(false);
  protected readonly followBusy = signal(false);
  private readonly profileMenuTrigger = viewChild<ElementRef<HTMLElement>>('profileMenuButton');
  protected readonly userName = computed(() =>
    this.profile()?.name || this.foundUser()?.name || this.profile()?.username || this.foundUser()?.username || this.username(),
  );
  protected readonly userHandle = computed(() => this.profile()?.username || this.foundUser()?.username || this.username());
  protected readonly profileHeroBackdrop = computed(() => this.profile()?.banner || this.state.overviewBackdrop());
  protected readonly bannerFallback = computed(() => this.status() === 'private' ? PRIVATE_BANNER : PROFILE_BANNER);

  constructor() {
    if (this.route.snapshot.firstChild || this.route.snapshot.data?.['profileSection']) this.syncRoute();
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(() => this.syncRoute());
    this.destroyRef.onDestroy(() => this.state.clear());
  }

  protected selectedSectionUrl(path: string): string[] {
    return path ? ['/users', this.username(), path] : ['/users', this.username()];
  }

  protected retry(): void {
    this.syncRoute(true);
  }

  protected follow(): void {
    const userId = this.profile()?.id ?? this.foundUser()?.id;
    const routeKey = this.routeKey;
    const viewerId = this.session.user()?.id;
    if (!userId || this.followBusy() || this.state.isSelf()) return;
    const following = this.followState() !== 'FOLLOWING';
    this.followBusy.set(true);
    this.followRequest = this.profileApi.setFollow(userId, following).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: result => {
        if (!this.isCurrent(routeKey, viewerId)) return;
        const pending = typeof result === 'object' && result !== null && 'status' in result && result.status === 'PENDING';
        const nextState = !following ? 'NOT_FOLLOWING' : pending ? 'PENDING' : 'FOLLOWING';
        const previousState = this.followState();
        const delta = Number(nextState === 'FOLLOWING') - Number(previousState === 'FOLLOWING');
        const profile = this.profile();
        const found = this.foundUser();
        const status = this.status();
        this.followBusy.set(false);
        if (status !== 'ready' && status !== 'private') return;
        this.state.setResolved(
          profile ? { ...profile, followersCount: Math.max(0, (profile.followersCount ?? 0) + delta) } : null,
          nextState,
          status,
          found ? {
            ...found,
            followersCount: Math.max(0, (found.followersCount ?? 0) + delta),
            viewerFollowStatus: nextState === 'FOLLOWING' ? 'ACCEPTED' : nextState === 'PENDING' ? 'PENDING' : null,
          } : null,
          this.followsViewer(),
        );
      },
      error: (error: unknown) => {
        if (!this.isCurrent(routeKey, viewerId)) return;
        this.followBusy.set(false);
        if (!this.handleSessionError(error)) this.toasts.error(this.copy.loadError);
      },
    });
  }

  protected toggleProfileMenu(): void {
    this.profileMenuOpen.update(open => !open);
  }

  protected openProfileSettings(): void {
    this.profileMenuOpen.set(false);
    void this.router.navigate(['/settings']);
  }

  protected openProfileAction(action: 'report' | 'block'): void {
    this.profileMenuOpen.set(false);
    this.toasts.info(action === 'report' ? 'A denúncia ficará disponível nesta tela.' : 'O bloqueio ficará disponível nesta tela.');
  }

  protected async copyProfileLink(): Promise<void> {
    this.profileMenuOpen.set(false);
    try {
      const clipboard = this.document.defaultView?.navigator.clipboard;
      if (!clipboard) {
        this.toasts.error(this.copy.copyError);
        return;
      }
      await clipboard.writeText(this.profileUrl());
      this.toasts.success(this.copy.copySuccess);
    } catch {
      this.toasts.error(this.copy.copyError);
    }
  }

  protected openSharePreview(event?: Event): void {
    const returnFocusTarget = this.profileMenuTrigger()?.nativeElement ?? (event?.currentTarget as HTMLElement | null) ?? null;
    this.profileMenuOpen.set(false);
    if (this.status() === 'ready' && this.section() === 'profile' && this.state.openOverviewShare) {
      this.state.openOverviewShare(event);
      this.state.sharePreview.update(preview => preview ? { ...preview, returnFocusTarget } : preview);
      return;
    }
    const model = computed<ShareCardModel>(() => ({
      kind: 'profile',
      title: this.userName(),
      subtitle: '@' + this.userHandle(),
      authorName: this.userName(),
      username: this.userHandle(),
      avatarUrl: this.profile()?.profilePicture ?? this.foundUser()?.profilePicture,
      backgroundUrl: tmdbImageUrl(this.profileHeroBackdrop() ?? this.bannerFallback(), 'w1280'),
      description: this.profile()?.description ?? this.foundUser()?.description,
    }));
    this.state.sharePreview.set({ model, url: this.profileUrl(), returnFocusTarget });
  }

  private syncRoute(force = false): void {
    const snapshot = this.route.snapshot;
    const data = snapshot.firstChild?.data ?? snapshot.data;
    const section: ProfileShellSection = data['connectionsMode'] ?? data['profileSection'] ?? 'profile';
    const viewer = this.session.user();
    const routeUsername = snapshot.paramMap.get('username');
    const username = routeUsername ?? viewer?.username ?? '';
    const viewerId = viewer?.id;
    const key = JSON.stringify([viewerId, normalizeProfileUsername(username)]);
    if (key !== this.routeKey) {
      this.lookup?.unsubscribe();
      this.followRequest?.unsubscribe();
      this.routeKey = key;
      this.lookupStarted = false;
      this.profileMenuOpen.set(false);
      this.followBusy.set(false);
    }
    this.state.selectRoute(viewerId ?? null, username, section);
    if (this.connections() || (!force && (this.lookupStarted || this.state.hasResolvedUsername(username)))) return;
    if (!normalizeProfileUsername(username)) {
      this.state.setUnresolved('error');
      return;
    }
    this.lookup?.unsubscribe();
    this.lookupStarted = true;
    this.state.setUnresolved('loading');
    const isOwnProgress = section === 'progress' && !routeUsername;
    const request = section === 'profile'
      ? this.getHeader(username)
      : isOwnProgress && viewerId && UUID.test(viewerId)
        ? this.getOwnProgressProfile(viewerId, username)
        : this.searchForProfile(username, isOwnProgress);
    this.lookup = request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: result => {
        if (!this.isCurrent(key, viewerId)) return;
        if (!result) {
          this.state.setUnresolved('error');
          return;
        }
        this.state.setResolved(result.identity, result.followState, result.status, result.foundUser, result.followsViewer);
      },
      error: (error: unknown) => {
        if (!this.isCurrent(key, viewerId)) return;
        if (error instanceof HttpErrorResponse && error.status === 403) this.state.setResolved(null, 'NOT_FOLLOWING', 'private');
        else this.state.setUnresolved('error');
        this.handleSessionError(error);
      },
    });
  }

  private getHeader(username: string): Observable<ResolvedProfile | null> {
    return this.profileApi.getHeader(username).pipe(map(header => header.access === 'UNAVAILABLE' ? null : {
      identity: header,
      followState: followState(header.ownedByViewer, header.viewerFollowStatus),
      status: header.access === 'PRIVATE' ? 'private' : 'ready',
      foundUser: null,
      followsViewer: header.followsViewer ?? false,
    }));
  }

  private getOwnProgressProfile(userId: string, username: string): Observable<ResolvedProfile | null> {
    return this.profileApi.getUser(userId).pipe(
      catchError((error: unknown) => {
        if (error instanceof HttpErrorResponse && (error.status === 403 || error.status === 404)) return of(null);
        throw error;
      }),
      switchMap(profile => {
        if (profile?.id?.toLowerCase() !== userId.toLowerCase()
          || normalizeProfileUsername(profile?.username ?? '') !== normalizeProfileUsername(username)
          || profile.viewerRelation !== 'SELF' || profile.isContentRestrictedByBlock) {
          return this.searchForProfile(username, true);
        }
        return of({ identity: profile, followState: 'SELF', status: 'ready', foundUser: null, followsViewer: false } satisfies ResolvedProfile);
      }),
    );
  }

  private searchForProfile(username: string, ownProgress: boolean): Observable<ResolvedProfile | null> {
    const handle = username.replace(/^@/, '');
    return this.searchApi.search(handle, 'USER').pipe(
      switchMap(results => {
        const found = results.users.find(user => normalizeProfileUsername(user.username) === normalizeProfileUsername(handle));
        if (!found || (ownProgress && !found.ownedByViewer)) return of(null);
        return this.profileApi.getUser(found.id).pipe(
          map(profile => ({
            ...this.searchIdentity(found, profile),
            status: !found.profileDetailsVisible || profile.isContentRestrictedByBlock
              || (profile.isProfilePublic === false && !found.ownedByViewer && profile.viewerRelation !== 'FOLLOWING')
              ? 'private' : 'ready',
          } satisfies ResolvedProfile)),
          catchError((error: unknown) => {
            if ((!found.profileDetailsVisible && !(error instanceof HttpErrorResponse && error.status === 401))
              || (error instanceof HttpErrorResponse && error.status === 403)) {
              return of(this.searchIdentity(found, null));
            }
            throw error;
          }),
        );
      }),
    );
  }

  private searchIdentity(found: SearchUserView, identity: ProfileIdentity | null): ResolvedProfile {
    return {
      identity,
      foundUser: found,
      followState: followState(found.ownedByViewer, found.viewerFollowStatus),
      followsViewer: found.followsViewer,
      status: 'private',
    };
  }

  private isCurrent(key: string | null, viewerId: string | undefined): boolean {
    return key === this.routeKey && viewerId === this.session.user()?.id;
  }

  private handleSessionError(error: unknown): boolean {
    if (!(error instanceof HttpErrorResponse) || error.status !== 401) return false;
    this.lifecycle.clearAll({ navigateToLogin: true });
    return true;
  }

  private profileUrl(): string {
    const origin = this.document.defaultView?.location.origin ?? '';
    return origin + '/users/' + encodeURIComponent(this.username());
  }
}
