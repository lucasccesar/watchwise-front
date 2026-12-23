import '@angular/compiler';
import type { ContentComment, ContentReview, UserListPickerOption } from '../../data-access/content-api.service';
import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { FormBuilder } from '@angular/forms';
import { Injector, Renderer2, runInInjectionContext } from '@angular/core';
import { DomSanitizer, Title } from '@angular/platform-browser';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { SessionLifecycleService } from '../../../../core/session/session-lifecycle.service';
import { ConfirmationDialogService } from '../../../../shared/components/confirmation-dialog/confirmation-dialog.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ContentApiService } from '../../data-access/content-api.service';
import { MovieComponent } from './movie.component';

const id = '44317204-e413-43bd-a7c5-b34f4ebd6952';
const other = '70000000-0000-4000-8000-000000000004';
const movie = {
  details: { contentId: id, tmdbId: '680', type: 'MOVIE', title: 'Pulp Fiction' },
  metadata: { tmdbUrl: 'https://www.themoviedb.org/movie/680' },
  stats: { commentsCount: 1 },
  viewerState: { inWatchlist: false, watchlistEntryId: null, dropped: false, playsCount: 1, latestDiaryEntryId: 'first-watch', lists: [] },
};
const emptyPanel = { content: [] };

function openMovie(hint?: string, result = of(movie), initial?: {
  routerState?: Record<string, unknown>;
  historyState?: Record<string, unknown>;
  coldPage?: typeof movie;
}) {
  const lifecycle = { clearAll: vi.fn() };
  const params = new BehaviorSubject(convertToParamMap({ tmdbId: '680' }));
  let navigationState = initial?.routerState;
  const router = {
    getCurrentNavigation: () => navigationState ? { extras: { state: navigationState } } : null,
    navigateByUrl: vi.fn(),
  };
  const api = {
    getPage: vi.fn().mockImplementation((uuid: string) => uuid === hint ? result : of(movie)),
    createMovieReference: vi.fn().mockReturnValue(of({ id })),
    getMoviePageByTmdb: vi.fn().mockReturnValue(of(initial?.coldPage ?? movie)),
    getReviews: vi.fn().mockReturnValue(of(emptyPanel)),
    getComments: vi.fn().mockReturnValue(of(emptyPanel)),
    getListPickerOptions: vi.fn().mockReturnValue(of(emptyPanel)),
    setCommentLike: vi.fn(),
    setReviewLike: vi.fn(),
    deleteComment: vi.fn(() => of(undefined)),
    getFollowing: vi.fn().mockReturnValue(of(emptyPanel)),
    getDiaryEntry: vi.fn(),
    addMovieToList: vi.fn(),
    removeListItem: vi.fn(),
    getListItems: vi.fn(),
    createComment: vi.fn(),
    addToWatchlist: vi.fn(() => of({ id: 'watchlist-1' })),
    removeFromWatchlist: vi.fn(() => of(undefined)),
    markDropped: vi.fn(() => of(undefined)),
    removeDropped: vi.fn(() => of(undefined)),
  };
  const injector = Injector.create({ providers: [
    { provide: ActivatedRoute, useValue: {
      paramMap: params,
      queryParamMap: of(convertToParamMap(hint ? { contentId: hint } : {})),
    } },
    { provide: Router, useValue: router },
    { provide: ContentApiService, useValue: api },
    { provide: AuthSessionService, useValue: { user: () => ({ id: 'viewer' }), clear: vi.fn() } },
    { provide: SessionLifecycleService, useValue: lifecycle },
    { provide: ConfirmationDialogService, useValue: { requestConfirmation: vi.fn().mockResolvedValue(true) } },
    { provide: ToastNotificationsService, useValue: { success: vi.fn(), error: vi.fn() } },
    { provide: DomSanitizer, useValue: {} },
    { provide: DOCUMENT, useValue: {
      baseURI: 'http://localhost/', head: {}, defaultView: { history: { state: initial?.historyState } },
    } },
    { provide: Renderer2, useValue: { createElement: vi.fn(() => ({})), setAttribute: vi.fn(), appendChild: vi.fn(), removeChild: vi.fn() } },
    { provide: Title, useValue: { setTitle: vi.fn() } },
  ] });
  const component = runInInjectionContext(injector, () => new MovieComponent(injector.get(ActivatedRoute), injector.get(Router), injector.get(ContentApiService), injector.get(AuthSessionService), new FormBuilder()));
  navigationState = undefined;
  component.ngOnInit();
  return {
    api, component, router, lifecycle,
    navigate: (tmdbId: string, extras?: Record<string, unknown>) => {
      navigationState = extras;
      api.getMoviePageByTmdb.mockReturnValueOnce(of({
        ...movie,
        details: { ...movie.details, contentId: other, tmdbId },
        metadata: { tmdbUrl: `https://www.themoviedb.org/movie/${tmdbId}` },
      }));
      params.next(convertToParamMap({ tmdbId }));
    },
  };
}

it('clears the complete session before setting a watch edit error for 401', () => {
  const { component, api, lifecycle } = openMovie();
  api.getDiaryEntry.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 401 })));
  component['loadDiaryEntryForEdit']('first-watch');
  expect(lifecycle.clearAll).toHaveBeenCalledExactlyOnceWith({ navigateToLogin: true });
  expect(component['watchDetailsError']()).toBe('');
});

describe('Movie reference on navigation and reload', () => {
  it('uses the UUID when its page confirms the movie identity', () => {
    const { api } = openMovie(id);
    expect(api.getPage).toHaveBeenCalledExactlyOnceWith(id);
    expect(api.createMovieReference).not.toHaveBeenCalled();
    expect(api.getReviews).toHaveBeenCalledWith(id, 1, 'RECENT');
    expect(api.getComments).toHaveBeenCalledWith(id, 1);
  });

  it.each([undefined, 'invalid-uuid'])('resolves the route without a usable hint (%s)', hint => {
    const { api } = openMovie(hint);
    expect(api.createMovieReference).not.toHaveBeenCalled();
    expect(api.getMoviePageByTmdb).toHaveBeenCalledExactlyOnceWith('680');
    expect(api.getPage).not.toHaveBeenCalled();
  });

  it.each([
    { ...movie, details: { ...movie.details, contentId: other }, metadata: { tmdbUrl: 'https://www.themoviedb.org/movie/197100004' } },
    { ...movie, details: { ...movie.details, contentId: other, type: 'SERIES' } },
    { ...movie, details: { ...movie.details, contentId: other }, metadata: { tmdbUrl: null } },
  ])('does not load panels from an incompatible hint', hintedPage => {
    const { api } = openMovie(other, of(hintedPage as typeof movie));
    expect(api.createMovieReference).not.toHaveBeenCalled();
    expect(api.getMoviePageByTmdb).toHaveBeenCalledExactlyOnceWith('680');
    expect(api.getPage.mock.calls).toEqual([[other]]);
    expect(api.getReviews.mock.calls.map(([uuid]) => uuid)).toEqual([id]);
    expect(api.getComments.mock.calls.map(([uuid]) => uuid)).toEqual([id]);
  });

  it('resolves a hint whose UUID no longer exists', () => {
    const { api } = openMovie(other, throwError(() => new HttpErrorResponse({ status: 404 })));
    expect(api.createMovieReference).not.toHaveBeenCalled();
    expect(api.getMoviePageByTmdb).toHaveBeenCalledExactlyOnceWith('680');
    expect(api.getPage.mock.calls).toEqual([[other]]);
  });

  it('opens without a local ID and creates the reference only on submitting a comment', () => {
    const coldPage = { ...movie, details: { ...movie.details, contentId: null },
      viewerState: { ...movie.viewerState, latestDiaryEntryId: null } } as unknown as typeof movie;
    const { component, api } = openMovie(undefined, undefined, { coldPage });
    expect(component['pageStatus']()).toBe('ready');
    expect(component['commentStatus']()).toBe('ready');
    expect(api.getComments).not.toHaveBeenCalled();
    expect(api.createMovieReference).not.toHaveBeenCalled();

    api.createComment.mockReturnValueOnce(of({ id: 'first-comment' }));
    component['commentDraft'].set('First comment');
    component['submitComment']();

    expect(api.createMovieReference).toHaveBeenCalledExactlyOnceWith('680');
    expect(api.createComment).toHaveBeenCalledWith(id, expect.objectContaining({ text: 'First comment' }));
    expect(component['comments']()).toEqual([{ id: 'first-comment' }]);
  });

  it('does not repeat the request on transient errors', () => {
    const { api } = openMovie(other, throwError(() => new HttpErrorResponse({ status: 502 })));
    expect(api.createMovieReference).not.toHaveBeenCalled();
    expect(api.getReviews).not.toHaveBeenCalled();
  });
});

describe('Movie watch edit and navigation state', () => {
  beforeEach(() => vi.stubGlobal('HTMLElement', class {}));
  afterEach(() => vi.unstubAllGlobals());

  it('keeps an edited first watch from being marked as a rewatch before and after hydration', () => {
    const { component, api } = openMovie(id);
    const diary = new Subject<{ watchedDate: string; score: number }>();
    const rewatch = component['watchForm'].controls.isRewatch;
    api.getDiaryEntry.mockReturnValueOnce(diary);

    component['openWatchDialog']('edit');
    expect(rewatch.value).toBe(false);
    diary.next({ watchedDate: '2026-12-21', score: 8 });
    expect(component['watchForm'].controls.score.value).toBe(8);
    expect(rewatch.value).toBe(false);

    component['openWatchDialog']('again');
    expect(rewatch.value).toBe(true);
  });

  it('restores the initial share action from history when there is no current navigation', () => {
    const shareReturnUrl = '/users/viewer/reviews?mode=MOVIE';
    const { component, router } = openMovie(undefined, of(movie), {
      historyState: { openShareReview: true, shareReturnUrl },
    });

    expect(router.getCurrentNavigation()).toBeNull();
    expect(component['dialog']()).toBe('share');
    component['closeDialog']();
    expect(router.navigateByUrl).toHaveBeenCalledExactlyOnceWith(shareReturnUrl, { replaceUrl: true });
  });

  it('opens and closes a share dialog with the current movie navigation state', () => {
    const { component, navigate, router } = openMovie();
    navigate('90', { openShareReview: true, shareReturnUrl: '/users/viewer/reviews?mode=MOVIE' });

    expect(component['dialog']()).toBe('share');
    component['closeDialog']();
    expect(router.navigateByUrl).toHaveBeenCalledExactlyOnceWith('/users/viewer/reviews?mode=MOVIE', { replaceUrl: true });
  });

  it.each(['https://example.invalid/', '//example.invalid/', 'profile'])('rejects a return URL outside the expected application path (%s)', returnUrl => {
    const { component, router } = openMovie(undefined, of(movie), {
      routerState: { openShareReview: true, shareReturnUrl: returnUrl },
    });
    expect(component['dialog']()).toBe('share');
    component['closeDialog']();
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('clears the previous watch dialog and its following request after the movie changes', () => {
    const { api, component, navigate } = openMovie();
    const following = new Subject<typeof emptyPanel>();
    api.getFollowing.mockReturnValueOnce(following);
    component['openWatchDialog']('again');
    expect(following.observed).toBe(true);

    navigate('90');

    expect(following.observed).toBe(false);
    expect(component['dialog']()).toBeNull();
  });
});

describe('Movie panel requests', () => {
  const panels = [
    ['loadReviews', 'nextReviews', 'getReviews'],
    ['loadComments', 'nextComments', 'getComments'],
    ['loadUserLists', 'loadMoreLists', 'getListPickerOptions'],
    ['loadFollowing', 'loadMoreFollowing', 'getFollowing'],
  ] as const;

  it('ignores reviews from the previous sort', () => {
    const { api, component } = openMovie();
    const popular = new Subject();
    const recent = new Subject();
    api.getReviews.mockReturnValueOnce(popular).mockReturnValueOnce(recent);
    component['changeReviewSort']('POPULAR');
    component['changeReviewSort']('RECENT');
    popular.next({ content: [{ id: 'previous' }] });

    expect(component['reviews']()).toEqual([]);
    expect(popular.observed).toBe(false);
    recent.next({ content: [{ id: 'current' }] });
    expect(component['reviews']()).toEqual([{ id: 'current' }]);
  });

  it.each(panels)('%s replaces a request and cancels it on teardown', (load, _more, read) => {
    const { api, component } = openMovie();
    const obsolete = new Subject();
    const pending = new Subject();
    api[read].mockReturnValueOnce(obsolete).mockReturnValueOnce(pending);
    component[load](1);
    component[load](1);
    expect(obsolete.observed).toBe(false);
    expect(pending.observed).toBe(true);

    component.ngOnDestroy();
    expect(pending.observed).toBe(false);
  });

  it.each(panels)('%s requests the next page only once while it is loading', (load, more, read) => {
    const { api, component } = openMovie();
    const pending = new Subject();
    api[read].mockClear().mockReturnValueOnce(of({ content: [], page: 1, hasNext: true })).mockReturnValue(pending);
    component[load](1);
    component[more]();
    component[more]();

    expect(api[read]).toHaveBeenCalledTimes(2);
  });
});

const listOption = {
  id: 'list-1', name: 'Fila', visibility: 'PRIVATE', itemScope: 'MOVIE_OR_SERIES',
  containsContent: false, itemsCount: 2,
} satisfies UserListPickerOption;

it.each([false, true])('removes a movie with a known list-item id (just added: %s)', (justAdded) => {
  const { api, component } = openMovie();
  const get = vi.fn(() => of({ items: [], itemsHasNext: false }));
  const post = vi.fn(() => of({ id: 'item-100' }));
  const remove = vi.fn(() => of(undefined));
  const content = new ContentApiService({ get, post, delete: remove } as unknown as HttpClient);
  api.getListItems.mockImplementation(content.getListItems.bind(content));
  api.addMovieToList.mockImplementation(content.addMovieToList.bind(content));
  api.removeListItem.mockImplementation(content.removeListItem.bind(content));
  const option = justAdded ? listOption : { ...listOption, containsContent: true, contentItemId: 'item-99' };
  component['userLists'].set([option]);

  if (justAdded) component['toggleMovieInList'](option);
  component['toggleMovieInList'](component['userLists']()[0]);

  expect(get).not.toHaveBeenCalled();
  expect(remove).toHaveBeenCalledExactlyOnceWith(
    '/api/v1/lists/list-1/items/' + (justAdded ? 'item-100' : 'item-99'),
  );
  expect(component['userLists']()[0]).toMatchObject({ containsContent: false, contentItemId: null });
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
    const { component, api } = openMovie();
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
    const { component, api } = openMovie();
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
    const { component, api } = openMovie();
    const created = { ...storedComment, id: 'new' };
    api.createComment.mockReturnValueOnce(of(created));
    api.getComments.mockClear();
    api.getPage.mockClear();
    component['comments'].set([storedComment]);
    component['commentDraft'].set('Novo comentário');

    component['submitComment']();

    expect(component['comments']()).toEqual([created, storedComment]);
    expect(component['page']()?.stats.commentsCount).toBe(2);
    expect(api.getComments).not.toHaveBeenCalled();
    expect(api.getPage).not.toHaveBeenCalled();
  });

  it('deletes a comment and updates its count without reloading', async () => {
    const { component, api } = openMovie();
    component['comments'].set([storedComment]);
    api.getComments.mockClear();
    api.getPage.mockClear();

    await component['deleteComment'](storedComment);

    expect(api.deleteComment).toHaveBeenCalledExactlyOnceWith(storedComment.id);
    expect(component['comments']()).toEqual([]);
    expect(component['page']()?.stats.commentsCount).toBe(0);
    expect(api.getComments).not.toHaveBeenCalled();
    expect(api.getPage).not.toHaveBeenCalled();
  });
});

it('toggles the watchlist and dropped state directly after successful writes', () => {
  const { component, api } = openMovie();
  api.getPage.mockClear();
  api.getReviews.mockClear();
  api.getComments.mockClear();

  component['toggleWatchlist']();
  expect(component['page']()?.viewerState).toMatchObject({ inWatchlist: true, watchlistEntryId: 'watchlist-1' });
  component['toggleWatchlist']();
  expect(api.removeFromWatchlist).toHaveBeenCalledExactlyOnceWith('watchlist-1');
  expect(component['page']()?.viewerState).toMatchObject({ inWatchlist: false, watchlistEntryId: null });

  component['toggleDropped']();
  expect(component['page']()?.viewerState.dropped).toBe(true);
  component['toggleDropped']();
  expect(component['page']()?.viewerState.dropped).toBe(false);

  expect(api.getPage).not.toHaveBeenCalled();
  expect(api.getReviews).not.toHaveBeenCalled();
  expect(api.getComments).not.toHaveBeenCalled();
});
