import { HttpErrorResponse } from '@angular/common/http';
import { Directive, DestroyRef, OnDestroy, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, type ParamMap } from '@angular/router';
import { combineLatest, Observable, of, Subscription } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthSessionService } from '../../../core/session/session.service';
import { SessionLifecycleService } from '../../../core/session/session-lifecycle.service';
import { DiaryRecord } from '../../diary/data-access/diary-api.service';
import { ToastNotificationsService } from '../../../shared/components/toast-notifications/toast-notifications.service';
import { ProfileApiService, ProfileContentCard, ProfileContentMode, ProfileDiaryPreview } from '../data-access/profile-api.service';
import { profileMessages } from '../../../shared/i18n/catalogs/profile.messages';
import { homeMessages } from '../../../shared/i18n/catalogs/home.messages';
import { tmdbImageUrl, type TmdbImageSize } from '../../../shared/utils/tmdb-image-url';
import { episodeContentNavigationState, episodeContentRoute } from '../../../shared/utils/episode-content-route';
import { parseTimestampSafe, toLocalDateKey } from '../../../shared/utils/date';
import { formatPtBrNumber, formatPtBrShortDate } from '../../../shared/utils/formatters';
import { ProfileShellState, normalizeProfileUsername, type ProfileSection, type ProfileShellStatus } from './profile-shell.state';

export type ProfilePageMetadata = { page: number; size: number; totalElements: number; totalPages: number; hasNext: boolean };

@Directive()
export abstract class ProfileTab implements OnDestroy {
  protected readonly shell = inject(ProfileShellState);
  protected readonly profile = this.shell.identity;
  protected readonly foundUser = this.shell.foundUser;
  protected readonly username = this.shell.username;
  protected readonly followState = this.shell.followState;
  protected readonly followsViewer = this.shell.followsViewer;
  protected readonly section = signal<ProfileSection>('profile');
  protected readonly mode = signal<ProfileContentMode>('MOVIE');
  protected readonly status = signal<ProfileShellStatus>('loading');
  protected readonly progressPageLoading = signal(false);
  protected sectionRequest?: Subscription;
  protected profileLoadVersion = 0;
  private tabKey: string | null = null;

  protected readonly toasts = inject(ToastNotificationsService);
  protected readonly copy = profileMessages;
  protected readonly homeCopy = homeMessages;
  protected readonly currentPage = signal(1);
  protected readonly pageSize = 20;
  protected readonly userName = computed(() => this.profile()?.name || this.foundUser()?.name || this.profile()?.username || this.foundUser()?.username || this.username());
  protected readonly route = inject(ActivatedRoute);
  protected readonly router = inject(Router);
  protected readonly session = inject(AuthSessionService);
  protected readonly lifecycle = inject(SessionLifecycleService);
  protected readonly destroyRef = inject(DestroyRef);
  protected readonly profileApi = inject(ProfileApiService);
  protected defaultProfileMode(section = this.section()): ProfileContentMode {
    return section === 'month-in-review' || section === 'year-in-review' || section === 'all-time-stats'
      ? 'EPISODE'
      : 'MOVIE';
  }
  protected syncProfileUrl(replaceUrl: boolean): void {
    if (typeof this.router.navigate !== 'function') return;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: this.profileQueryParams(),
      replaceUrl,
    });
  }
  protected pageNumbers(totalPages: number): number[] {
    const current = this.currentPage();
    const start = Math.max(1, Math.min(current - 2, totalPages - 4));
    return Array.from({ length: Math.max(0, Math.min(5, totalPages)) }, (_, index) => start + index);
  }
  protected pageTotalPages(): number {
    return this.currentPageData()?.totalPages ?? 1;
  }
  protected episodeRoute(seriesTmdbId: string, seasonNumber: number, episodeNumber: number): string[] {
    return ['/content/series', seriesTmdbId, 'season', String(seasonNumber), 'episode', String(episodeNumber)];
  }
  protected isOwnProfile(): boolean {
    return !!this.profile()?.id && this.profile()?.id === this.session.user()?.id;
  }
  protected handleProfileActionError(error: unknown): void {
    if (this.handleSessionError(error)) return;
    this.toasts.error(this.homeCopy.genericError);
  }
  protected handleSessionError(error: unknown): boolean {
    if (!(error instanceof HttpErrorResponse) || error.status !== 401) return false;
    this.lifecycle.clearAll({ navigateToLogin: true });
    return true;
  }
  protected captureProfileContext(): () => boolean {
    const version = this.profileLoadVersion;
    const id = this.profile()?.id ?? this.foundUser()?.id;
    return () => version === this.profileLoadVersion && id === (this.profile()?.id ?? this.foundUser()?.id);
  }
  protected profileEntryNavigationState(entry: DiaryRecord): { contentId: string } | undefined {
    return entry.content.type === 'EPISODE' ? episodeContentNavigationState(entry.content.id) : undefined;
  }
  protected imageUrl(path: string | null | undefined, size: TmdbImageSize = 'w342'): string | null {
    return tmdbImageUrl(path, size);
  }
  protected formatDuration(totalMinutes: number | null | undefined): string {
    const minutes = Math.max(0, totalMinutes ?? 0);
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    const remainingMinutes = minutes % 60;
    if (days) return days + 'd ' + hours + 'h';
    if (hours) return hours + 'h ' + remainingMinutes + 'min';
    return remainingMinutes + 'min';
  }
  protected formatCount(count: number): string {
    return formatPtBrNumber(Math.round(count * 10) / 10);
  }
  protected selectedSectionUrl(path: string): string[] {
    const base = '/users/' + encodeURIComponent(this.username());
    return path ? [base, path] : [base];
  }
  protected detailRoute(record: DiaryRecord | ProfileDiaryPreview): string[] | null {
    const content = record.content;
    if (!content) return null;
    if (content.type === 'MOVIE' && content.tmdbId) return ['/content/movie', content.tmdbId];
    if (content.type === 'SERIES' && (content.seriesTmdbId || content.tmdbId)) return ['/content/series', content.seriesTmdbId || content.tmdbId!];
    if (content.type === 'SEASON' && content.seriesTmdbId && content.seasonNumber !== null) {
      return ['/content/series', content.seriesTmdbId, 'season', String(content.seasonNumber)];
    }
    if (content.type === 'EPISODE') return episodeContentRoute(content);
    return null;
  }
  protected profileContentCardRoute(card: ProfileContentCard | null): string[] | null {
    if (!card) return null;
    if (card.type === 'MOVIE' && card.tmdbId) return ['/content/movie', card.tmdbId];
    if (card.type === 'SERIES' && (card.seriesTmdbId || card.tmdbId)) {
      return ['/content/series', card.seriesTmdbId || card.tmdbId!];
    }
    if (card.type === 'SEASON' && card.seriesTmdbId && card.seasonNumber !== null) {
      return ['/content/series', card.seriesTmdbId, 'season', String(card.seasonNumber)];
    }
    if (card.type === 'EPISODE') return episodeContentRoute(card);
    return null;
  }
  protected profileContentCardNavigationState(card: ProfileContentCard | null): { contentId: string } | undefined {
    return card?.type === 'EPISODE' ? episodeContentNavigationState(card.contentId) : undefined;
  }
  protected profilePreviewNavigationState(entry: ProfileDiaryPreview): { contentId: string } | undefined {
    return entry.content?.type === 'EPISODE' ? episodeContentNavigationState(entry.content.id) : undefined;
  }
  protected contentRoute(type: string | null, tmdbId: string | null, seriesTmdbId: string | null): string[] | null {
    const id = type === 'MOVIE' ? tmdbId : seriesTmdbId || tmdbId;
    if (!id) return null;
    return ['/content', type === 'MOVIE' ? 'movie' : 'series', id];
  }
  protected dateLabel(date: string | null | undefined): string {
    if (!date || date.length === 10) return formatPtBrShortDate(date, '—');
    const timestamp = parseTimestampSafe(date);
    return formatPtBrShortDate(timestamp && toLocalDateKey(timestamp), '—');
  }
  protected modeLabel(mode = this.mode()): string {
    return mode === 'MOVIE' ? this.copy.movies : this.copy.series;
  }
  protected loadSectionData(preserveExisting = false): void {
    const profile = this.profile();
    if (profile) this.loadSection(profile.id, preserveExisting);
  }
  protected readCurrentSection<T>(
    userId: string,
    request: Observable<T>,
    apply: (data: T) => void,
    onError: (error: unknown) => void = (error) => this.handleError(error),
  ): void {
    const section = this.section();
    const profileVersion = this.profileLoadVersion;
    const subscription = new Subscription();
    this.sectionRequest = subscription;
    const isCurrent = () => !subscription.closed && this.sectionRequest === subscription
      && this.profileLoadVersion === profileVersion && this.section() === section
      && this.profile()?.id === userId && this.status() !== 'private' && this.status() !== 'error';
    subscription.add(request.subscribe({
      next: (result) => { if (isCurrent()) apply(result); },
      error: (error: unknown) => { if (isCurrent()) onError(error); },
    }));
  }
  protected handleError(error: unknown): void {
    this.status.set(error instanceof HttpErrorResponse && error.status === 403 ? 'private' : 'error');
    this.handleSessionError(error);
  }

  protected start(defaultSection: ProfileSection): void {
    this.section.set(defaultSection);
    const params = this.route.paramMap ?? of(this.route.snapshot?.paramMap);
    const data = this.route.data ?? of(this.route.snapshot?.data);
    const query = this.route.queryParamMap ?? of(this.route.snapshot?.queryParamMap ?? null);
    combineLatest([params, data, query, this.shell.identityChanges$])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(([routeParams, routeData, queryParams]) => {
        const section = (routeData?.['profileSection'] as ProfileSection | undefined) ?? defaultSection;
        const routeUsername = this.route.parent?.snapshot.paramMap.get('username') ?? routeParams?.get('username');
        if (routeUsername && normalizeProfileUsername(routeUsername) !== normalizeProfileUsername(this.username())) {
          if (this.tabKey !== null) this.resetIdentity();
          this.status.set('loading');
          return;
        }
        const profile = this.profile();
        const status = this.shell.status();
        if (!profile || status !== 'ready') {
          if (this.tabKey !== null) this.resetIdentity();
          this.status.set(status);
          return;
        }
        const series = routeParams?.get('seriesTmdbId') ?? '';
        const identity = normalizeProfileUsername(this.username());
        const key = JSON.stringify([section, identity, profile.id, series]);
        if (this.tabKey !== key) {
          this.resetIdentity();
          this.section.set(section);
          this.tabKey = key;
          this.applyProfileQueryState(queryParams);
          this.status.set('ready');
          this.loadSection(profile.id);
          return;
        }

        const previousPage = this.currentPage();
        const previousFilters = JSON.stringify(this.sectionQueryParams());
        const previousMode = this.mode();
        if (!this.applyProfileQueryState(queryParams)) return;
        if (section === 'progress' && previousPage !== this.currentPage() && previousMode === this.mode()
            && previousFilters === JSON.stringify(this.sectionQueryParams())) {
          this.progressPageLoading.set(true);
        }
        this.loadSection(profile.id);
      });
  }

  ngOnDestroy(): void {
    this.profileLoadVersion++;
    this.sectionRequest?.unsubscribe();
  }

  protected abstract loadSection(userId: string, preserveExisting?: boolean): void;
  protected abstract resetSectionData(): void;

  protected applySectionQuery(_value: (...names: string[]) => string | null): void {}
  protected sectionQueryParams(): Record<string, string | number | null> { return {}; }
  protected resetSectionNavigation(): void {}
  protected currentPageData(): ProfilePageMetadata | null { return null; }

  protected chooseMode(mode: ProfileContentMode): void {
    if (this.mode() === mode) return;
    this.mode.set(mode);
    this.currentPage.set(1);
    this.loadSectionData();
    this.syncProfileUrl(true);
  }

  protected absoluteProfileUrl(path: string): string {
    return typeof window === 'undefined' ? path : window.location.origin + path;
  }

  protected retry(): void {
    this.status.set('ready');
    this.loadSectionData();
  }

  protected previousPage(): void { this.goToPage(this.currentPage() - 1); }
  protected nextPage(): void { this.goToPage(this.currentPage() + 1); }

  protected goToPage(page: number): void {
    if (this.progressPageLoading() || page < 1 || page > this.pageTotalPages() || page === this.currentPage()) return;
    this.currentPage.set(page);
    if (this.section() === 'progress') this.progressPageLoading.set(true);
    this.loadSectionData();
    this.syncProfileUrl(false);
  }

  protected profileQueryParams(): Record<string, string | number | null> {
    return {
      page: this.currentPage() > 1 ? this.currentPage() : null,
      mode: this.mode() === this.defaultProfileMode() ? null : this.mode(),
      month: null,
      year: null,
      mapRatingMode: null,
      ...this.sectionQueryParams(),
    };
  }

  private resetIdentity(): void {
    this.tabKey = null;
    this.profileLoadVersion++;
    this.sectionRequest?.unsubscribe();
    this.sectionRequest = undefined;
    this.currentPage.set(1);
    this.progressPageLoading.set(false);
    this.resetSectionNavigation();
    this.resetSectionData();
  }

  private applyProfileQueryState(query: ParamMap | null): boolean {
    const before = JSON.stringify(this.profileQueryParams());
    const value = (...names: string[]): string | null => {
      for (const name of names) {
        const current = query?.get(name);
        if (current != null) return current;
      }
      return null;
    };
    const page = Number(value('page'));
    this.currentPage.set(Number.isInteger(page) && page > 0 ? page : 1);
    const mode = value('mode');
    this.mode.set(mode === 'EPISODE' || mode === 'MOVIE' ? mode : this.defaultProfileMode());
    this.applySectionQuery(value);
    return before !== JSON.stringify(this.profileQueryParams());
  }
}
