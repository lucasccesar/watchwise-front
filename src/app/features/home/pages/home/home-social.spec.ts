import '@angular/compiler';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { Router } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { AppShellStateService } from '../../../../core/ui/app-shell-state.service';
import { ConfirmationDialogService } from '../../../../shared/components/confirmation-dialog/confirmation-dialog.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ContentApiService } from '../../../content/data-access/content-api.service';
import { HomeApiService, type HomeSocialActivity, type HomeSummary, type UpcomingRelease } from '../../data-access/home-api.service';
import { HomeComponent } from './home.component';

class TestHome extends HomeComponent {
  readSummary = this.summary;
  readStatus = this.status;
  unavailable = (item: HomeSocialActivity) => this.socialLikeUnavailable(item);
  like = (item: HomeSocialActivity) => this.toggleDiaryLike(item);
  upcomingKey = (release: UpcomingRelease) => this.trackByUpcoming(0, release);
  title = (item: HomeSocialActivity) => this.socialActivityTitle(item);
}

const diary = (id: string, details: Partial<HomeSocialActivity> = {}): HomeSocialActivity => ({
  id, eventType: 'DIARY_ENTRY', user: { id: 'author', username: 'author', name: 'Author', profilePicture: null },
  content: null, targetLabel: null, likesCount: 1, commentsCount: 2, createdAt: '2026-11-02T07:52:00', ...details,
});
const pick = { ...diary('pick'), eventType: 'PICK_CREATED' } satisfies HomeSocialActivity;
const episode = diary('episode', { targetLabel: 'Fallback', likedByMe: false, content: {
  id: 'episode-id', type: 'EPISODE', tmdbId: null, seriesTmdbId: '7', seasonNumber: 2, episodeNumber: 3,
} });

function home(socialActivities: HomeSocialActivity[]): HomeSummary {
  return {
    totalMinutesWatchedMovies: 0, totalMinutesWatchedEpisodes: 0, totalMoviesWatched: 0,
    totalDistinctMoviesWatched: 0, totalEpisodesWatched: 0, distinctSeriesWatched: 0,
    latestWatchedBackdropPath: null, nextEpisodes: [], upcomingReleases: [], watchCountByDayLast30Days: [],
    genreCountsMoviesLast30Days: [], genreCountsEpisodesLast30Days: [], viewer: null,
    hasUnreadNotifications: false, recentlyWatched: [], socialActivities,
  };
}

function component(activities: HomeSocialActivity[], userId: string | null = 'viewer') {
  const get = vi.fn().mockReturnValue(of(home(activities)));
  const api = new HomeApiService({ get } as unknown as HttpClient);
  const getHomeSummary = vi.spyOn(api, 'getHomeSummary');
  const content = { setReviewLike: vi.fn(), getEpisodePage: vi.fn() };
  const router = { navigateByUrl: vi.fn() };
  const session = { user: () => userId ? { id: userId } : null, clear: vi.fn() };
  const shell = { clearHomeState: vi.fn(), updateHomeState: vi.fn() };
  const toasts = { error: vi.fn() };
  const injector = Injector.create({ providers: [
    { provide: ToastNotificationsService, useValue: toasts },
    { provide: ConfirmationDialogService, useValue: {} },
  ] });
  const page = runInInjectionContext(injector, () => new TestHome(
    api, content as unknown as ContentApiService, session as unknown as AuthSessionService,
    shell as unknown as AppShellStateService, router as unknown as Router,
  ));
  return { page, getHomeSummary, get, content, router, session, toasts, injector };
}

describe('Home social activity', () => {
  it.each(['shareReviewTarget', 'watchLogTarget', 'ratingTarget'] as const)(
    'leaves Escape and Tab to the open %s dialog',
    (target) => {
      const { page } = component([]);
      const previousDocument = globalThis.document;
      vi.stubGlobal('document', { querySelector: vi.fn(() => ({
        querySelectorAll: () => [],
        focus: vi.fn(),
      })) });
      try {
        page[target].set({} as never);
        page['openContentMenuId'].set('menu');
        for (const key of ['Tab', 'Escape']) {
          const event = Object.assign(new Event('keydown', { cancelable: true }), { key });
          page['handleDocumentKeydown'](event as KeyboardEvent);
          expect(event.defaultPrevented).toBe(false);
          expect(page[target]()).not.toBeNull();
          expect(page['openContentMenuId']()).toBe('menu');
        }
      } finally {
        vi.unstubAllGlobals();
        expect(globalThis.document).toBe(previousDocument);
      }
    },
  );

  it('dismisses a menu only for an unhandled Escape', () => {
    const { page } = component([]);
    page['openContentMenuId'].set('menu');
    const escape = () => Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape' }) as KeyboardEvent;
    const handled = escape();
    handled.preventDefault();
    page['handleDocumentKeydown'](handled);
    expect(page['openContentMenuId']()).toBe('menu');
    page['handleDocumentKeydown'](escape());
    expect(page['openContentMenuId']()).toBeNull();
  });

  it('uses the ordered summary as the source of Diary actions and leaves Picks alone', () => {
    const first = diary('rated', { score: 8, comment: 'Loved it', likedByMe: true });
    const second = diary('unrated', { likedByMe: false });
    const { page, getHomeSummary, content, get } = component([first, second, pick]);
    page.ngOnInit();
    expect(getHomeSummary).toHaveBeenCalledExactlyOnceWith('viewer', true);
    expect(get).toHaveBeenCalledExactlyOnceWith('/api/v1/users/viewer/summary/home', { params: { includeDiaryActivity: true } });
    expect(content.getEpisodePage).not.toHaveBeenCalled();
    expect(page.readSummary()?.socialActivities).toEqual([first, second, pick]);
    expect(page.unavailable(first)).toBe(false);
    expect(page.unavailable(second)).toBe(false);
    expect(page.unavailable(pick)).toBe(true);
    expect(second.score).toBeUndefined();
    expect(second.comment).toBeUndefined();
  });

  it.each([{ label: 'Picks only', items: [pick] }, { label: 'empty Feed', items: [] }])(
    'leaves the $label control without a social fetch or title lookup', ({ items }) => {
      const { page, get, content } = component(items);
      page.ngOnInit();
      expect(get).toHaveBeenCalledExactlyOnceWith('/api/v1/users/viewer/summary/home', { params: { includeDiaryActivity: true } });
      expect(content.getEpisodePage).not.toHaveBeenCalled();
      expect(page.readSummary()?.socialActivities).toEqual(items);
    },
  );

  it('retains like and unlike and rejects repeated clicks while a request is pending', () => {
    const initial = diary('diary', { likedByMe: false });
    const { page, content, toasts } = component([initial, pick]);
    const update = new Subject<void>();
    content.setReviewLike.mockReturnValueOnce(update).mockReturnValueOnce(of(undefined))
      .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 403 })));
    page.ngOnInit();
    page.like(initial);
    page.like(initial);
    expect(content.setReviewLike).toHaveBeenCalledExactlyOnceWith('diary', 'DIARY', true);
    update.next();
    const liked = page.readSummary()!.socialActivities[0];
    expect(liked).toMatchObject({ likedByMe: true, likesCount: 2 });
    page.like(liked);
    expect(content.setReviewLike).toHaveBeenLastCalledWith('diary', 'DIARY', false);
    const unliked = page.readSummary()!.socialActivities[0];
    expect(unliked).toMatchObject({ likedByMe: false, likesCount: 1 });
    page.like(unliked);
    expect(page.readSummary()!.socialActivities).toEqual([unliked, pick]);
    expect(toasts.error).toHaveBeenCalledOnce();
  });

  it('keeps actions unavailable for a legacy or incomplete response without a like state', () => {
    const item = diary('legacy', { score: 8, comment: 'Text' });
    const {page, content, get} = component([item]);
    page.ngOnInit();
    expect(page.unavailable(item)).toBe(true);
    page.like(item);
    expect(content.setReviewLike).not.toHaveBeenCalled();
    expect(get).toHaveBeenCalledExactlyOnceWith('/api/v1/users/viewer/summary/home', { params: { includeDiaryActivity: true } });
  });

  it('uses the summary for all episode activity cards without extra reads', () => {
    const hydrated = { ...episode, id: 'hydrated', episodeTitle: 'Estreia', seriesTitle: 'Série' };
    const legacy = { ...episode, id: 'legacy-episode' };
    const { page, content, get } = component([pick, episode, legacy, hydrated]);
    content.getEpisodePage.mockReturnValue(of({ details: { title: 'Extra', parentTitle: 'Extra' } }));
    page.ngOnInit();
    expect(get).toHaveBeenCalledOnce();
    expect(content.getEpisodePage).not.toHaveBeenCalled();
    expect(page.readStatus()).toBe('ready');
    expect(page.title(episode)).toBe('Fallback');
    expect(page.title(hydrated)).toBe('Estreia');
  });

  it('distinguishes releases for different series on the same date', () => {
    const { page } = component([]);
    const release: UpcomingRelease = {
      date: '2026-05-01', eventType: 'EPISODE', releaseStatus: 'UPCOMING',
      watchStatus: 'UNWATCHED', sources: [], releaseContext: null,
      content: { seriesTmdbId: '10', seasonNumber: 1, episodeNumber: 1 },
    };
    expect(page.upcomingKey(release)).not.toEqual(page.upcomingKey({
      ...release, content: { ...release.content, seriesTmdbId: '20' },
    }));
  });

  it('redirects to login if session identity is unavailable during initialization', () => {
    const { page, router, get } = component([], null);
    page.ngOnInit();
    expect(router.navigateByUrl).toHaveBeenCalledExactlyOnceWith('/login', { replaceUrl: true });
    expect(get).not.toHaveBeenCalled();
  });

  it('keeps the episode fallback when the authorized summary has no internal ID', () => {
    const item = { ...episode, content: { ...episode.content!, id: null } };
    const { page, content } = component([item]);
    page.ngOnInit();
    expect(content.getEpisodePage).not.toHaveBeenCalled();
    expect(page.title(item)).toBe('Fallback');
    expect(page.unavailable(item)).toBe(false);
  });

  it('does not apply a like response after leaving Home', () => {
    const item = diary('liked-after-exit', { likedByMe: false });
    const { page, content, injector } = component([item]);
    const pending = new Subject<void>();
    content.setReviewLike.mockReturnValue(pending);
    page.ngOnInit();
    page.like(item);
    page.ngOnDestroy();
    injector.destroy();
    pending.next();
    expect(page.readSummary()?.socialActivities).toEqual([item]);
  });

  it('keeps the existing session error policy', () => {
    const {page, getHomeSummary, router, session, content} = component([]);
    getHomeSummary.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 401 })));
    page.ngOnInit();
    expect(session.clear).toHaveBeenCalledOnce();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/login');
    expect(content.getEpisodePage).not.toHaveBeenCalled();
  });

  it('only opts in to supplemental fields explicitly at the service call site', () => {
    const http = { get: vi.fn() };
    const api = new HomeApiService(http as unknown as HttpClient);
    api.getHomeSummary('user/id');
    api.getHomeSummary('user/id', true);
    expect(http.get).toHaveBeenNthCalledWith(1, '/api/v1/users/user%2Fid/summary/home');
    expect(http.get).toHaveBeenNthCalledWith(2, '/api/v1/users/user%2Fid/summary/home', { params: { includeDiaryActivity: true } });
  });
});

