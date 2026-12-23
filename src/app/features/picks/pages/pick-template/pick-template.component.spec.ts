import '@angular/compiler';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject, Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { PicksApiService } from '../../data-access/picks-api.service';
import { PickTemplateComponent } from './pick-template.component';

const routeFor = (id = 'a') => '/api/v1/picks-templates/' + id;
const option = (id = 'a', category = 'fixed') => routeFor(id) + '/categories/' + category + '/options/view';
const page = (...ids: string[]) => ({ content: ids.map(id => ({ id })) });
const optionPage = (id: string, hasNext = false) => ({
  ...page(id), page: 1, size: 20, totalElements: hasNext ? 21 : 1, totalPages: hasNext ? 2 : 1, hasNext,
});
const fixed = (id = 'fixed', firstPage = optionPage(id, true)) => ({
  id, optionMode: 'FIXED', options: [{ id: 'raw' }], optionsPage: firstPage,
});
const detail = (categories = [fixed()], id = 'a') => ({
  id, name: 'Template ' + id, categories, myPicks: page('mine'), communityPicks: page('community'),
  comments: page('comment'), commentsCount: 1,
});
const viewFor = (id = 'a') => routeFor(id) + '/view';
const denied = () => new HttpErrorResponse({ status: 403 });

function open() {
  const calls: { url: string; params?: HttpParams; response: Subject<unknown> }[] = [];
  const get = vi.fn((url: string, opts?: { params?: HttpParams }) => {
    const response = new Subject<unknown>();
    calls.push({ url, params: opts?.params, response });
    return response;
  });
  const paramMap = new BehaviorSubject(convertToParamMap({ templateId: 'a' }));
  const post = vi.fn((_url: string, _body: unknown) => new Subject<unknown>());
  const toastError = vi.fn();
  const injector = Injector.create({ providers: [
    { provide: PicksApiService, useValue: new PicksApiService({ get, post } as unknown as HttpClient) },
    { provide: ActivatedRoute, useValue: { snapshot: { paramMap: paramMap.value }, paramMap } },
    { provide: Router, useValue: { navigateByUrl: vi.fn() } },
    { provide: ToastNotificationsService, useValue: { error: toastError } },
  ] });
  const component = runInInjectionContext(injector, () => new PickTemplateComponent());
  function resolve(url: string, value: unknown) {
    const request = calls.findLast(c => c.url === url);
    if (!request) throw Error('Request missing: ' + url);
    request.response.next(value);
    request.response.complete();
  }
  return { calls, resolve, destroy: () => injector.destroy(), component, paramMap, post, toastError };
}

describe('PickTemplateComponent option loading', () => {
  it('loads ten fixed categories, both pick sections and comments from one view', () => {
    const work = open();
    const categories = Array.from({ length: 10 }, (_, index) => fixed('category-' + index));
    expect(work.calls.map(call => call.url)).toEqual([viewFor()]);
    expect(work.calls[0].params?.toString() ?? '').toBe('');

    work.resolve(viewFor(), detail(categories));

    expect(work.calls.map(call => call.url)).toEqual([viewFor()]);
    expect([...work.component['optionViews']().keys()]).toEqual(categories.map(category => category.id));
    expect(work.component['myPicks']()).toEqual(page('mine').content);
    expect(work.component['communityPicks']()).toEqual(page('community').content);
    expect(work.component['comments']()).toEqual(page('comment').content);
    work.destroy();
  });

  it('retries the same option page and appends unique items only for that category', () => {
    const work = open();
    work.resolve(viewFor(), detail([fixed('fixed', { ...optionPage('fixed', true), size: 12 }), fixed('second')]));
    work.component['loadMoreOptions']('fixed');
    work.component['loadMoreOptions']('fixed');
    const first = work.calls.at(-1)!;
    expect(first.url).toBe(option());
    expect(first.params?.toString()).toBe('page=2&size=12');
    first.response.error(new HttpErrorResponse({ status: 503 }));
    expect(work.component['optionViews']().get('fixed')).toEqual(page('fixed').content);
    expect(work.component['loadingOptionPages']().has('fixed')).toBe(false);

    work.component['loadMoreOptions']('fixed');
    work.resolve(option(), { ...page('fixed', 'new', 'new'), page: 2, hasNext: false });
    work.component['loadMoreOptions']('fixed');

    expect(work.component['optionViews']().get('fixed')).toEqual(page('fixed', 'new').content);
    expect(work.component['optionViews']().get('second')).toEqual(page('second').content);
    expect(work.calls.map(call => call.url)).toEqual([viewFor(), option(), option()]);
    work.destroy();
  });

  it('cancels outstanding option pagination while opening another template', () => {
    const work = open();
    work.resolve(viewFor(), detail());
    work.component['loadMoreOptions']('fixed');
    const old = work.calls.at(-1)!;
    work.paramMap.next(convertToParamMap({ templateId: 'b' }));
    expect(old.response.observed).toBe(false);
    work.resolve(viewFor('b'), detail([fixed('fixed', optionPage('current'))], 'b'));
    old.response.next(page('obsolete'));
    expect(work.component['optionViews']().get('fixed')).toEqual(page('current').content);
    work.destroy();
  });

  it.each([403, 404])('reports a template read error after HTTP %s without additional requests', status => {
    const work = open();
    work.calls[0].response.error(new HttpErrorResponse({ status }));
    expect(work.calls.map(call => call.url)).toEqual([viewFor()]);
    expect(work.component['status']()).toBe('error');
    expect(work.component['error']()).toBe(work.component['copy'].loadError);
    work.destroy();
  });

  it('labels the option action without exposing interpolation syntax', () => {
    const work = open();
    expect(work.component['optionActions'][0].label).toBe('Abrir conteúdo');
    work.destroy();
  });

  it('increments the template comment count after the server accepts a comment', () => {
    const work = open();
    work.component['commentText'].set('Um comentário');
    work.component['submitComment'](new Event('submit'));
    expect(work.post).not.toHaveBeenCalled();
    work.resolve(viewFor(), detail([]));
    work.component['submitComment'](new Event('submit'));
    expect(work.component['detail']()?.commentsCount).toBe(1);
    expect(work.post).toHaveBeenCalledWith(routeFor() + '/comments', { text: 'Um comentário', containsSpoiler: false }, { headers: { 'Idempotency-Key': expect.any(String) } });
    work.post.mock.results[0].value.next({ id: 'new-comment' });
    expect(work.component['detail']()?.commentsCount).toBe(2);
    expect(work.component['comments']()[0]?.id).toBe('new-comment');
    work.destroy();
  });

  it('cancels an unresolved view on retry and on destruction', () => {
    const work = open();
    const old = work.calls[0];
    work.component['load']();
    expect(old.response.observed).toBe(false);
    work.destroy();
    expect(work.calls).toHaveLength(2);
    expect(work.calls.every(call => !call.response.observed)).toBe(true);
  });
});

describe('PickTemplateComponent community sorting', () => {
  it('shows a section error when refreshing community Picks fails', () => {
    const work = open();
    work.resolve(viewFor(), detail([]));
    work.component['refreshCommunity']('POPULAR');
    work.calls.at(-1)!.response.error(denied());
    expect(work.component['status']()).toBe('ready');
    expect(work.component['communityStatus']()).toBe('error');
    expect(work.component['error']()).toBe('');
    expect(work.toastError).toHaveBeenCalledWith(work.component['copy'].communityLoadError);
    work.destroy();
  });

  it.each(['response', 'error'])('ignores a superseded community %s', outcome => {
    const work = open();
    work.resolve(viewFor(), detail([]));
    work.component['refreshCommunity']('POPULAR');
    const old = work.calls.at(-1)!;
    work.component['refreshCommunity']('RECENT');
    work.resolve(routeFor() + '/picks/view', page('current'));

    if (outcome === 'error') old.response.error(denied());
    else old.response.next(page('obsolete'));

    expect(work.component['communitySort']()).toBe('RECENT');
    expect(work.component['communityPicks']()).toEqual(page('current').content);
    expect(work.component['error']()).toBe('');
    work.destroy();
  });

  it.each(['retry', 'different template', 'destroy'])('cancels a pending community sort on %s', action => {
    const work = open();
    work.resolve(viewFor(), detail([]));
    work.component['refreshCommunity']('POPULAR');
    const pending = work.calls.at(-1)!;

    if (action === 'retry') work.component['load']();
    else if (action === 'different template') work.paramMap.next(convertToParamMap({ templateId: 'b' }));
    else work.destroy();

    expect(pending.response.observed).toBe(false);
    if (action !== 'destroy') work.destroy();
  });
});
