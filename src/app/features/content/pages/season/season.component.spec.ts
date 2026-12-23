import '@angular/compiler';
import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injector, Renderer2, runInInjectionContext, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject, of, Subject, Subscription, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { SessionLifecycleService } from '../../../../core/session/session-lifecycle.service';
import { ConfirmationDialogService } from '../../../../shared/components/confirmation-dialog/confirmation-dialog.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { DiaryApiService } from '../../../diary/data-access/diary-api.service';
import { ContentApiService, ContentComment, ContentPageResult, ContentReview, SeasonContentPage } from '../../data-access/content-api.service';
import { movieMessages } from '../../i18n/movie.messages';
import { SeasonComponent } from './season.component';

function createSeasonComponent(completions: unknown[]) {
  const pageRefreshPending = signal(false);
  const api = {
    createBulkSeriesDiaryEntry: vi.fn().mockReturnValue(of({ events: [], completions })),
    setContentRating: vi.fn(),
    createContentReview: vi.fn(),
  };
  const component = Object.assign(Object.create(SeasonComponent.prototype), {
    api,
    copy: movieMessages['pt-BR'],
    requests: new Subscription(),
    actionPending: signal(false),
    page: signal({ details: { title: 'Temporada 1' } }),
    bulkWatchSeason: signal(null),
    watchDialogOpen: signal(true),
    watchDateMode: signal('today'),
    watchDate: signal('2026-11-16'),
    tmdbId: signal('series-1'),
    seasonNumber: signal(1),
    seasonHistoryConfirmOpen: signal(false),
    ratingPromptSeason: signal(null),
    ratingDialogOpen: signal(false),
    ratingTarget: signal(null),
    ratingReviewLoading: signal(false),
    completedSeasonPassNumber: signal(null),
    seasonName: () => 'Temporada 1',
    bulkWatchEpisodeCount: () => 18,
    reload: vi.fn(() => pageRefreshPending.set(true)),
  });
  return { component, api, pageRefreshPending };
}

describe('season bulk watch completion flow', () => {
  it('reuses the same key for the same submission after a lost response and rotates it after success', () => {
    const { component, api } = createSeasonComponent([]);
    component.showToast = vi.fn();
    api.createBulkSeriesDiaryEntry
      .mockReturnValueOnce(throwError(() => new Error('Response interrupted')));

    component.saveBulkWatch();
    component.saveBulkWatch();
    component.saveBulkWatch();

    const [first, retry, later] = api.createBulkSeriesDiaryEntry.mock.calls;
    expect(retry).toEqual(first);
    expect(later[0]).toEqual(first[0]);
    expect(later[1]).not.toBe(first[1]);
  });

  it('uses viewer release counts for season cards when catalog counts disagree', () => {
    const { component } = createSeasonComponent([]);
    const season = {
      airedEpisodeCount: 10,
      episodeCount: 12,
      viewerState: {
        watchStatus: 'WATCHED',
        watchedEpisodeCount: 5,
        releasedEpisodeCount: 5,
      },
    } as never;
    const seasonActions = component as unknown as {
      seasonItemEpisodeCount: (item: never) => number;
      seasonItemIsWatched: (item: never) => boolean;
    };

    expect(seasonActions.seasonItemEpisodeCount(season)).toBe(5);
    expect(seasonActions.seasonItemIsWatched(season)).toBe(true);
  });

  it('falls back to WATCHED when a season card has no watched count', () => {
    const { component } = createSeasonComponent([]);
    const season = {
      airedEpisodeCount: 5,
      viewerState: {
        watchStatus: 'WATCHED',
        watchedEpisodeCount: null,
        releasedEpisodeCount: 5,
      },
    } as never;
    const seasonActions = component as unknown as {
      seasonItemIsWatched: (item: never) => boolean;
    };

    expect(seasonActions.seasonItemIsWatched(season)).toBe(true);
  });

  it('uses the completed pass number instead of the stale card pass when rating', () => {
    const { component } = createSeasonComponent([]);
    const season = {
      seasonNumber: 1,
      contentId: 'season-content-1',
      viewerState: { lastWatchNumber: 1, playsCount: 1, myRating: null },
    } as never;
    const controls = component as unknown as {
      ratingPromptSeason: ReturnType<typeof signal>;
      completedSeasonPassNumber: ReturnType<typeof signal>;
      openRating: ReturnType<typeof vi.fn>;
      seasonReviewPassNumber: (target: never) => number | null;
    };
    controls.openRating = vi.fn();
    controls.ratingPromptSeason.set({
      title: 'Temporada 1',
      seriesTmdbId: 'series-1',
      target: season,
      watchNumber: 2,
    });

    component.confirmSeasonRating();

    expect(controls.openRating).toHaveBeenCalledOnce();
    expect(controls.completedSeasonPassNumber()).toBe(2);
    expect(controls.seasonReviewPassNumber(season)).toBe(2);
  });

  it('refreshes the page without offering a rating when the server reports no completed pass', () => {
    const { component, api, pageRefreshPending } = createSeasonComponent([]);

    component.saveBulkWatch();

    expect(api.createBulkSeriesDiaryEntry).toHaveBeenCalledOnce();
    expect(component.ratingPromptSeason()).toBeNull();
    expect(component.reload).toHaveBeenCalledOnce();
    expect(pageRefreshPending()).toBe(true);
    expect(api.setContentRating).not.toHaveBeenCalled();
    expect(api.createContentReview).not.toHaveBeenCalled();
  });

  it('dismisses a pass rating prompt without writing an opinion while the page refresh is pending', () => {
    const completion = {
      contentId: 'season-content-1',
      content: { type: 'SEASON', tmdbId: null, seriesTmdbId: 'series-1', seasonNumber: 1 },
      pass: { watchNumber: 2, anchorDiaryEntryId: 'episode-entry-1', completedOn: '2026-11-16', orderedAt: '2026-11-16T00:00:00Z' },
    };
    const { component, api, pageRefreshPending } = createSeasonComponent([completion]);

    component.saveBulkWatch();
    expect(component.ratingPromptSeason().watchNumber).toBe(2);
    expect(pageRefreshPending()).toBe(true);

    component.closeDialog();

    expect(component.ratingPromptSeason()).toBeNull();
    expect(component.reload).toHaveBeenCalledOnce();
    expect(api.createBulkSeriesDiaryEntry).toHaveBeenCalledOnce();
    expect(api.setContentRating).not.toHaveBeenCalled();
    expect(api.createContentReview).not.toHaveBeenCalled();
  });
});

describe('Season history removal', () => {
  it('deletes all passes of a season in one request', () => {
    const { component } = createSeasonComponent([]);
    const get = vi.fn(() => of({ content: [], hasNext: false }));
    const remove = vi.fn(() => of(undefined));
    const http = { get, delete: remove } as unknown as HttpClient;
    component.diaryApi = new DiaryApiService(http);
    component.api = new ContentApiService(http);
    component.session = { user: () => ({ id: 'viewer' }) };
    component.showToast = vi.fn();
    component.tmdbId.set('1399');
    component.seasonNumber.set(2);
    component.seasonHistoryConfirmOpen.set(true);

    component.confirmRemoveSeasonHistory();

    expect(remove).toHaveBeenCalledExactlyOnceWith('/api/v1/diary/series/1399/seasons/2');
    expect(get).not.toHaveBeenCalled();
    expect(component.seasonHistoryConfirmOpen()).toBe(false);
    expect(component.reload).toHaveBeenCalledOnce();
  });
});

function sectionPage<T>(content: T[] = [], page = 1): ContentPageResult<T> {
  return { content, page, size: 20, totalElements: 24, totalPages: 2, hasNext: page < 2 };
}

function openSeason() {
  const route = new BehaviorSubject(convertToParamMap({ tmdbId: 'series-1', seasonNumber: '1' }));
  const router = { getCurrentNavigation: vi.fn(), navigateByUrl: vi.fn() };
  const session = { user: () => ({ id: 'viewer' }), clear: vi.fn() };
  const lifecycle = { clearAll: vi.fn() };
  const seasonPage = {
    details: { type: 'SEASON', title: 'Temporada 1', contentId: 'season-1', seriesTmdbId: 'series-1', seasonNumber: 1 },
    viewerState: { myRating: null },
    stats: { commentsCount: 1 },
  } as SeasonContentPage;
  const api = {
    createSeasonReference: vi.fn().mockReturnValue(of({ id: 'season-1' })),
    getSeasonPage: vi.fn().mockReturnValue(of(seasonPage)),
    getSeasonPageByTmdb: vi.fn((_tmdbId: string, seasonNumber: number) =>
      of({ ...seasonPage, details: { ...seasonPage.details, seasonNumber } })),
    getMyContentReview: vi.fn(() => of(null)),
    getReviews: vi.fn<ContentApiService['getReviews']>().mockReturnValue(of(sectionPage())),
    getComments: vi.fn<ContentApiService['getComments']>().mockReturnValue(of(sectionPage())),
    getListPickerOptions: vi.fn<ContentApiService['getListPickerOptions']>().mockReturnValue(of(sectionPage())),
    setCommentLike: vi.fn(),
    setReviewLike: vi.fn(),
    deleteComment: vi.fn(() => of(undefined)),
    createComment: vi.fn<ContentApiService['createComment']>().mockReturnValue(of({ id: 'comment' } as ContentComment)),
  };
  const injector = Injector.create({ providers: [
    { provide: ActivatedRoute, useValue: { paramMap: route } },
    { provide: Router, useValue: router },
    { provide: AuthSessionService, useValue: session },
    { provide: SessionLifecycleService, useValue: lifecycle },
    { provide: ContentApiService, useValue: api },
    { provide: DiaryApiService, useValue: {} },
    { provide: ConfirmationDialogService, useValue: { requestConfirmation: vi.fn().mockResolvedValue(true) } },
    { provide: ToastNotificationsService, useValue: { error: vi.fn(), success: vi.fn() } },
    { provide: Title, useValue: { setTitle: vi.fn() } },
    { provide: DOCUMENT, useValue: { head: {} } },
    { provide: Renderer2, useValue: { createElement: () => ({}), setAttribute: vi.fn(), appendChild: vi.fn(), removeChild: vi.fn() } },
  ] });
  const component = runInInjectionContext(injector, () => new SeasonComponent());
  return { component, api, router, route, session, lifecycle };
}

describe('season reviews and comments', () => {
  it('cancels a stale list picker request when starting another one', () => {
    const { component, api } = openSeason();
    const pending = new Subject<ContentPageResult<never>>();
    api.getListPickerOptions.mockReturnValueOnce(pending);
    component['loadUserLists'](1);
    expect(pending.observed).toBe(true);
    component['loadUserLists'](1);
    expect(pending.observed).toBe(false);
  });

  it('uses the local return URL for the current season and ignores an external one', () => {
    const { component, route, router } = openSeason();
    router.getCurrentNavigation.mockReturnValue({ extras: { state: { shareReturnUrl: '/users/viewer' } } });
    route.next(convertToParamMap({ tmdbId: 'series-1', seasonNumber: '2' }));
    component['closeShareReview']();
    expect(router.navigateByUrl).toHaveBeenCalledExactlyOnceWith('/users/viewer', { replaceUrl: true });
    router.navigateByUrl.mockClear();
    router.getCurrentNavigation.mockReturnValue({ extras: { state: { shareReturnUrl: '//external.test' } } });
    route.next(convertToParamMap({ tmdbId: 'series-1', seasonNumber: '3' }));
    component['closeShareReview']();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });
  it('blocks saving a selected score until the existing review finishes loading', () => {
    const { component } = openSeason();
    component['ratingTarget'].set({ type: 'SEASON' });
    component['ratingScore'].set(8);
    expect(component['canSaveRating']()).toBe(true);

    component['ratingReviewLoading'].set(true);
    expect(component['canSaveRating']()).toBe(false);
  });

  it('coalesces review pagination and cancels the old page when sorting changes', () => {
    const { component, api } = openSeason();
    const stale = new Subject<ContentPageResult<ContentReview>>();
    const current = new Subject<ContentPageResult<ContentReview>>();
    api.getReviews.mockReturnValueOnce(stale).mockReturnValueOnce(current);

    component['loadMoreReviews']();
    component['loadMoreReviews']();
    expect(api.getReviews).toHaveBeenCalledTimes(2);
    component['changeReviewSort']('RECENT');
    expect(api.getReviews).toHaveBeenLastCalledWith('season-1', 1, 'RECENT');
    expect(stale.observed).toBe(false);

    const review = { id: 'current' } as ContentReview;
    current.next(sectionPage([review]));
    expect(component['reviews']()).toEqual([review]);
  });

  it('coalesces comment pagination and tears down pending section requests on season changes and destruction', () => {
    const { component, api, route } = openSeason();
    const stale = new Subject<ContentPageResult<ContentComment>>();
    api.getComments.mockReturnValueOnce(stale);

    component['loadMoreComments']();
    component['loadMoreComments']();
    expect(api.getComments).toHaveBeenCalledTimes(2);

    const reviews = new Subject<ContentPageResult<ContentReview>>();
    const comments = new Subject<ContentPageResult<ContentComment>>();
    api.getReviews.mockReturnValueOnce(reviews);
    api.getComments.mockReturnValueOnce(comments);
    route.next(convertToParamMap({ tmdbId: 'series-1', seasonNumber: '2' }));
    expect(stale.observed).toBe(false);
    expect(reviews.observed).toBe(true);
    expect(comments.observed).toBe(true);

    component.ngOnDestroy();
    expect(reviews.observed).toBe(false);
    expect(comments.observed).toBe(false);
  });

  it('returns to login on an expired session without displaying section errors', () => {
    const { component, api, lifecycle } = openSeason();
    const expired = throwError(() => new HttpErrorResponse({ status: 401 }));
    api.getReviews.mockReturnValueOnce(expired);
    api.getComments.mockReturnValueOnce(expired);

    component['loadMoreReviews']();
    component['loadMoreComments']();

    expect(lifecycle.clearAll.mock.calls).toEqual([
      [{ navigateToLogin: true }], [{ navigateToLogin: true }],
    ]);
    expect(component['reviewStatus']()).not.toBe('error');
    expect(component['commentStatus']()).not.toBe('error');
  });


});

const author = { id: 'viewer', username: 'viewer', name: 'Viewer', profilePicture: null };
const storedComment: ContentComment = {
  id: 'existing', user: author, parentCommentId: null, text: 'Comentário',
  containsSpoiler: false, createdAt: '', updatedAt: '', likesCount: 1, likedByMe: false,
};
const storedReview: ContentReview = {
  id: 'review', source: 'CONTENT_REVIEW', reviewer: author, comment: 'Crítica', score: 8,
  watchedDate: null, watchNumber: null, watchedInTheater: null, likesCount: 1,
  commentsCount: 0, likedByMe: false,
};

describe('local content mutations', () => {
  it.each([false, true])('updates a comment reaction locally (failed request: %s)', (fail) => {
    const { component, api } = openSeason();
    const response = new Subject<void>();
    api.setCommentLike.mockReturnValue(response);
    api.getComments.mockClear();
    component['comments'].set([storedComment]);

    component['toggleCommentLike'](storedComment);
    expect(component['comments']()[0]).toMatchObject({ likedByMe: true, likesCount: 2 });
    expect(api.setCommentLike).toHaveBeenCalledExactlyOnceWith(storedComment.id, true);
    if (fail) response.error(new HttpErrorResponse({ status: 500 }));
    else response.next();

    expect(api.getComments).not.toHaveBeenCalled();
    expect(component['comments']()[0]).toMatchObject({ likedByMe: !fail, likesCount: fail ? 1 : 2 });
  });

  it.each(['RECENT', 'FOLLOWING', 'POPULAR'] as const)('only refreshes review order for POPULAR (%s)', (sort) => {
    const { component, api } = openSeason();
    const response = new Subject<void>();
    api.setReviewLike.mockReturnValue(response);
    api.getReviews.mockClear();
    component['reviewSort'].set(sort);
    component['reviews'].set([storedReview]);

    component['toggleReviewLike'](storedReview);
    expect(component['reviews']()[0]).toMatchObject({ likedByMe: true, likesCount: 2 });
    response.next();

    expect(api.getReviews).toHaveBeenCalledTimes(sort === 'POPULAR' ? 1 : 0);
  });

  it('inserts the created comment and updates its count without reloading', () => {
    const { component, api } = openSeason();
    const created = { ...storedComment, id: 'new' };
    api.createComment.mockReturnValueOnce(of(created));
    api.getComments.mockClear();
    api.getSeasonPage.mockClear();
    component['comments'].set([storedComment]);
    component['commentDraft'].set('Novo comentário');

    component['submitComment']();

    expect(component['comments']()).toEqual([created, storedComment]);
    expect(component['page']()?.stats.commentsCount).toBe(2);
    expect(api.getComments).not.toHaveBeenCalled();
    expect(api.getSeasonPage).not.toHaveBeenCalled();
  });

  it('deletes a comment and updates its count without reloading', async () => {
    const { component, api } = openSeason();
    component['comments'].set([storedComment]);
    api.getComments.mockClear();
    api.getSeasonPage.mockClear();

    await component['deleteComment'](storedComment);

    expect(api.deleteComment).toHaveBeenCalledExactlyOnceWith(storedComment.id);
    expect(component['comments']()).toEqual([]);
    expect(component['page']()?.stats.commentsCount).toBe(0);
    expect(api.getComments).not.toHaveBeenCalled();
    expect(api.getSeasonPage).not.toHaveBeenCalled();
  });
});

describe('Season page and review reads', () => {
  it('opens a season by TMDB coordinates without creating a reference', () => {
    const { api } = openSeason();
    expect(api.getSeasonPageByTmdb).toHaveBeenCalledExactlyOnceWith('series-1', 1);
    expect(api.createSeasonReference).not.toHaveBeenCalled();
  });
  it('opens the current review from viewer state without scanning reviews', () => {
    const { component, api } = openSeason();
    component['page'].update(page => page && ({ ...page, viewerState: {
      ...page.viewerState, lastWatchNumber: 2, myReviewId: 'review-2', myReviewComment: 'My season review',
    } }));
    api.getReviews.mockClear();
    component['openRating']();

    expect(component['ratingReview']()).toBe('My season review');
    expect(api.getMyContentReview).not.toHaveBeenCalled();
    expect(api.getReviews).not.toHaveBeenCalled();
  });

});
