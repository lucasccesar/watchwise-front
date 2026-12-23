import '@angular/compiler';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { PicksApiService } from '../../data-access/picks-api.service';
import { PicksExploreComponent } from './picks-explore.component';
import { createQueryNavigation } from '../../../../shared/testing/query-navigation.stub';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';

const totalsPath = '/api/v1/users/me/picks/totals';
const explorePath = '/api/v1/picks/explore/view';
const catalogPath = '/api/v1/picks-templates';
const templatePage = { content: [], page: 1, size: 5, totalElements: 0, totalPages: 0, hasNext: false };

const spotlight = (id: string) => ({
  ...templatePage, content: [{ id }], totalElements: 60, totalPages: 3, hasNext: true,
});
const exploreView = (myTotals: { picksCount: number | null; templatesCount: number | null }) => ({
  popularWeek: templatePage, mostPicked: spotlight('MOST_PICKED'), recent: spotlight('RECENT'), myTotals,
});

function open(query?: Record<string, string>, totals: { picksCount: number | null; templatesCount: number | null } | null = {
  picksCount: 3, templatesCount: 2,
}, pendingView = false) {
  const navigation = createQueryNavigation(query);
  const pending = new Subject<ReturnType<typeof exploreView>>();
  const likeResponse = new Subject<void>();
  const post = vi.fn((_url: string) => likeResponse);
  const toastError = vi.fn();
  const get = vi.fn((url: string, options?: { params: { get(key: string): string | null } }) => {
    if (url === totalsPath) return totals === null
      ? throwError(() => new HttpErrorResponse({ status: 503 }))
      : of(totals);
    if (url === explorePath) {
      if (pendingView) return pending;
      return totals === null ? throwError(() => new HttpErrorResponse({ status: 503 })) : of(exploreView(totals));
    }
    if (url === catalogPath) {
      const sort = options?.params.get('sort');
      return of(sort === 'POPULAR_WEEK' ? templatePage : {
        ...templatePage, content: [{ id: sort }], totalElements: 60, totalPages: 3, hasNext: true,
      });
    }
    return of(templatePage);
  });
  const route = { queryParamMap: navigation.queryParamMap, snapshot: {
    pathFromRoot: query ? [{ routeConfig: { path: 'picks/templates' } }] : [],
  } };
  const api = new PicksApiService({ get, post } as unknown as HttpClient);
  const injector = Injector.create({ providers: [
    { provide: ActivatedRoute, useValue: route },
    { provide: Router, useValue: navigation },
    { provide: PicksApiService, useValue: api },
    { provide: ToastNotificationsService, useValue: { error: toastError } },
  ] });
  const page = runInInjectionContext(injector, () => new PicksExploreComponent());
  return { page, get, pending, navigation, post, likeResponse, toastError, destroy: () => injector.destroy() };
}

describe('Picks Explore header totals', () => {
  it('loads all three sections and totals in one request and uses the same view for filters', () => {
    const { page, get } = open();
    expect(get.mock.calls.map(([url]) => url)).toEqual([explorePath]);
    expect(page['heroStats']()).toBe('3 escolhas · 2 modelos');
    expect(page['myTemplateCountLabel']()).toBe('2 modelos');
    expect(page['popular']()?.content).toEqual([]);
    expect(page['recent']()?.content[0]?.id).toBe('RECENT');
    expect(page['mostPicked']()?.content[0]?.id).toBe('MOST_PICKED');
    page['selectOrigin']('COMMUNITY');
    expect(get.mock.calls.map(([url]) => url)).toEqual([explorePath, explorePath]);
    expect(get.mock.lastCall?.[1]?.params.get('origin')).toBe('COMMUNITY');
  });

  it('loads fresh totals on a new route instance and keeps catalog pagination and sort', () => {
    const { page, get } = open({ sort: 'MOST_PICKED', page: '2' }, { picksCount: 4, templatesCount: 3 });
    expect(get.mock.calls.map(([url]) => url)).toEqual([totalsPath, catalogPath]);
    expect(get.mock.calls[1][1]?.params.get('sort')).toBe('MOST_PICKED');
    expect(get.mock.calls[1][1]?.params.get('page')).toBe('2');
    expect(page['allTemplates']()?.content[0]?.id).toBe('MOST_PICKED');
    expect(page['heroStats']()).toBe('4 escolhas · 3 modelos');
  });

  it('keeps the paginated page request in the own-templates catalog', () => {
    const { get } = open({ scope: 'mine' });
    expect(get.mock.calls.map(([url]) => url)).toEqual([totalsPath, '/api/v1/users/me/picks-templates/view']);
    expect(get.mock.calls[1][1]?.params.get('size')).toBe('5');
  });

  it('hydrates the three collections together when the consolidated read resolves', () => {
    const { page, pending } = open(undefined, undefined, true);
    expect(page['status']()).toBe('loading');

    pending.next(exploreView({ picksCount: 1, templatesCount: 0 }));

    expect(page['status']()).toBe('ready');
    expect(page['recent']()?.content[0]?.id).toBe('RECENT');
    expect(page['mostPicked']()?.content[0]?.id).toBe('MOST_PICKED');
  });

  it('shows the explore error when the consolidated read fails', () => {
    const { page } = open(undefined, null);
    expect(page['status']()).toBe('error');
    expect(page['heroStats']()).toBeNull();
  });

  it('reports a failed like and makes the card available to retry', () => {
    const { page, likeResponse, toastError, post } = open();
    const template = page['mostPicked']()!.content[0];
    page['toggleLike'](template, new Event('click') as MouseEvent);
    expect(post).toHaveBeenCalledWith(catalogPath + '/MOST_PICKED/like', {});
    expect(page['busyLikeIds']().has(template.id)).toBe(true);
    likeResponse.error(new HttpErrorResponse({ status: 503 }));
    expect(page['busyLikeIds']().has(template.id)).toBe(false);
    expect(toastError).toHaveBeenCalledWith('Não foi possível atualizar a curtida. Tente novamente.');
  });

  it('cancels an outstanding like when leaving the page', () => {
    const { page, likeResponse, destroy } = open();
    const template = page['mostPicked']()!.content[0];
    page['toggleLike'](template, new Event('click') as MouseEvent);
    expect(likeResponse.observed).toBe(true);
    destroy();
    expect(likeResponse.observed).toBe(false);
  });

  it('pushes catalog pages and replaces the current entry for filters', () => {
    const { page, navigation } = open({ sort: 'MOST_PICKED', page: '2' });
    page['nextAllPage']();
    expect(navigation.navigate).toHaveBeenLastCalledWith([], expect.objectContaining({
      queryParams: { page: 3 }, replaceUrl: false,
    }));
    page['selectOrigin']('COMMUNITY');
    expect(navigation.navigate).toHaveBeenLastCalledWith([], expect.objectContaining({
      queryParams: { origin: 'COMMUNITY' }, replaceUrl: true,
    }));
    expect(page['allPage']()).toBe(3);
  });

  it.each([
    [{ picksCount: 0, templatesCount: 0 }, '0 escolhas · 0 modelos', '0 modelos'],
    [{ picksCount: null, templatesCount: 2 }, null, '2 modelos'],
    [{ picksCount: 3, templatesCount: null }, null, '0 modelos'],
  ] as const)('preserves zero, partial and unavailable totals (%j)', (totals, hero, strip) => {
    const { page } = open(undefined, totals);
    expect(page['heroStats']()).toBe(hero);
    expect(page['myTemplateCountLabel']()).toBe(strip);
    expect(page['status']()).toBe('ready');
    expect(page['recent']()?.content[0]?.id).toBe('RECENT');
  });
});
