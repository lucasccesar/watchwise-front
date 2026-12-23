import '@angular/compiler';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Observable, of, Subject } from 'rxjs';
import { createQueryNavigation } from '../../../../shared/testing/query-navigation.stub';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../../core/session/session.service';
import { AppShellStateService } from '../../../../core/ui/app-shell-state.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { HomeApiService } from '../../../home/data-access/home-api.service';
import { NotificationsApiService, type NotificationView, type NotificationViewPage } from '../../data-access/notifications-api.service';
import { NotificationsComponent } from './notifications.component';

class TestNotifications extends NotificationsComponent {
  readonly state = this.status;
  readonly banner = this.heroBackdropPath;
  readonly cards = this.notifications;
  readonly total = this.totalCount;
  readonly unread = this.unreadCount;
  readonly filtered = this.filteredCount;
  readonly more = this.loadMore;
  readonly changeFilter = this.setFilter;
  readonly mark = this.markRead;
  readonly markAll = this.markAllRead;
  readonly markingAll = this.markingAllRead;
  readonly decide = this.decideFollow;
  readonly decision = this.followDecision;
  readonly dateGroups = this.groups;
}

const item: NotificationView = {
  id: 'first', type: 'NEW_FOLLOWER', message: '', content: null, personTmdbId: null,
  isRead: false, createdAt: '2026-11-24T15:00:00', updatedAt: '2026-11-24T15:00:00',
  latestActor: null, targetType: null, targetId: null, interactionCount: null,
  contentCard: null, person: null, targetPreview: null,
};

const firstPage: NotificationViewPage = {
  content: [item], page: 1, size: 20, totalElements: 21, totalPages: 2, hasNext: true,
  totalNotifications: 21, unreadNotifications: 1,
};

function setup(initial = {}) {
  const backdrop = new Subject<{ latestWatchedBackdropPath: string | null }>();
  const list = new Subject<NotificationViewPage>();
  const api = {
    getBannerBackdrop: vi.fn(() => backdrop),
    getView: vi.fn((): Observable<NotificationViewPage> => list),
    markAsRead: vi.fn((): Observable<void> => of(undefined)),
    acceptFollowRequest: vi.fn((): Observable<void> => of(undefined)),
    rejectFollowRequest: vi.fn((): Observable<void> => of(undefined)),
  };
  const toasts = { error: vi.fn(), success: vi.fn() };
  const hasUnreadNotifications = signal(false);
  const home = { getHomeSummary: vi.fn(() => backdrop) };
  const navigation = createQueryNavigation(initial);
  const injector = Injector.create({ providers: [
    { provide: ActivatedRoute, useValue: { queryParamMap: navigation.queryParamMap } },
    { provide: Router, useValue: navigation },
    { provide: AuthSessionService, useValue: { user: () => ({ id: 'viewer' }) } },
    { provide: AppShellStateService, useValue: { hasUnreadNotifications } },
    { provide: NotificationsApiService, useValue: api },
    { provide: HomeApiService, useValue: home },
    { provide: ToastNotificationsService, useValue: toasts },
  ] });
  const component = runInInjectionContext(injector, () => new TestNotifications(api as unknown as NotificationsApiService));
  component.ngOnInit();
  return { component, list, backdrop, api, home, injector, navigation, toasts, hasUnreadNotifications };
}

describe('Notifications banner', () => {
  it('uses the dedicated self endpoint and keeps an explicit null in the response', () => {
    const response = { latestWatchedBackdropPath: null };
    const get = vi.fn(() => of(response));
    const api = new NotificationsApiService({ get } as unknown as HttpClient);
    let result: unknown;
    api.getBannerBackdrop().subscribe(value => { result = value; });
    expect(result).toEqual(response);
    expect(get).toHaveBeenCalledExactlyOnceWith('/api/v1/users/me/summary/latest-watched-backdrop');
  });

  it.each([null, '/custom-backdrop.jpg'])('publishes a late backdrop %s independently of cards', path => {
    const { component, list, backdrop, api, home, injector } = setup();
    try {
      expect(api.getBannerBackdrop).toHaveBeenCalledExactlyOnceWith();
      expect(home.getHomeSummary).not.toHaveBeenCalled();
      expect(api.getView).toHaveBeenCalledExactlyOnceWith({ page: 1, size: 20 });
      expect(component.state()).toBe('loading');
      expect(component.banner()).toBeUndefined();
      list.next(firstPage);
      expect(component.state()).toBe('ready');
      expect(component.cards()).toEqual([item]);
      expect(component.total()).toBe(21);
      expect(component.unread()).toBe(1);
      expect(component.banner()).toBeUndefined();
      backdrop.next({ latestWatchedBackdropPath: path });
      expect(component.banner()).toBe(path);
    } finally { injector.destroy(); }
  });

  it('keeps the skeleton while only the backdrop is ready', () => {
    const { component, list, backdrop, injector } = setup();
    try {
      backdrop.next({ latestWatchedBackdropPath: '/early-backdrop.jpg' });
      expect(component.banner()).toBe('/early-backdrop.jpg');
      expect(component.state()).toBe('loading');
      expect(component.cards()).toEqual([]);
      list.next(firstPage);
      expect(component.state()).toBe('ready');
    } finally { injector.destroy(); }
  });

  it('keeps loading the list if the backdrop fails', () => {
    const { component, list, backdrop, injector } = setup();
    try {
      backdrop.error(new Error('backdrop unavailable'));
      expect(component.banner()).toBeNull();
      expect(component.state()).toBe('loading');
      list.next(firstPage);
      expect(component.state()).toBe('ready');
      expect(component.cards()).toEqual([item]);
    } finally { injector.destroy(); }
  });

  it('cancels the backdrop and list on destruction', () => {
    const { component, list, backdrop, injector } = setup();
    expect(backdrop.observed).toBe(true);
    expect(list.observed).toBe(true);
    injector.destroy();
    expect(backdrop.observed).toBe(false);
    expect(list.observed).toBe(false);
    backdrop.next({ latestWatchedBackdropPath: '/obsolete.jpg' });
    expect(component.banner()).toBeUndefined();
  });

  it('preserves pagination and filtering when returning to the unread view', () => {
    const { component, list, backdrop, api, injector, navigation } = setup();
    try {
      list.next(firstPage);
      list.complete();
      const nextPage = new Subject<NotificationViewPage>();
      api.getView.mockReturnValueOnce(nextPage);
      component.more();
      expect(navigation.navigate).toHaveBeenLastCalledWith([], expect.objectContaining({
        queryParams: { page: 2 }, replaceUrl: false,
      }));
      expect(api.getView).toHaveBeenLastCalledWith({ page: 2, size: 20 });
      nextPage.next({ ...firstPage, page: 2, hasNext: false, content: [item, { ...item, id: 'second' }, { ...item, id: 'second' }] });
      expect(component.cards().map(card => card.id)).toEqual(['first', 'second']);
      component.changeFilter('unread');
      expect(navigation.navigate).toHaveBeenLastCalledWith([], expect.objectContaining({
        queryParams: { filter: 'unread' }, replaceUrl: true,
      }));
      expect(api.getView).toHaveBeenLastCalledWith({ page: 1, size: 20, isRead: false });
      expect(api.getBannerBackdrop).toHaveBeenCalledTimes(1);
      expect(backdrop.observed).toBe(true);
    } finally { injector.destroy(); }
  });

  it('restores previously appended pages and the filter from the URL', () => {
    const { component, list, api, injector } = setup({ page: '2', filter: 'unread' });
    try {
      api.getView.mockReturnValueOnce(of({ ...firstPage, page: 2, hasNext: false,
        content: [{ ...item, id: 'second' }] }));
      list.next(firstPage);
      expect(api.getView).toHaveBeenLastCalledWith({ page: 2, size: 20, isRead: false });
      expect(component.cards().map(card => card.id)).toEqual(['first', 'second']);
    } finally { injector.destroy(); }
  });
});

describe('Notifications list', () => {
  it.each(['all', 'unread'] as const)('updates read state locally after loading two pages (%s)', filter => {
    const { component, list, api, injector, hasUnreadNotifications } = setup({ filter });
    try {
      const second = { ...item, id: 'second' };
      const snapshot = { ...firstPage, totalElements: 2, unreadNotifications: 2 };
      list.next(snapshot);
      list.complete();
      api.getView.mockReturnValueOnce(of({ ...snapshot, page: 2, hasNext: false, content: [second] }));
      component.more();
      api.getView.mockClear();

      component.mark(item);

      expect(api.markAsRead).toHaveBeenCalledExactlyOnceWith(item.id);
      expect(api.getView).not.toHaveBeenCalled();
      expect(component.cards()).toEqual(filter === 'all' ? [{ ...item, isRead: true }, second] : [second]);
      expect(component.filtered()).toBe(filter === 'all' ? 2 : 1);
      expect(component.unread()).toBe(1);
      expect(hasUnreadNotifications()).toBe(true);
    } finally { injector.destroy(); }
  });

  it.each([false, true])('updates the follow decision locally (read write failed: %s)', fail => {
    const { component, list, api, injector, hasUnreadNotifications } = setup();
    try {
      const request: NotificationView = { ...item, type: 'FOLLOW_REQUEST', latestActor: {
        id: 'requester', name: 'Requester', username: 'requester', profilePicture: null, isProfilePublic: true,
      } };
      list.next({ ...firstPage, content: [request] });
      list.complete();
      if (fail) {
        api.markAsRead.mockImplementationOnce(() => new Observable(subscriber => {
          subscriber.error(new HttpErrorResponse({ status: 503 }));
        }));
      }
      api.getView.mockClear();

      component.decide(request, 'accepted');

      expect(api.acceptFollowRequest).toHaveBeenCalledExactlyOnceWith('requester');
      expect(api.markAsRead).toHaveBeenCalledExactlyOnceWith(item.id);
      expect(api.markAsRead).toHaveBeenCalledAfter(api.acceptFollowRequest);
      expect(component.decision(item.id)).toBe('accepted');
      expect(api.getView).not.toHaveBeenCalled();
      expect(component.cards()[0].isRead).toBe(!fail);
      expect(component.unread()).toBe(fail ? 1 : 0);
      expect(hasUnreadNotifications()).toBe(fail);
    } finally { injector.destroy(); }
  });


  it('clamps an out-of-range URL without fetching the pages again', () => {
    const { component, list, api, injector, navigation } = setup({ page: '3' });
    try {
      api.getView.mockReturnValueOnce(of({ ...firstPage, page: 2, hasNext: false, content: [{ ...item, id: 'second' }] }));
      list.next(firstPage);
      expect(navigation.navigate).toHaveBeenCalledExactlyOnceWith([], expect.objectContaining({
        queryParams: { page: 2 }, replaceUrl: true,
      }));
      expect(api.getView.mock.calls).toEqual([[{ page: 1, size: 20 }], [{ page: 2, size: 20 }]]);
      expect(component.cards().map(card => card.id)).toEqual(['first', 'second']);
    } finally { injector.destroy(); }
  });

  it('keeps malformed timestamps in a group with a localized fallback date', () => {
    const { component, list, injector } = setup();
    try {
      const malformed = [{ ...item, id: 'invalid', createdAt: 'invalid' }, { ...item, id: 'missing', createdAt: '' }];
      list.next({ ...firstPage, content: [item, ...malformed] });
      expect(component.dateGroups()).toHaveLength(2);
      expect(component.dateGroups()[1]).toEqual({ key: 'unknown', label: 'Data indisponível', items: malformed });
    } finally { injector.destroy(); }
  });

  it('keeps up to four mark-read requests active and refreshes once after partial failure', () => {
    const { component, list, api, injector, toasts } = setup();
    try {
      const unread = Array.from({ length: 8 }, (_, index) => ({ ...item, id: String(index) }));
      list.next({ ...firstPage, content: unread, unreadNotifications: unread.length });
      api.getView.mockReturnValueOnce(of({ ...firstPage, content: unread, hasNext: false }));
      const pending: Subject<void>[] = [];
      api.markAsRead.mockImplementation(() => {
        const request = new Subject<void>();
        pending.push(request);
        return request;
      });
      component.markAll();
      expect(pending).toHaveLength(4);
      const fail = pending[0];
      fail.error(new Error('temporarily unavailable'));
      expect(pending).toHaveLength(5);
      expect(pending.filter(request => request.observed)).toHaveLength(4);
      expect(component.markingAll()).toBe(true);
      expect(api.getView).toHaveBeenCalledTimes(2);
      for (const request of pending.slice(1)) {
        request.next();
        request.complete();
      }
      for (const request of pending.slice(5)) {
        request.next();
        request.complete();
      }
      expect(pending).toHaveLength(8);
      expect(component.markingAll()).toBe(false);
      expect(toasts.error).toHaveBeenCalledOnce();
      expect(api.getView).toHaveBeenCalledTimes(3);
    } finally { injector.destroy(); }
  });

  it('ignores repeated mark-read actions while one is pending and permits retry after failure', () => {
    const { component, api, injector } = setup();
    try {
      const pending = new Subject<void>();
      api.markAsRead.mockReturnValueOnce(pending);
      component.mark(item);
      component.mark(item);
      expect(api.markAsRead).toHaveBeenCalledExactlyOnceWith(item.id);
      pending.error(new Error('temporarily unavailable'));
      component.mark(item);
      expect(api.markAsRead).toHaveBeenCalledTimes(2);
    } finally { injector.destroy(); }
  });

  it('ignores competing follow decisions and marks the notification only once', () => {
    const { component, api, injector } = setup();
    try {
      const request: NotificationView = { ...item, type: 'FOLLOW_REQUEST', latestActor: {
        id: 'requester', name: 'Requester', username: 'requester', profilePicture: null, isProfilePublic: true,
      } };
      const accept = new Subject<void>();
      const mark = new Subject<void>();
      api.acceptFollowRequest.mockReturnValueOnce(accept);
      api.markAsRead.mockReturnValueOnce(mark);
      component.decide(request, 'accepted');
      component.decide(request, 'declined');
      expect(api.rejectFollowRequest).not.toHaveBeenCalled();
      accept.next();
      accept.complete();
      component.mark(request);
      expect(api.markAsRead).toHaveBeenCalledExactlyOnceWith(item.id);
      mark.next();
      mark.complete();
      expect(component.decision(item.id)).toBe('accepted');
    } finally { injector.destroy(); }
  });
});
