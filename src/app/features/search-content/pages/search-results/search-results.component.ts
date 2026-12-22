import { NgTemplateOutlet } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { catchError, distinctUntilChanged, map, of, startWith, Subject, switchMap } from 'rxjs';
import { FeedSkeletonComponent } from '../../../../shared/components/page-skeleton/skeletons/feed-skeleton.component';
import { ListSkeletonComponent } from '../../../../shared/components/page-skeleton/skeletons/list-skeleton.component';
import { homeMessages } from '../../../../shared/i18n/catalogs/home.messages';
import { searchMessages } from '../../../../shared/i18n/catalogs/search.messages';
import { tmdbImageUrl } from '../../../../shared/utils/tmdb-image-url';
import { SearchApiService, SearchScope, SearchView } from '../../data-access/search-api.service';

interface SearchFilters {
  readonly q: string;
  readonly scope: SearchScope;
  readonly page: number;
}

interface SearchRow {
  readonly key: string;
  readonly title: string;
  readonly caption: string;
  readonly images: readonly string[];
  readonly link: string[] | null;
  readonly privateProfile?: boolean;
}

type SearchState =
  | { kind: 'idle' | 'invalid' | 'loading' }
  | { kind: 'ready'; page: SearchView }
  | { kind: 'error'; message: string };

const COPY = homeMessages;
const SCOPES: ReadonlyArray<{ value: SearchScope; label: string }> = [
  { value: 'CONTENT', label: COPY.searchScopeContent },
  { value: 'MOVIE', label: COPY.searchScopeMovies },
  { value: 'SERIES', label: COPY.searchScopeSeries },
  { value: 'PERSON', label: COPY.searchScopePeople },
  { value: 'USER', label: COPY.searchScopeUsers },
  { value: 'LIST', label: COPY.searchScopeLists },
  { value: 'PICKS_TEMPLATE', label: COPY.searchScopePicksTemplates },
];
const CATALOG_SCOPES = new Set<SearchScope>(['CONTENT', 'MOVIE', 'SERIES', 'PERSON']);
const PAGE_SIZE = 18;

function readFilters(params: ParamMap): SearchFilters {
  const q = (params.get('q') ?? '').trim();
  const scope = SCOPES.find((choice) => choice.value === params.get('scope'))?.value ?? 'CONTENT';
  const rawPage = params.get('page') ?? '';
  const number = /^\d+$/.test(rawPage) ? Number(rawPage) : 1;
  const maxPage = CATALOG_SCOPES.has(scope) ? 500 : 2_147_483_647;
  const page = Number.isSafeInteger(number) && number > 0 ? Math.min(number, maxPage) : 1;
  return { q, scope, page };
}

function searchError(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    if (error.status === 401) return COPY.searchSessionError;
    if (error.status === 429) return COPY.searchRateLimitError;
  }
  return COPY.searchError;
}

function mediaImages(url: string | null | undefined, size: 'w185' | 'w342'): string[] {
  const image = tmdbImageUrl(url, size);
  return image ? [image] : [];
}

function presentResults(page: SearchView): SearchRow[] {
  switch (page.scope) {
    case 'CONTENT':
    case 'MOVIE':
    case 'SERIES':
      return page.contents.map((item) => ({
        key: item.type + ':' + item.tmdbId,
        title: item.title || COPY.searchTitleUnavailable,
        caption: [
          item.type === 'MOVIE' ? COPY.searchMovie : COPY.searchSeriesItem,
          item.releaseYear,
        ].filter(Boolean).join(' · '),
        images: mediaImages(item.posterUrl, 'w342'),
        link: ['/content', item.type.toLowerCase(), item.tmdbId],
      }));
    case 'PERSON':
      return page.people.map((item) => ({
        key: item.tmdbId,
        title: item.name || COPY.searchPersonUnavailable,
        caption: COPY.searchPerson,
        images: mediaImages(item.photoUrl, 'w185'),
        link: null,
      }));
    case 'USER':
      return page.users.map((item) => ({
        key: item.id,
        title: item.name || COPY.searchUserUnavailable,
        caption: '@' + item.username,
        images: [item.profilePicture || '/default-user-avatar.png'],
        link: ['/users', item.username],
        privateProfile: !item.profileDetailsVisible,
      }));
    case 'LIST':
      return page.lists.map((item) => ({
        key: item.id,
        title: item.name,
        caption: [
          item.owner?.username ? '@' + item.owner.username : '',
          item.itemsCount + ' ' + (item.itemsCount === 1 ? COPY.searchItem : COPY.searchItems),
        ].filter(Boolean).join(' · '),
        images: item.previewCards.slice(0, 5).flatMap((card) => mediaImages(card.posterUrl, 'w185')),
        link: ['/lists', item.id],
      }));
    case 'PICKS_TEMPLATE':
      return page.templates.map((item, index) => ({
        key: item.id ?? String(index),
        title: item.name || COPY.searchTemplateUnavailable,
        caption: [
          item.creator?.username ? '@' + item.creator.username : '',
          (item.categoriesCount ?? 0) + ' ' +
            (item.categoriesCount === 1 ? COPY.searchCategory : COPY.searchCategories),
        ].filter(Boolean).join(' · '),
        images: item.coverImage ? [item.coverImage] : [],
        link: item.id ? ['/picks/templates', item.id] : null,
      }));
  }
}

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, ReactiveFormsModule, RouterLink, FeedSkeletonComponent, ListSkeletonComponent],
  templateUrl: './search-results.component.html',
  styleUrl: './search-results.component.css',
})
export class SearchResultsComponent {
  protected readonly copy = searchMessages;
  protected readonly common = COPY;
  protected readonly scopes = SCOPES;
  protected readonly queryInput = new FormControl('', { nonNullable: true });
  protected readonly filters = signal<SearchFilters>({ q: '', scope: 'CONTENT', page: 1 });
  protected readonly state = signal<SearchState>({ kind: 'idle' });
  protected readonly rows = computed(() => {
    const state = this.state();
    return state.kind === 'ready' ? presentResults(state.page) : [];
  });
  protected readonly page = computed(() => {
    const state = this.state();
    return state.kind === 'ready' ? state.page : null;
  });

  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly api = inject(SearchApiService);
  private readonly retryRequests = new Subject<void>();

  constructor() {
    this.route.queryParamMap.pipe(
      map(readFilters),
      distinctUntilChanged((left, right) =>
        left.q === right.q && left.scope === right.scope && left.page === right.page),
      switchMap((filters) => {
        this.filters.set(filters);
        this.queryInput.setValue(filters.q, { emitEvent: false });
        if (filters.q.length === 0) return of<SearchState>({ kind: 'idle' });
        if (filters.q.length < 3 || filters.q.length > 100) {
          return of<SearchState>({ kind: 'invalid' });
        }
        return this.retryRequests.pipe(
          startWith(undefined),
          switchMap(() => this.api.search(filters.q, filters.scope, filters.page, PAGE_SIZE).pipe(
            map((page): SearchState => ({ kind: 'ready', page })),
            catchError((error: unknown) => of<SearchState>({ kind: 'error', message: searchError(error) })),
            startWith<SearchState>({ kind: 'loading' }),
          )),
        );
      }),
      takeUntilDestroyed(),
    ).subscribe((state) => this.state.set(state));
  }

  protected submit(event: Event): void {
    event.preventDefault();
    const q = this.queryInput.value.trim();
    void this.router.navigate(['/search'], { queryParams: { q, scope: this.filters().scope } });
  }

  protected retry(): void {
    this.retryRequests.next();
  }

  protected scopeParams(scope: SearchScope): SearchFilters {
    return { ...this.filters(), scope, page: 1 };
  }

  protected pageParams(page: number): SearchFilters {
    return { ...this.filters(), page };
  }
}
