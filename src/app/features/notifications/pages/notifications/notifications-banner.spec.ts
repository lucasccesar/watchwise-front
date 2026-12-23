import '@angular/compiler';
import { HttpClient } from '@angular/common/http';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Observable, of, Subject } from 'rxjs';
import { createQueryNavigation } from '../../../../shared/testing/query-navigation.stub';
import { describe, expect, it, vi } from 'vitest';
import { AppShellStateService } from '../../../../core/ui/app-shell-state.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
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

function setup(initial = {}, httpApi?: NotificationsApiService) {
  const list = new Subject<NotificationViewPage>();
  const api = {
    getView: vi.fn((): Observable<NotificationViewPage> => list),
    markAsRead: vi.fn((): Observable<void> => of(undefined)),
    acceptFollowRequest: vi.fn((): Observable<void> => of(undefined)),
    rejectFollowRequest: vi.fn((): Observable<void> => of(undefined)),
  };
  const toasts = { error: vi.fn(), success: vi.fn() };
  const hasUnreadNotifications = signal(false);
  const navigation = createQueryNavigation(initial);
  const injector = Injector.create({ providers: [
    { provide: ActivatedRoute, useValue: { queryParamMap: navigation.queryParamMap } },
    { provide: Router, useValue: navigation },
    { provide: AppShellStateService, useValue: { hasUnreadNotifications } },
    { provide: ToastNotificationsService, useValue: toasts },
  ] });
  const component = runInInjectionContext(injector, () => new TestNotifications(httpApi ?? api as unknown as NotificationsApiService));
  component.ngOnInit();
  return { component, list, api, injector, navigation, toasts, hasUnreadNotifications };
}

describe('Notifications banner', () => {
  it.each([null, '/custom-backdrop.jpg', undefined])('reads the banner from the first notification page (%s)', path => {
    const get = vi.fn((_url: string, _options: { params: { toString(): string } }) =>
      of({ ...firstPage, backdropPath: path }));
    const api = new NotificationsApiService({ get } as unknown as HttpClient);
    const { component, injector } = setup({}, api);
    try {
      expect(get).toHaveBeenCalledOnce();
      const [url, options] = get.mock.calls[0];
      expect(url).toBe('/api/v1/notifications/view');
      expect(options.params.toString()).toBe('page=1&size=20');
      expect(component.state()).toBe('ready');
      expect(component.cards()).toEqual([item]);
      expect(component.banner()).toBe(path ?? null);
    } finally { injector.destroy(); }
  });

  it('cancels the list on destruction', () => {
    const { component, list, injector } = setup();
    expect(list.observed).toBe(true);
    injector.destroy();
    expect(list.observed).toBe(false);
    list.next(firstPage);
    expect(component.banner()).toBeUndefined();
  });

  it('preserves pagination and filtering when returning to the unread view', () => {
    const { component, list, api, injector, navigation } = setup();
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

  it.each(['accepted', 'declined'] as const)('marks the follow notification locally after it is %s', decision => {
    const { component, list, api, injector, hasUnreadNotifications } = setup();
    try {
      const request: NotificationView = { ...item, type: 'FOLLOW_REQUEST', latestActor: {
        id: 'requester', name: 'Requester', username: 'requester', profilePicture: null, isProfilePublic: true,
      } };
      list.next({ ...firstPage, content: [request] });
      api.getView.mockClear();

      component.decide(request, decision);

      const calls = decision === 'accepted' ? api.acceptFollowRequest : api.rejectFollowRequest;
      expect(calls).toHaveBeenCalledExactlyOnceWith('requester');
      expect(api.markAsRead).not.toHaveBeenCalled();
      expect(component.decision(item.id)).toBe(decision);
      expect(api.getView).not.toHaveBeenCalled();
      expect(component.cards()[0].isRead).toBe(true);
      expect(component.unread()).toBe(0);
      expect(hasUnreadNotifications()).toBe(false);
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

  it.each(['all', 'unread', 'read'] as const)('marks all notifications in one PATCH from the %s filter', filter => {
    const readItem = { ...item, id: 'read', isRead: true };
    const content = filter === 'read' ? [readItem] : filter === 'unread' ? [item] : [item, readItem];
    const get = vi.fn(() => of({ ...firstPage, content, hasNext: false, totalElements: content.length, totalNotifications: 2 }));
    const pending = new Subject<{ updatedCount: number; unreadNotifications: 0 }>();
    const patch = vi.fn(() => pending);
    const api = new NotificationsApiService({ get, patch } as unknown as HttpClient);
    const { component: view, injector, hasUnreadNotifications } = setup({ filter }, api);
    try {
      get.mockClear();

      view.markAll();
      view.markAll();

      expect(get).not.toHaveBeenCalled();
      expect(patch).toHaveBeenCalledExactlyOnceWith('/api/v1/notifications/read-all', null);
      expect(view.markingAll()).toBe(true);
      pending.next({ updatedCount: 1, unreadNotifications: 0 });
      pending.complete();
      expect(view.markingAll()).toBe(false);
      expect(view.cards()).toEqual(filter === 'unread' ? [] : content.map(card => ({ ...card, isRead: true })));
      expect(view.filtered()).toBe(filter === 'unread' ? 0 : 2);
      expect(view.unread()).toBe(0);
      expect(hasUnreadNotifications()).toBe(false);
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

  it('ignores competing follow decisions while the request is pending', () => {
    const { component, api, injector } = setup();
    try {
      const request: NotificationView = { ...item, type: 'FOLLOW_REQUEST', latestActor: {
        id: 'requester', name: 'Requester', username: 'requester', profilePicture: null, isProfilePublic: true,
      } };
      const accept = new Subject<void>();
      api.acceptFollowRequest.mockReturnValueOnce(accept);
      component.decide(request, 'accepted');
      component.decide(request, 'declined');
      expect(api.rejectFollowRequest).not.toHaveBeenCalled();
      accept.next();
      accept.complete();
      expect(api.markAsRead).not.toHaveBeenCalled();
      expect(component.decision(item.id)).toBe('accepted');
    } finally { injector.destroy(); }
  });
});
