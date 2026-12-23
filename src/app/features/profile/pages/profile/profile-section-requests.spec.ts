import '@angular/compiler';
import { DOCUMENT } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute, convertToParamMap, NavigationEnd, Router } from '@angular/router';
import { BehaviorSubject, firstValueFrom, of, Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { SessionLifecycleService } from '../../../../core/session/session-lifecycle.service';
import { ConfirmationDialogService } from '../../../../shared/components/confirmation-dialog/confirmation-dialog.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ContentApiService } from '../../../content/data-access/content-api.service';
import { DiaryApiService } from '../../../diary/data-access/diary-api.service';
import { ListsApiService } from '../../../lists/data-access/lists-api.service';
import { PicksApiService } from '../../../picks/data-access/picks-api.service';
import { SearchApiService } from '../../../search-content/data-access/search-api.service';
import { WatchlistApiService } from '../../../watchlist/data-access/watchlist-api.service';
import { ProfileApiService, type ProfileHeader, type ProfileSummaryTopFiveEntry } from '../../data-access/profile-api.service';
import { ProfileShellState } from '../../state/profile-shell.state';
import { ProfileOverviewComponent } from '../profile-overview/profile-overview.component';
import { ProfileShellComponent } from '../profile-shell/profile-shell.component';
import { ProfileCollectionsComponent } from '../profile-collections/profile-collections.component';
import { ProfileEpisodeMapComponent } from '../profile-episode-map/profile-episode-map.component';
import { ProfileEpisodeMapShowComponent } from '../profile-episode-map-show/profile-episode-map-show.component';
import { ProfileHistoryComponent } from '../profile-history/profile-history.component';
import { ProfileProgressComponent } from '../profile-progress/profile-progress.component';

const sectionComponents = {
  profile: ProfileOverviewComponent,
  lists: ProfileCollectionsComponent,
  picks: ProfileCollectionsComponent,
  watchlist: ProfileCollectionsComponent,
  'episode-ratings-map': ProfileEpisodeMapComponent,
  'episode-ratings-map-show': ProfileEpisodeMapShowComponent,
  history: ProfileHistoryComponent,
  progress: ProfileProgressComponent,
};

function createPage(
  section: keyof typeof sectionComponents,
  seriesTmdbId?: string,
  banner: string | null = null,
  options: { ownedByViewer?: boolean; http?: HttpClient; contentApi?: ContentApiService } = {},
) {
  const params = new BehaviorSubject(convertToParamMap({ username: 'alice', seriesTmdbId }));
  const queryParamMap = new BehaviorSubject(convertToParamMap({}));
  const routeData = new BehaviorSubject({ profileSection: section });
  const routeEvents = new Subject<NavigationEnd>();
  const pending: Subject<unknown>[] = [];
  const read = () => vi.fn((..._args: unknown[]) => {
    const response = new Subject<unknown>();
    pending.push(response);
    return response;
  });
  const denied = new Set<string>();
  const profileApi = {
    getHeader: vi.fn((username: string) => of<ProfileHeader>({
      id: username, username, banner, ownedByViewer: options.ownedByViewer, blockRelationship: 'NONE', access: denied.has(username) ? 'PRIVATE' : 'VISIBLE',
    })),
    getUser: vi.fn((id: string) => of<{ id: string; username: string; isProfilePublic?: boolean; viewerRelation?: string }>({ id, username: id })),
    getEpisodeMap: read(),
    getEpisodeGrid: read(),
    getAllTimeStats: read(),
    getSummary: vi.fn(() => of({ recentReviews: [], recentActivity: [], top5: [] as ProfileSummaryTopFiveEntry[] })),
  };
  const picksApi = { getUserPicks: read() };
  const diaryApi = { getDiaryPage: read(), getSeriesInProgress: read(), getUserReviewsPage: read() };
  const watchlistApi = { getView: read() };
  const listsApi = { getUserListsView: read() };
  const injector = Injector.create({providers: [
    { provide: ActivatedRoute, useValue: {
      paramMap: params, data: routeData, queryParamMap,
      get snapshot() { return { paramMap: params.value, data: routeData.value }; },
    }},
    { provide: Router, useValue: { events: routeEvents } },
    { provide: DOCUMENT, useValue: {} },
    { provide: AuthSessionService, useValue: { user: () => ({ id: 'viewer' }) } },
    { provide: SessionLifecycleService, useValue: { clearAll: vi.fn() } },
    { provide: ProfileApiService, useValue: options.http
      ? Object.assign(new ProfileApiService(options.http), profileApi) : profileApi },
    { provide: DiaryApiService, useValue: diaryApi },
    { provide: ListsApiService, useValue: listsApi },
    { provide: WatchlistApiService, useValue: watchlistApi },
    { provide: PicksApiService, useValue: picksApi },
    { provide: ContentApiService, useValue: options.contentApi ?? {} },
    { provide: SearchApiService, useValue: {} },
    { provide: ToastNotificationsService, useValue: { success: vi.fn(), error: vi.fn() } },
    { provide: ConfirmationDialogService, useValue: {} },
    ProfileShellState,
  ]});
  runInInjectionContext(injector, () => new ProfileShellComponent());
  const page = runInInjectionContext(injector, () => new sectionComponents[section]()) as any;
  const open = (username: string, seriesTmdbId?: string) => {
    params.next(convertToParamMap({ username, seriesTmdbId }));
    const url = `/users/${username}/${section}` + (seriesTmdbId ? `/${seriesTmdbId}` : '');
    routeEvents.next(new NavigationEnd(1, url, url));
  };
  return { page, routeData, profileApi, listsApi, diaryApi, pending, denied, open, injector, params, queryParamMap };
}

describe('Profile section requests', () => {
  it('waits for the new profile identity when the child URL emits before navigation completes', () => {
    const { diaryApi, params, queryParamMap, open } = createPage('progress');
    params.next(convertToParamMap({ username: 'bob' }));
    queryParamMap.next(convertToParamMap({ page: 2 }));
    expect(diaryApi.getSeriesInProgress).toHaveBeenCalledTimes(1);

    open('bob');
    expect(diaryApi.getSeriesInProgress.mock.calls.map(([id]) => id)).toEqual(['alice', 'bob']);
    expect(diaryApi.getSeriesInProgress).toHaveBeenLastCalledWith('bob', expect.objectContaining({ page: 2 }));
  });

  it('cancels the previous progress page and omits retrospective query parameters', () => {
    const { page, pending } = createPage('progress');
    page.currentPage.set(2);
    page.loadSection('alice');
    expect(pending).toHaveLength(2);
    expect(pending[0].observed).toBe(false);
    expect(page.profileQueryParams()).toMatchObject({ page: 2, month: null, year: null });
  });

  it('uses the USER default sort and rejects MY-only sort values', () => {
    const { page, listsApi, open } = createPage('lists');
    expect(listsApi.getUserListsView).toHaveBeenLastCalledWith('alice', expect.not.objectContaining({
      sortBy: expect.any(String),
    }));
    page.setProfileListSort('rank');
    page.setProfileListSort('updatedAt');
    expect(listsApi.getUserListsView).toHaveBeenCalledTimes(1);
    page.setProfileListSort('name');
    expect(listsApi.getUserListsView).toHaveBeenLastCalledWith('alice', expect.objectContaining({ sortBy: 'name' }));
    open('bob');
    expect(listsApi.getUserListsView.mock.lastCall?.[1]).toMatchObject({ sortBy: undefined });
  });

  it('preserves the current grid when an older series finishes after it', () => {
    const { page, pending, open, profileApi } = createPage('episode-ratings-map-show', '100');
    open('alice', '101');
    expect(profileApi.getEpisodeGrid).toHaveBeenLastCalledWith('alice', '101');
    pending[1].next({ seriesTmdbId: '101' });
    pending[0].next({ seriesTmdbId: '100' });
    expect(page.episodeGrid()).toEqual({ seriesTmdbId: '101' });
    expect(pending[0].observed).toBe(false);
  });

  it('ignores an old map read and its error while the current map loads', () => {
    const { page, pending, open } = createPage('episode-ratings-map');
    open('bob');
    pending[0].next({ series: ['alice'] });
    expect(page.episodeMap()).toBeNull();
    expect(page.episodeMapLoading()).toBe(true);
    pending[0].error(new HttpErrorResponse({ status: 503 }));
    expect(page.status()).toBe('ready');
    pending[1].next({ series: ['bob'] });
    expect(page.episodeMap()).toEqual({ series: ['bob'] });
    expect(page.episodeMapLoading()).toBe(false);
  });

  it('cancels old Picks when the next profile is private or blocked', () => {
    const { page, pending, denied, open } = createPage('picks');
    denied.add('bob');
    open('bob');
    pending[0].next({ content: ['alice'] });
    expect(page.status()).toBe('private');
    expect(page.picks()).toBeNull();
    expect(pending).toHaveLength(1);
    open('alice');
    pending[1].next({ content: ['fresh'] });
    expect(page.picks()).toEqual({ content: ['fresh'] });
  });

  it('ignores a former Picks page and tears down reads on exit', () => {
    const { page, pending } = createPage('picks');
    page.currentPage.set(2);
    page.loadSectionData();
    pending[0].error(new HttpErrorResponse({ status: 500 }));
    expect(page.status()).toBe('ready');
    expect(pending[1].observed).toBe(true);
    page.ngOnDestroy();
    expect(pending[1].observed).toBe(false);
    pending[1].next({ content: ['late'] });
    expect(page.picks()).toBeNull();
  });

  it('checks the fresh header response before reading a private profile section', () => {
    const { page, profileApi, pending, open } = createPage('picks');
    profileApi.getHeader.mockReturnValueOnce(of({
      id: 'bob', username: 'bob', access: 'PRIVATE', blockRelationship: 'NONE',
    }));
    open('bob');
    expect(page.status()).toBe('private');
    expect(pending).toHaveLength(1);
    expect(pending[0].observed).toBe(false);
  });

  it('continues to cancel the Watchlist source when users change', () => {
    const { page, pending, open } = createPage('watchlist');
    open('bob');
    const expected = { items: ['bob'], availableGenres: ['Drama'] };
    pending[1].next(expected);
    pending[0].next({ items: ['alice'], availableGenres: ['Ação'] });
    expect(pending[0].observed).toBe(false);
    expect(page.watchlist()).toEqual(expected);
    expect(page.watchlistGenreOptions()).toEqual(['Drama']);
  });

  it('cancels the header on exit before it can request the next section', () => {
    const { profileApi, pending, open, injector } = createPage('picks');
    const delayed = new Subject<ProfileHeader>();
    profileApi.getHeader.mockReturnValueOnce(delayed);
    open('bob');
    expect(delayed.observed).toBe(true);
    injector.destroy();
    expect(delayed.observed).toBe(false);
    delayed.next({ id: 'bob', username: 'bob', access: 'VISIBLE', blockRelationship: 'NONE' });
    expect(profileApi.getUser).not.toHaveBeenCalled();
    expect(pending).toHaveLength(1);
  });

  it('preserves loading and current error behavior on the map', () => {
    const { page, pending } = createPage('episode-ratings-map');
    expect(page.episodeMapLoading()).toBe(true);
    pending[0].error(new HttpErrorResponse({ status: 503 }));
    expect(page.status()).toBe('error');
    expect(page.episodeMapLoading()).toBe(false);
  });
});


describe('History request context', () => {
  it('reuses the loaded summary on filters and pagination, and refreshes it after mutations or a profile change', () => {
    const { page, pending, profileApi, diaryApi, open } = createPage('history');
    pending[0].next({ totalMoviesWatched: 22 });
    pending[0].complete();
    pending[1].next({ content: ['initial'] });
    pending[1].complete();

    page.setHistoryType('MOVIE');
    page.currentPage.set(2);
    page.loadSectionData();

    expect(diaryApi.getDiaryPage).toHaveBeenLastCalledWith('alice', expect.objectContaining({ page: 2, type: 'MOVIE' }));
    expect(profileApi.getAllTimeStats.mock.calls).toEqual([['alice']]);
    expect(page.allTime()).toEqual({ totalMoviesWatched: 22 });

    page.loadSectionData(true);
    open('bob');
    expect(profileApi.getAllTimeStats.mock.calls).toEqual([['alice'], ['alice'], ['bob']]);
    expect(page.allTime()).toBeNull();
  });


  it('keeps both streams on the new profile when older responses are delivered later', () => {
    const { page, pending, open } = createPage('history');
    open('bob');
    pending[3].next({ content: ['bob'] });
    expect(page.diary()).toEqual({ content: ['bob'] });
    expect(page.allTime()).toBeNull();
    pending[2].next({ totalMoviesWatched: 1 });
    pending[0].next({ totalMoviesWatched: 99 });
    pending[1].next({ content: ['alice'] });
    expect(page.diary()).toEqual({ content: ['bob'] });
    expect(page.allTime()).toEqual({ totalMoviesWatched: 1 });
    expect(pending.slice(0, 2).every(x => !x.observed)).toBe(true);
  });

  it('restarts both streams for filter and page changes and ignores obsolete errors', () => {
    const { page, pending, profileApi, diaryApi } = createPage('history');
    page.setHistoryType('MOVIE');
    expect(diaryApi.getDiaryPage).toHaveBeenLastCalledWith('alice', expect.objectContaining({ type: 'MOVIE' }));
    page.currentPage.set(2);
    page.loadSectionData();
    pending[1].error(new HttpErrorResponse({ status: 503 }));
    pending[2].error(new HttpErrorResponse({ status: 503 }));
    pending[5].next({ content: ['page-2'] });
    pending[4].next({ totalMoviesWatched: 22 });
    expect(page.status()).toBe('ready');
    expect(page.diary()).toEqual({ content: ['page-2'] });
    expect(page.allTime()).toEqual({ totalMoviesWatched: 22 });
    expect(profileApi.getAllTimeStats).toHaveBeenCalledTimes(3);
  });

  it('allows the list to render when the current summary fails', () => {
    const { page, pending } = createPage('history');
    pending[0].error(new HttpErrorResponse({ status: 503 }));
    pending[1].next({ content: ['current'] });
    expect(page.status()).toBe('ready');
    expect(page.diary()).toEqual({ content: ['current'] });
    expect(page.allTime()).toBeNull();
  });

  it('cancels both History streams on teardown', () => {
    const { page, pending } = createPage('history');
    page.ngOnDestroy();
    expect(pending.every(x => !x.observed)).toBe(true);
  });

  it('never starts another History read for a private destination', () => {
    const { page, pending, denied, open, profileApi, diaryApi } = createPage('history');
    denied.add('bob');
    open('bob');
    pending[0].next({ totalMoviesWatched: 9 });
    pending[1].next({ content: ['old-data'] });
    expect(page.status()).toBe('private');
    expect(page.allTime()).toBeNull();
    expect(page.diary()).toBeNull();
    expect(profileApi.getAllTimeStats).toHaveBeenCalledTimes(1);
    expect(diaryApi.getDiaryPage).toHaveBeenCalledTimes(1);
  });
});

describe('Overview backdrop requests', () => {
  it('does not read reviews with a profile banner in either mode', () => {
    const { page, diaryApi, injector } = createPage('profile', undefined, 'https://cdn.example/banner.jpg');
    page.chooseMode('EPISODE');

    expect(diaryApi.getUserReviewsPage).not.toHaveBeenCalled();
    expect(page.profileHeroBackdrop()).toBe('https://cdn.example/banner.jpg');
    injector.destroy();
  });

  it('uses one review per profile as a fallback and keeps its response across mode changes', () => {
    const { page, diaryApi, pending, open, injector } = createPage('profile');
    expect(diaryApi.getUserReviewsPage).toHaveBeenCalledExactlyOnceWith('alice', 1, 1);
    const reviews = pending[0];

    page.chooseMode('EPISODE');
    page.chooseMode('MOVIE');
    reviews.next({ content: [{ id: 'review', content: { type: 'MOVIE' }, card: { backdropPath: '/alice.jpg' } }] });
    expect(page.profileHeroBackdrop()).toBe('/alice.jpg');
    expect(diaryApi.getUserReviewsPage).toHaveBeenCalledOnce();

    open('bob');
    expect(page.profileHeroBackdrop()).toBeUndefined();
    expect(diaryApi.getUserReviewsPage).toHaveBeenLastCalledWith('bob', 1, 1);
    expect(reviews.observed).toBe(false);
    injector.destroy();
  });
});

describe('Top 5 editor requests', () => {
  it('replaces five movies in one PUT with the new order and valid TMDB poster URLs', async () => {
    const entries = ['1', '2', '3', '4', '5'].map((tmdbId, index) => ({
      id: 'entry-' + tmdbId,
      type: 'MOVIE' as const,
      content: { id: 'content-' + tmdbId, tmdbId, type: 'MOVIE' },
      position: index + 1,
      customPosterUrl: index === 1 ? '/custom.jpg' : null,
      score: null,
      hasWatched: false,
      card: null,
    }));
    const replacement = { ...entries[4], id: 'entry-6', content: { id: 'content-6', tmdbId: '6', type: 'MOVIE' } };
    const saved = [entries[1], entries[0], entries[2], entries[3], replacement]
      .map((entry, index) => ({ ...entry, position: index + 1 }));
    const put = vi.fn(() => of(saved));
    const post = vi.fn(() => of(replacement));
    const remove = vi.fn(() => of(undefined));
    const { page, profileApi, injector } = createPage('profile', undefined, null, {
      ownedByViewer: true,
      http: { put, post, delete: remove } as unknown as HttpClient,
    });

    try {
      page.topFive.set(page.resolveTopFive(entries));
      page.openTopFiveEditor({ currentTarget: null });
      const container = {};
      page.dropTopFiveEntry({ previousContainer: container, container, previousIndex: 1, currentIndex: 0 });
      page.removeTopFiveEditorEntry('entry-5');
      page.selectTopFiveSearchResult({ tmdbId: '6', type: 'MOVIE', title: 'Replacement' });
      profileApi.getSummary.mockReturnValueOnce(of({ recentReviews: [], recentActivity: [], top5: saved }));
      await page.saveTopFiveEditor();

      expect(put).toHaveBeenCalledExactlyOnceWith('/api/v1/users/me/top5/MOVIE', {
        items: [
          { tmdbId: '2', customPosterUrl: 'https://image.tmdb.org/t/p/w342/custom.jpg' },
          { tmdbId: '1', customPosterUrl: null },
          { tmdbId: '3', customPosterUrl: null },
          { tmdbId: '4', customPosterUrl: null },
          { tmdbId: '6', customPosterUrl: null },
        ],
      });
      expect(post).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
      expect(page.topFive().map((entry: { id: string }) => entry.id))
        .toEqual(['entry-2', 'entry-1', 'entry-3', 'entry-4', 'entry-6']);
    } finally { injector.destroy(); }
  });
});

it("looks up the viewer's review for one specific pass without paging profile reviews", async () => {
  const review = { id: 'opinion', comment: 'My review', watchNumber: 2, scoreAtPublication: 8 };
  const get = vi.fn((_url: string, _options: { params: { toString(): string } }) => of(review));
  const contentApi = new ContentApiService({ get } as unknown as HttpClient);
  const { page, diaryApi, injector } = createPage('profile', undefined, null, { contentApi });
  diaryApi.getUserReviewsPage.mockClear();

  try {
    const found = await firstValueFrom(page.findProfileContentReviewForPass('series-content', 'SERIES', 2));
    expect(found).toMatchObject({ id: 'opinion', comment: 'My review', score: 8 });
    expect(diaryApi.getUserReviewsPage).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledOnce();
    expect(get.mock.calls[0][0]).toBe('/api/v1/contents/series-content/my-review');
    expect(get.mock.calls[0][1].params.toString()).toBe('watchNumber=2');
  } finally { injector.destroy(); }
});
