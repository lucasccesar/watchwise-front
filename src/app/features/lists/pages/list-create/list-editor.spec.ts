import '@angular/compiler';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ContentApiService } from '../../../content/data-access/content-api.service';
import { SearchApiService } from '../../../search-content/data-access/search-api.service';
import { ListsApiService } from '../../data-access/lists-api.service';
import { ListCreateComponent } from './list-create.component';

const fields = { name: 'Queue', description: 'Example', visibility: 'PRIVATE', itemScope: 'MOVIE_OR_SERIES' };
const item = (i: number) => ({
  id: 'item-'+i, card: { type: i % 2 ? 'MOVIE' : 'SERIES', tmdbId: String(i),
    title: 'Title '+i, releaseYear: 2005, posterPath: '/poster.jpg' }, customPosterUrl: i === 1 ? 'https://cdn.example/custom.jpg' : null,
  position: i, nestedList: null,
});
const items = (n: number) => Array.from({length:n}, (_,i)=>item(i+1));
const ready = (n:number) => ({ status:'READY', ...fields, items:items(n) });

function setup(response: ReturnType<typeof of> | Subject<unknown> = of(ready(0)), pages: unknown[] = []) {
  const getDetail = vi.fn();
  for(const page of pages) getDetail.mockReturnValueOnce(of(page));
  const api = { getEditor: vi.fn().mockReturnValue(response), getDetail,
    updateList: vi.fn().mockReturnValue(of({})), removeItem: vi.fn().mockReturnValue(of(undefined)), removeItemsBulk: vi.fn().mockReturnValue(of(undefined)),
    addItem: vi.fn(), addItemsBulk: vi.fn().mockReturnValue(of([])) };
  const router = { navigate: vi.fn() };
  const toast = {success:vi.fn(),error:vi.fn()};
  const params = new BehaviorSubject(convertToParamMap({ listId: 'list-1' }));
  const search = vi.fn();
  const getSeriesSeasons = vi.fn().mockReturnValue(of([]));
  const injector = Injector.create({ providers: [
    { provide: ActivatedRoute, useValue: { paramMap: params, pathFromRoot: [{ snapshot: { paramMap: params.value } }] } },
    { provide: Router, useValue: router },
    { provide: ListsApiService, useValue: api },
    { provide: ContentApiService, useValue: { getSeriesSeasons } },
    { provide: SearchApiService, useValue: { search } },
    { provide: AuthSessionService, useValue: {user:()=>({id:'viewer'})} },
    { provide: ToastNotificationsService, useValue: toast },
  ] });
  const page = runInInjectionContext(injector,()=>new ListCreateComponent()) as any;
  return { page, api, router, toast, params, search, injector };
}

describe('List editor read model', () => {
  it.each([0,12,30,31,48,61,100])('opens %i items with one read and retains order', n => {
    const response=new Subject<unknown>();
    const {page,api}=setup(response);
    expect(page.loadingList()).toBe(true);
    expect(page.selectedItems()).toEqual([]);
    expect(api.getEditor).toHaveBeenCalledExactlyOnceWith('list-1');
    response.next(ready(n));
    expect(page.loadingList()).toBe(false);
    expect(page.selectedItems().map((x:any)=>x.existingListItemId)).toEqual(items(n).map(x=>x.id));
    expect(page.name()).toBe('Queue');
    expect(api.getDetail).not.toHaveBeenCalled();
  });
  it('preserves over-100 legacy lists through pagination', () => {
    const all=items(101);
    const pages=Array.from({length:4},(_,i)=>({...fields, owner:{id:'viewer'},items:{content:all.slice(i*30,(i+1)*30),hasNext:i<3}}));
    const {page,api}=setup(of({status:'LEGACY'}),pages);
    expect(api.getDetail).toHaveBeenCalledTimes(4);
    expect(page.selectedItems().map((x:any)=>x.existingListItemId)).toEqual(all.map(x=>x.id));
    expect(page.loadingList()).toBe(false);
  });
  it('preserves nested cards and the legacy loading path', () => {
    const nested={id:'nested-item',card:null,nestedList:{id:'child',name:'Child',previewCards:[{customPosterUrl:'https://cdn.example/child.jpg'}]}};
    const {page}=setup(of({status:'LEGACY'}),[{...fields,owner:{id:'viewer'},itemScope:'LIST',items:{content:[nested],hasNext:false}}]);
    expect(page.nestedListEdit()).toBe(true);
    expect(page.selectedItems()[0]).toMatchObject({existingListItemId:'nested-item',nestedListId:'child',imageUrl:'https://cdn.example/child.jpg'});
  });
  it('redirects readers with view permission and reports denied or failed reads', () => {
    const reader=setup(of({status:'READ_ONLY'}));
    expect(reader.router.navigate).toHaveBeenCalledWith(['/lists','list-1']);
    expect(reader.api.getDetail).not.toHaveBeenCalled();
    const failed=setup(throwError(()=>new Error('Forbidden')));
    expect(failed.page.loadError()).not.toBe('');
    expect(failed.api.getDetail).not.toHaveBeenCalled();
    failed.api.getEditor.mockReturnValue(of(ready(0)));
    failed.page.retryLoadList();
    expect(failed.page.loadError()).toBe('');
    expect(failed.page.loadingList()).toBe(false);
  });
  it('preserves duplicate detection, the inclusion limit and the save diff', () => {
    const {page,api}=setup(of(ready(100)));
    const duplicate={type:'MOVIE',tmdbId:'1',title:'Duplicate'};
    const novel={type:'MOVIE',tmdbId:'200',title:'Novel'};
    expect(page.isAlreadyAdded(duplicate)).toBe(true);
    page.selectSearchResult(duplicate);
    page.selectSearchResult(novel);
    expect(page.selectedItems()).toHaveLength(100);
    expect(page.formError()).not.toBe('');
    page.removeItem('existing-item-2');
    page.selectSearchResult(novel);
    expect(page.selectedItems()).toHaveLength(100);
    expect(page.selectedItems()[0].imageUrl).toBe('https://cdn.example/custom.jpg');
    page.submit({preventDefault(){}});
    expect(api.updateList).toHaveBeenCalledWith('list-1',{name:'Queue',description:'Example',visibility:'PRIVATE'});
    expect(api.removeItemsBulk).toHaveBeenCalledExactlyOnceWith('list-1', ['item-2']);
    expect(api.addItemsBulk).toHaveBeenCalledExactlyOnceWith('list-1', [{type:'MOVIE',tmdbId:'200'}]);
  });
  it('keeps the optimized route separate from paginated detail', () => {
    const http={get:vi.fn()};
    const api=new ListsApiService(http as unknown as HttpClient);
    api.getEditor('list/a');
    api.getDetail('list/a',{page:2,size:30});
    expect(http.get.mock.calls.map(([url])=>url)).toEqual(['/api/v1/lists/list%2Fa/editor','/api/v1/lists/list%2Fa/view']);
  });

  it('sends four removed items in one bulk DELETE', () => {
    const { page, api, router } = setup(of(ready(5)));
    const remove = vi.fn(() => of(undefined));
    const lists = new ListsApiService({ delete: remove } as unknown as HttpClient);
    api.removeItemsBulk.mockImplementation((id, ids) => lists.removeItemsBulk(id, ids));
    for (const id of ['item-1', 'item-2', 'item-3', 'item-4']) {
      page.removeItem('existing-' + id);
    }

    page.submit(new Event('submit'));

    expect(remove).toHaveBeenCalledExactlyOnceWith('/api/v1/lists/list-1/items/bulk', {
      body: { itemIds: ['item-1', 'item-2', 'item-3', 'item-4'] },
    });
    expect(api.removeItem).not.toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledExactlyOnceWith(['/lists', 'list-1']);
  });

  it('sends added content in one bulk request after deleting removed items', () => {
    const { page, api } = setup(of(ready(1)));
    const post = vi.fn().mockReturnValue(of([{ id: 'a' }, { id: 'b' }, { id: 'c' }]));
    const lists = new ListsApiService({ post } as unknown as HttpClient);
    api.addItemsBulk.mockImplementation((id, refs) => lists.addItemsBulk(id, refs));
    page.removeItem('existing-item-1');
    for (const tmdbId of ['101', '102', '103']) {
      page.selectSearchResult({ type: 'MOVIE', tmdbId, title: tmdbId });
    }

    page.submit(new Event('submit'));

    expect(api.removeItemsBulk).toHaveBeenCalledExactlyOnceWith('list-1', ['item-1']);
    expect(post).toHaveBeenCalledExactlyOnceWith('/api/v1/lists/list-1/items/bulk', {
      items: [
        { type: 'MOVIE', tmdbId: '101' },
        { type: 'MOVIE', tmdbId: '102' },
        { type: 'MOVIE', tmdbId: '103' },
      ],
    }, { headers: { 'Idempotency-Key': expect.any(String) } });
    expect(api.removeItemsBulk).toHaveBeenCalledBefore(post);
    expect(api.addItem).not.toHaveBeenCalled();
  });

  it('batches at most 100 items and retries only the unfinished batch', () => {
    const { page, api, router, toast } = setup(of(ready(1)));
    page.removeItem('existing-item-1');
    const refs = Array.from({ length: 101 }, (_, index) => ({
      type: 'MOVIE',
      tmdbId: String(index + 1000),
    }));
    // Inject a large draft to exercise the API boundary beyond the editor's selection cap.
    page.selectedItems.set(refs.map(reference => ({ key: reference.tmdbId, reference })));
    api.addItemsBulk.mockReturnValueOnce(of(refs.slice(0, 100).map(ref => ({ id: ref.tmdbId }))))
      .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 500 })))
      .mockReturnValueOnce(of([{ id: 'saved-tail' }]));

    page.submit(new Event('submit'));
    expect(toast.error).toHaveBeenCalledOnce();
    expect(router.navigate).not.toHaveBeenCalled();
    page.submit(new Event('submit'));

    expect(api.removeItemsBulk).toHaveBeenCalledExactlyOnceWith('list-1', ['item-1']);
    expect(api.addItemsBulk.mock.calls).toEqual([
      ['list-1', refs.slice(0, 100)],
      ['list-1', [{ type: 'MOVIE', tmdbId: '1100' }]],
      ['list-1', [{ type: 'MOVIE', tmdbId: '1100' }]],
    ]);
    expect(router.navigate).toHaveBeenCalledExactlyOnceWith(['/lists', 'list-1']);
  });

  it('cancels a pending edit save when the route is reused for another list', () => {
    const { page, api, router, params } = setup(of(ready(1)));
    const addition = new Subject<unknown>();
    api.addItemsBulk.mockReturnValueOnce(addition);
    page.selectSearchResult({ type: 'MOVIE', tmdbId: '20', title: 'New' });
    page.submit(new Event('submit'));
    expect(addition.observed).toBe(true);

    api.getEditor.mockReturnValueOnce(of({ ...ready(0), name: 'Another list' }));
    params.next(convertToParamMap({ listId: 'list-2' }));
    addition.next([{ id: 'old-list-item' }]);

    expect(addition.observed).toBe(false);
    expect(api.getEditor).toHaveBeenLastCalledWith('list-2');
    expect(page.name()).toBe('Another list');
    expect(page.selectedItems()).toEqual([]);
    expect(page.creating()).toBe(false);
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('cancels a pending edit save and route observation on destruction', () => {
    const { page, api, params, injector, router } = setup(of(ready(0)));
    const update = new Subject<unknown>();
    api.updateList.mockReturnValueOnce(update);
    page.submit(new Event('submit'));
    expect(update.observed).toBe(true);

    page.ngOnDestroy();
    injector.destroy();
    update.next({});
    params.next(convertToParamMap({ listId: 'list-2' }));

    expect(update.observed).toBe(false);
    expect(params.observed).toBe(false);
    expect(api.getEditor).toHaveBeenCalledOnce();
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('cancels an in-flight search when the user selects a series', () => {
    vi.useFakeTimers();
    try {
      const { page, search } = setup();
      const results = new Subject<unknown>();
      search.mockReturnValue(results);
      page.setKind('SEASONS');
      page.updateSearch({ target: { value: 'Sci-fi' } });
      vi.runAllTimers();
      expect(results.observed).toBe(true);

      page.selectSeries({ type: 'SERIES', tmdbId: '20', title: 'A' });
      results.next({ contents: [{ type: 'SERIES', tmdbId: '21' }] });

      expect(results.observed).toBe(false);
      expect(page.searchResults()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('schedules one fresh search when returning from the series picker', () => {
    vi.useFakeTimers();
    try {
      const { page, search } = setup();
      search.mockReturnValue(of({ contents: [] }));
      page.setKind('SEASONS');
      page.updateSearch({ target: { value: 'Sci-fi' } });
      page.selectSeries({ type: 'SERIES', tmdbId: '20', title: 'A' });
      page.returnToSeriesSearch();
      page.returnToSeriesSearch();
      vi.runAllTimers();

      expect(search).toHaveBeenCalledExactlyOnceWith('Sci-fi', 'SERIES');
    } finally {
      vi.useRealTimers();
    }
  });
});

