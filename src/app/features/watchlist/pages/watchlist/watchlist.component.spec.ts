import '@angular/compiler';
import { HttpErrorResponse } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { createQueryNavigation } from '../../../../shared/testing/query-navigation.stub';
import { of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { ContentApiService } from '../../../content/data-access/content-api.service';
import { WatchlistApiService, type WatchlistCard, type WatchlistView } from '../../data-access/watchlist-api.service';
import { WatchlistComponent } from './watchlist.component';

const item = { id: 'entry-1', card: { type: 'MOVIE', tmdbId: '105', viewerState: {} } } as WatchlistCard;

function view(rows = [item], page = 1, totalPages = 1): WatchlistView {
  return { page, totalPages, content: rows, availableGenres: ['Drama'] } as WatchlistView;
}

const fail = (status: number) => throwError(() => new HttpErrorResponse({ status }));

function harness() {
  const navigation = createQueryNavigation();
  const api = { getView: vi.fn().mockReturnValue(of(view())) };
  const content = { removeFromWatchlist: vi.fn().mockReturnValue(of(undefined)),
    createMovieReference: vi.fn().mockReturnValue(of({ id: 'new-reference' })),
    getListPickerOptions: vi.fn().mockReturnValue(of({ content: [] })),
    createDiaryEntry: vi.fn().mockReturnValue(of({})), createBulkSeriesDiaryEntry: vi.fn().mockReturnValue(of({})) };
  const toast = { error: vi.fn(), success: vi.fn() };
  const injector = Injector.create({ providers: [
    { provide: ActivatedRoute, useValue: { queryParamMap: navigation.queryParamMap } },
    { provide: Router, useValue: navigation },
    { provide: AuthSessionService, useValue: { user: () => ({ id: 'owner' }) } },
    { provide: ContentApiService, useValue: content },
    { provide: ToastNotificationsService, useValue: toast },
    { provide: WatchlistApiService, useValue: api },
  ] });
  const page = runInInjectionContext(injector, () => new WatchlistComponent());
  const remove = () => page['handlePosterAction'](item, { action: { id: 'remove-watchlist' } } as never);
  return { page, api, content, toast, remove };
}

describe('Watchlist write synchronization', () => {
  it('uses the card content reference directly when opening the list picker', () => {
    const { page, content } = harness();
    page['openAddToList']({ ...item, card: { ...item.card, contentId: 'existing-id' } });
    expect(content.createMovieReference).not.toHaveBeenCalled();
    expect(content.getListPickerOptions).toHaveBeenCalledWith('existing-id', 1);
  });

  it('reuses a series diary key for the same retry and renews it when the date changes', () => {
    const { page, content } = harness();
    content.createBulkSeriesDiaryEntry.mockReturnValue(fail(429));
    page['openWatchedDialog']({ ...item, card: { ...item.card, type: 'SERIES', seriesTmdbId: '20' } });
    page['saveSeriesWatchedCard']({ watchedDate: '2026-05-01' });
    page['saveSeriesWatchedCard']({ watchedDate: '2026-05-01' });
    page['saveSeriesWatchedCard']({ watchedDate: '2026-05-02' });
    const keys = content.createBulkSeriesDiaryEntry.mock.calls.map(([, key]) => key);
    expect(keys).toHaveLength(3);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });

  it('opens an unknown date without throwing and preserves the date-only calendar day', () => {
    const { page } = harness();
    expect(page['dateLabel']('invalid')).toBe(page['copy'].dateUnknown);
    expect(page['dateLabel']('2026-05-01')).toMatch(/^1 de /);
  });

  it('confirms removal from the authoritative read and coalesces repeated clicks', () => {
    const { page, api, content, remove } = harness();
    const response = new Subject<void>();
    content.removeFromWatchlist.mockReturnValue(response);
    api.getView.mockReturnValueOnce(of(view([])));
    remove();
    remove();
    expect(content.removeFromWatchlist).toHaveBeenCalledTimes(1);
    response.next();
    expect(api.getView).toHaveBeenCalledTimes(2);
    expect(page['view']()?.content).toEqual([]);
  });

  it.each([0, 503])('verifies a removal with an indeterminate HTTP outcome %i without repeating DELETE', status => {
    const { page, api, content, remove } = harness();
    content.removeFromWatchlist.mockReturnValue(fail(status));
    api.getView.mockReturnValueOnce(of(view([])));
    remove();
    expect(content.removeFromWatchlist).toHaveBeenCalledTimes(1);
    expect(api.getView).toHaveBeenCalledTimes(2);
    expect(page['view']()?.content).toEqual([]);
  });

  it('blocks a repeated click while the confirmed result is still synchronizing', () => {
    const { api, content, remove } = harness();
    api.getView.mockReturnValueOnce(new Subject<WatchlistView>());
    remove();
    remove();
    expect(content.removeFromWatchlist).toHaveBeenCalledTimes(1);
  });
  it('leaves a known rejection intact without an unnecessary read', () => {
    const { page, api, content, remove } = harness();
    content.removeFromWatchlist.mockReturnValue(fail(403));
    remove();
    expect(api.getView).toHaveBeenCalledTimes(1);
    expect(page['view']()?.content).toEqual([item]);
  });

  it('exposes a retry after a confirmed write and failed read', () => {
    const { page, api, content, remove } = harness();
    api.getView.mockReturnValue(fail(503));
    remove();
    expect(page['syncState']()).toBe('confirmed-read-failed');
    expect(api.getView).toHaveBeenCalledTimes(2);
    api.getView.mockReturnValue(of(view([])));
    page['retrySynchronization']();
    expect(page['view']()?.content).toEqual([]);
    expect(page['syncState']()).toBe('current');
    expect(content.removeFromWatchlist).toHaveBeenCalledTimes(1);
  });

  it('keeps a failed recovery bounded even when the user retries', () => {
    const { page, api, content, remove } = harness();
    content.removeFromWatchlist.mockReturnValue(fail(0));
    api.getView.mockReturnValue(fail(503));
    remove();
    expect(page['syncState']()).toBe('uncertain-read-failed');
    page['retrySynchronization']();
    expect(api.getView).toHaveBeenCalledTimes(3);
    expect(content.removeFromWatchlist).toHaveBeenCalledTimes(1);
    expect(page['syncState']()).toBe('uncertain-read-failed');
  });

  it('does not load again when the pending removal responds after destruction', () => {
    const { page, api, content, remove } = harness();
    const response = new Subject<void>();
    content.removeFromWatchlist.mockReturnValue(response);
    remove();
    page.ngOnDestroy();
    response.next();
    expect(api.getView).toHaveBeenCalledTimes(1);
  });

  it('reconciles with the latest filter and ignores the previous page response', () => {
    const { page, api, content, remove } = harness();
    const response = new Subject<void>();
    const stale = new Subject<WatchlistView>();
    content.removeFromWatchlist.mockReturnValue(response);
    api.getView.mockReturnValueOnce(stale).mockReturnValueOnce(of(view([])));
    remove();
    page['selectType']('SERIES');
    response.next();
    stale.next(view());
    expect(api.getView).toHaveBeenLastCalledWith('owner', expect.objectContaining({ type: 'SERIES', page: 1 }));
    expect(page['view']()?.content).toEqual([]);
  });

  it('relocates an emptied last page after synchronization', () => {
    const { page, api, remove } = harness();
    page['page'].set(3);
    api.getView.mockReturnValueOnce(of(view([], 3, 2))).mockReturnValueOnce(of(view([item], 2, 2)));
    remove();
    expect(api.getView).toHaveBeenLastCalledWith('owner', expect.objectContaining({page: 2}));
    expect(page['page']()).toBe(2);
    expect(page['view']()?.page).toBe(2);
  });

  it('keeps a newly selected page when an earlier read is still pending', () => {
    const { page, api } = harness();
    const earlier = new Subject<WatchlistView>();
    page['view'].set(view([item], 1, 4));
    api.getView.mockReturnValueOnce(earlier).mockReturnValueOnce(of(view([], 3, 4)));
    page['goToPage'](2);
    page['goToPage'](3);
    earlier.next(view([item], 2, 4));
    expect(page['page']()).toBe(3);
    expect(page['displayedPage']()).toBe(3);
    expect(page['readPending']()).toBe(false);
  });

  it('does not apply an in-flight read to a destroyed component', () => {
    const { page, api } = harness();
    const response = new Subject<WatchlistView>();
    api.getView.mockReturnValueOnce(response);
    page['selectType']('SERIES');
    page.ngOnDestroy();
    response.next(view([]));
    expect(page['view']()?.content).toEqual([item]);
  });

  it('coalesces removal attempts on distinct cards while a write is pending', () => {
    const { page, content, remove } = harness();
    content.removeFromWatchlist.mockReturnValue(new Subject<void>());
    remove();
    page['handlePosterAction']({ ...item, id: 'second' }, { action: { id: 'remove-watchlist' } } as never);
    expect(content.removeFromWatchlist).toHaveBeenCalledTimes(1);
  });

  it('keeps the result indeterminate if the authoritative read still includes the item', () => {
    const { page, api, content, remove } = harness();
    content.removeFromWatchlist.mockReturnValue(fail(0));
    remove();
    expect(page['view']()?.content).toEqual([item]);
    expect(page['syncState']()).toBe('uncertain-checked');
    expect(api.getView).toHaveBeenCalledTimes(2);
  });

  it('uses the authoritative view after the movie diary removes its Watchlist association', () => {
    const { page, api, content } = harness();
    page['openWatchedDialog'](item);
    api.getView.mockReturnValueOnce(of(view([])));
    page['saveWatchedCard']({ watchedDate: '2026-05-01', score: null, comment: '' });
    expect(content.createDiaryEntry).toHaveBeenCalledTimes(1);
    expect(api.getView).toHaveBeenCalledTimes(2);
    expect(page['view']()?.content).toEqual([]);
  });
});

describe('Watchlist pagination controls', () => {
  it('keeps the first, current, neighbors and last page addressable on large lists', () => {
    const { page } = harness();
    page['view'].set(view([item], 8, 56));
    page['page'].set(8);
    expect(page['pageNumbers']()).toEqual([1, 7, 8, 9, 56]);
  });
});

