import '@angular/compiler';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ContentApiService } from '../../../content/data-access/content-api.service';
import { SearchApiService, type SearchView } from '../../../search-content/data-access/search-api.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { PicksApiService, type PicksOptionView, type PicksTemplateCategory } from '../../data-access/picks-api.service';
import { PickFillComponent } from './pick-fill.component';

describe('PickFillComponent fixed option pagination', () => {
  const category = (id: string, displayOrder: number) => ({
    id, displayOrder, group: 'PRIMARY', optionMode: 'FIXED', options: [{ id: id + '-first' }],
  }) as PicksTemplateCategory;
  const first = category('first', 0);
  const second = category('second', 1);
  const optionPage = (page: number, ids: string[], hasNext: boolean) => ({
    content: ids.map((id) => ({ id } as PicksOptionView)), page, size: 20, totalElements: 21, totalPages: 2, hasNext,
  });

  function createComponent(availableCategories?: PicksTemplateCategory[]) {
    const params = convertToParamMap({ templateId: 'template' });
    const paramMap = new BehaviorSubject(params);
    const searchApi = { search: vi.fn() };
    const router = { navigate: vi.fn() };
    const categories = availableCategories ?? [
      { ...first, optionsPage: optionPage(1, ['first-a'], true) },
      { ...second, optionsPage: optionPage(1, ['second-a'], false) },
    ];
    const get = vi.fn((url: string, _options?: { params: HttpParams }) =>
      url.endsWith('/options/view') ? of(optionPage(1, ['first-a'], true))
        : of({ id: url.split('/').at(url.endsWith('/view') ? -2 : -1), categories }));
    const api = Object.assign(new PicksApiService({ get } as unknown as HttpClient), { createPick: vi.fn() });
    const getOptions = vi.spyOn(api, 'getTemplateOptionViews');
    const injector = Injector.create({ providers: [
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: params }, paramMap } },
      { provide: Router, useValue: router },
      { provide: SearchApiService, useValue: searchApi },
      { provide: ContentApiService, useValue: {} },
      { provide: ToastNotificationsService, useValue: {} },
      { provide: PicksApiService, useValue: api },
    ] });
    return { component: runInInjectionContext(injector, () => new PickFillComponent()), api, get, getOptions, paramMap, searchApi, router };
  }

  const movieCategory: PicksTemplateCategory = { id: 'movie', name: 'Filme', description: null, group: 'PRIMARY', displayOrder: 0, allowedType: 'MOVIE', optionMode: 'OPEN', options: [] };
  const personCategory: PicksTemplateCategory = { ...movieCategory, id: 'person', name: 'Pessoa', allowedType: 'PERSON' };
  const movie = { tmdbId: '603', type: 'MOVIE', title: 'Matrix', previewStatus: 'AVAILABLE' } as const;
  const searchResult: SearchView = { scope: 'MOVIE', query: 'matrix', page: 1, size: 5, totalPages: 1, totalResults: 1, hasNext: false, contents: [movie], people: [], lists: [], templates: [], users: [] };

  it('discards a movie search when another category opens', () => {
    const { component, searchApi } = createComponent([movieCategory, personCategory]);
    const pending = new Subject<SearchView>();
    searchApi.search.mockReturnValueOnce(pending);
    component['openCategory'](movieCategory);
    component['searchQuery'].set('matrix');
    component['search'](new Event('submit'));

    component['openCategory'](personCategory);
    pending.next(searchResult);

    expect(component['searchResults']().contents).toEqual([]);
  });

  it('labels the action that opens content', () => {
    const { component } = createComponent();
    expect(component['imageActions'][0].label).toBe('Abrir conteúdo');
  });

  it('opens the new template and drops the previous template draft and publish response', () => {
    const { component, api, paramMap, router } = createComponent([movieCategory]);
    const publication = new Subject<{ id: string }>();
    api.createPick.mockReturnValueOnce(publication);
    component['openCategory'](movieCategory);
    component['chooseContent'](movie);
    component['setVisibility']('PRIVATE');
    component['publish']();

    paramMap.next(convertToParamMap({ templateId: 'next' }));
    publication.next({ id: 'stale' });

    expect(component['template']()?.id).toBe('next');
    expect(component['categoryRoute']()).toEqual(['/picks/templates', 'next']);
    expect(component['answers']().size).toBe(0);
    expect(component['visibility']()).toBe('PUBLIC');
    expect(component['publishing']()).toBe(false);
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('loads all first pages from one options-only GET and fetches later pages on demand', () => {
    const { component, get, getOptions } = createComponent();
    expect(get.mock.calls.map(([url, options]) => [url, options?.params.toString()])).toEqual([
      ['/api/v1/picks-templates/template/view', 'include=options'],
    ]);
    component['openCategory'](second);
    expect(component['fixedOptions'](second.id).map(option => option.id)).toEqual(['second-a']);
    component['openCategory'](first);
    expect(component['fixedOptions'](first.id).map(option => option.id)).toEqual(['first-a']);
    expect(getOptions).not.toHaveBeenCalled();

    getOptions.mockReturnValueOnce(of(optionPage(2, ['first-a', 'first-b'], false)));
    component['loadMoreFixedOptions']();
    expect(component['fixedOptions'](first.id).map(option => option.id)).toEqual(['first-a', 'first-b']);
    expect(getOptions).toHaveBeenCalledExactlyOnceWith('template', 'first', 2, 20);
  });

  it('keeps a successful page after a failure, retries it and discards an abandoned request', () => {
    const { component, getOptions } = createComponent();
    component['openCategory'](first);
    getOptions.mockReturnValueOnce(throwError(() => new Error('Read failed')));
    component['loadMoreFixedOptions']();
    expect(component['fixedOptions'](first.id).map((option) => option.id)).toEqual(['first-a']);
    const late = new Subject<ReturnType<typeof optionPage>>();
    getOptions.mockReturnValueOnce(late);
    component['loadMoreFixedOptions']();
    expect(getOptions).toHaveBeenLastCalledWith('template', 'first', 2, 20);
    component['openCategory'](second);
    late.next(optionPage(2, ['stale'], false));
    expect(component['fixedOptions'](first.id).map((option) => option.id)).toEqual(['first-a']);
    expect(component['fixedOptions'](second.id).map((option) => option.id)).toEqual(['second-a']);
  });
});
