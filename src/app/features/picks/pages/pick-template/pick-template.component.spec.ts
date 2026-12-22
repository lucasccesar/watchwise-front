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
const fixed = (id = 'fixed') => ({ id, optionMode: 'FIXED', options: [{ id: 'raw' }] });
const detail = (categories = [fixed()], id = 'a') => ({ id, name: 'Template ' + id, categories });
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

function finishIndependent(work: ReturnType<typeof open>, id = 'a') {
  const root = routeFor(id);
  work.resolve(root + '/my-picks/view', page('mine'));
  work.resolve(root + '/picks/view', page('community'));
  work.resolve(root + '/comments', page('comment'));
}

describe('PickTemplateComponent option loading', () => {
  it('retries the same page, removes repeated IDs and changes only the selected category', () => {
    const work = open();
    work.resolve(routeFor(), detail([fixed(), fixed('second')]));
    finishIndependent(work);
    work.resolve(option(), { ...page('first'), page: 1, hasNext: true });
    work.resolve(option('a', 'second'), { ...page('unrelated'), page: 1, hasNext: false });

    work.component['loadMoreOptions']('fixed');
    work.component['loadMoreOptions']('fixed');
    work.calls.at(-1)!.response.error(new HttpErrorResponse({ status: 503 }));
    expect(work.component['optionViews']().get('fixed')).toEqual(page('first').content);
    expect(work.component['loadingOptionPages']().has('fixed')).toBe(false);

    work.component['loadMoreOptions']('fixed');
    work.resolve(option(), { ...page('first', 'second', 'second'), page: 2, hasNext: false });
    work.component['loadMoreOptions']('fixed');

    expect(work.component['optionViews']().get('fixed')).toEqual(page('first', 'second').content);
    expect(work.component['optionViews']().get('second')).toEqual(page('unrelated').content);
    expect(work.calls.filter(call => call.url === option()).map(call => call.params?.get('page'))).toEqual(['1', '2', '2']);
    work.destroy();
  });

  it('cancels the pending second page when another template reuses the category ID', () => {
    const work = open();
    work.resolve(routeFor(), detail());
    finishIndependent(work);
    work.resolve(option(), { ...page('original'), page: 1, hasNext: true });
    work.component['loadMoreOptions']('fixed');
    const delayed = work.calls.at(-1)!;
    work.paramMap.next(convertToParamMap({ templateId: 'b' }));
    expect(delayed.response.observed).toBe(false);
    work.resolve(routeFor('b'), detail([fixed()], 'b'));
    finishIndependent(work, 'b');
    work.resolve(option('b'), { ...page('current'), page: 1, hasNext: false });
    delayed.response.next({ ...page('obsolete'), page: 2, hasNext: false });
    expect(work.component['optionViews']().get('fixed')).toEqual(page('current').content);
    work.destroy();
  });

  it('starts options before community finishes and preserves content, ordering and API parameters', () => {
    const work = open();
    const { component, calls, resolve } = work;
    const root = routeFor();
    const categories = [fixed(), fixed('second'), { ...fixed('open'), optionMode: 'OPEN' }, { ...fixed('empty'), options: [] }];
    resolve(root, detail(categories));
    expect(calls.map(c => c.url)).toEqual([root, root + '/my-picks/view', root + '/picks/view', root + '/comments', option(), option('a', 'second')]);
    expect(calls[2].params?.toString()).toBe('page=1&size=10&sort=RECENT');
    expect(calls[4].params?.toString()).toBe('page=1&size=100');
    expect(component['status']()).toBe('ready');
    expect(component['template']()).toEqual(detail(categories));
    expect(component['myPicksStatus']()).toBe('loading');
    resolve(option('a', 'second'), page('third'));
    resolve(option(), page('first', 'second'));
    finishIndependent(work);
    expect(component['status']()).toBe('ready');
    expect(component['template']()).toEqual(detail(categories));
    expect(component['myPicks']()).toEqual(page('mine').content);
    expect(component['communityPicks']()).toEqual(page('community').content);
    expect(component['comments']()).toEqual(page('comment').content);
    expect([...component['optionViews']()]).toEqual([
      ['fixed', page('first', 'second').content], ['second', page('third').content],
    ]);
    work.destroy();
  });

  it('waits for authorized template when the other endpoints complete first', () => {
    const work = open();
    finishIndependent(work);
    expect(work.calls).toHaveLength(4);
    work.resolve(routeFor(), detail());
    expect(work.calls.at(-1)?.url).toBe(option());
    expect(work.component['status']()).toBe('ready');
    work.destroy();
  });

  it.each([403, 404])('never starts options if the detail returns %s', status => {
    const work = open();
    work.calls[0].response.error(new HttpErrorResponse({ status }));
    expect(work.calls).toHaveLength(4);
    expect(work.component['status']()).toBe('error');
    expect(work.component['error']()).toBe(work.component['copy'].loadError);
    expect(work.calls.every(c => !c.response.observed)).toBe(true);
    work.destroy();
  });

  it.each([
    ['/my-picks/view', 'myPicksStatus'],
    ['/picks/view', 'communityStatus'],
    ['/comments', 'commentsStatus'],
  ] as const)('keeps the template and options available when %s fails', (path, status) => {
    const work = open();
    work.resolve(routeFor(), detail());
    const options = work.calls.at(-1)!;
    expect(options.url).toBe(option());
    work.calls.find(call => call.url === routeFor() + path)!.response.error(denied());
    expect(work.component['status']()).toBe('ready');
    expect(work.component['template']()).toEqual(detail());
    expect(work.component[status]()).toBe('error');
    expect(work.component['error']()).toBe('');
    expect(options.response.observed).toBe(true);
    work.destroy();
  });

  it('allows at most three initial option requests and continues after success or error', () => {
    const work = open();
    const optionCalls = () => work.calls.filter(call => call.url.endsWith('/options/view'));
    work.resolve(routeFor(), detail(['a', 'b', 'c', 'd', 'e'].map(fixed)));
    expect(optionCalls().map(call => call.url)).toEqual(['a', 'b', 'c'].map(id => option('a', id)));
    work.resolve(option('a', 'b'), page('b'));
    expect(optionCalls().at(-1)?.url).toBe(option('a', 'd'));
    optionCalls()[0].response.error(denied());
    expect(optionCalls().at(-1)?.url).toBe(option('a', 'e'));
    expect(optionCalls().filter(call => call.response.observed)).toHaveLength(3);
    work.destroy();
  });

  it('clears queued option requests when changing templates', () => {
    const work = open();
    work.resolve(routeFor(), detail(['a', 'b', 'c', 'd', 'e'].map(fixed)));
    work.paramMap.next(convertToParamMap({ templateId: 'b' }));
    const oldOptions = work.calls.filter(call => call.url.startsWith(routeFor() + '/categories/'));
    expect(oldOptions).toHaveLength(3);
    expect(oldOptions.every(call => !call.response.observed)).toBe(true);
    work.destroy();
  });

  it('labels the option action without exposing interpolation syntax', () => {
    const work = open();
    expect(work.component['optionActions'][0].label).toBe('Abrir conteúdo');
    work.destroy();
  });

  it('increments the template comment count after the server accepts a comment', () => {
    const work = open();
    work.resolve(routeFor(), { ...detail([]), commentsCount: 1 });
    work.component['commentText'].set('Um comentário');
    work.component['submitComment'](new Event('submit'));
    expect(work.post).not.toHaveBeenCalled();
    finishIndependent(work);
    work.component['submitComment'](new Event('submit'));
    expect(work.component['detail']()?.commentsCount).toBe(1);
    expect(work.post).toHaveBeenCalledWith(routeFor() + '/comments', { text: 'Um comentário', containsSpoiler: false });
    work.post.mock.results[0].value.next({ id: 'new-comment' });
    expect(work.component['detail']()?.commentsCount).toBe(2);
    expect(work.component['comments']()[0]?.id).toBe('new-comment');
    work.destroy();
  });

  it('preserves the empty visual fallback after an option error and makes one request on retry', () => {
    const work = open();
    work.resolve(routeFor(), detail());
    work.calls.at(-1)!.response.error(denied());
    finishIndependent(work);
    expect(work.component['status']()).toBe('ready');
    expect(work.component['optionViews']().size).toBe(0);
    work.component['load']();
    work.resolve(routeFor(), detail());
    expect(work.calls.filter(c => c.url === option())).toHaveLength(2);
    work.destroy();
  });

  it('cancels an in-flight option page when retrying the same template', () => {
    const work = open();
    work.resolve(routeFor(), detail());
    const old = work.calls.at(-1)!;
    work.component['load']();
    expect(old.response.observed).toBe(false);
    work.resolve(routeFor(), detail());
    finishIndependent(work);
    work.resolve(option(), page('current'));
    old.response.next(page('obsolete'));
    old.response.complete();
    expect(work.calls.filter(c => c.url === option())).toHaveLength(2);
    expect(work.component['optionViews']().get('fixed')).toEqual(page('current').content);
    work.destroy();
  });

  it('cancels stale requests when Angular reuses the route for a different template', () => {
    const work = open();
    work.resolve(routeFor(), detail());
    const old = work.calls.at(-1)!;
    work.paramMap.next(convertToParamMap({ templateId: 'b' }));
    expect(old.response.observed).toBe(false);
    work.resolve(routeFor('b'), detail([fixed()], 'b'));
    finishIndependent(work, 'b');
    work.resolve(option('b'), page('new'));
    old.response.next(page('obsolete'));
    old.response.complete();
    expect(work.component['template']()?.id).toBe('b');
    expect(work.component['optionViews']().get('fixed')).toEqual(page('new').content);
    expect(work.component['answerTemplateRoute']()).toContain('b');
    work.destroy();
  });

  it('cancels the outstanding detail, auxiliary and option subscriptions on destruction', () => {
    const work = open();
    work.calls[0].response.next(detail());
    work.destroy();
    expect(work.calls).toHaveLength(5);
    expect(work.calls.every(c => !c.response.observed)).toBe(true);
    expect(work.paramMap.observed).toBe(false);
  });

  it('does not request options for a template without categories', () => {
    const work = open();
    work.resolve(routeFor(), detail([]));
    finishIndependent(work);
    expect(work.calls).toHaveLength(4);
    expect(work.component['status']()).toBe('ready');
    expect(work.component['optionViews']().size).toBe(0);
    work.destroy();
  });
});

describe('PickTemplateComponent community sorting', () => {
  it('cancels the initial community request when the visible sort changes', () => {
    const work = open();
    const url = routeFor() + '/picks/view';
    const initial = work.calls.find(call => call.url === url)!;
    work.resolve(routeFor(), detail([]));
    work.component['refreshCommunity']('POPULAR');
    work.resolve(url, page('popular'));
    expect(initial.response.observed).toBe(false);
    initial.response.next(page('recent'));
    expect(work.component['communityPicks']()).toEqual(page('popular').content);
    work.destroy();
  });

  it('shows a section error when refreshing community Picks fails', () => {
    const work = open();
    work.resolve(routeFor(), detail([]));
    finishIndependent(work);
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
    work.resolve(routeFor(), detail([]));
    finishIndependent(work);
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
    work.resolve(routeFor(), detail([]));
    finishIndependent(work);
    work.component['refreshCommunity']('POPULAR');
    const pending = work.calls.at(-1)!;

    if (action === 'retry') work.component['load']();
    else if (action === 'different template') work.paramMap.next(convertToParamMap({ templateId: 'b' }));
    else work.destroy();

    expect(pending.response.observed).toBe(false);
    if (action !== 'destroy') work.destroy();
  });
});
