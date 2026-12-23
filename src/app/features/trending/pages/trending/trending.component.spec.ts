import '@angular/compiler';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { of, Subscription, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import {
  TrendingApiService,
  TrendingCard,
  TrendingResponse,
  TrendingType,
} from '../../data-access/trending-api.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ContentApiService } from '../../../content/data-access/content-api.service';
import type { UserListPickerOption } from '../../../content/data-access/content-api.service';
import { TrendingComponent } from './trending.component';
import type { PostWatchRatingTarget } from '../../../../shared/components/post-watch-rating-flow/post-watch-rating-flow.component';
import type { SeriesBulkWatchSubmission } from '../../../../shared/components/series-bulk-watch-dialog/series-bulk-watch-dialog.component';

const movie = (index: number): TrendingCard => ({
  tmdbId: String(index),
  contentId: null,
  type: 'MOVIE',
  title: `Movie ${index}`,
  posterUrl: null,
  backdropPath: null,
  year: 2026,
  genres: [],
  tmdbVoteAverage: null,
  popularity: null,
  runtimeMinutes: null,
  numberOfSeasons: null,
  viewerState: null,
  previewStatus: 'AVAILABLE',
});

const initial: TrendingResponse = {
  movies: Array.from({ length: 12 }, (_, index) => movie(index + 1)),
  series: [],
  moviesPage: { page: 1, size: 12, totalPages: 2, totalResults: 25, hasNext: true },
  seriesPage: { page: 1, size: 12, totalPages: 0, totalResults: 0, hasNext: false },
};

function read(component: TrendingComponent) {
  return component as unknown as {
    section(type: TrendingType): { cards: TrendingCard[]; visibleCount: number };
    toggleMore(type: TrendingType): void;
    status(): string;
    view(): 'grid' | 'list';
    period(): 'day' | 'week';
  };
}

function createTrending(api: TrendingApiService, session: AuthSessionService, router: Router, contentApi = {} as ContentApiService) {
  const injector = Injector.create({ providers: [
    { provide: ToastNotificationsService, useValue: { success: vi.fn(), error: vi.fn() } },
  ] });
  return runInInjectionContext(injector, () => new TrendingComponent(api, contentApi, session, router, { queryParamMap: of(convertToParamMap({})) } as ActivatedRoute));
}

describe('TrendingComponent', () => {
  it.each([
    ['2026-05-01', '1 de mai. de 2026'],
    ['2026-05-01T22:15:00Z', '1 de mai. de 2026'],
    ['2026-02-30', null],
    ['unknown', null],
    [null, null],
  ])('formats the last watched date %s', (lastWatchedDate, expected) => {
    const component = createTrending({} as TrendingApiService, {} as AuthSessionService, {} as Router);
    const card: TrendingCard = {
      ...movie(1),
      viewerState: {
        watchStatus: 'WATCHED', lastWatchedDate, myRating: null,
        playsCount: 1, inWatchlist: false, dropped: false,
      },
    };

    expect(component['watchedDate'](card)).toBe(expected);
  });

  it.each([
    { itemId: 'picker-item', failRemoval: false, needsLookup: false },
    { itemId: undefined, failRemoval: false, needsLookup: true },
    { itemId: 'removed-concurrently', failRemoval: true, needsLookup: false },
  ])('removes the exact list item ($itemId)', ({ itemId, failRemoval, needsLookup }) => {
    const card = movie(123);
    const list = {
      id: 'list', name: 'Watch later', visibility: 'PRIVATE',
      containsContent: true, contentItemId: itemId, itemsCount: 5, itemScope: null,
    } satisfies UserListPickerOption;
    const contentApi = {
      getListItems: vi.fn().mockReturnValue(of({
        items: [{ id: 'replacement', content: { type: card.type, tmdbId: card.tmdbId } }],
        itemsHasNext: false,
      })),
      removeListItem: vi.fn().mockReturnValue(failRemoval
        ? throwError(() => new HttpErrorResponse({ status: 404 }))
        : of(undefined)),
    };
    const userLists = signal([list]);
    const toasts = { success: vi.fn(), error: vi.fn() };
    const component = Object.assign(Object.create(TrendingComponent.prototype), {
      listDialogCard: signal(card),
      listContentId: signal(''),
      busyListId: signal(null),
      listRequests: new Subscription(),
      userLists,
      userListsPage: signal(null),
      contentApi,
      closeListDialog: vi.fn(),
      handleSessionError: vi.fn(() => false),
      toasts,
      copy: { listRemoved: 'Removido', actionError: 'Falha' },
    }) as { addCardToList(option: UserListPickerOption): void };

    component.addCardToList(list);

    expect(contentApi.getListItems).toHaveBeenCalledTimes(needsLookup ? 1 : 0);
    expect(contentApi.removeListItem).toHaveBeenCalledExactlyOnceWith(list.id, itemId ?? 'replacement');
    expect(userLists()[0].containsContent).toBe(failRemoval);
    expect(userLists()[0].contentItemId).toBe(failRemoval ? itemId : null);
    expect(toasts.error).toHaveBeenCalledTimes(failRemoval ? 1 : 0);
  });

  it.each(['MOVIE', 'SERIES'] as const)('removes a %s from the watchlist by TMDB ID', type => {
    const card: TrendingCard = { ...movie(550), type, viewerState: {
      watchStatus: 'UNWATCHED', lastWatchedDate: null, myRating: null,
      playsCount: 0, inWatchlist: true, dropped: false,
    } };
    const get = vi.fn(() => of({ viewerState: { watchlistEntryId: 'old-id' } }));
    const post = vi.fn(() => of({ id: 'content-id' }));
    const remove = vi.fn(() => of(undefined));
    const contentApi = new ContentApiService({ get, post, delete: remove } as unknown as HttpClient);
    const api = { getTrending: () => of({
      ...initial, movies: type === 'MOVIE' ? [card] : [], series: type === 'SERIES' ? [card] : [],
    }) };
    const component = createTrending(api as unknown as TrendingApiService, {} as AuthSessionService, {} as Router, contentApi);
    component.ngOnInit();

    component['toggleCardWatchlist'](card);

    expect(remove).toHaveBeenCalledExactlyOnceWith(`/api/v1/users/me/watchlist/${type}/by-tmdb/550`);
    expect(post).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
    expect(read(component).section(type).cards[0].viewerState?.inWatchlist).toBe(false);
  });

  it('removes a list membership by content ID when the picker has no item ID', () => {
    const card = { ...movie(550), contentId: 'local-content' };
    const list: UserListPickerOption = {
      id: 'list', name: 'Watch later', visibility: 'PRIVATE', containsContent: true, itemsCount: 1, itemScope: null,
    };
    const get = vi.fn(() => of({ items: [], itemsHasNext: false }));
    const remove = vi.fn(() => of(undefined));
    const contentApi = new ContentApiService({ get, delete: remove } as unknown as HttpClient);
    const component = createTrending({} as TrendingApiService, {} as AuthSessionService, {} as Router, contentApi);
    component['listDialogCard'].set(card);
    component['listContentId'].set('local-content');
    component['userLists'].set([list]);

    component['addCardToList'](list);

    expect(remove).toHaveBeenCalledExactlyOnceWith('/api/v1/lists/list/items/by-content/local-content');
    expect(get).not.toHaveBeenCalled();
    expect(component['userLists']()[0].containsContent).toBe(false);
  });

  it('replaces the initial 12 cards with the expanded first page', () => {
    const expanded: TrendingResponse = {
      ...initial,
      movies: Array.from({ length: 20 }, (_, index) => movie(index + 1)),
      moviesPage: { page: 1, size: 21, totalPages: 2, totalResults: 25, hasNext: true },
    };
    const api = {
      getTrending: vi.fn().mockReturnValue(of(initial)),
      getSection: vi.fn().mockReturnValue(of(expanded)),
    };
    const component = createTrending(
      api as unknown as TrendingApiService,
      {} as AuthSessionService,
      {} as Router,
    );

    component.ngOnInit();
    read(component).toggleMore('MOVIE');

    expect(api.getTrending).toHaveBeenCalledWith('week');
    expect(api.getSection).toHaveBeenCalledWith('MOVIE', 'week', 1);
    expect(read(component).section('MOVIE').cards).toHaveLength(20);
    expect(read(component).section('MOVIE').visibleCount).toBe(20);
  });

  it('clears the session and redirects when the API returns 401', () => {
    const session = { clear: vi.fn() };
    const router = { navigateByUrl: vi.fn().mockResolvedValue(true) };
    const api = {
      getTrending: vi
        .fn()
        .mockReturnValue(throwError(() => new HttpErrorResponse({ status: 401 }))),
    };
    const component = createTrending(
      api as unknown as TrendingApiService,
      session as unknown as AuthSessionService,
      router as unknown as Router,
    );

    component.ngOnInit();

    expect(session.clear).toHaveBeenCalledOnce();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/login');
  });

  it('uses the completion descriptor ID for a new series reference after bulk watch', () => {
    const card: TrendingCard = {
      ...movie(1396),
      type: 'SERIES',
      contentId: null,
      title: 'Breaking Bad',
    };
    const contentId = 'local-series-id';
    const ratingTarget = signal<PostWatchRatingTarget | null>(null);
    const watchDialogCard = signal<TrendingCard | null>(card);
    const opener = { focus: vi.fn() } as unknown as HTMLElement;
    const listDialogOpener = signal<HTMLElement | null>(opener);
    const createBulkSeriesDiaryEntry = vi.fn()
      .mockReturnValueOnce(throwError(() => new Error('Response interrupted')))
      .mockReturnValue(of({ completions: [{ contentId, content: { type: 'SERIES' } }] }));
    const component = Object.assign(Object.create(TrendingComponent.prototype), {
      watchDialogCard,
      watchDialogSaving: signal(false),
      watchDialogRewatch: signal(false),
      contentApi: {
        createBulkSeriesDiaryEntry,
      },
      cardActionRequests: new Subscription(),
      updateCardViewerState: vi.fn(),
      toasts: { success: vi.fn(), error: vi.fn() },
      copy: { watchAgainSuccess: 'Assistida novamente', markWatchedSuccess: 'Assistida' },
      postWatchRatingTarget: ratingTarget,
      cardTitle: vi.fn(() => 'Breaking Bad'),
      footerCopy: { series: 'Série' },
      listDialogOpener,
    }) as unknown as { saveSeriesWatchedCard(submission: SeriesBulkWatchSubmission): void };

    component.saveSeriesWatchedCard({ watchedDate: '2026-11-14' });
    expect(ratingTarget()).toBeNull();

    component.saveSeriesWatchedCard({ watchedDate: '2026-11-14' });
    expect(createBulkSeriesDiaryEntry.mock.calls[1]).toEqual(createBulkSeriesDiaryEntry.mock.calls[0]);
    expect(ratingTarget()?.contentId).toBe(contentId);
    expect(ratingTarget()?.returnFocusTarget).toBe(opener);
    expect(opener.focus).toHaveBeenCalledOnce();
    expect(listDialogOpener()).toBeNull();
    expect(watchDialogCard()).toBeNull();

    watchDialogCard.set(card);
    component.saveSeriesWatchedCard({ watchedDate: '2026-11-14' });
    expect(createBulkSeriesDiaryEntry.mock.calls[2][1]).not.toBe(createBulkSeriesDiaryEntry.mock.calls[0][1]);
  });
});
