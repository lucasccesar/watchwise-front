import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, ViewEncapsulation, ElementRef, ViewChild, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { merge, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { DiaryApiService, DiaryRecord, DiaryRecordPage, DiarySortBy } from '../../../diary/data-access/diary-api.service';
import { ContentImageAction, ContentImageActionsComponent, ContentListTarget } from '../../../../shared/components/content-image-actions/content-image-actions.component';
import { ResponsiveBannerComponent } from '../../../../shared/components/responsive-banner/responsive-banner.component';
import { DialogBackdropComponent } from '../../../../shared/components/dialog-backdrop/dialog-backdrop.component';
import { ModalFocusDirective } from '../../../../shared/directives/modal-focus.directive';
import { ProfileAllTimeStats } from '../../data-access/profile-api.service';
import { resolveRating } from '../../../../shared/utils/community-rating';
import { ProfileTab } from '../../state/profile-tab';
import type { ProfilePageMetadata } from '../../state/profile-tab';

@Component({
  selector: 'app-profile-history',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  templateUrl: './profile-history.component.html',
  styleUrls: ['./profile-history.component.css'],
  imports: [RouterLink, DecimalPipe, ContentImageActionsComponent, ResponsiveBannerComponent, DialogBackdropComponent, ModalFocusDirective],
})
export class ProfileHistoryComponent extends ProfileTab {
  protected readonly historySummarySlide = signal(0);

  protected readonly diary = signal<DiaryRecordPage | null>(null);

  protected readonly profileFiltersOpen = signal(false);

  private loadedAllTimeStatsForUserId: string | null = null;
  protected readonly allTime = signal<ProfileAllTimeStats | null>(null);

  @ViewChild('historySummaryGrid') private historySummaryGrid?: ElementRef<HTMLElement>;

  protected readonly historySort = signal<DiarySortBy>('NEWEST');

  protected readonly historyType = signal<'ALL' | 'MOVIE' | 'EPISODE'>('ALL');

  protected readonly historySeries = signal('');

  protected readonly historyScore = signal('');

  protected readonly historyDateFrom = signal('');

  protected readonly historyDateTo = signal('');

  protected readonly collapsedHistoryDays = signal<ReadonlySet<string>>(new Set());

  protected readonly activePosterMenu = signal<string | null>(null);

  protected readonly ratingScores = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

  protected readonly profileImageActions: readonly ContentImageAction[] = [
    { id: 'open-content', label: 'Abrir conteúdo', icon: 'eye' },
  ];

  protected listTargetForContent(content: {
    id?: string | null;
    type?: string | null;
    tmdbId?: string | null;
    seriesTmdbId?: string | null;
    seasonNumber?: number | null;
    episodeNumber?: number | null;
  } | null): ContentListTarget | null {
    if (!content) return null;
    const type = content.type?.toUpperCase();
    if (type === 'MOVIE' && content.tmdbId) return { type, tmdbId: content.tmdbId, contentId: content.id };
    if (type === 'SERIES' && (content.tmdbId || content.seriesTmdbId)) return { type, tmdbId: content.tmdbId || content.seriesTmdbId!, contentId: content.id };
    if (type === 'SEASON' && content.seriesTmdbId && content.seasonNumber != null) return { type, seriesTmdbId: content.seriesTmdbId, seasonNumber: content.seasonNumber, contentId: content.id };
    if (type === 'EPISODE' && content.seriesTmdbId && content.seasonNumber != null && content.episodeNumber != null) {
      return { type, seriesTmdbId: content.seriesTmdbId, seasonNumber: content.seasonNumber, episodeNumber: content.episodeNumber, contentId: content.id };
    }
    return null;
  }

  private readonly diaryApi = inject(DiaryApiService);

  protected toggleProfileFilters(): void { this.profileFiltersOpen.update((open) => !open); }

  protected closeProfileFilters(): void { this.profileFiltersOpen.set(false); }

  protected setHistorySort(value: string): void {
    if (value !== 'NEWEST' && value !== 'OLDEST' && value !== 'RATING_DESC' && value !== 'RATING_ASC') return;
    if (this.historySort() === value) return;
    this.historySort.set(value);
    this.reloadHistory();
  }

  protected setHistoryType(value: string): void {
    if (value !== 'ALL' && value !== 'MOVIE' && value !== 'EPISODE') return;
    if (this.historyType() === value) return;
    this.historyType.set(value);
    this.reloadHistory();
  }

  protected setHistorySeries(value: string): void {
    if (this.historySeries() === value) return;
    this.historySeries.set(value);
    this.reloadHistory();
  }

  protected setHistoryScore(value: string): void {
    if (this.historyScore() === value) return;
    this.historyScore.set(value);
    this.reloadHistory();
  }

  protected setHistoryDate(field: 'from' | 'to', value: string): void {
    if ((field === 'from' ? this.historyDateFrom() : this.historyDateTo()) === value) return;
    if (field === 'from') this.historyDateFrom.set(value);
    else this.historyDateTo.set(value);
    this.reloadHistory();
  }

  protected historyPageRuntime(): number {
    return (this.diary()?.content ?? []).reduce(
      (total, entry) => total + (entry.content.runtimeMinutes ?? entry.card?.runtimeMinutes ?? 0),
      0,
    );
  }

  protected readonly historyGroupsView = computed(() => {
    const groups = new Map<string, DiaryRecord[]>();
    for (const entry of this.diary()?.content ?? []) {
      const key = entry.watchedDate?.slice(0, 10) || '';
      const values = groups.get(key) ?? [];
      values.push(entry);
      groups.set(key, values);
    }
    return [...groups.entries()].map(([date, entries]) => ({
      date: date || null,
      entries,
      weekdayLabel: date ? this.weekdayDateLabel(date) : this.copy.dateUnavailable,
      dateLabel: date ? this.dateLabel(date) : this.copy.dateUnavailable,
      runtime: this.historyGroupRuntime(entries),
    }));
  });

  protected historyDayCollapsed(date: string | null): boolean {
    return this.collapsedHistoryDays().has(date ?? '');
  }

  protected allHistoryDaysCollapsed(): boolean {
    const groups = this.historyGroupsView();
    return groups.length > 0 && groups.every((group) => this.historyDayCollapsed(group.date));
  }

  protected toggleHistoryDay(date: string | null): void {
    const key = date ?? '';
    this.collapsedHistoryDays.update((collapsed) => {
      const next = new Set(collapsed);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  protected toggleHistoryDayGroups(): void {
    if (this.allHistoryDaysCollapsed()) {
      this.collapsedHistoryDays.set(new Set());
      return;
    }
    this.collapsedHistoryDays.set(new Set(this.historyGroupsView().map((group) => group.date ?? '')));
  }

  private historyGroupRuntime(entries: readonly DiaryRecord[]): string {
    const totalMinutes = entries.reduce((total, entry) => total + (entry.content.runtimeMinutes ?? entry.card?.runtimeMinutes ?? 0), 0);
    return this.formatDuration(totalMinutes);
  }

  private weekdayDateLabel(date: string): string {
    return new Date(date + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long' });
  }

  protected readonly historySeriesOptionsView = computed(() => {
    const options = new Map<string, string>();
    for (const entry of this.diary()?.content ?? []) {
      const id = entry.content.seriesTmdbId;
      if (id) options.set(id, entry.card?.title || id);
    }
    const selected = this.historySeries();
    if (selected && !options.has(selected)) options.set(selected, selected);
    return [...options.entries()].map(([id, title]) => ({ id, title }));
  });

  protected historyRangeStart(): number {
    return this.diary()?.totalElements ? (this.currentPage() - 1) * (this.diary()?.size ?? 30) + 1 : 0;
  }

  protected historyRangeEnd(): number {
    const data = this.diary();
    return data ? Math.min(this.currentPage() * data.size, data.totalElements) : 0;
  }

  private reloadHistory(): void {
    this.currentPage.set(1);
    this.loadSectionData();
    this.syncProfileUrl(true);
  }

  protected togglePosterMenu(id: string, event: MouseEvent): void {
    event.stopPropagation();
    this.activePosterMenu.update((active) => active === id ? null : id);
  }

  protected handleProfileEntryImageAction(entry: DiaryRecord, action: string): void {
    this.activePosterMenu.set(null);
    if (action !== 'open-content') return;
    const route = this.detailRoute(entry);
    if (!route) return;
    void this.router.navigate(route, { state: this.profileEntryNavigationState(entry) });
  }

  protected updateHistorySummarySlide(event: Event): void {
    const grid = event.currentTarget as HTMLElement;
    const cards = Array.from(grid.querySelectorAll<HTMLElement>('.profile-history-summary-track > article'));
    if (!cards.length) return;
    const stride = cards.length > 1
      ? cards[1].getBoundingClientRect().left - cards[0].getBoundingClientRect().left
      : cards[0].getBoundingClientRect().width;
    if (stride > 0) this.historySummarySlide.set(Math.max(0, Math.min(cards.length - 1, Math.round(grid.scrollLeft / stride))));
  }

  protected selectHistorySummarySlide(index: number): void {
    const grid = this.historySummaryGrid?.nativeElement;
    const card = grid?.querySelectorAll<HTMLElement>('.profile-history-summary-track > article')[index];
    if (!grid || !card) return;
    const gridBox = grid.getBoundingClientRect();
    const cardBox = card.getBoundingClientRect();
    const paddingLeft = Number.parseFloat(getComputedStyle(grid).paddingLeft) || 0;
    grid.scrollTo({ left: grid.scrollLeft + cardBox.left - gridBox.left - paddingLeft, behavior: 'smooth' });
    this.historySummarySlide.set(index);
  }

  protected asText(value: number): string {
    return String(value);
  }

  protected loadSection(userId: string, preserveExisting = false): void {
    this.sectionRequest?.unsubscribe();
    this.sectionRequest = undefined;
    const section = this.section();
    const mode = this.mode();
    if (!preserveExisting) this.resetSectionData();
    if (section === 'history' || section === 'reviews') {
      const shouldLoadSummary = section === 'history'
        && (preserveExisting || this.loadedAllTimeStatsForUserId !== userId);
      if (shouldLoadSummary) this.loadedAllTimeStatsForUserId = null;
      const summary = shouldLoadSummary
        ? this.profileApi.getAllTimeStats(userId).pipe(
            catchError(() => of(null)),
            map((data) => ({ kind: 'summary' as const, data })),
          )
        : null;
      const diary = this.diaryApi.getDiaryPage(userId, {
        page: this.currentPage(), size: section === 'history' ? 30 : this.pageSize,
        type: section === 'history' ? (this.historyType() === 'ALL' ? undefined : this.historyType() as 'MOVIE' | 'EPISODE') : mode === 'MOVIE' ? 'MOVIE' : 'EPISODE',
        hasReview: section === 'reviews' ? true : undefined,
        sortBy: section === 'history' ? this.historySort() : 'NEWEST',
        seriesTmdbId: section === 'history' ? this.historySeries() || undefined : undefined,
        score: section === 'history' && this.historyScore() ? Number(this.historyScore()) : undefined,
        dateFrom: section === 'history' ? this.historyDateFrom() || undefined : undefined,
        dateTo: section === 'history' ? this.historyDateTo() || undefined : undefined,
      });
      if (summary) {
        const entries = diary.pipe(map((data) => ({ kind: 'entries' as const, data })));
        this.readCurrentSection(userId, merge(summary, entries), (response) => {
          if (response.kind === 'summary') {
            this.allTime.set(response.data);
            if (response.data) this.loadedAllTimeStatsForUserId = userId;
          } else {
            this.diary.set(response.data);
          }
        });
      } else {
        this.readCurrentSection(userId, diary, (data) => this.diary.set(data));
      }
      return;
    }
  }

  protected override currentPageData(): ProfilePageMetadata | null {
    return this.diary();
  }

  protected profileCardRating(card: { stats?: { averageScore: number | null } | null; tmdbVoteAverage?: number | null } | null | undefined): string | null {
    if (!card) return null;
    const rating = resolveRating(card.stats?.averageScore, card.tmdbVoteAverage).value;
    return rating === null ? null : rating.toFixed(1);
  }

  protected profileCardRatingLabel(card: { stats?: { averageScore: number | null } | null; tmdbVoteAverage?: number | null } | null | undefined): string {
    if (!card) return '';
    const rating = resolveRating(card.stats?.averageScore, card.tmdbVoteAverage);
    if (rating.value === null) return '';
    const source = rating.source === 'tmdb' ? this.homeCopy.tmdbRating : this.homeCopy.communityAverage;
    return `${source} ${rating.value.toFixed(1)}`;
  }

  protected override applySectionQuery(value: (...names: string[]) => string | null): void {
    const historySort = value('historySort', this.section() === 'history' ? 'sort' : 'historySort');
    this.historySort.set(historySort === 'NEWEST' || historySort === 'OLDEST'
      || historySort === 'RATING_DESC' || historySort === 'RATING_ASC' ? historySort : 'NEWEST');
    const historyType = value('historyType', this.section() === 'history' ? 'type' : 'historyType');
    this.historyType.set(historyType === 'MOVIE' || historyType === 'EPISODE' ? historyType : 'ALL');
    this.historySeries.set(value('historySeries', this.section() === 'history' ? 'series' : 'historySeries') ?? '');
    const historyScore = value('historyScore');
    this.historyScore.set(historyScore && this.ratingScores.includes(Number(historyScore)) ? historyScore : '');
    this.historyDateFrom.set(value('historyDateFrom') ?? '');
    this.historyDateTo.set(value('historyDateTo') ?? '');
  }

  protected override sectionQueryParams(): Record<string, string | number | null> {
    const section = this.section();
    return {
      historySort: this.historySort() === 'NEWEST' ? null : this.historySort(),
      historyType: this.historyType() === 'ALL' ? null : this.historyType(),
      historySeries: this.historySeries() || null,
      historyScore: this.historyScore() || null,
      historyDateFrom: this.historyDateFrom() || null,
      historyDateTo: this.historyDateTo() || null,
    };
  }

  protected override resetSectionNavigation(): void {
    this.historyType.set('ALL');
    this.historySeries.set('');
    this.historyScore.set('');
    this.historyDateFrom.set('');
    this.historyDateTo.set('');
    this.historySort.set('NEWEST');
    this.collapsedHistoryDays.set(new Set());
  }
  constructor() {
    super();
    this.start('history');
  }
  protected resetSectionData(): void {
    this.diary.set(null);
    if (this.profile()?.id !== this.loadedAllTimeStatsForUserId) {
      this.allTime.set(null);
      this.loadedAllTimeStatsForUserId = null;
    }
  }
}
