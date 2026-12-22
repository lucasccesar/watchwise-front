import { DecimalPipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, ViewEncapsulation, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ListItemType, ListsApiService, UserListCard, UserListCardPage } from '../../../lists/data-access/lists-api.service';
import { PicksApiService, UserPickPreviewPage } from '../../../picks/data-access/picks-api.service';
import { WatchlistApiService, WatchlistContentType, WatchlistSort, WatchlistStatus, WatchlistView } from '../../../watchlist/data-access/watchlist-api.service';
import { ContentImageAction, ContentImageActionsComponent, ContentListTarget } from '../../../../shared/components/content-image-actions/content-image-actions.component';
import { ResponsiveBannerComponent } from '../../../../shared/components/responsive-banner/responsive-banner.component';
import { DialogBackdropComponent } from '../../../../shared/components/dialog-backdrop/dialog-backdrop.component';
import { ModalFocusDirective } from '../../../../shared/directives/modal-focus.directive';
import { listsMessages } from '../../../../shared/i18n/catalogs/lists.messages';
import { watchlistMessages } from '../../../../shared/i18n/catalogs/watchlist.messages';
import { picksMessages } from '../../../../shared/i18n/catalogs/picks.messages';
import { resolveRating } from '../../../../shared/utils/community-rating';
import { ProfileTab } from '../../state/profile-tab';
import type { ProfilePageMetadata } from '../../state/profile-tab';

type ProfileListSort = '' | 'name' | 'likesCount' | 'itemsCount' | 'commentsCount';

@Component({
  selector: 'app-profile-collections',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  templateUrl: './profile-collections.component.html',
  styleUrls: ['./profile-collections.component.css'],
  imports: [RouterLink, DecimalPipe, ContentImageActionsComponent, ResponsiveBannerComponent, DialogBackdropComponent, ModalFocusDirective],
})
export class ProfileCollectionsComponent extends ProfileTab {
  protected readonly listsCopy = listsMessages;

  protected readonly watchlistCopy = watchlistMessages;

  protected readonly picksCopy = picksMessages;

  protected readonly lists = signal<UserListCardPage | null>(null);

  protected readonly listItemType = signal<ListItemType | null>(null);

  protected readonly listSort = signal<ProfileListSort>('');

  protected readonly listSortDirection = signal<'asc' | 'desc'>('asc');

  protected readonly watchlist = signal<WatchlistView | null>(null);

  protected readonly watchlistType = signal<WatchlistContentType | null>(null);

  protected readonly watchlistGenre = signal<string | null>(null);

  protected readonly watchlistStatus = signal<WatchlistStatus>('ALL');

  protected readonly watchlistSort = signal<WatchlistSort>('DATE_ADDED');

  protected readonly watchlistDirection = signal<'ASC' | 'DESC'>('DESC');

  protected readonly profileFiltersOpen = signal(false);

  protected readonly picks = signal<UserPickPreviewPage | null>(null);

  protected readonly activePosterMenu = signal<string | null>(null);

  protected readonly watchlistGenreOptions = signal<string[]>([]);

  protected readonly profileImageActions: readonly ContentImageAction[] = [
    { id: 'open-content', label: 'Abrir conteúdo', icon: 'eye' },
  ];

  protected listTargetForProfileCard(type: string | null, tmdbId: string | null, seriesTmdbId: string | null): ContentListTarget | null {
    if (type === 'MOVIE' && tmdbId) return { type: 'MOVIE', tmdbId };
    if (type === 'SERIES' && (tmdbId || seriesTmdbId)) return { type: 'SERIES', tmdbId: tmdbId || seriesTmdbId! };
    return null;
  }

  private readonly listsApi = inject(ListsApiService);

  private readonly watchlistApi = inject(WatchlistApiService);

  private readonly picksApi = inject(PicksApiService);

  protected toggleProfileFilters(): void { this.profileFiltersOpen.update((open) => !open); }

  protected closeProfileFilters(): void { this.profileFiltersOpen.set(false); }

  protected setProfileListType(value: string): void {
    const types: Array<ListItemType | 'ALL'> = ['ALL', 'MOVIE', 'SERIES', 'SEASON', 'EPISODE', 'LIST'];
    if (!types.includes(value as ListItemType | 'ALL')) return;
    const next = value === 'ALL' ? null : value as ListItemType;
    if (this.listItemType() === next) return;
    this.listItemType.set(next);
    this.currentPage.set(1);
    this.loadSectionData();
    this.syncProfileUrl(true);
  }

  protected setProfileListSort(value: string): void {
    const sorts: ProfileListSort[] = ['', 'name', 'likesCount', 'itemsCount', 'commentsCount'];
    if (!sorts.includes(value as ProfileListSort)) return;
    const next = value as ProfileListSort;
    if (this.listSort() === next) return;
    this.listSort.set(next);
    this.currentPage.set(1);
    this.loadSectionData();
    this.syncProfileUrl(true);
  }

  protected toggleProfileListDirection(): void {
    if (!this.listSort()) return;
    this.listSortDirection.update((direction) => direction === 'asc' ? 'desc' : 'asc');
    this.currentPage.set(1);
    this.loadSectionData();
    this.syncProfileUrl(true);
  }

  protected profileListEntries(): UserListCard[] {
    return this.lists()?.content ?? [];
  }

  protected setWatchlistType(value: string): void {
    if (value !== '' && value !== 'MOVIE' && value !== 'SERIES') return;
    const next = value ? value as WatchlistContentType : null;
    if (this.watchlistType() === next) return;
    this.watchlistType.set(next);
    this.reloadWatchlist();
  }

  protected setWatchlistGenre(value: string): void {
    const next = value || null;
    if (this.watchlistGenre() === next) return;
    this.watchlistGenre.set(next);
    this.reloadWatchlist();
  }

  protected setWatchlistStatus(value: string): void {
    if (!['ALL', 'NEW', 'IN_PROGRESS', 'UPCOMING'].includes(value)) return;
    const next = value as WatchlistStatus;
    if (this.watchlistStatus() === next) return;
    this.watchlistStatus.set(next);
    this.reloadWatchlist();
  }

  protected setWatchlistSort(value: string): void {
    if (!['DATE_ADDED', 'RELEASE_DATE', 'RUNTIME', 'RATING', 'TITLE'].includes(value)) return;
    const next = value as WatchlistSort;
    if (this.watchlistSort() === next) return;
    this.watchlistSort.set(next);
    this.reloadWatchlist();
  }

  protected toggleWatchlistDirection(): void {
    this.watchlistDirection.update((direction) => direction === 'DESC' ? 'ASC' : 'DESC');
    this.reloadWatchlist();
  }

  private reloadWatchlist(): void {
    this.currentPage.set(1);
    this.loadSectionData();
    this.syncProfileUrl(true);
  }

  protected pageHasNext(): boolean {
    return this.currentPageData()?.hasNext ?? false;
  }

  protected handleProfileImageAction(type: 'MOVIE' | 'SERIES', tmdbId: string | null, action: string): void {
    this.activePosterMenu.set(null);
    if (action === 'open-content' && tmdbId) {
      void this.router.navigate(['/content', type === 'MOVIE' ? 'movie' : 'series', tmdbId]);
    }
  }

  protected asText(value: number): string {
    return String(value);
  }

  protected pickPreview(pick: import('../../../picks/data-access/picks-api.service').UserPickPreview): string {
    const first = pick.answeredCategories.find((answer) => answer.name);
    return first?.name ?? this.copy.tabs.picks;
  }

  protected loadSection(userId: string, preserveExisting = false): void {
    this.sectionRequest?.unsubscribe();
    this.sectionRequest = undefined;
    const section = this.section();
    if (!preserveExisting) this.resetSectionData();
    if (section === 'lists') {
      const sortBy = this.listSort() || undefined;
      this.readCurrentSection(userId, this.listsApi.getUserListsView(userId, {
        page: this.currentPage(), size: this.pageSize,
        itemType: this.listItemType() ?? undefined,
        sortBy,
        sortDirection: sortBy ? this.listSortDirection() : undefined,
      }), (data) => this.lists.set(data));
      return;
    }

    if (section === 'watchlist') {
      this.readCurrentSection(userId, this.watchlistApi.getView(userId, {
        type: this.watchlistType(), genre: this.watchlistGenre(), status: this.watchlistStatus(), sort: this.watchlistSort(),
        direction: this.watchlistDirection(), page: this.currentPage(), size: this.pageSize,
        includeGenreOptions: true,
      }), (data) => {
        const genres = [...new Set(data.availableGenres ?? [])].sort((left, right) => left.localeCompare(right, 'pt-BR'));
        this.watchlistGenreOptions.set(genres);
        const selectedGenre = this.watchlistGenre();
        if (data.availableGenres && selectedGenre && !genres.some(
          (genre) => genre.toLocaleLowerCase('pt-BR') === selectedGenre.toLocaleLowerCase('pt-BR'),
        )) {
          this.watchlistGenre.set(null);
          this.currentPage.set(1);
          this.syncProfileUrl(true);
          this.loadSection(userId, preserveExisting);
          return;
        }
        this.watchlist.set(data);
      });
      return;
    }

    if (section === 'picks') {
      this.readCurrentSection(userId, this.picksApi.getUserPicks(userId, this.currentPage(), this.pageSize),
        (data) => this.picks.set(data));
      return;
    }
  }

  protected override currentPageData(): ProfilePageMetadata | null {
    return this.section() === 'lists' ? this.lists() : this.section() === 'watchlist' ? this.watchlist() : this.picks();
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
    const listItemType = value('listItemType', this.section() === 'lists' ? 'type' : 'listItemType');
    this.listItemType.set(listItemType === 'MOVIE' || listItemType === 'SERIES' || listItemType === 'SEASON'
      || listItemType === 'EPISODE' || listItemType === 'LIST' ? listItemType : null);
    const listSort = value('listSort', this.section() === 'lists' ? 'sort' : 'listSort');
    this.listSort.set(listSort === 'name' || listSort === 'likesCount' || listSort === 'itemsCount'
      || listSort === 'commentsCount' ? listSort : '');
    const listSortDirection = value('listSortDirection', this.section() === 'lists' ? 'direction' : 'listSortDirection');
    this.listSortDirection.set(listSortDirection === 'desc' ? 'desc' : 'asc');

    const watchlistType = value('watchlistType', this.section() === 'watchlist' ? 'type' : 'watchlistType');
    this.watchlistType.set(watchlistType === 'MOVIE' || watchlistType === 'SERIES' ? watchlistType : null);
    this.watchlistGenre.set(value('watchlistGenre', this.section() === 'watchlist' ? 'genre' : 'watchlistGenre') ?? null);
    const watchlistStatus = value('watchlistStatus', this.section() === 'watchlist' ? 'status' : 'watchlistStatus');
    this.watchlistStatus.set(watchlistStatus === 'NEW' || watchlistStatus === 'IN_PROGRESS' || watchlistStatus === 'UPCOMING'
      ? watchlistStatus
      : 'ALL');
    const watchlistSort = value('watchlistSort', this.section() === 'watchlist' ? 'sort' : 'watchlistSort');
    this.watchlistSort.set(watchlistSort === 'RELEASE_DATE' || watchlistSort === 'RUNTIME' || watchlistSort === 'RATING'
      || watchlistSort === 'TITLE' ? watchlistSort : 'DATE_ADDED');
    const watchlistDirection = value('watchlistDirection', this.section() === 'watchlist' ? 'direction' : 'watchlistDirection');
    this.watchlistDirection.set(watchlistDirection === 'ASC' ? 'ASC' : 'DESC');
  }

  protected override sectionQueryParams(): Record<string, string | number | null> {
    const section = this.section();
    return {
      listItemType: this.listItemType(),
      listSort: this.listSort() || null,
      listSortDirection: this.listSortDirection() === 'asc' ? null : this.listSortDirection(),
      watchlistType: this.watchlistType(),
      watchlistGenre: this.watchlistGenre(),
      watchlistStatus: this.watchlistStatus() === 'ALL' ? null : this.watchlistStatus(),
      watchlistSort: this.watchlistSort() === 'DATE_ADDED' ? null : this.watchlistSort(),
      watchlistDirection: this.watchlistDirection() === 'DESC' ? null : this.watchlistDirection(),
    };
  }

  protected override resetSectionNavigation(): void {
    this.listItemType.set(null);
    this.listSort.set('');
    this.listSortDirection.set('asc');
    this.watchlistType.set(null);
    this.watchlistGenre.set(null);
    this.watchlistGenreOptions.set([]);
    this.watchlistStatus.set('ALL');
    this.watchlistSort.set('DATE_ADDED');
    this.watchlistDirection.set('DESC');
    this.profileFiltersOpen.set(false);
  }
  constructor() {
    super();
    this.start('lists');
  }
  protected resetSectionData(): void {
    this.lists.set(null);
    this.watchlist.set(null);
    this.picks.set(null);
  }
}
