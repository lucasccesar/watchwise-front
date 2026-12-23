import '@angular/compiler';
import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute, convertToParamMap, NavigationEnd, type ParamMap, Router } from '@angular/router';
import { NEVER, of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { SessionLifecycleService } from '../../../../core/session/session-lifecycle.service';
import { DiaryApiService } from '../../../diary/data-access/diary-api.service';
import { ListsApiService } from '../../../lists/data-access/lists-api.service';
import { PicksApiService } from '../../../picks/data-access/picks-api.service';
import { SearchApiService } from '../../../search-content/data-access/search-api.service';
import { WatchlistApiService } from '../../../watchlist/data-access/watchlist-api.service';
import { ContentApiService } from '../../../content/data-access/content-api.service';
import { ProfileApiService } from '../../data-access/profile-api.service';
import { ProfileOverviewComponent } from '../profile-overview/profile-overview.component';
import { ProfileShellComponent } from '../profile-shell/profile-shell.component';
import { ProfileShellState } from '../../state/profile-shell.state';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ConfirmationDialogService } from '../../../../shared/components/confirmation-dialog/confirmation-dialog.service';

function createProfilePage(summary: Record<string, unknown>) {
  const diaryApi = {
    getDiaryPage: vi.fn().mockReturnValue(of({ content: [], page: 1, size: 30, totalElements: 0, totalPages: 0, hasNext: false })),
    getUserReviewsPage: vi.fn().mockReturnValue(of({ content: [] })),
    getAllDiaryEntries: vi.fn().mockReturnValue(of([])),
  };
  const searchApi = { search: vi.fn().mockReturnValue(NEVER) };
  const profileApi = { getHeader: vi.fn(), getUser: vi.fn(), setFollow: vi.fn(), getSummary: vi.fn().mockReturnValue(of(summary)) };
  const lifecycle = { clearAll: vi.fn() };
  let paramMap = convertToParamMap({});
  const params = new Subject<ParamMap>();
  const routeEvents = new Subject<NavigationEnd>();
  const data = { profileSection: 'profile' };
  const injector = Injector.create({ providers: [
    { provide: ActivatedRoute, useValue: { paramMap: params, data: of(data), get snapshot() { return { paramMap, data }; } } },
    { provide: AuthSessionService, useValue: { user: () => ({ id: 'viewer' }) } },
    { provide: SessionLifecycleService, useValue: lifecycle },
    { provide: Router, useValue: { events: routeEvents } },
    { provide: DOCUMENT, useValue: {} },
    { provide: ProfileApiService, useValue: profileApi },
    { provide: DiaryApiService, useValue: diaryApi },
    { provide: ListsApiService, useValue: {} },
    { provide: WatchlistApiService, useValue: {} },
    { provide: PicksApiService, useValue: {} },
    { provide: SearchApiService, useValue: searchApi },
    { provide: ContentApiService, useValue: {} },
    { provide: ToastNotificationsService, useValue: { success: vi.fn(), error: vi.fn() } },
    { provide: ConfirmationDialogService, useValue: {} },
    ProfileShellState,
  ] });
  const state = injector.get(ProfileShellState);
  const shell = runInInjectionContext(injector, () => new ProfileShellComponent());
  const page = runInInjectionContext(injector, () => new ProfileOverviewComponent());
  const open = (username = '@VIEWER') => {
    paramMap = convertToParamMap({ username });
    params.next(paramMap);
    routeEvents.next(new NavigationEnd(1, `/users/${username}`, `/users/${username}`));
  };
  return { page, shell, state, open, diaryApi, profileApi, searchApi, lifecycle };
}

describe('Profile overview header', () => {
  const visible = {
    id: 'viewer', username: 'viewer', name: 'Viewer', access: 'VISIBLE',
    ownedByViewer: true, followsViewer: false, blockRelationship: 'NONE',
    minutesWatchedMoviesLast30Days: 31, minutesWatchedEpisodesLast30Days: 47,
  };

  it('ignores a stale follow response for a different profile', () => {
    const { shell, state, open, profileApi } = createProfilePage({});
    const pending = new Subject<{ status: string }>();
    profileApi.setFollow.mockReturnValue(pending);
    profileApi.getHeader
      .mockReturnValueOnce(of({ ...visible, id: 'user-a', username: 'alice', ownedByViewer: false }))
      .mockReturnValueOnce(of({ ...visible, id: 'user-b', username: 'bob', ownedByViewer: false, followersCount: 8 }));
    open('alice');
    shell['follow']();
    open('bob');
    pending.next({ status: 'ACCEPTED' });
    expect(state.followState()).toBe('NOT_FOLLOWING');
    expect(state.identity()?.followersCount).toBe(8);
  });

  it('ends the session when a profile read returns 401', () => {
    const { open, profileApi, lifecycle } = createProfilePage({});
    profileApi.getHeader.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 401 })));
    open();
    expect(lifecycle.clearAll).toHaveBeenCalledWith({ navigateToLogin: true });
  });

  it('waits for the single header before requesting the movie overview', () => {
    const { page, state, open, profileApi, diaryApi, searchApi } = createProfilePage({});
    const header = new Subject<typeof visible>();
    profileApi.getHeader.mockReturnValue(header);
    open();
    expect(profileApi.getHeader).toHaveBeenCalledExactlyOnceWith('VIEWER');
    expect(searchApi.search).not.toHaveBeenCalled();
    expect(profileApi.getUser).not.toHaveBeenCalled();
    expect(profileApi.getSummary).not.toHaveBeenCalled();
    expect(state.status()).toBe('loading');

    header.next(visible);
    expect(profileApi.getSummary).toHaveBeenCalledWith('viewer', 'MOVIE');
    expect(diaryApi.getDiaryPage).toHaveBeenCalledWith('viewer', { page: 1, size: 6, type: 'MOVIE', sortBy: 'NEWEST' });
    expect(diaryApi.getUserReviewsPage).toHaveBeenCalledWith('viewer', 1, 1);
    expect(state.followState()).toBe('SELF');
    expect(page['last30DayMinutes']()).toBe(31);
  });

  it('keeps the episodes overview and its recent minutes without reloading the header', () => {
    const { page, open, profileApi, diaryApi } = createProfilePage({});
    profileApi.getHeader.mockReturnValue(of(visible));
    open();
    page['chooseMode']('EPISODE');
    expect(profileApi.getHeader).toHaveBeenCalledTimes(1);
    expect(profileApi.getSummary).toHaveBeenLastCalledWith('viewer', 'EPISODE');
    expect(diaryApi.getDiaryPage).toHaveBeenLastCalledWith('viewer', { page: 1, size: 30, type: 'EPISODE', sortBy: 'NEWEST' });
    expect(diaryApi.getUserReviewsPage).toHaveBeenCalledOnce();
    expect(page['last30DayMinutes']()).toBe(47);
  });

  it.each([
    ['PRIVATE', 'NONE', 'private', 'PENDING'],
    ['PRIVATE', 'BLOCKED_BY_ME', 'private', 'NOT_FOLLOWING'],
    ['PRIVATE', 'BLOCKED_ME', 'private', 'NOT_FOLLOWING'],
    ['UNAVAILABLE', 'MUTUAL', 'error', 'NOT_FOLLOWING'],
    ['UNAVAILABLE', 'BLOCKED_ME', 'error', 'NOT_FOLLOWING'],
  ])('keeps %s/%s out of the overview requests', (access, blockRelationship, status, followState) => {
    const { state, open, profileApi, diaryApi } = createProfilePage({});
    profileApi.getHeader.mockReturnValue(of({
      ...visible, id: 'other', username: 'other', access, blockRelationship, ownedByViewer: false,
      viewerFollowStatus: blockRelationship === 'NONE' ? 'PENDING' : null,
    }));
    open('other');
    expect(state.status()).toBe(status);
    expect(state.followState()).toBe(followState);
    expect(profileApi.getSummary).not.toHaveBeenCalled();
    expect(diaryApi.getDiaryPage).not.toHaveBeenCalled();
    expect(diaryApi.getUserReviewsPage).not.toHaveBeenCalled();
  });

  it('preserves relationship updates on a public third-party profile', () => {
    const { shell, state, open, profileApi } = createProfilePage({});
    profileApi.getHeader.mockReturnValue(of({
      ...visible, id: 'other', username: 'other', ownedByViewer: false, followsViewer: true, followersCount: 4,
    }));
    profileApi.setFollow.mockReturnValue(of({ status: 'ACCEPTED' }));
    open('other');
    expect(state.followsViewer()).toBe(true);
    shell['follow']();
    expect(profileApi.setFollow).toHaveBeenCalledWith('other', true);
    expect(state.followState()).toBe('FOLLOWING');
    expect(state.identity()?.followersCount).toBe(5);
  });

  it.each([[403, 'private'], [404, 'error'], [500, 'error']])('handles profile header HTTP %s', (code, status) => {
    const { state, open, profileApi } = createProfilePage({});
    profileApi.getHeader.mockReturnValue(throwError(() => new HttpErrorResponse({ status: code })));
    open();
    expect(state.status()).toBe(status);
    expect(profileApi.getSummary).not.toHaveBeenCalled();
  });

  it.each([[403, 'private'], [404, 'error']])('preserves section HTTP %s after a visible header', (code, status) => {
    const { page, open, profileApi } = createProfilePage({});
    profileApi.getHeader.mockReturnValue(of(visible));
    profileApi.getSummary.mockReturnValue(throwError(() => new HttpErrorResponse({ status: code })));
    open();
    expect(page['status']()).toBe(status);
    expect(page['profileOverviewLoading']()).toBe(false);
  });

  it('keeps the overview skeleton until the summary resolves while caching other responses', () => {
    const { page, open, profileApi, diaryApi } = createProfilePage({});
    const summary = new Subject<Record<string, unknown>>();
    const recentMovies = new Subject<{ content: unknown[] }>();
    const reviews = new Subject<{ content: unknown[] }>();
    profileApi.getHeader.mockReturnValue(of(visible));
    profileApi.getSummary.mockReturnValue(summary);
    diaryApi.getDiaryPage.mockReturnValue(recentMovies);
    diaryApi.getUserReviewsPage.mockReturnValue(reviews);
    open();
    expect(page['profileOverviewLoading']()).toBe(true);
    expect(diaryApi.getUserReviewsPage).not.toHaveBeenCalled();
    expect(page['profileShareReviews']()).toEqual([]);
    expect(page['summary']()).toBeNull();

    recentMovies.next({ content: [{ id: 'movie-1' }] });
    expect(page['recentMovieEntries']()).toEqual([{ id: 'movie-1' }]);
    expect(page['summary']()).toBeNull();

    summary.next({ top5: [] });
    expect(page['summary']()).toEqual({ top5: [] });
    expect(page['profileOverviewLoading']()).toBe(false);
  });

  it('uses the summary backdrop before requesting a fallback', () => {
    const { open, state, profileApi, diaryApi } = createProfilePage({
      recentReviews: [{ id: 'recent', card: { backdropPath: '/summary.jpg' } }],
    });
    profileApi.getHeader.mockReturnValue(of(visible));

    open();

    expect(state.overviewBackdrop()).toBe('/summary.jpg');
    expect(diaryApi.getUserReviewsPage).not.toHaveBeenCalled();
  });

  it('looks up a missing movie review only when opening its share dialog and reuses it', () => {
    const { page, open, profileApi, diaryApi } = createProfilePage({ recentReviews: [], recentActivity: [] });
    profileApi.getHeader.mockReturnValue(of({ ...visible, banner: '/banner.jpg' }));
    const review = { id: 'movie-review', source: 'DIARY', content: { id: 'movie', tmdbId: '42', type: 'MOVIE' },
      comment: 'Crítica', card: { title: 'Filme' }, watchNumber: 1, score: 9, customPosterUrl: null };
    diaryApi.getUserReviewsPage.mockReturnValue(of({ content: [review] }));
    const share = vi.spyOn(page as unknown as { openShareReviewDialog: () => void }, 'openShareReviewDialog').mockImplementation(() => undefined);
    const entry = {
      contentType: 'MOVIE', title: 'Filme', content: { id: 'movie', tmdbId: '42' }, viewerRating: 9,
    } as Parameters<ProfileOverviewComponent['handlePosterAction']>[0];
    const selection = { action: { id: 'share-review' }, event: {} } as Parameters<ProfileOverviewComponent['handlePosterAction']>[1];

    open();
    expect(diaryApi.getUserReviewsPage).not.toHaveBeenCalled();
    page['handlePosterAction'](entry, selection);
    page['handlePosterAction'](entry, selection);

    expect(diaryApi.getUserReviewsPage).toHaveBeenCalledOnce();
    expect(share).toHaveBeenCalledWith(expect.objectContaining({ review: 'Crítica' }), selection.event);
  });

  it('uses a query parameter for the exact name and preserves the legacy identity route', () => {
    const get = vi.fn();
    const api = new ProfileApiService({ get } as unknown as HttpClient);
    api.getHeader('@Nome %_');
    expect(get.mock.calls[0][0]).toBe('/api/v1/users/profile-header');
    expect(get.mock.calls[0][1].params.get('username')).toBe('@Nome %_');
    api.getUser('viewer');
    expect(get).toHaveBeenLastCalledWith('/api/v1/users/viewer');
  });


  it('ignores a previous header and previous overview when navigation supersedes them', () => {
    const { page, state, open, profileApi } = createProfilePage({});
    const first = new Subject();
    const current = new Subject();
    profileApi.getHeader.mockReturnValueOnce(first).mockReturnValueOnce(current).mockReturnValueOnce(of(visible));
    open('first');
    open('current');
    first.next({ ...visible, id: 'first', username: 'first' });
    expect(profileApi.getSummary).not.toHaveBeenCalled();
    const staleOverview = new Subject();
    profileApi.getSummary.mockReturnValueOnce(staleOverview);
    current.next({ ...visible, id: 'current', username: 'current' });
    expect(profileApi.getSummary).toHaveBeenCalledWith('current', 'MOVIE');
    open('viewer');
    staleOverview.next({ genreCounts: [{ genre: 'Stale' }] });
    expect(state.identity()?.username).toBe('viewer');
    expect(page['summary']()?.genreCounts).toBeUndefined();
  });
});

