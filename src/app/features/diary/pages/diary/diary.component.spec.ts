import '@angular/compiler';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ConfirmationDialogService } from '../../../../shared/components/confirmation-dialog/confirmation-dialog.service';
import { createQueryNavigation } from '../../../../shared/testing/query-navigation.stub';
import { ContentApiService } from '../../../content/data-access/content-api.service';
import { DiaryApiService } from '../../data-access/diary-api.service';
import { DiaryComponent } from './diary.component';

function diary(reviews = false, http?: HttpClient, readTimeline = false) {
  const navigation = createQueryNavigation();
  const emptyPage = { content: [], page: 1, size: 15, totalElements: 0, totalPages: 1, hasNext: false };
  const api = {
    getReviewsSummary: vi.fn(() => of({
      latestWatchedBackdropPath: null, totalMinutesWatchedMovies: 0, totalMinutesWatchedEpisodes: 0,
      totalMoviesWatched: 0, totalDistinctMoviesWatched: 0, totalEpisodesWatched: 0, distinctSeriesWatched: 0,
    })),
    getReviewsPage: vi.fn(() => of(emptyPage)),
    getDiaryTimelinePage: vi.fn(() => of(timelinePage())),
  };
  const contentApi = { createBulkSeriesDiaryEntry: vi.fn(), deleteDiaryEntry: vi.fn() };
  const injector = Injector.create({ providers: [
    { provide: ToastNotificationsService, useValue: { success: vi.fn(), error: vi.fn() } },
    ConfirmationDialogService,
    { provide: ContentApiService, useValue: contentApi },
    { provide: ActivatedRoute, useValue: { snapshot: { data: { mode: reviews ? 'reviews' : 'history' } }, queryParamMap: navigation.queryParamMap } },
    { provide: AuthSessionService, useValue: { user: () => ({ id: 'viewer', username: 'viewer' }) } },
    { provide: DiaryApiService, useValue: http ? Object.assign(new DiaryApiService(http), readTimeline ? { getReviewsSummary: api.getReviewsSummary } : api) : api },
    { provide: Router, useValue: navigation },
  ] });
  const page = runInInjectionContext(injector, () => new DiaryComponent()) as any;
  return { page, api, contentApi, navigation, confirmation: injector.get(ConfirmationDialogService) };
}
const input = (value: string) => ({ target: { value } }) as unknown as Event;
const records = [
  { id: 'old', content: { type: 'MOVIE', tmdbId: '1', seriesTmdbId: null }, watchedDate: '2026-10-19', score: 9, watchedInTheater: false },
  { id: 'new', content: { type: 'EPISODE', tmdbId: null, seriesTmdbId: 'show' }, watchedDate: '2026-10-20', score: 4, watchedInTheater: true },
  { id: 'unrated', content: { type: 'SERIES', tmdbId: null, seriesTmdbId: 'show' }, card: { title: 'A série real' }, watchedDate: '2026-10-20', score: null, watchedInTheater: null },
];

function timelinePage(...items: typeof records) {
  return {
    content: items.map(entry => ({ kind: 'PERSISTED_ENTRY' as const, entry: { ...entry, createdAt: entry.watchedDate + 'T12:00:00' } })),
    page: 1, size: 30, totalElements: items.length, totalPages: 1, hasNext: false,
  };
}

describe('Diary control state', () => {
  it.each([5, 101])('deletes %i history entries in batches of up to 100', async count => {
    const first = new Subject<void>();
    const second = new Subject<void>();
    const remove = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    const { page, api, contentApi, confirmation } = diary(false, { delete: remove } as unknown as HttpClient);
    vi.spyOn(confirmation, 'requestConfirmation').mockResolvedValue(true);
    const sourceEntries = Array.from({ length: count }, (_, index) => ({
      id: 'entry-' + index, reviewSource: 'DIARY',
    }));
    const ids = sourceEntries.map(entry => entry.id);
    contentApi.deleteDiaryEntry.mockReturnValue(of(undefined));
    api.getDiaryTimelinePage.mockClear();

    await page.removeHistory({ derivedCompletion: true, sourceEntries });

    expect(remove).toHaveBeenCalledExactlyOnceWith('/api/v1/diary/bulk', { body: { ids: ids.slice(0, 100) } });
    expect(contentApi.deleteDiaryEntry).not.toHaveBeenCalled();
    expect(page.diaryActionPending()).toBe(true);
    expect(api.getDiaryTimelinePage).not.toHaveBeenCalled();
    first.next();
    first.complete();
    if (count > 100) {
      expect(remove).toHaveBeenNthCalledWith(2, '/api/v1/diary/bulk', { body: { ids: ['entry-100'] } });
      expect(api.getDiaryTimelinePage).not.toHaveBeenCalled();
      second.next();
      second.complete();
    }
    expect(api.getDiaryTimelinePage).toHaveBeenCalledOnce();
    expect(page.diaryActionPending()).toBe(false);
  });

  afterEach(() => vi.useRealTimers());
  it('waits for the committed history URL and forwards its theater filter', () => {
    const { page, api, navigation } = diary();
    api.getDiaryTimelinePage.mockClear();
    navigation.navigate.mockResolvedValueOnce(true);
    page.typeFilter.set('movies');
    page.theaterOnly.set(true);
    page.commitDiaryFilters();

    expect(navigation.navigate).toHaveBeenCalledWith([], expect.objectContaining({
      queryParams: expect.objectContaining({ type: 'movies', theater: 'true' }),
    }));
    expect(api.getDiaryTimelinePage).not.toHaveBeenCalled();

    navigation.queryParamMap.next(convertToParamMap({ type: 'movies', theater: 'true' }));
    navigation.queryParamMap.next(convertToParamMap({ type: 'movies', theater: 'true', unrelated: 'value' }));
    expect(api.getDiaryTimelinePage).toHaveBeenCalledTimes(1);
    expect(page.theaterOnly()).toBe(true);
    expect(api.getDiaryTimelinePage).toHaveBeenLastCalledWith('viewer', expect.objectContaining({ theaterOnly: true }));
  });

  it('keeps hydrated history cards while filtering on the current endpoint', () => {
    const entry = { ...records[1], card: { title: 'Cinema' } };
    const get = vi.fn((_url: string, _options: { params: HttpParams }) => of(timelinePage(entry)));
    const { page } = diary(false, { get } as unknown as HttpClient, true);
    expect(get.mock.calls[0][1].params.has('theaterOnly')).toBe(false);

    page.toggleTheaterFilter();

    const [url, options] = get.mock.lastCall!;
    expect(url).toBe('/api/v1/users/viewer/diary');
    expect(options.params.get('includeCompletions')).toBe('true');
    expect(options.params.get('theaterOnly')).toBe('true');
    expect(page.entries()[0].card.title).toBe('Cinema');
  });

  it('keeps the theater filter available on the Reviews tab', () => {
    const { page, api } = diary(true);
    page.toggleTheaterFilter();
    expect(api.getReviewsPage).toHaveBeenCalledTimes(2);
    expect(api.getReviewsPage).toHaveBeenLastCalledWith('viewer', 1, 15, expect.objectContaining({
      theaterOnly: true,
    }));
  });
  it.each([
    { type: 'SERIES', tmdbId: '447301' },
    { type: 'SEASON', seriesTmdbId: '447301', seasonNumber: 1 },
  ])('rewatches a derived $type through a single bulk request and resumes rating after retry', content => {
    const { page, contentApi } = diary();
    const entry = {
      id: 'derived-pass', derivedCompletion: true, sourceEntries: [], watchNumber: 1,
      content: { ...content, id: 'rating-content' }, card: { title: 'Série' }, watchedDate: '2026-10-20',
    };
    contentApi.createBulkSeriesDiaryEntry.mockReturnValueOnce(throwError(() => new Error('Response lost')))
      .mockReturnValueOnce(of({}));

    page.handlePosterAction(entry, { action: { id: 'watch-again' }, event: { currentTarget: null } });
    expect(page.watchAgainTarget()).toBe(entry);
    page.saveWatchAgainBulk({ dateMode: 'release', watchedDate: null });
    expect(page.watchAgainTarget()).toBe(entry);
    page.saveWatchAgainBulk({ dateMode: 'release', watchedDate: null });

    const [first, retry] = contentApi.createBulkSeriesDiaryEntry.mock.calls;
    expect(first).toEqual([{ content, watchedDate: null }, expect.any(String)]);
    expect(retry).toEqual(first);
    expect(page.watchAgainTarget()).toBeNull();
    expect(page.postWatchRatingTarget()).toEqual(expect.objectContaining({ type: content.type, contentId: 'rating-content' }));
  });
  it.each([false, true])('loads the first page with reviews=%s', reviews => {
    const { api } = diary(reviews);
    expect(api.getReviewsSummary).toHaveBeenCalledExactlyOnceWith('viewer');
    if (reviews) {
      expect(api.getReviewsPage).toHaveBeenCalledExactlyOnceWith('viewer', 1, 15,
        expect.objectContaining({ sortBy: 'NEWEST' }));
      expect(api.getDiaryTimelinePage).not.toHaveBeenCalled();
    } else {
      expect(api.getDiaryTimelinePage).toHaveBeenCalledExactlyOnceWith('viewer', expect.objectContaining({ page: 1, size: 30, sortBy: 'NEWEST' }));
      expect(api.getReviewsPage).not.toHaveBeenCalled();
    }
  });
  it('clamps and rounds both rating handles, prevents crossing, and resets immediately', () => {
    const { page, api } = diary();
    const [old, recent, unrated] = records;
    page.diaryEntries.set([recent, unrated, old]);
    api.getDiaryTimelinePage.mockReturnValue(of(timelinePage(recent, unrated, old)));
    page.updateRating('min', input('4.4'));
    expect(page.ratingMin()).toBe(4);
    page.updateRating('max', input('8.8'));
    expect(page.ratingMax()).toBe(9);
    expect(page.entries().map((entry: any) => entry.id)).toEqual(['new', 'old']);
    page.updateRating('min', input('20'));
    expect(page.ratingMin()).toBe(9);
    page.updateRating('max', input('-2'));
    expect(page.ratingMax()).toBe(9);
    page.resetRating();
    expect([page.ratingMin(), page.ratingMax(), page.ratingApplied()]).toEqual([1, 10, false]);
    expect(page.entries()).toHaveLength(3);
  });
  it('retains the rating selection when a menu closes and reopens', () => {
    const { page } = diary();
    page.toggleFilter('rating');
    page.updateRating('min', input('5'));
    page.toggleFilter('rating');
    page.toggleFilter('rating');
    expect(page.activeFilter()).toBe('rating');
    expect([page.ratingMin(), page.ratingMax(), page.ratingApplied()]).toEqual([5, 10, true]);
  });
  it('restores the native handle value when a crossing gesture leaves the signal unchanged', () => {
    const { page } = diary();
    page.updateRating('min', input('9'));
    page.updateRating('max', input('9'));
    const lower = input('10');
    const upper = input('8');
    page.updateRating('min', lower);
    page.updateRating('max', upper);
    expect((lower.target as HTMLInputElement).value).toBe('9');
    expect((upper.target as HTMLInputElement).value).toBe('9');
    expect([page.ratingMin(), page.ratingMax()]).toEqual([9, 9]);
  });
  it.each([
    [10, 10, 7, 10], [1, 1, 1, 4], [5, 5, 3, 5], [5, 5, 5, 8],
  ])('widens coincident %s–%s handles by pointer to %s–%s without reset', (min, max, nextMin, nextMax) => {
    const { page } = diary();
    page.ratingMin.set(min);
    page.ratingMax.set(max);
    const thumb = { value: '', focus: vi.fn() };
    const track = Object.assign(new EventTarget(), {
      getBoundingClientRect: () => ({ left: 0, width: 198 }),
      setPointerCapture: vi.fn(),
      querySelector: () => thumb,
    });
    track.addEventListener('pointerdown', event => page.startRatingDrag(event));
    track.addEventListener('pointermove', event => page.moveRatingDrag(event));
    track.addEventListener('pointerup', event => page.endRatingDrag(event));
    const point = (type: string, score: number) => Object.assign(new Event(type, { cancelable: true }), {
      pointerId: 1, button: 0, clientX: 9 + (score - 1) * 20,
    });
    const down = point('pointerdown', min);
    track.dispatchEvent(down);
    track.dispatchEvent(point('pointermove', nextMin !== min ? nextMin : nextMax));
    track.dispatchEvent(point('pointerup', nextMin !== min ? nextMin : nextMax));
    expect([page.ratingMin(), page.ratingMax()]).toEqual([nextMin, nextMax]);
    expect(down.defaultPrevented).toBe(true);
    track.dispatchEvent(point('pointermove', 2));
    expect([page.ratingMin(), page.ratingMax()]).toEqual([nextMin, nextMax]);
  });
  it.each([
    ['week', '2026-10-26', '2026-11-01'], ['month', '2026-10-03', '2026-11-01'],
    ['year', '2026-01-01', '2026-11-01'], ['all', '', ''],
  ])('sets inclusive local calendar dates for %s and resets pagination', (shortcut, from, to) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 1, 12));
    const { page } = diary();
    page.page.set(2);
    page.setDateShortcut(shortcut);
    expect([page.dateFrom(), page.dateTo(), page.page()]).toEqual([from, to, 1]);
  });
  it('applies manual date bounds immediately and preserves them when reopened', () => {
    const { page, api } = diary();
    api.getDiaryTimelinePage.mockReturnValueOnce(of(timelinePage(records[1], records[2])));
    page.page.set(2);
    page.updateDate('from', input('2026-10-20'));
    expect(api.getDiaryTimelinePage).toHaveBeenLastCalledWith('viewer', expect.objectContaining({ page: 1, dateFrom: '2026-10-20' }));
    expect(page.entries().map((entry: any) => entry.id)).toEqual(['new', 'unrated']);
    expect(page.page()).toBe(1);
    page.toggleFilter('date');
    page.toggleFilter('date');
    expect(page.dateFrom()).toBe('2026-10-20');
  });
  it('requests the first page in each server sort and preserves its result order', () => {
    const { page, api } = diary();
    const [old, recent, unrated] = records;
    const scenarios = [
      ['oldest', 'OLDEST', [old, recent, unrated]],
      ['highest', 'RATING_DESC', [old, recent, unrated]],
      ['lowest', 'RATING_ASC', [recent, old, unrated]],
      ['newest', 'NEWEST', [recent, unrated, old]],
    ] as const;
    for (const [sort, sortBy, reply] of scenarios) {
      api.getDiaryTimelinePage.mockReturnValueOnce(of(timelinePage(...reply)));
      page.setSort(sort);
      expect(api.getDiaryTimelinePage).toHaveBeenLastCalledWith('viewer', expect.objectContaining({ page: 1, sortBy }));
      expect(page.entries().map((entry: any) => entry.id)).toEqual(reply.map(entry => entry.id));
      expect(page.activeFilter()).toBeNull();
    }
    expect(api.getDiaryTimelinePage).toHaveBeenCalledTimes(5);
  });
  it('keeps all date groups expanded when switching between grouped and flat modes', () => {
    const { page } = diary();
    page.diaryEntries.set(records);
    expect(page.displayGroups()).toHaveLength(2);
    page.toggleGrouping();
    expect(page.grouped()).toBe(false);
    expect(page.visibleEntries()).toHaveLength(3);
    expect(page.displayGroups().map((group: any) => group.entries.length)).toEqual([3]);
    page.toggleGrouping();
    expect(page.grouped()).toBe(true);
    expect(page.displayGroups()).toHaveLength(2);
  });
  it('keeps date-only diary groups on their local calendar day', () => {
    const { page } = diary();
    page.diaryEntries.set(records);
    const group = page.groups().find((value: any) => value.key === '2026-10-20');
    expect([group.date.getFullYear(), group.date.getMonth(), group.date.getDate()]).toEqual([2026, 9, 20]);
  });
  it('returns keyboard focus to each opener after selecting or dismissing a control', () => {
    const { page } = diary();
    const opener = { focus: vi.fn() };
    const event = { currentTarget: opener } as unknown as Event;
    page.toggleFilter('type', event);
    page.setTypeFilter('movies');
    expect(opener.focus).toHaveBeenCalledTimes(1);
    page.toggleFilter('sort', event);
    page.setSort('lowest');
    expect(opener.focus).toHaveBeenCalledTimes(2);
    page.toggleFilter('rating', event);
    page.closeFilter();
    expect(page.activeFilter()).toBeNull();
    expect(opener.focus).toHaveBeenCalledTimes(3);
  });
});
