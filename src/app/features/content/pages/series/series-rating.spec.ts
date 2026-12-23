import '@angular/compiler';
import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Injector, Renderer2, runInInjectionContext, signal } from '@angular/core';
import { DomSanitizer, Title } from '@angular/platform-browser';
import { convertToParamMap, type ActivatedRoute, type Router } from '@angular/router';
import { NEVER, Observable, Subject, Subscription, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { SessionLifecycleService } from '../../../../core/session/session-lifecycle.service';
import { ConfirmationDialogService } from '../../../../shared/components/confirmation-dialog/confirmation-dialog.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import type { DiaryApiService } from '../../../diary/data-access/diary-api.service';
import type { ContentApiService, ContentComment, ContentPageResult, ContentReview, SeriesPage, UserListPickerOption } from '../../data-access/content-api.service';
import { movieMessages } from '../../i18n/movie.messages';
import { SeriesComponent } from './series.component';

// Exercise the real rating branch/runAction without unrelated constructor effects or network loading.
function ratingPage(version: number | null) {
  const api = { setContentRating: vi.fn().mockReturnValue(NEVER), createSeriesDiaryEntry: vi.fn().mockReturnValue(NEVER) };
  const component = Object.assign(Object.create(SeriesComponent.prototype), {
    api, session: { user: () => null }, toasts: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
    copy: movieMessages['pt-BR'],
    requests: new Subscription(), actionPending: signal(false),
    toast: signal(''), tmdbId: signal('show'), ratingScore: signal(8),
    ratingReviewLoading: signal(false), ratingReview: signal(''), ratingReviewId: signal(null),
    ratingTarget: signal({ type: 'SEASON', season: { seasonNumber: 2 } }),
    page: signal({ sections: { seasons: [{ type: 'SEASON', contentId: 'season-2', seasonNumber: 2, viewerState: { myRating: version === null ? null : 6, currentRatingVersion: version } }] } }),
  });
  return { component, api };
}

describe('Series season rating', () => {
  it.each([null, 0, 4])('rates the actual season content ID with version %s without logging a watch', version => {
    const { component, api } = ratingPage(version);
    component.saveRating();
    expect(api.setContentRating).toHaveBeenCalledWith('season-2', 8, version);
    expect(api.createSeriesDiaryEntry).not.toHaveBeenCalled();
  });
  it('does not invent a season ID or write when the section card is missing', () => {
    const { component, api } = ratingPage(null);
    component.page.set({ sections: { seasons: [] } });
    component.saveRating();
    expect(api.setContentRating).not.toHaveBeenCalled();
    expect(api.createSeriesDiaryEntry).not.toHaveBeenCalled();
  });
});

const cachedId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const canonicalId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const showPage = (contentId: string, tmdbId = '1396', type = 'SERIES') => ({
  details: { type, tmdbId, contentId, title: 'Breaking Bad' }, viewerState: {}, stats: { commentsCount: 0 },
}) as unknown as SeriesPage;
const response = <T>(content: T[] = [], page = 1, hasNext = false): ContentPageResult<T> => ({
  content, page, hasNext, size: 20, totalPages: hasNext ? page + 1 : page, totalElements: content.length,
});

function openSeries(historyState?: Record<string, unknown>) {
  const params = new Subject<ReturnType<typeof convertToParamMap>>();
  const api = {
    createSeriesReference: vi.fn(() => of({ id: canonicalId })),
    getSeriesPageByTmdb: vi.fn((tmdbId: string): Observable<SeriesPage> => of(showPage(canonicalId, tmdbId))),
    getMyContentReview: vi.fn(() => of(null)),
    getSeriesPage: vi.fn((id: string): Observable<SeriesPage> => of(showPage(id))),
    getReviews: vi.fn((): Observable<ContentPageResult<ContentReview>> => of(response())),
    getComments: vi.fn((): Observable<ContentPageResult<ContentComment>> => of(response())),
    getListPickerOptions: vi.fn((): Observable<ContentPageResult<UserListPickerOption>> => of(response())),
    createComment: vi.fn(() => of({ id: 'new' })),
  };
  const lifecycle = { clearAll: vi.fn() };
  const router = { navigateByUrl: vi.fn(), getCurrentNavigation: vi.fn().mockReturnValue(null) };
  const session = { user: () => ({ id: 'viewer' }), clear: vi.fn() };
  const diaryApi = { getMySeriesProgress: vi.fn(() => of(null)) };
  const injector = Injector.create({ providers: [
    { provide: DOCUMENT, useValue: { defaultView: { history: { state: historyState } } } },
    { provide: DomSanitizer, useValue: {} },
    { provide: Renderer2, useValue: {} },
    { provide: Title, useValue: { setTitle: vi.fn() } },
    { provide: ToastNotificationsService, useValue: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } },
    { provide: ConfirmationDialogService, useValue: {} },
    { provide: SessionLifecycleService, useValue: lifecycle },
  ] });
  const component = runInInjectionContext(injector, () => new SeriesComponent(
    { paramMap: params, queryParamMap: of(convertToParamMap({})) } as ActivatedRoute, router as unknown as Router, api as unknown as ContentApiService,
    diaryApi as unknown as DiaryApiService, session as unknown as AuthSessionService,
  ));
  return { api, component, diaryApi, lifecycle, router, session, params, destroy: () => { component.ngOnDestroy(); injector.destroy(); } };
}

describe('Series page references and requests', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('restores the initial share action from history when there is no current navigation', () => {
    vi.stubGlobal('HTMLElement', class {});
    const shareReturnUrl = '/users/viewer/reviews?mode=SERIES';
    const { component, api, params, router, destroy } = openSeries({ openShareReview: true, shareReturnUrl });
    const page = showPage(canonicalId);
    api.getSeriesPageByTmdb.mockReturnValueOnce(of({ ...page, viewerState: { ...page.viewerState, watchStatus: 'WATCHED' } }));
    api.getSeriesPage.mockReturnValueOnce(of({ ...page, viewerState: { ...page.viewerState, watchStatus: 'WATCHED' } }));
    component.ngOnInit();
    params.next(convertToParamMap({ tmdbId: '1396' }));

    expect(router.getCurrentNavigation()).toBeNull();
    expect(component['shareReviewOpen']()).toBe(true);
    component['closeShareReview']();
    expect(router.navigateByUrl).toHaveBeenCalledExactlyOnceWith(shareReturnUrl, { replaceUrl: true });
    destroy();
  });

  it('reads and validates return destinations on each series navigation', () => {
    const { component, api, params, router, destroy } = openSeries();
    component.ngOnInit();
    params.next(convertToParamMap({ tmdbId: '1396' }));
    router.getCurrentNavigation.mockReturnValue({ extras: { state: { profileActionReturnUrl: '/users/viewer' } } });
    api.getSeriesPageByTmdb.mockReturnValueOnce(of(showPage(canonicalId, '7')));
    params.next(convertToParamMap({ tmdbId: '7' }));
    component['closeShareReview']();
    expect(router.navigateByUrl).toHaveBeenCalledExactlyOnceWith('/users/viewer', { replaceUrl: true });
    router.navigateByUrl.mockClear();
    router.getCurrentNavigation.mockReturnValue({ extras: { state: { profileActionReturnUrl: '//external.test' } } });
    api.getSeriesPageByTmdb.mockReturnValueOnce(of(showPage(canonicalId, '8')));
    params.next(convertToParamMap({ tmdbId: '8' }));
    component['closeShareReview']();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
    destroy();
  });
  it('hydrates progress and the current review from a single TMDB page request', () => {
    vi.stubGlobal('HTMLElement', class {});
    const work = openSeries();
    const page = showPage(canonicalId);
    const seriesProgress = { watchedEpisodeCount: 2, totalEpisodeCount: 5, totalReleasedEpisodeCount: 5,
      watchedPercentage: 40, remainingEpisodeCount: 3, lastWatchedDate: '2024-03-02',
      lastWatchedSeasonNumber: 2, seasonProgress: [] };
    work.api.getSeriesPageByTmdb.mockReturnValueOnce(of({ ...page, viewerState: {
      ...page.viewerState, lastWatchNumber: 1, seriesProgress, myReviewId: 'review', myReviewComment: 'My review',
    } }));
    work.component['loadSeries']('1396');
    work.api.getReviews.mockClear();
    work.component['openRating']({ type: 'SERIES' });

    expect(work.api.getSeriesPageByTmdb).toHaveBeenCalledExactlyOnceWith('1396');
    expect(work.api.createSeriesReference).not.toHaveBeenCalled();
    expect(work.diaryApi.getMySeriesProgress).not.toHaveBeenCalled();
    expect(work.component['progressRecord']()).toEqual(seriesProgress);
    expect(work.component['ratingReviewId']()).toBe('review');
    expect(work.component['ratingReview']()).toBe('My review');
    expect(work.api.getReviews).not.toHaveBeenCalled();
    work.destroy();
  });

  it('does not use an invalid navigation content ID for the aggregate read', () => {
    const work = openSeries();
    work.component['loadSeries']('1396', 'invalid');
    expect(work.api.createSeriesReference).not.toHaveBeenCalled();
    expect(work.api.getSeriesPageByTmdb).toHaveBeenCalledExactlyOnceWith('1396');
    expect(work.api.getSeriesPage).not.toHaveBeenCalled();
    expect(work.component['contentId']()).toBe(canonicalId);
    work.destroy();
  });

  it('uses a valid navigation content ID only for an exact match', () => {
    const work = openSeries();
    work.component['loadSeries']('1396', cachedId);
    expect(work.api.createSeriesReference).not.toHaveBeenCalled();
    expect(work.api.getSeriesPage).toHaveBeenCalledExactlyOnceWith(cachedId);
    expect(work.component['contentId']()).toBe(cachedId);
    work.destroy();
  });

  it.each([400, 404])('falls back to the series reference after HTTP %s', status => {
    const work = openSeries();
    work.api.getSeriesPage.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status })));
    work.component['loadSeries']('1396', cachedId);
    expect(work.api.createSeriesReference).not.toHaveBeenCalled();
    expect(work.api.getSeriesPageByTmdb).toHaveBeenCalledExactlyOnceWith('1396');
    expect(work.api.getSeriesPage.mock.calls).toEqual([[cachedId]]);
    expect(work.component['contentId']()).toBe(canonicalId);
    work.destroy();
  });

  it.each([
    ['type', showPage(cachedId, '1396', 'MOVIE')],
    ['TMDB ID', showPage(cachedId, '999')],
    ['content ID', showPage(canonicalId)],
  ] as const)('recovers from a mismatched %s without opening the wrong page', (_field, stale) => {
    const work = openSeries();
    work.api.getSeriesPage.mockReturnValueOnce(of(stale));
    work.component['loadSeries']('1396', cachedId);
    expect(work.api.createSeriesReference).not.toHaveBeenCalled();
    expect(work.api.getSeriesPageByTmdb).toHaveBeenCalledExactlyOnceWith('1396');
    expect(work.api.getSeriesPage.mock.calls).toEqual([[cachedId]]);
    expect(work.component['page']()?.details.tmdbId).toBe('1396');
    expect(work.component['contentId']()).toBe(canonicalId);
    work.destroy();
  });

  it('does not show a different TMDB series returned by the canonical reference', () => {
    const work = openSeries();
    work.api.getSeriesPageByTmdb.mockReturnValueOnce(of(showPage(canonicalId, '999')));
    work.component['loadSeries']('1396');
    expect(work.component['page']()).toBeNull();
    expect(work.component['pageStatus']()).toBe('error');
    expect(work.api.getReviews).not.toHaveBeenCalled();
    work.destroy();
  });

  it('cancels a prior review sort without disrupting in-flight comments or lists', () => {
    const work = openSeries();
    const popular = new Subject<ContentPageResult<ContentReview>>();
    const recent = new Subject<ContentPageResult<ContentReview>>();
    const comments = new Subject<ContentPageResult<ContentComment>>();
    const lists = new Subject<ContentPageResult<UserListPickerOption>>();
    work.api.getReviews.mockReturnValueOnce(popular).mockReturnValueOnce(recent);
    work.api.getComments.mockReturnValueOnce(comments);
    work.api.getListPickerOptions.mockReturnValueOnce(lists);
    work.component['loadSeries']('1396', cachedId);
    work.component['loadUserLists'](1);
    work.component['changeReviewSort']('RECENT');
    expect(popular.observed).toBe(false);
    expect([recent, comments, lists].every(request => request.observed)).toBe(true);
    work.destroy();
    expect([recent, comments, lists].every(request => !request.observed)).toBe(true);
  });

  it('prevents duplicate next-page loads for reviews, comments and lists', () => {
    const work = openSeries();
    work.api.getReviews.mockReturnValueOnce(of(response([], 1, true))).mockReturnValue(new Subject());
    work.api.getComments.mockReturnValueOnce(of(response([], 1, true))).mockReturnValue(new Subject());
    work.api.getListPickerOptions.mockReturnValueOnce(of(response([], 1, true))).mockReturnValue(new Subject());
    work.component['loadSeries']('1396', cachedId);
    work.component['loadUserLists'](1);
    for (let attempt = 0; attempt < 2; attempt++) {
      work.component['loadMoreReviews']();
      work.component['loadMoreComments']();
      work.component['loadMoreLists']();
    }
    expect(work.api.getReviews).toHaveBeenCalledTimes(2);
    expect(work.api.getComments).toHaveBeenCalledTimes(2);
    expect(work.api.getListPickerOptions).toHaveBeenCalledTimes(2);
    work.destroy();
  });

  it('uses the created comment without reloading the series', () => {
    const work = openSeries();
    work.component['loadSeries']('1396', cachedId);
    work.api.getComments.mockClear();
    work.component['commentDraft'].set('Comentário');
    work.component['submitComment']();
    expect(work.api.getComments).not.toHaveBeenCalled();
    expect(work.component['comments']()).toEqual([{ id: 'new' }]);
    expect(work.component['page']()?.stats.commentsCount).toBe(1);
    work.destroy();
  });

  it('delegates 401 on the initial page to session lifecycle without a reference fallback', () => {
    const work = openSeries();
    work.api.getSeriesPage.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 401 })));
    work.component['loadSeries']('1396', cachedId);
    expect(work.lifecycle.clearAll).toHaveBeenCalledExactlyOnceWith({ navigateToLogin: true });
    expect(work.api.createSeriesReference).not.toHaveBeenCalled();
    work.destroy();
  });

  it('does not assign error states to secondary lists after a 401', () => {
    const work = openSeries();
    const unauthorized = throwError(() => new HttpErrorResponse({ status: 401 }));
    work.api.getReviews.mockReturnValueOnce(unauthorized);
    work.api.getComments.mockReturnValueOnce(unauthorized);
    work.api.getListPickerOptions.mockReturnValueOnce(unauthorized);
    work.component['loadSeries']('1396', cachedId);
    work.component['loadUserLists'](1);
    expect(work.lifecycle.clearAll).toHaveBeenCalledWith({ navigateToLogin: true });
    expect(work.component['reviewStatus']()).toBe('loading');
    expect(work.component['commentStatus']()).toBe('loading');
    expect(work.component['userListsStatus']()).toBe('loading');
    work.destroy();
  });
});
