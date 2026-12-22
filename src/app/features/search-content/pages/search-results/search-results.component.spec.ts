import '@angular/compiler';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { SearchApiService, SearchScope, SearchView } from '../../data-access/search-api.service';
import { SearchResultsComponent } from './search-results.component';
import { HeaderSearchComponent } from '../../components/header-search/header-search.component';

interface PageProbe {
  state(): { kind: string; message?: string };
  rows(): { key: string; link: string[] | null; privateProfile?: boolean }[];
  retry(): void;
}

const page = (scope: SearchScope, extras: Partial<SearchView> = {}): SearchView => ({
  scope, query: 'night', size: 18, page: 1, totalPages: 1, totalResults: 1, hasNext: false,
  contents: [], people: [], users: [], lists: [], templates: [], ...extras,
});

function connect(initial: Record<string, string>) {
  const queryParamMap = new BehaviorSubject(convertToParamMap(initial));
  const calls: { url: string; params: HttpParams; response: Subject<SearchView> }[] = [];
  const client = {
    get(url: string, { params }: { params: HttpParams }) {
      const response = new Subject<SearchView>();
      calls.push({ url, params, response });
      return response;
    },
  } as unknown as HttpClient;
  const navigate = vi.fn((_commands: string[], options: { queryParams: Record<string, string> }) => {
    queryParamMap.next(convertToParamMap(options.queryParams));
    return Promise.resolve(true);
  });
  const injector = Injector.create({ providers: [
    { provide: SearchApiService, useValue: new SearchApiService(client) },
    { provide: ActivatedRoute, useValue: { queryParamMap } },
    { provide: Router, useValue: { navigate } },
  ] });
  const searchResults = runInInjectionContext(injector, () => new SearchResultsComponent());
  return { component: searchResults as unknown as PageProbe, searchResults, calls, queryParamMap };
}

function connectHeader() {
  const search = vi.fn();
  const injector = Injector.create({ providers: [
    { provide: SearchApiService, useValue: { search } },
    { provide: Router, useValue: { events: new Subject() } },
  ] });
  const header = runInInjectionContext(injector, () => new HeaderSearchComponent());
  header['isOpen'].set(true);
  return { header, search };
}

describe('SearchResultsComponent', () => {
  it('uses the existing endpoint and sends only the selected scope and page', () => {
    const { calls, component, queryParamMap } = connect({ q: '  night ', scope: 'PICKS_TEMPLATE', page: '2' });

    expect(component.state().kind).toBe('loading');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('/api/v1/search/view');
    expect(calls[0].params.toString()).toBe('q=night&scope=PICKS_TEMPLATE&page=2&size=18');

    queryParamMap.next(convertToParamMap({ q: 'night', scope: 'PICKS_TEMPLATE', page: '2', unused: '1' }));
    expect(calls).toHaveLength(1);
  });

  it('does not request blank or invalid terms', () => {
    const { calls, component, queryParamMap } = connect({});
    expect(component.state().kind).toBe('idle');
    queryParamMap.next(convertToParamMap({ q: 'xx', scope: 'USER' }));
    expect(component.state().kind).toBe('invalid');
    queryParamMap.next(convertToParamMap({ q: 'x'.repeat(101), scope: 'USER' }));
    expect(component.state().kind).toBe('invalid');
    expect(calls).toHaveLength(0);
  });

  it('shows validation and clears previous results after submitting an overlong query', () => {
    const { calls, component, searchResults } = connect({ q: 'night', scope: 'MOVIE' });
    calls[0].response.next(page('MOVIE', { contents: [{ tmdbId: '1', type: 'MOVIE', title: 'Filme', previewStatus: 'AVAILABLE' }] }));
    expect(component.rows()).toHaveLength(1);

    searchResults['queryInput'].setValue('x'.repeat(101));
    searchResults['submit'](new Event('submit'));

    expect(component.state().kind).toBe('invalid');
    expect(component.rows()).toEqual([]);
    expect(calls).toHaveLength(1);
  });

  it('preserves the page limits of local and external scopes', () => {
    const { calls, queryParamMap } = connect({ q: 'night', scope: 'MOVIE', page: '700' });
    expect(calls[0].params.get('page')).toBe('500');

    queryParamMap.next(convertToParamMap({ q: 'night', scope: 'LIST', page: '700' }));
    expect(calls[1].params.get('page')).toBe('700');
  });

  it('renders only the current response after the route changes', () => {
    const { calls, component, queryParamMap } = connect({ q: 'night', scope: 'LIST' });
    queryParamMap.next(convertToParamMap({ q: 'night', scope: 'PERSON' }));
    expect(calls).toHaveLength(2);
    expect(calls[0].response.observed).toBe(false);

    calls[1].response.next(page('PERSON', { people: [{ tmdbId: '22', name: 'Pessoa' }] }));
    calls[0].response.next(page('LIST'));
    expect(component.rows()).toEqual([expect.objectContaining({ key: '22', link: null })]);
  });

  it('preserves series, films, user identity, list and template destinations', () => {
    const { calls, component, queryParamMap } = connect({ q: 'night', scope: 'CONTENT' });
    calls[0].response.next(page('CONTENT', { contents: [
      { tmdbId: '6', type: 'SERIES', title: 'Série', previewStatus: 'AVAILABLE' },
      { tmdbId: '23', type: 'MOVIE', title: 'Filme', previewStatus: 'PARTIAL' },
    ] }));
    expect(component.rows().map((item) => item.link)).toEqual([
      ['/content', 'series', '6'], ['/content', 'movie', '23'],
    ]);

    queryParamMap.next(convertToParamMap({ q: 'night', scope: 'USER' }));
    calls[1].response.next(page('USER', { users: [{
      id: 'acct1', name: 'Perfil privado', username: 'privado', profileDetailsVisible: false,
      ownedByViewer: false, followsViewer: false,
    }] }));
    expect(component.rows()).toEqual([expect.objectContaining({
      key: 'acct1', link: ['/users', 'privado'], privateProfile: true,
    })]);

    queryParamMap.next(convertToParamMap({ q: 'night', scope: 'LIST' }));
    calls[2].response.next(page('LIST', { lists: [{
      id: 'list1', owner: {}, name: 'Lista', description: null, visibility: 'PUBLIC', updatedAt: null,
      previewCards: [], itemsCount: 0, displayScope: 'EMPTY', likesCount: 0, commentsCount: 0,
      likedByViewer: false, ownedByViewer: false,
    }] }));
    expect(component.rows().map((item) => item.link)).toEqual([['/lists', 'list1']]);

    queryParamMap.next(convertToParamMap({ q: 'night', scope: 'PICKS_TEMPLATE' }));
    calls[3].response.next(page('PICKS_TEMPLATE', { templates: [{ id: 'template1', name: 'Modelo' }] }));
    expect(component.rows().map((item) => item.link)).toEqual([['/picks/templates', 'template1']]);
  });

  it('keeps rate-limit errors visible and retries only after an explicit action', () => {
    const { calls, component } = connect({ q: 'night', scope: 'MOVIE' });
    calls[0].response.error(new HttpErrorResponse({ status: 429 }));
    expect(component.state().message).toContain('Muitas buscas');
    expect(calls).toHaveLength(1);
    component.retry();
    expect(calls).toHaveLength(2);
    expect(calls[1].params.toString()).toBe(calls[0].params.toString());
  });

  it('keeps the header on its previous five-result request', () => {
    const get = vi.fn(() => of(page('SERIES')));
    const existing = new SearchApiService({ get } as unknown as HttpClient);

    existing.search('night', 'SERIES').subscribe();
    expect(get).toHaveBeenCalledWith('/api/v1/search/view', {
      params: expect.objectContaining({}),
    });
    const request = get.mock.calls as unknown as [string, { params: HttpParams }][];
    expect(request[0][1].params.toString()).toBe('q=night&scope=SERIES&page=1&size=5');
  });
});

describe('HeaderSearchComponent', () => {
  it('suppresses focus restoration when navigation closes the search', () => {
    const { header } = connectHeader();
    header['closeSearch'](false);
    expect(header['isOpen']()).toBe(false);
    expect(header['restoreFocusOnClose']?.()).toBe(false);
  });
  it('clears stale suggestions and cancels an active request when the trimmed query is too long', () => {
    vi.useFakeTimers();
    try {
      const { header, search } = connectHeader();
      const pending = new Subject<SearchView>();
      search.mockReturnValue(pending);
      header['onQueryInput']('night');
      vi.advanceTimersByTime(300);
      const response = page('CONTENT', { contents: [{ tmdbId: '1', type: 'MOVIE', title: 'Filme', previewStatus: 'AVAILABLE' }] });
      pending.next(response);
      expect(header['results']()).toHaveLength(1);

      header['onQueryInput'](` ${'x'.repeat(101)} `);
      pending.next(response);
      vi.advanceTimersByTime(300);

      expect(search).toHaveBeenCalledTimes(1);
      expect(pending.observed).toBe(false);
      expect(header['results']()).toEqual([]);
      expect(header['errorMessage']()).toBe('Digite de 3 a 100 caracteres para buscar.');
    } finally {
      vi.useRealTimers();
    }
  });

  it('routes same-title lists and templates by ID and keeps destination links free of search filters', () => {
    const { header } = connectHeader();
    header['query'].set('night');
    const list = { id: 'list-1', owner: {}, name: 'Top', description: null, visibility: 'PUBLIC' as const, updatedAt: null,
      previewCards: [], itemsCount: 0, displayScope: 'EMPTY' as const, likesCount: 0, commentsCount: 0, likedByViewer: false, ownedByViewer: false };
    const first = header['mapList'](list);
    const second = header['mapList']({ ...list, id: 'list-2' });
    const template = header['mapTemplate']({ id: 'tpl-1', name: 'Top' });
    const series = header['mapContent']({ tmdbId: '1399', type: 'SERIES', title: 'Top', previewStatus: 'AVAILABLE' });
    const person = header['mapPerson']({ tmdbId: '44', name: 'Top' });

    expect(first).toMatchObject({ id: 'list-1' });
    expect([first, second, template, series, person].map(result => header['suggestionRoute'](result))).toEqual([
      ['/lists', 'list-1'], ['/lists', 'list-2'], ['/picks/templates', 'tpl-1'], ['/content', 'series', '1399'], ['/search'],
    ]);
    expect([first, second, template, series, person].map(result => header['suggestionQueryParams'](result))).toEqual([
      null, null, null, null, { q: 'night', scope: 'CONTENT' },
    ]);
    expect(header['suggestionKey'](first, 1)).toBe(header['suggestionKey'](first, 0));
    expect(header['suggestionKey'](first, 0)).not.toBe(header['suggestionKey'](second, 0));
  });
});
