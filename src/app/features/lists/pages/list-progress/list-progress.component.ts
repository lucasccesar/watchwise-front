import { DecimalPipe, LowerCasePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, OnDestroy, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { combineLatest, Subscription, take } from 'rxjs';
import { readViewOption, writeViewQuery } from '../../../../shared/utils/view-query-state';
import { AuthSessionService } from '../../../../core/session/session.service';
import { ContentApiService } from '../../../content/data-access/content-api.service';
import { ContentImageAction, ContentImageActionsComponent, ContentListTarget } from '../../../../shared/components/content-image-actions/content-image-actions.component';
import { listProgressPageMessages } from '../../../../shared/i18n/catalogs/lists.messages';
import { homeMessages } from '../../../../shared/i18n/catalogs/home.messages';
import { FeedSkeletonComponent } from '../../../../shared/components/page-skeleton/skeletons/feed-skeleton.component';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { toLocalDateKey } from '../../../../shared/utils/date';
import { formatPtBrShortDate } from '../../../../shared/utils/formatters';
import { tmdbImageUrl } from '../../../../shared/utils/tmdb-image-url';
import { ListProgressData, ListSeriesProgress, ListsApiService } from '../../data-access/lists-api.service';

type ProgressSort = 'watched' | 'remaining' | 'title';
type ListProgressItem = ListProgressData['items'][number];
type SyncState = 'current' | 'updating' | 'confirmed-read-failed' | 'uncertain-read-failed' | 'unconfirmed' | 'checked';
type PendingMark = { seasonNumber: number; episodeNumber: number; uncertain: boolean };

@Component({
  selector: 'app-list-progress',
  standalone: true,
  imports: [DecimalPipe, LowerCasePipe, RouterLink, ContentImageActionsComponent, FeedSkeletonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './list-progress.component.html',
  styleUrl: './list-progress.component.css',
})
export class ListProgressComponent implements OnDestroy {
  protected readonly copy = listProgressPageMessages;
  protected readonly homeCopy = homeMessages;
  protected readonly listId = signal('');
  protected readonly data = signal<ListProgressData | null>(null);
  protected readonly status = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly errorMessage = signal('');
  protected readonly sort = signal<ProgressSort>('watched');
  protected readonly descending = signal(true);
  protected readonly expanded = signal<ReadonlySet<string>>(new Set());
  protected readonly savingSeriesId = signal<string | null>(null);
  protected readonly syncState = signal<SyncState>('current');
  protected readonly syncCanRetry = computed(() => {
    const state = this.syncState();
    return state === 'confirmed-read-failed' || state === 'uncertain-read-failed' || state === 'unconfirmed';
  });
  protected readonly syncMessage = computed(() => {
    switch (this.syncState()) {
      case 'updating': return this.copy.syncUpdating;
      case 'confirmed-read-failed': return this.copy.syncConfirmedReadFailed;
      case 'uncertain-read-failed': return this.copy.syncUncertainReadFailed;
      case 'unconfirmed': return this.copy.syncUnconfirmed;
      case 'checked': return this.copy.syncChecked;
      case 'current': return '';
    }
  });
  protected readonly hierarchyItems = computed(() => (this.data()?.items ?? [])
    .filter(({ content }) => content.type === 'SEASON' || content.type === 'EPISODE'));
  protected readonly seriesItems = computed(() => {
    const items = (this.data()?.items ?? []).filter((item) => item.content.type === 'SERIES' && item.seriesProgress);
    const ordered = [...items];
    const compareDate = (a: ListProgressItem, b: ListProgressItem) =>
      (a.seriesProgress?.lastWatchedDate ?? '').localeCompare(b.seriesProgress?.lastWatchedDate ?? '');
    const compareRemaining = (a: ListProgressItem, b: ListProgressItem) =>
      (a.seriesProgress?.remainingEpisodeCount ?? Number.MAX_SAFE_INTEGER) - (b.seriesProgress?.remainingEpisodeCount ?? Number.MAX_SAFE_INTEGER);
    const compareTitle = (a: ListProgressItem, b: ListProgressItem) => this.seriesTitle(a).localeCompare(this.seriesTitle(b), 'pt-BR');
    ordered.sort((a, b) => {
      const result = this.sort() === 'remaining' ? compareRemaining(a, b) : this.sort() === 'title' ? compareTitle(a, b) : compareDate(a, b);
      return this.descending() ? -result : result;
    });
    return ordered;
  });
  private readonly seasonsByItemId = computed(() => {
    const seasons = new Map<string, ListSeriesProgress['seasonProgress']>();
    for (const { id, seriesProgress } of this.data()?.items ?? []) {
      if (!seriesProgress) continue;
      seasons.set(id, [...seriesProgress.seasonProgress, ...(seriesProgress.completedSeasonProgress ?? [])]
        .sort((a, b) => a.seasonNumber - b.seasonNumber),
      );
    }
    return seasons;
  });
  protected readonly posterActions: readonly ContentImageAction[] = [
    { id: 'open-series', label: this.copy.series, icon: 'eye' },
  ];

  private readonly api = inject(ListsApiService);
  private readonly contentApi = inject(ContentApiService);
  private readonly session = inject(AuthSessionService);
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastNotificationsService);
  private readonly route = inject(ActivatedRoute);
  private readonly pendingMarks = signal<ReadonlyMap<string, PendingMark>>(new Map());
  private readonly routeRequest: Subscription;
  private readRequest?: Subscription;
  private writeRequest?: Subscription;

  constructor() {
    this.routeRequest = combineLatest([this.route.paramMap, this.route.queryParamMap]).subscribe(([params, query]) => {
      this.openList(params.get('listId') ?? '');
      this.sort.set(readViewOption(query.get('sort'), ['watched', 'remaining', 'title'] as const, 'watched'));
      this.descending.set(query.get('direction') !== 'ASC');
    });
  }

  ngOnDestroy(): void {
    this.routeRequest.unsubscribe();
    this.cancelRequests();
  }

  private cancelRequests(): void {
    this.writeRequest?.unsubscribe();
    this.readRequest?.unsubscribe();
  }

  private openList(id: string): void {
    const user = this.session.user();
    if (id && user && id === this.listId()) return;
    this.cancelRequests();
    this.listId.set(user ? id : '');
    this.data.set(null);
    this.sort.set('watched');
    this.descending.set(true);
    this.expanded.set(new Set());
    this.savingSeriesId.set(null);
    this.pendingMarks.set(new Map());
    this.syncState.set('current');
    if (!id || !user) {
      void this.router.navigateByUrl(id ? '/login' : '/lists');
      return;
    }
    this.load();
  }

  protected load(): void {
    this.readProgress(false);
  }

  protected refreshProgress(): void {
    if (this.syncCanRetry() && this.savingSeriesId() === null) {
      this.readProgress(true);
    }
  }

  private readProgress(keepCurrentView: boolean): void {
    this.readRequest?.unsubscribe();
    if (keepCurrentView) {
      this.syncState.set('updating');
    } else {
      this.status.set('loading');
      this.errorMessage.set('');
    }
    this.readRequest = this.api.getProgress(this.listId()).pipe(take(1)).subscribe({
      next: (data) => {
        this.data.set(data);
        const series = this.seriesItems();
        if (keepCurrentView) {
          const validIds = new Set(series.map(item => item.id));
          this.expanded.update(expanded => new Set([...expanded].filter(id => validIds.has(id))));
        } else {
          this.expanded.set(new Set(series[0] ? [series[0].id] : []));
        }
        this.resolvePendingMarks(series);
        this.status.set('ready');
      },
      error: (error: unknown) => {
        const unavailable = error instanceof HttpErrorResponse && [401, 403, 404].includes(error.status);
        if (keepCurrentView && !unavailable) {
          const uncertain = [...this.pendingMarks().values()].some(mark => mark.uncertain);
          this.syncState.set(uncertain ? 'uncertain-read-failed' : 'confirmed-read-failed');
          return;
        }
        this.data.set(null);
        this.status.set('error');
        this.errorMessage.set(error instanceof HttpErrorResponse && error.status === 0
          ? this.homeCopy.actionConnectionError
          : this.homeCopy.genericError);
      },
    });
  }

  private resolvePendingMarks(series: ListProgressItem[]): void {
    const pending = this.pendingMarks();
    const hadUncertain = [...pending.values()].some(mark => mark.uncertain);
    if (!hadUncertain) {
      if (pending.size) this.pendingMarks.set(new Map());
      this.syncState.set('current');
      return;
    }

    const unresolved = new Map<string, PendingMark>();
    for (const item of series) {
      const mark = pending.get(item.id);
      const next = item.seriesProgress?.nextEpisode;
      if (mark?.uncertain && next?.seasonNumber === mark.seasonNumber && next.episodeNumber === mark.episodeNumber) {
        unresolved.set(item.id, mark);
      }
    }
    this.pendingMarks.set(unresolved);
    this.syncState.set(unresolved.size ? 'unconfirmed' : 'checked');
  }

  protected chooseSort(sort: ProgressSort): void { void writeViewQuery(this.router, this.route, { sort }, true); }
  protected toggleDirection(): void {
    void writeViewQuery(this.router, this.route, { direction: this.descending() ? 'ASC' : null }, true);
  }
  protected toggleSeasons(itemId: string): void {
    this.expanded.update((current) => {
      const next = new Set(current);
      if (next.has(itemId)) next.delete(itemId); else next.add(itemId);
      return next;
    });
  }
  protected seasonsExpanded(itemId: string): boolean { return this.expanded().has(itemId); }

  protected seriesProgress(item: ListProgressItem): ListSeriesProgress | null { return item.seriesProgress; }
  protected seriesTitle(item: ListProgressItem): string {
    const progress = item.seriesProgress;
    return progress?.seriesTitle || progress?.title || this.copy.titleUnavailable;
  }
  protected seriesPoster(item: ListProgressItem): string | null {
    const progress = item.seriesProgress;
    const source = item.customPosterUrl || progress?.customPosterUrl || progress?.seriesPosterPath || progress?.posterPath;
    return tmdbImageUrl(source, 'w500');
  }
  protected seriesRoute(item: ListProgressItem): string[] {
    return ['/content/series', item.seriesProgress?.seriesTmdbId ?? item.content.seriesTmdbId ?? item.content.tmdbId ?? ''];
  }
  protected listTarget(item: ListProgressItem): ContentListTarget | null {
    const tmdbId = item.seriesProgress?.seriesTmdbId ?? item.content.seriesTmdbId ?? item.content.tmdbId;
    return tmdbId ? { type: 'SERIES', tmdbId } : null;
  }
  protected openSeries(item: ListProgressItem): void { void this.router.navigate(this.seriesRoute(item)); }
  protected progressPercent(progress: ListSeriesProgress): number { return Math.max(0, Math.min(100, progress.watchedPercentage ?? 0)); }
  protected watchedCount(progress: ListSeriesProgress): number { return progress.watchedEpisodeCount ?? 0; }
  protected totalCount(progress: ListSeriesProgress): number { return progress.totalEpisodeCount ?? 0; }
  protected remainingCount(progress: ListSeriesProgress): number { return progress.remainingEpisodeCount ?? 0; }
  protected remainingLabel(progress: ListSeriesProgress): string { return `${this.remainingCount(progress)} ${this.copy.remaining}`; }
  protected duration(minutes: number | null | undefined): string {
    if (minutes === null || minutes === undefined) return '—';
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    const remainder = minutes % 60;
    if (days) return remainder ? `${days}d ${hours}h ${remainder}m` : `${days}d ${hours}h`;
    if (hours) return remainder ? `${hours}h ${remainder}m` : `${hours}h`;
    return `${remainder}m`;
  }
  protected lastWatched(progress: ListSeriesProgress): string {
    return this.date(progress.lastWatchedDate, this.copy.notStarted);
  }
  protected lastEpisodeLabel(progress: ListSeriesProgress): string {
    if (progress.lastWatchedSeasonNumber === null || progress.lastWatchedEpisodeNumber === null) return 'T0 · E0';
    return `T${progress.lastWatchedSeasonNumber} · E${progress.lastWatchedEpisodeNumber} “${progress.lastWatchedEpisodeTitle || this.copy.episodeUnavailable}”`;
  }
  protected date(value: string | null | undefined, fallback: string = this.copy.releaseUnknown): string {
    return formatPtBrShortDate(value, fallback);
  }
  protected episodeDate(value: string | null): string { return this.date(value); }
  protected episodeRoute(item: ListProgressItem): string[] | null {
    const episode = item.seriesProgress?.nextEpisode;
    const seriesId = item.seriesProgress?.seriesTmdbId;
    if (!episode || !seriesId) return null;
    return ['/content/series', seriesId, 'season', String(episode.seasonNumber), 'episode', String(episode.episodeNumber)];
  }
  protected episodeImage(item: ListProgressItem): string | null {
    const path = item.seriesProgress?.nextEpisode?.stillPath;
    return tmdbImageUrl(path, 'w500');
  }
  protected markDisabled(item: ListProgressItem): boolean {
    const state = this.syncState();
    return this.status() !== 'ready' || this.savingSeriesId() !== null
      || (state !== 'unconfirmed' && this.pendingMarks().has(item.id))
      || state === 'confirmed-read-failed' || state === 'uncertain-read-failed'
      || item.seriesProgress?.nextEpisode?.availableToWatch === false;
  }

  protected markWatched(item: ListProgressItem): void {
    // Route changes and refreshes can replace the item while an interaction is queued.
    const current = this.data()?.items.find(candidate => candidate.id === item.id);
    const progress = current?.seriesProgress;
    const episode = progress?.nextEpisode;
    if (!current || !progress || !episode || this.markDisabled(current)) return;

    this.savingSeriesId.set(current.id);
    if (this.pendingMarks().has(current.id)) {
      const pending = new Map(this.pendingMarks());
      pending.delete(current.id);
      this.pendingMarks.set(pending);
      if (!pending.size) this.syncState.set('current');
    }
    this.writeRequest = this.contentApi.createSeriesDiaryEntry({
      content: {
        type: 'EPISODE',
        seriesTmdbId: progress.seriesTmdbId,
        seasonNumber: episode.seasonNumber,
        episodeNumber: episode.episodeNumber,
      },
      watchedDate: toLocalDateKey(new Date()),
    }).pipe(take(1)).subscribe({
      next: () => this.refreshAfterMark(current.id, episode.seasonNumber, episode.episodeNumber, false),
      error: (error: unknown) => {
        if (error instanceof HttpErrorResponse && [400, 401, 403, 404, 422, 429].includes(error.status)) {
          this.savingSeriesId.set(null);
          this.toasts.error(this.copy.actionError);
          return;
        }
        this.refreshAfterMark(current.id, episode.seasonNumber, episode.episodeNumber, true);
      },
    });
  }

  private refreshAfterMark(itemId: string, seasonNumber: number, episodeNumber: number, uncertain: boolean): void {
    this.pendingMarks.update(pending => new Map(pending).set(itemId, { seasonNumber, episodeNumber, uncertain }));
    this.savingSeriesId.set(null);
    this.readProgress(true);
  }

  protected seasonsForSeries(itemId: string) {
    return this.seasonsByItemId().get(itemId) ?? [];
  }

  protected hierarchyItemRoute(item: ListProgressItem): (string | number)[] | null {
    const { type, seriesTmdbId, seasonNumber, episodeNumber } = item.content;
    if (!seriesTmdbId || seasonNumber === null) return null;
    const route = ['/content/series', seriesTmdbId, 'season', seasonNumber];
    if (type === 'SEASON') return route;
    return episodeNumber === null ? null : [...route, 'episode', episodeNumber];
  }

  protected hierarchyItemTitle(item: ListProgressItem): string {
    const { type, seasonNumber, episodeNumber } = item.content;
    const season = seasonNumber === 0 ? this.copy.specials : `${this.copy.season} ${seasonNumber ?? '—'}`;
    return type === 'SEASON' ? season : `${season} · ${this.copy.episode} ${episodeNumber ?? '—'}`;
  }

  protected progressHasRows(): boolean {
    return this.seriesItems().length > 0 || this.hierarchyItems().length > 0
      || (this.data()?.movieProgress.totalItems ?? 0) > 0;
  }
  protected movieProgressPercent(): number {
    const movies = this.data()?.movieProgress;
    if (!movies?.totalItems) return 0;
    return Math.round((movies.watchedItems / movies.totalItems) * 100);
  }
  protected releaseYear(item: ListProgressItem): number | null { return item.seriesProgress?.releaseYear ?? null; }
}
