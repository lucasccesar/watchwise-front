import '@angular/compiler';
import { HttpErrorResponse } from '@angular/common/http';
import { of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { OrderSessionController } from './order-session.controller';

interface Row { id: string; movable?: boolean }

function page(items: Row[], revision = 'rev-1', nextCursor: string | null = null) {
  return { items, revision, nextCursor };
}

function stubVisibleSentinel(): void {
  const observe = vi.fn();
  const unobserve = vi.fn();
  const disconnect = vi.fn();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) {
      observe.mockImplementation(() => callback([{ isIntersecting: true } as IntersectionObserverEntry], this as never));
    }
    observe = observe;
    unobserve = unobserve;
    disconnect = disconnect;
  });
}

describe('OrderSessionController', () => {
  it('stops after two consecutive conflict resets and notifies the user once', () => {
    const revisionConflict = new HttpErrorResponse({ status: 409 });
    const fetchPage = vi.fn()
      .mockReturnValueOnce(throwError(() => revisionConflict))
      .mockReturnValueOnce(throwError(() => revisionConflict))
      .mockReturnValueOnce(throwError(() => revisionConflict))
      .mockReturnValue(of(page([{ id: 'current' }])));
    const onConflict = vi.fn();
    const controller = new OrderSessionController({ fetchPage, saveMoves: vi.fn(), onConflict });

    controller.start();

    expect(fetchPage).toHaveBeenCalledTimes(3);
    expect(controller.error()).toBe(true);
    expect(controller.loading()).toBe(false);
    expect(onConflict).toHaveBeenCalledTimes(1);

    controller.loadMore();
    expect(controller.error()).toBe(false);
    expect(controller.draft()).toEqual([{ id: 'current' }]);
  });

  it('keeps the overflow rows when a partially saved draft is refreshed', () => {
    const fetchPage = vi.fn()
      .mockReturnValueOnce(of(page([{ id: 'a' }], 'rev-2', 'next')))
      .mockReturnValueOnce(of(page([{ id: 'b' }, { id: 'c' }], 'rev-2', 'more')))
      .mockReturnValueOnce(of(page([{ id: 'd' }], 'rev-2')));
    const controller = new OrderSessionController({ fetchPage, saveMoves: vi.fn(), onConflict: vi.fn() });

    controller.refreshLoadedPrefix(['b', 'a'], ['a', 'b'], 'rev-2');

    expect(controller.draft().map(({ id }) => id)).toEqual(['b', 'a', 'c']);
    expect(controller.initialIds()).toEqual(['a', 'b', 'c']);
    controller.loadMore();
    expect(fetchPage).toHaveBeenLastCalledWith('more');
    expect(controller.draft().map(({ id }) => id)).toEqual(['b', 'a', 'c', 'd']);
    expect(controller.initialIds()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('permits implicit movable rows while preventing movement across protected rows', () => {
    const items = [{ id: 'a' }, { id: 'hidden', movable: false }, { id: 'b' }, { id: 'c', movable: true }];
    const saveMoves = vi.fn(() => of({ revision: 'rev-2' }));
    const controller = new OrderSessionController({
      fetchPage: () => of(page(items)), saveMoves, onConflict: vi.fn(),
    });
    controller.start();

    controller.move(1, 0);
    controller.drop(0, 2);
    controller.selectOrDropAfter('a');
    controller.selectOrDropAfter('c');
    expect(controller.draft()).toEqual(items);

    controller.move(2, 3);
    controller.save();
    expect(saveMoves).toHaveBeenCalledWith({
      revision: 'rev-1', moves: [{ movedId: 'c', anchorId: 'b', side: 'BEFORE' }],
    });
  });

  it('rechecks a still-visible sentinel when an asynchronous page finishes', async () => {
    const firstPage = new Subject<ReturnType<typeof page>>();
    const fetchPage = vi.fn()
      .mockReturnValueOnce(firstPage)
      .mockReturnValueOnce(of(page([{ id: 'b' }])));
    const controller = new OrderSessionController({ fetchPage, saveMoves: vi.fn(), onConflict: vi.fn() });
    stubVisibleSentinel();
    try {
      controller.start();
      controller.observe({} as HTMLElement);
      expect(fetchPage).toHaveBeenCalledTimes(1);
      firstPage.next(page([{ id: 'a' }], 'rev-1', 'next'));
      await Promise.resolve();

      expect(fetchPage).toHaveBeenNthCalledWith(2, 'next');
      expect(controller.draft().map(({ id }) => id)).toEqual(['a', 'b']);
    } finally {
      controller.clear();
      vi.unstubAllGlobals();
    }
  });

  it('stops automatic pagination after recovering from an expired cursor', async () => {
    const fetchPage = vi.fn()
      .mockReturnValueOnce(of(page([{ id: 'a' }], 'rev-1', 'expired')))
      .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 409 })))
      .mockReturnValueOnce(of(page([{ id: 'updated' }], 'rev-2', 'new-cursor')))
      .mockReturnValue(of(page([{ id: 'b' }], 'rev-2')));
    const controller = new OrderSessionController({ fetchPage, saveMoves: vi.fn(), onConflict: vi.fn() });
    stubVisibleSentinel();
    try {
      controller.start();
      controller.observe({} as HTMLElement);
      await Promise.resolve();
      await Promise.resolve();

      expect(fetchPage.mock.calls).toEqual([[null], ['expired'], [null]]);
      expect(controller.draft()).toEqual([{ id: 'updated' }]);
      controller.loadMore();
      expect(fetchPage).toHaveBeenLastCalledWith('new-cursor');
    } finally {
      controller.clear();
      vi.unstubAllGlobals();
    }
  });

  it('stops automatic pagination when the response repeats the requested cursor', async () => {
    const fetchPage = vi.fn()
      .mockReturnValueOnce(of(page([{ id: 'a' }], 'rev-1', 'repeat')))
      .mockReturnValueOnce(of(page([{ id: 'a' }], 'rev-1', 'repeat')))
      .mockReturnValue(of(page([{ id: 'b' }], 'rev-1')));
    const controller = new OrderSessionController({ fetchPage, saveMoves: vi.fn(), onConflict: vi.fn() });
    stubVisibleSentinel();
    try {
      controller.start();
      controller.observe({} as HTMLElement);
      await Promise.resolve();
      await Promise.resolve();

      expect(fetchPage.mock.calls).toEqual([[null], ['repeat']]);
      expect(controller.draft()).toEqual([{ id: 'a' }]);
      expect(controller.error()).toBe(true);
      controller.loadMore();
      expect(controller.draft()).toEqual([{ id: 'a' }, { id: 'b' }]);
    } finally {
      controller.clear();
      vi.unstubAllGlobals();
    }
  });

});
