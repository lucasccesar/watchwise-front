import '@angular/compiler';
import { HttpErrorResponse } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { createQueryNavigation } from '../../../../shared/testing/query-navigation.stub';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ContentApiService } from '../../../content/data-access/content-api.service';
import { ListsApiService, type ListProgressData, type ListSeriesProgress } from '../../data-access/lists-api.service';
import { ListProgressComponent } from './list-progress.component';

type Item = ListProgressData['items'][number];

function item(type: Item['content']['type'], position: number, seasonNumber: number | null = null, episodeNumber: number | null = null): Item {
  return {
    id: 'item-' + position,
    content: { id: 'content-' + position, type, seriesTmdbId: type === 'SEASON' || type === 'EPISODE' ? '1396' : null, tmdbId: type === 'SERIES' ? '1396' : null, seasonNumber, episodeNumber },
    position,
    description: null,
    customPosterUrl: null,
    seriesProgress: null,
    seasonProgress: null,
  };
}

function testPage(items: Item[], response = of({
  items, totalItems: items.length, watchedItems: 1, watchedPercentage: 50,
  movieProgress: { totalItems: items.filter(entry => entry.content.type === 'MOVIE').length },
} as ListProgressData)) {
  const api = { getProgress: vi.fn().mockReturnValue(response) };
  const router = { navigateByUrl: vi.fn() };
  const injector = Injector.create({ providers: [
    { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ listId: 'list-1' })), queryParamMap: of(convertToParamMap({})), snapshot: { paramMap: convertToParamMap({ listId: 'list-1' }) } } },
    { provide: Router, useValue: router },
    { provide: AuthSessionService, useValue: { user: () => ({ id: 'viewer' }) } },
    { provide: ContentApiService, useValue: {} },
    { provide: ToastNotificationsService, useValue: { error: vi.fn() } },
    { provide: ListsApiService, useValue: api },
  ] });
  const page = runInInjectionContext(injector, () => new ListProgressComponent());
  return { page, api };
}

function season(seasonNumber: number, watchedEpisodeCount: number) {
  return { seasonNumber, watchedEpisodeCount, totalEpisodeCount: 4, watchedPercentage: watchedEpisodeCount * 25,
    watchedRuntimeMinutes: null, remainingEpisodeCount: 4 - watchedEpisodeCount, remainingRuntimeMinutes: null };
}

describe('ListProgressComponent content scope', () => {
  it('uses the empty state only when there are no content items to present', () => {
    expect(testPage([]).page['progressHasRows']()).toBe(false);
    expect(testPage([item('MOVIE', 1)]).page['progressHasRows']()).toBe(true);
    expect(testPage([item('SEASON', 1, 1)]).page['progressHasRows']()).toBe(true);
    expect(testPage([item('EPISODE', 1, 0, 1)]).page['progressHasRows']()).toBe(true);
  });

  it('keeps season and episode items in list order, preserves the aggregate and links specials by their actual coordinates', () => {
    const partial = { ...item('SEASON', 2, 1), seasonProgress: season(1, 2) };
    const special = item('EPISODE', 3, 0, 1);
    const otherSeason = { ...item('SEASON', 4, 2), seasonProgress: season(2, 0) };
    const { page, api } = testPage([item('MOVIE', 1), partial, special, otherSeason]);
    expect(page['hierarchyItems']()).toEqual([partial, special, otherSeason]);
    expect(page['hierarchyItemRoute'](partial)).toEqual(['/content/series', '1396', 'season', 1]);
    expect(page['hierarchyItemRoute'](special)).toEqual(['/content/series', '1396', 'season', 0, 'episode', 1]);
    expect(page['data']()?.watchedPercentage).toBe(50);
    expect(special.seasonProgress).toBeNull();
    expect(api.getProgress).toHaveBeenCalledOnce();
  });

  it('includes completed, partial and unstarted seasons in number order, preserving percentages and expanding locally', () => {
    const progress = { seasonProgress: [season(2, 2), season(3, 0)], completedSeasonProgress: [season(1, 4)] } as ListSeriesProgress;
    const entry = { ...item('SERIES', 1), seriesProgress: progress };
    const { page, api } = testPage([entry]);
    expect(page['progressHasRows']()).toBe(true);
    expect(page['seasonsForSeries'](entry.id).map(x => [x.seasonNumber, x.watchedPercentage]))
      .toEqual([[1, 100], [2, 50], [3, 0]]);
    expect(progress.seasonProgress.map(x => x.seasonNumber)).toEqual([2, 3]);
    expect(page['seasonsExpanded'](entry.id)).toBe(true);
    page['toggleSeasons'](entry.id);
    expect(page['seasonsExpanded'](entry.id)).toBe(false);
    page['toggleSeasons'](entry.id);
    expect(page['seasonsExpanded'](entry.id)).toBe(true);
    expect(api.getProgress).toHaveBeenCalledOnce();
  });

  it.each([400, 403, 404, 502])('shows the error state on HTTP %s without presenting an empty list', (status) => {
    const { page } = testPage([], throwError(() => new HttpErrorResponse({ status })));
    expect(page['status']()).toBe('error');
    expect(page['data']()).toBeNull();
  });
});


function card(position: number, next = 2): Item {
  return { ...item('SERIES', position), seriesProgress: {
    seriesTmdbId: String(position), watchedEpisodeCount: next - 1, watchedPercentage: (next - 1) * 25,
    seasonProgress: [], nextEpisode: { seasonNumber: 1, episodeNumber: next, availableToWatch: true },
  } as ListSeriesProgress };
}

function writesPage() {
  const route = new BehaviorSubject(convertToParamMap({ listId: 'list-1' }));
  const navigation = createQueryNavigation();
  const reads: Subject<ListProgressData>[] = [];
  const writes: Subject<unknown>[] = [];
  const api = { getProgress: vi.fn(() => {
    const request = new Subject<ListProgressData>();
    reads.push(request);
    return request;
  }) };
  const diary = { createSeriesDiaryEntry: vi.fn(() => {
    const request = new Subject<unknown>();
    writes.push(request);
    return request;
  }) };
  const toast = { error: vi.fn() };
  const injector = Injector.create({ providers: [
    { provide: ActivatedRoute, useValue: { paramMap: route, queryParamMap: navigation.queryParamMap, snapshot: { paramMap: route.value } } },
    { provide: Router, useValue: navigation },
    { provide: AuthSessionService, useValue: { user: () => ({ id: 'viewer' }) } },
    { provide: ContentApiService, useValue: diary },
    { provide: ToastNotificationsService, useValue: toast },
    { provide: ListsApiService, useValue: api },
  ] });
  const page = runInInjectionContext(injector, () => new ListProgressComponent());
  const payload = (items: Item[], watchedItems = 0) => ({
    items, watchedItems, totalItems: items.length, watchedPercentage: 100 * watchedItems / items.length,
    movieProgress: { totalItems: 0 },
  } as ListProgressData);
  const a = card(1);
  const b = card(2);
  reads[0].next(payload([a, b]));
  return { page, reads, writes, route, navigation, api, diary, toast, a, b, payload };
}

describe('ListProgressComponent persistence and recovery', () => {
  it('issues one POST and a single full GET on success, preserving the latest expansion and sort', () => {
    const { page, a, b, reads, writes, payload } = writesPage();
    page['markWatched'](a);
    writes[0].next({});
    page['toggleSeasons'](a.id);
    page['toggleSeasons'](b.id);
    page['chooseSort']('remaining');
    reads[1].next(payload([card(1, 3), b], 1));
    expect(page['seasonsExpanded'](a.id)).toBe(false);
    expect(page['seasonsExpanded'](b.id)).toBe(true);
    expect(page['sort']()).toBe('remaining');
    expect(page['data']()?.watchedItems).toBe(1);
    expect(reads).toHaveLength(2);
    expect(writes).toHaveLength(1);
  });

  it('preserves an explicitly empty expansion across a successful read', () => {
    const { page, a, b, reads, writes, payload } = writesPage();
    page['markWatched'](a);
    writes[0].next({});
    page['toggleSeasons'](a.id);
    reads[1].next(payload([card(1, 3), b]));
    expect(page['expanded']().size).toBe(0);
  });

  it('treats a rejected POST as a rejection without issuing a recovery GET', () => {
    const { page, a, reads, writes, toast } = writesPage();
    page['markWatched'](a);
    writes[0].error(new HttpErrorResponse({ status: 422 }));
    expect(reads).toHaveLength(1);
    expect(toast.error).toHaveBeenCalledOnce();
    expect(page['markDisabled'](a)).toBe(false);
  });

  it.each([0, 408, 409, 500, 503])('checks the list first on ambiguous HTTP %s and never replays the POST', (status) => {
    const { page, a, b, reads, writes, payload } = writesPage();
    page['markWatched'](a);
    writes[0].error(new HttpErrorResponse({ status }));
    expect(reads).toHaveLength(2);
    expect(page['syncState']()).toBe('updating');
    reads[1].next(payload([card(1, 3), b], 1));
    expect(page['syncState']()).toBe('checked');
    expect(page['data']()?.watchedItems).toBe(1);
    expect(writes).toHaveLength(1);
  });

  it('allows manually retrying an ambiguous write only after the GET reports the same next episode', () => {
    const { page, a, b, reads, writes, payload } = writesPage();
    page['markWatched'](a);
    writes[0].error(new HttpErrorResponse({ status: 0 }));
    expect(page['markDisabled'](a)).toBe(true);
    reads[1].next(payload([a, b]));
    expect(page['syncState']()).toBe('unconfirmed');
    expect(writes).toHaveLength(1);
    expect(page['markDisabled'](a)).toBe(false);
    expect(page['markDisabled'](b)).toBe(false);
    page['markWatched'](a);
    expect(writes).toHaveLength(2);
    writes[1].error(new HttpErrorResponse({ status: 422 }));
    expect(page['markDisabled'](a)).toBe(false);
    expect(page['syncState']()).toBe('current');
  });

  it('recognizes a delayed confirmation by manually refreshing progress without another write', () => {
    const { page, a, b, reads, writes, payload } = writesPage();
    page['markWatched'](a);
    writes[0].error(new HttpErrorResponse({ status: 0 }));
    reads[1].next(payload([a, b]));
    page['refreshProgress']();
    reads[2].next(payload([card(1, 3), b], 1));
    expect(page['syncState']()).toBe('checked');
    expect(page['markDisabled'](card(1, 3))).toBe(false);
    expect(writes).toHaveLength(1);
  });

  it('records the local calendar date when UTC has rolled over to the next day', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-02-01T01:00:00Z'));
    const localMonth = vi.spyOn(Date.prototype, 'getMonth').mockReturnValue(0);
    const localDay = vi.spyOn(Date.prototype, 'getDate').mockReturnValue(31);
    try {
      const { page, a, diary } = writesPage();
      page['markWatched'](a);
      expect(diary.createSeriesDiaryEntry).toHaveBeenCalledWith(expect.objectContaining({
        watchedDate: '2027-01-31',
      }));
    } finally {
      localMonth.mockRestore();
      localDay.mockRestore();
      vi.useRealTimers();
    }
  });

  it('handles malformed release dates without disrupting the progress view', () => {
    const { page } = writesPage();
    expect(page['episodeDate']('invalid-date')).toBe(page['copy'].releaseUnknown);
  });

  it('returns to lists when the progress route has no list ID', () => {
    const { page, a, route, navigation, writes, api } = writesPage();
    page['markWatched'](a);
    route.next(convertToParamMap({}));
    expect(navigation.navigateByUrl).toHaveBeenCalledWith('/lists');
    expect(page['data']()).toBeNull();
    expect(writes[0].observed).toBe(false);
    route.next(convertToParamMap({ listId: 'list-1' }));
    expect(api.getProgress).toHaveBeenCalledTimes(2);
  });

  it('retains the confirmed-writing failure state until a manual GET succeeds', () => {
    const { page, a, b, reads, writes, payload } = writesPage();
    page['markWatched'](a);
    writes[0].next({});
    reads[1].error(new HttpErrorResponse({ status: 503 }));
    expect(page['syncState']()).toBe('confirmed-read-failed');
    expect(page['data']()?.watchedItems).toBe(0);
    expect(page['markDisabled'](b)).toBe(true);
    page['refreshProgress']();
    page['refreshProgress']();
    expect(reads).toHaveLength(3);
    reads[2].error(new HttpErrorResponse({ status: 502 }));
    expect(page['syncState']()).toBe('confirmed-read-failed');
    expect(reads).toHaveLength(3);
    page['refreshProgress']();
    reads[3].next(payload([card(1, 3), b], 1));
    expect(page['syncState']()).toBe('current');
    expect(page['data']()?.watchedItems).toBe(1);
    expect(writes).toHaveLength(1);
  });

  it.each([401, 403, 404])('discards displayed data if a reread denies access with HTTP %s', (status) => {
    const { page, a, reads, writes } = writesPage();
    page['markWatched'](a);
    writes[0].next({});
    reads[1].error(new HttpErrorResponse({ status }));
    expect(page['status']()).toBe('error');
    expect(page['data']()).toBeNull();
    expect(page['markDisabled'](a)).toBe(true);
    expect(writes).toHaveLength(1);
  });

  it('distinguishes a persistently failed read after an uncertain POST', () => {
    const { page, a, reads, writes } = writesPage();
    page['markWatched'](a);
    writes[0].error(new HttpErrorResponse({ status: 0 }));
    reads[1].error(new HttpErrorResponse({ status: 503 }));
    expect(page['syncState']()).toBe('uncertain-read-failed');
    expect(page['data']()?.watchedItems).toBe(0);
    expect(writes).toHaveLength(1);
    expect(reads).toHaveLength(2);
  });

  it('blocks duplicate writes locally and accepts a different series while the older GET is pending', () => {
    const { page, a, b, reads, writes, payload } = writesPage();
    page['markWatched'](a);
    page['markWatched'](a);
    page['markWatched'](b);
    expect(writes).toHaveLength(1);
    writes[0].next({});
    page['markWatched'](a);
    expect(writes).toHaveLength(1);
    page['markWatched'](b);
    expect(writes).toHaveLength(2);
    writes[1].next({});
    expect(reads[1].observed).toBe(false);
    reads[2].next(payload([card(1, 3), card(2, 3)], 2));
    reads[1].next(payload([card(1, 3), b], 1));
    expect(page['data']()?.watchedItems).toBe(2);
  });

  it.each(['POST', 'GET'])('cancels the pending %s subscription when the component is destroyed', (pending) => {
    const { page, a, reads, writes, route } = writesPage();
    page['markWatched'](a);
    if (pending === 'GET') writes[0].next({});
    page.ngOnDestroy();
    expect(writes[0].observed).toBe(false);
    expect(reads.every(read => !read.observed)).toBe(true);
    expect(route.observed).toBe(false);
    const count = reads.length;
    writes[0].next({});
    expect(reads).toHaveLength(count);
  });

  it.each(['POST', 'GET'])('isolates a reused route when a %s is pending for another list', (pending) => {
    const { page, a, reads, writes, route, api, payload } = writesPage();
    page['markWatched'](a);
    if (pending === 'GET') writes[0].next({});
    route.next(convertToParamMap({ listId: 'list-2' }));
    const count = reads.length;
    expect(api.getProgress).toHaveBeenLastCalledWith('list-2');
    expect(page['data']()).toBeNull();
    writes[0].next({});
    expect(reads).toHaveLength(count);
    reads[count - 1].next(payload([card(3)], 0));
    reads[0].next(payload([a], 1));
    expect(page['data']()?.items[0].id).toBe('item-3');
    expect(page['syncState']()).toBe('current');
  });
});
