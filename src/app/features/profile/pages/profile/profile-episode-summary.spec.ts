import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { SessionLifecycleService } from '../../../../core/session/session-lifecycle.service';
import { DiaryApiService } from '../../../diary/data-access/diary-api.service';
import { ListsApiService } from '../../../lists/data-access/lists-api.service';
import { PicksApiService } from '../../../picks/data-access/picks-api.service';
import { SearchApiService } from '../../../search-content/data-access/search-api.service';
import { WatchlistApiService } from '../../../watchlist/data-access/watchlist-api.service';
import { ContentApiService } from '../../../content/data-access/content-api.service';
import { type EpisodeRatingsGrid, ProfileApiService } from '../../data-access/profile-api.service';
import { type ProfileSection, ProfileShellState } from '../../state/profile-shell.state';
import { ProfileEpisodeMapShowComponent } from '../profile-episode-map-show/profile-episode-map-show.component';
import { ProfileHistoryComponent } from '../profile-history/profile-history.component';
import { ProfileOverviewComponent } from '../profile-overview/profile-overview.component';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ConfirmationDialogService } from '../../../../shared/components/confirmation-dialog/confirmation-dialog.service';

const sectionComponents = {
  'episode-ratings-map-show': ProfileEpisodeMapShowComponent,
  history: ProfileHistoryComponent,
  profile: ProfileOverviewComponent,
} satisfies Partial<Record<ProfileSection, unknown>>;

function createProfilePage(summary: Record<string, unknown>, section: keyof typeof sectionComponents = 'profile') {
  const diaryApi = {
    getDiaryPage: vi.fn().mockReturnValue(of({ content: [], page: 1, size: 30, totalElements: 0, totalPages: 0, hasNext: false })),
    getUserReviewsPage: vi.fn().mockReturnValue(of({ content: [] })),
  };
  const contentApi = { getSeasonEpisodes: vi.fn(() => of([])) };
  const profileApi = { getSummary: vi.fn().mockReturnValue(of(summary)) };
  const paramMap = convertToParamMap({});
  const queryParamMap = convertToParamMap({ mode: 'EPISODE' });
  const data = { profileSection: section };
  const injector = Injector.create({ providers: [
    { provide: ActivatedRoute, useValue: {
      paramMap: of(paramMap), queryParamMap: of(queryParamMap), data: of(data),
      snapshot: { paramMap, queryParamMap, data },
    } },
    { provide: AuthSessionService, useValue: { user: () => ({ id: 'viewer' }) } },
    { provide: SessionLifecycleService, useValue: { clearAll: vi.fn() } },
    { provide: Router, useValue: {} },
    { provide: ProfileApiService, useValue: profileApi },
    { provide: DiaryApiService, useValue: diaryApi },
    { provide: ListsApiService, useValue: {} },
    { provide: WatchlistApiService, useValue: {} },
    { provide: PicksApiService, useValue: {} },
    { provide: SearchApiService, useValue: {} },
    { provide: ContentApiService, useValue: contentApi },
    { provide: ToastNotificationsService, useValue: { success: vi.fn(), error: vi.fn() } },
    { provide: ConfirmationDialogService, useValue: {} },
    ProfileShellState,
  ] });
  const state = injector.get(ProfileShellState);
  state.selectRoute('viewer', 'viewer', section);
  const page = runInInjectionContext(injector, () => new sectionComponents[section]()) as any;
  if (section === 'profile') {
    state.setResolved({ id: 'viewer', username: 'viewer', name: 'Viewer' }, 'SELF', 'ready');
  }
  return { page, diaryApi, profileApi, contentApi };
}

describe('Profile episode summary', () => {
  const episodeGrid: EpisodeRatingsGrid = {
    seriesTmdbId: '1399', title: 'Show', releaseYear: 2020,
    posterPath: null, backdropPath: null, customPosterUrl: null,
    overallAverageScore: 9.6, overallRatingCount: 10,
    episodes: [
      { seasonNumber: 2, episodeNumber: 2, score: null, averageScore: null, ratingCount: 0 },
      { seasonNumber: 1, episodeNumber: 2, score: 9, averageScore: 10, ratingCount: 9 },
      { seasonNumber: 1, episodeNumber: 1, score: 8, averageScore: 6, ratingCount: 1 },
    ],
  };

  it('uses the summary backdrop and the diary card still without auxiliary reads', () => {
    const { page, diaryApi, contentApi } = createProfilePage({ heroBackdropPath: '/profile.jpg', recentReviews: [] });
    const entry = { id: 'episode', content: { seriesTmdbId: '1399', seasonNumber: 1, episodeNumber: 2 },
      card: { stillPath: '/episode.jpg', backdropPath: '/series.jpg' } };
    diaryApi.getDiaryPage.mockReturnValueOnce(of({ content: [entry] }));
    page.loadSection('viewer');

    expect(page.profileHeroBackdrop()).toBe('/profile.jpg');
    expect(page.episodeStill(page.recentEpisodeEntries()[0])).toBe('https://image.tmdb.org/t/p/w780/episode.jpg');
    expect(contentApi.getSeasonEpisodes).not.toHaveBeenCalled();
    expect(diaryApi.getUserReviewsPage).not.toHaveBeenCalled();
  });

  it('caches linked episode cells, sparse coordinates and per-season averages for the selected rating mode', () => {
    const { page } = createProfilePage({}, 'episode-ratings-map-show');
    page.episodeGrid.set(episodeGrid);

    const personal = page.episodeMapView();
    expect(page.episodeMapView()).toBe(personal);
    expect(personal.seasons).toMatchObject([{ seasonNumber: 1, averageText: '8.5', averageBucket: 8 }, { seasonNumber: 2, averageText: '—' }]);
    expect(personal.rows[0].cells).toEqual([expect.objectContaining({
      route: ['/content/series', '1399', 'season', '1', 'episode', '1'], text: '8', bucket: 8,
    }), null]);

    page.mapRatingMode.set('COMMUNITY');
    const community = page.episodeMapView();
    expect(community.seasons[0].averageText).toBe('8.0');
    expect(community.rows[0].cells[0]).toMatchObject({ text: '6.0', bucket: 6 });
  });

  it('uses coordinate lookups for the share matrix and preserves its weighted community average', () => {
    const { page } = createProfilePage({}, 'episode-ratings-map-show');
    const episodes = [...episodeGrid.episodes];
    const find = vi.spyOn(episodes, 'find');
    page.episodeGrid.set({ ...episodeGrid, episodes });

    const variant = page.mapShareModel().ratingsMapVariants.AVERAGE;

    expect(variant.cells).toEqual([[6, null], [10, null]]);
    expect(variant.averages).toEqual([9.6, null]);
    expect(find).not.toHaveBeenCalled();
  });

  it('caches the overview chart and keeps empty bars at zero height', () => {
    const { page } = createProfilePage({ episodeRatings: { distribution: [{ score: 8, count: 2 }, { score: 9, count: 5 }] } });

    const view = page.ratingBarsView();

    expect(page.ratingBarsView()).toBe(view);
    expect(view.total).toBe(7);
    expect(view.bars[6]).toMatchObject({ score: 7, height: '0%' });
    expect(view.bars[7]).toMatchObject({ score: 8, height: '40%' });
    expect(view.bars[8]).toMatchObject({ score: 9, height: '100%' });
  });

  it('caches history day groups and series options while retaining a selected option from another page', () => {
    const { page } = createProfilePage({}, 'history');
    page.diary.set({ content: [
      { id: 'one', watchedDate: '2026-11-18T12:00:00', content: { seriesTmdbId: '1399', runtimeMinutes: 40 }, card: { title: 'Show' } },
      { id: 'two', watchedDate: '2026-11-18', content: { seriesTmdbId: '1399', runtimeMinutes: 20 }, card: { title: 'Show' } },
      { id: 'three', watchedDate: null, content: {} },
    ] });
    page.historySeries.set('selected');

    const groups = page.historyGroupsView();
    const options = page.historySeriesOptionsView();
    expect(page.historyGroupsView()).toBe(groups);
    expect(page.historySeriesOptionsView()).toBe(options);
    expect(groups).toMatchObject([{ date: '2026-11-18', entries: [{ id: 'one' }, { id: 'two' }] }, { date: null, entries: [{ id: 'three' }] }]);
    expect(options).toEqual([{ id: '1399', title: 'Show' }, { id: 'selected', title: 'selected' }]);
  });

  it('renders server episode aggregates and recent series counts without reading the full diary', () => {
    const episodeRatings = {
      totalRatings: 1,
      averageScore: 10,
      distribution: [{ score: 10, count: 1 }],
    };
    const summary = {
      watchTime: { totalMinutesWatched: 100, minutesWatchedLast30Days: 30, totalWatchedCount: 4, watchedCountLast30Days: 1 },
      highlights: null,
      genreCounts: [],
      ratingsSummary: null,
      ratingsDistribution: [],
      episodeRatings,
      recentEpisodes: [],
      recentReviews: [],
      recentActivity: [{
        id: 'series-activity',
        source: 'SERIES_COMPLETION',
        type: 'SERIES',
        timesWatched: 1,
        watchedEpisodeCount: 2,
        activityDate: '2026-11-18T12:00:00',
        content: { id: 'series-content', type: 'SERIES', tmdbId: '1399', seriesTmdbId: null },
        card: {
          contentId: 'series-content', type: 'SERIES', tmdbId: '1399', seriesTmdbId: null,
          title: 'Example Series', posterPath: null, customPosterUrl: null, releaseYear: 2020,
          numberOfEpisodes: 10,
          viewerState: { watchStatus: 'WATCHED', myRating: null, currentRatingVersion: null, lastWatchNumber: 1 },
        },
      }],
      top5: [],
    };
    const { page, diaryApi, profileApi } = createProfilePage(summary);

    expect(profileApi.getSummary).toHaveBeenCalledWith('viewer', 'EPISODE');
    expect(diaryApi.getDiaryPage).toHaveBeenCalledExactlyOnceWith('viewer', {
      page: 1, size: 30, sortBy: 'NEWEST', type: 'EPISODE',
    });
    expect(page.overviewRatingsSummary()).toEqual(episodeRatings);
    expect(page.overviewRatingsDistribution()).toEqual(episodeRatings.distribution);
    expect(page.recentSeriesItems()).toMatchObject([
      { seriesTmdbId: '1399', watchedEpisodeCount: 2, episodeCount: 2 },
    ]);
  });

  it('keeps the episode chart unavailable if the server does not yet send its summary', () => {
    const summary = {
      watchTime: { totalMinutesWatched: 0, minutesWatchedLast30Days: 0, totalWatchedCount: 0, watchedCountLast30Days: 0 },
      highlights: null,
      genreCounts: [],
      ratingsSummary: null,
      ratingsDistribution: [],
      recentEpisodes: [],
      recentReviews: [],
      recentActivity: [],
      top5: [],
    };
    const { page, diaryApi } = createProfilePage(summary);

    expect(diaryApi.getDiaryPage).toHaveBeenCalledTimes(1);
    expect(page.overviewRatingsSummary()).toBeNull();
    expect(page.overviewRatingsDistribution()).toEqual([]);
  });
});
