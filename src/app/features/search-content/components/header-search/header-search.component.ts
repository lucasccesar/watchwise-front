import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  output,
  signal,
  ViewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router, RouterLink } from '@angular/router';
import { catchError, filter, map, of, Subject, switchMap, timer } from 'rxjs';
import {
  SearchApiService,
  SearchContentView,
  SearchListView,
  SearchPersonView,
  SearchPicksTemplateView,
  SearchScope,
  SearchUserView,
  SearchView,
} from '../../data-access/search-api.service';
import { homeMessages } from '../../../../shared/i18n/catalogs/home.messages';
import { searchMessages } from '../../../../shared/i18n/catalogs/search.messages';
import { ModalFocusDirective } from '../../../../shared/directives/modal-focus.directive';
import { CheckIconComponent } from '../../../../shared/components/check-icon/check-icon.component';
import { tmdbImageUrl } from '../../../../shared/utils/tmdb-image-url';

type SearchSuggestionKind = 'content' | 'person' | 'list' | 'template' | 'user';

interface SearchSuggestion {
  kind: SearchSuggestionKind;
  scope: SearchScope;
  id?: string;
  username?: string;
  privateProfile?: boolean;
  tmdbId?: string;
  title: string;
  meta: string;
  imageUrl: string | null;
  imageShape: 'poster' | 'avatar' | 'cover' | 'icon';
  initials: string;
}

interface SearchRequest {
  query: string;
  scope: SearchScope;
}

type SearchResult =
  | { request: SearchRequest; response: SearchView }
  | { request: SearchRequest; error: unknown }
  | null;

@Component({
  imports: [RouterLink, ModalFocusDirective, CheckIconComponent],
  host: { '[class.header-search-host--open]': 'isOpen()' },
  selector: 'app-header-search',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './header-search.component.html',
  styleUrl: './header-search.component.css',
})
export class HeaderSearchComponent {
  protected readonly copy = homeMessages;
  protected readonly isOpen = signal(false);
  protected readonly isAnimatedIn = signal(false);
  protected readonly isClosing = signal(false);
  protected readonly isScopeMenuOpen = signal(false);
  protected readonly query = signal('');
  protected readonly selectedScope = signal<SearchScope>('CONTENT');
  protected readonly isLoading = signal(false);
  protected readonly hasSearched = signal(false);
  protected readonly results = signal<SearchSuggestion[]>([]);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly opened = output<void>();

  @ViewChild('searchInput') private searchInput?: ElementRef<HTMLInputElement>;
  @ViewChild('searchTrigger') private searchTrigger?: ElementRef<HTMLButtonElement>;

  private readonly searchRequests = new Subject<SearchRequest | null>();
  private readonly searchApi = inject(SearchApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(Router);
  private closeTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly searchScopes: Array<{ value: SearchScope; label: string }> = [
    { value: 'CONTENT', label: this.copy.searchScopeContent },
    { value: 'MOVIE', label: this.copy.searchScopeMovies },
    { value: 'SERIES', label: this.copy.searchScopeSeries },
    { value: 'PERSON', label: this.copy.searchScopePeople },
    { value: 'LIST', label: this.copy.searchScopeLists },
    { value: 'PICKS_TEMPLATE', label: this.copy.searchScopePicksTemplates },
    { value: 'USER', label: this.copy.searchScopeUsers },
  ];

  protected get selectedScopeLabel(): string {
    return (
      this.searchScopes.find((scope) => scope.value === this.selectedScope())?.label ??
      this.copy.searchScopeContent
    );
  }

  protected get selectedScopePlaceholder(): string {
    const placeholders: Record<SearchScope, string> = {
      CONTENT: this.copy.searchPlaceholderContent,
      MOVIE: this.copy.searchPlaceholderMovies,
      SERIES: this.copy.searchPlaceholderSeries,
      PERSON: this.copy.searchPlaceholderPeople,
      LIST: this.copy.searchPlaceholderLists,
      PICKS_TEMPLATE: this.copy.searchPlaceholderPicksTemplates,
      USER: this.copy.searchPlaceholderUsers,
    };

    return placeholders[this.selectedScope()];
  }

  constructor() {
    this.destroyRef.onDestroy(() => {
      if (this.closeTimer !== null) clearTimeout(this.closeTimer);
    });

    this.searchRequests
      .pipe(
        switchMap((request) => {
          if (!request) {
            return of(null);
          }

          return timer(300).pipe(
            switchMap(() =>
              this.searchApi.search(request.query, request.scope).pipe(
                map((response): SearchResult => ({ request, response })),
                catchError((error: unknown) => of({ request, error })),
              ),
            ),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((result) => this.applySearchResult(result));

    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationStart),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => this.closeSearch(false));
  }

  protected openSearch(): void {
    if (this.closeTimer !== null) {
      clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }

    this.isClosing.set(false);
    this.isAnimatedIn.set(false);
    this.isOpen.set(true);
    this.isScopeMenuOpen.set(false);
    this.opened.emit();
    requestAnimationFrame(() => {
      if (!this.isOpen() || this.isClosing()) return;
      this.isAnimatedIn.set(true);
      this.searchInput?.nativeElement.focus();
    });
    this.runSearch(this.query());
  }

  protected toggleSearch(): void {
    if (this.isClosing()) {
      this.openSearch();
      return;
    }

    if (this.isOpen()) {
      this.closeSearch();
      return;
    }

    this.openSearch();
  }

  protected closeSearch(restoreFocus = true): void {
    if (!this.isOpen() || this.isClosing()) return;

    this.isScopeMenuOpen.set(false);
    this.isLoading.set(false);
    this.hasSearched.set(false);
    this.results.set([]);
    this.errorMessage.set(null);
    this.searchRequests.next(null);
    this.isAnimatedIn.set(false);

    const closeDelay = this.searchCloseDelay();
    if (closeDelay === 0) {
      this.isOpen.set(false);
      if (restoreFocus) requestAnimationFrame(() => this.searchTrigger?.nativeElement.focus());
      return;
    }

    this.isClosing.set(true);
    this.closeTimer = setTimeout(() => {
      this.closeTimer = null;
      this.isOpen.set(false);
      this.isClosing.set(false);

      if (restoreFocus) requestAnimationFrame(() => this.searchTrigger?.nativeElement.focus());
    }, closeDelay);
  }

  protected toggleScopeMenu(): void {
    this.isScopeMenuOpen.update((open) => !open);
  }

  protected selectScope(scope: SearchScope): void {
    this.selectedScope.set(scope);
    this.isScopeMenuOpen.set(false);
    this.runSearch(this.query());
  }

  protected onQueryInput(value: string): void {
    this.query.set(value);
    this.runSearch(value);
  }

  protected onSubmit(event: SubmitEvent): void {
    event.preventDefault();
    const queryParams = this.resultQueryParams();
    if (queryParams.q.length < 3 || queryParams.q.length > 100) return;
    this.closeSearch(false);
    void this.router.navigate(['/search'], { queryParams });
  }

  protected onEscape(): void {
    if (this.isScopeMenuOpen()) {
      this.isScopeMenuOpen.set(false);
      return;
    }

    this.closeSearch();
  }

  protected showSearchPanel(): boolean {
    return this.isOpen() && !this.isClosing() && this.query().trim().length >= 3;
  }

  protected resultQueryParams(): { q: string; scope: SearchScope } {
    return { q: this.query().trim(), scope: this.selectedScope() };
  }

  protected suggestionRoute(result: SearchSuggestion): string[] {
    if (result.kind === 'user' && result.username) return ['/users', result.username];
    if (result.kind === 'content' && (result.scope === 'MOVIE' || result.scope === 'SERIES') && result.tmdbId) {
      return ['/content', result.scope.toLowerCase(), result.tmdbId];
    }
    if (result.kind === 'list' && result.id) return ['/lists', result.id];
    if (result.kind === 'template' && result.id) return ['/picks/templates', result.id];
    return ['/search'];
  }

  protected suggestionQueryParams(result: SearchSuggestion): { q: string; scope: SearchScope } | null {
    return this.suggestionRoute(result)[0] === '/search' ? this.resultQueryParams() : null;
  }

  protected suggestionKey(result: SearchSuggestion, index: number): string {
    return `${result.scope}:${result.id ?? result.tmdbId ?? `row-${index}`}`;
  }

  private runSearch(rawQuery: string): void {
    const query = rawQuery.trim();

    if (!this.isOpen() || query.length < 3 || query.length > 100) {
      this.isLoading.set(false);
      this.hasSearched.set(false);
      this.results.set([]);
      this.errorMessage.set(this.isOpen() && query.length > 100 ? searchMessages.queryLength : null);
      this.searchRequests.next(null);
      return;
    }

    this.isLoading.set(true);
    this.hasSearched.set(false);
    this.results.set([]);
    this.errorMessage.set(null);
    this.searchRequests.next({ query, scope: this.selectedScope() });
  }

  private searchCloseDelay(): number {
    if (typeof window === 'undefined') return 0;
    if (!window.matchMedia('(min-width: 801px)').matches) return 0;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 0;
    return 420;
  }

  private applySearchResult(result: SearchResult): void {
    if (!result) {
      return;
    }

    this.isLoading.set(false);
    this.hasSearched.set(true);

    if ('error' in result) {
      this.errorMessage.set(this.getErrorMessage(result.error));
      this.results.set([]);
      return;
    }

    this.errorMessage.set(null);
    this.results.set(this.mapResults(result.response, result.request.scope).slice(0, 5));
  }

  private mapResults(response: SearchView, scope: SearchScope): SearchSuggestion[] {
    if (scope === 'CONTENT' || scope === 'MOVIE' || scope === 'SERIES') {
      return response.contents.map((content) => this.mapContent(content));
    }

    if (scope === 'PERSON') {
      return response.people.map((person) => this.mapPerson(person));
    }

    if (scope === 'LIST') {
      return response.lists.map((list) => this.mapList(list));
    }

    if (scope === 'PICKS_TEMPLATE') {
      return response.templates.map((template) => this.mapTemplate(template));
    }

    return response.users.map((user) => this.mapUser(user));
  }

  private mapContent(content: SearchContentView): SearchSuggestion {
    const label = content.type === 'MOVIE' ? this.copy.searchMovie : this.copy.searchSeriesItem;
    const year = content.releaseYear ? ` · ${content.releaseYear}` : '';

    return {
      kind: 'content',
      scope: content.type,
      tmdbId: content.tmdbId,
      title: content.title || this.copy.searchTitleUnavailable,
      meta: `${label}${year}`,
      imageUrl: tmdbImageUrl(content.posterUrl, 'w342'),
      imageShape: 'poster',
      initials: '',
    };
  }

  private mapPerson(person: SearchPersonView): SearchSuggestion {
    const title = person.name || this.copy.searchPersonUnavailable;

    return {
      kind: 'person',
      scope: 'PERSON',
      tmdbId: person.tmdbId,
      title,
      meta: this.copy.searchPerson,
      imageUrl: tmdbImageUrl(person.photoUrl, 'w185'),
      imageShape: 'avatar',
      initials: this.getInitials(title),
    };
  }

  private mapList(list: SearchListView): SearchSuggestion {
    const countLabel = list.itemsCount === 1 ? this.copy.searchItem : this.copy.searchItems;
    const owner = list.owner.username ? `@${list.owner.username} · ` : '';

    return {
      kind: 'list',
      scope: 'LIST',
      id: list.id,
      title: list.name,
      meta: `${owner}${list.itemsCount} ${countLabel}`,
      imageUrl: tmdbImageUrl(list.previewCards[0]?.posterUrl, 'w342'),
      imageShape: list.previewCards[0]?.posterUrl ? 'poster' : 'icon',
      initials: '',
    };
  }

  private mapTemplate(template: SearchPicksTemplateView): SearchSuggestion {
    const categoriesCount = template.categoriesCount ?? 0;
    const countLabel =
      categoriesCount === 1
        ? this.copy.searchCategory
        : this.copy.searchCategories;
    const creator = template.creator?.username
      ? `@${template.creator.username} · `
      : '';

    return {
      kind: 'template',
      scope: 'PICKS_TEMPLATE',
      id: template.id,
      title: template.name || this.copy.searchTemplateUnavailable,
      meta: `${creator}${categoriesCount} ${countLabel}`,
      imageUrl: template.coverImage ?? null,
      imageShape: template.coverImage ? 'cover' : 'icon',
      initials: '',
    };
  }

  private mapUser(user: SearchUserView): SearchSuggestion {
    return {
      kind: 'user',
      scope: 'USER',
      id: user.id,
      username: user.username,
      privateProfile: !user.profileDetailsVisible,
      title: user.name || this.copy.searchUserUnavailable,
      meta: `@${user.username}`,
      imageUrl: user.profilePicture || '/default-user-avatar.png',
      imageShape: 'avatar',
      initials: this.getInitials(user.name),
    };
  }

  private getInitials(value: string): string {
    return value
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part.charAt(0))
      .join('')
      .toLocaleUpperCase('pt-BR');
  }

  private getErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse && error.status === 401) {
      return this.copy.searchSessionError;
    }

    if (error instanceof HttpErrorResponse && error.status === 429) {
      return this.copy.searchRateLimitError;
    }

    return this.copy.searchError;
  }
}
