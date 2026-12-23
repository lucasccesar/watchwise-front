import '@angular/compiler';
import { UserFollowStateCacheService } from '../../data-access/user-follow-state-cache.service';
import { Injector, runInInjectionContext } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, of, Subject } from 'rxjs';
import { SessionLifecycleService } from '../../../core/session/session-lifecycle.service';
import { AppShellStateService } from '../../../core/ui/app-shell-state.service';
import { ImportProgressMonitorService } from '../../../features/imports/data-access/import-progress-monitor.service';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from '../../../core/session/session.service';
import { ProfileApiService } from '../../../features/profile/data-access/profile-api.service';
import { SettingsApiService } from '../../../features/settings/data-access/settings-api.service';
import { ReportApiService } from '../../../features/social/data-access/report-api.service';
import { ToastNotificationsService } from '../toast-notifications/toast-notifications.service';
import { SocialActionsMenuComponent } from './social-actions-menu.component';

function openMenu() {
  const pending = new Subject<unknown>();
  const getUser = vi.fn(() => pending);
  const setFollow = vi.fn((): Observable<unknown> => pending);
  const blockUser = vi.fn(() => pending);
  const createReport = vi.fn(() => pending);
  const toasts = { success: vi.fn(), error: vi.fn() };
  const injector = Injector.create({ providers: [
    UserFollowStateCacheService,
    { provide: AuthSessionService, useValue: {
      user: () => ({ id: 'viewer' }), beginSignOut: vi.fn(), endSignOut: vi.fn(), clear: vi.fn(),
    } },
    { provide: AppShellStateService, useValue: { clearHomeState: vi.fn() } },
    { provide: ImportProgressMonitorService, useValue: { clear: vi.fn() } },
    { provide: Router, useValue: {} },
    { provide: ProfileApiService, useValue: { getUser, setFollow } },
    { provide: SettingsApiService, useValue: { blockUser } },
    { provide: ReportApiService, useValue: { createReport } },
    { provide: ToastNotificationsService, useValue: toasts },
  ] });
  const create = () => {
    const component = runInInjectionContext(injector, () => new SocialActionsMenuComponent());
    component.author = { id: 'author', username: 'writer' };
    component.itemId = 'comment';
    return component;
  };
  return { component: create(), create, injector, pending, toasts, getUser, setFollow, blockUser, createReport };
}

const click = { stopPropagation: () => undefined } as MouseEvent;
const submit = { preventDefault: () => undefined } as Event;

describe('SocialActionsMenuComponent', () => {
  it.each([['ACCEPTED', 'following'], ['NONE', 'not-following'], ['PENDING', 'pending']] as const)(
    'initializes %s from the author without a profile lookup', (status, expected) => {
      const { component, getUser, injector } = openMenu();
      component.author = { ...component.author, viewerFollowStatus: status };

      component['toggleMenu'](click);

      expect(getUser).not.toHaveBeenCalled();
      expect(component['followState']()).toBe(expected);
      injector.destroy();
    },
  );

  it('shares pending and completed lookups, reflects follow writes, and clears the session cache', () => {
    const { component, create, injector, pending, getUser, setFollow } = openMenu();
    const second = create();
    component['toggleMenu'](click);
    second['toggleMenu'](click);
    expect(getUser).toHaveBeenCalledExactlyOnceWith('author');
    pending.next({ viewerRelation: 'NOT_FOLLOWING' });
    pending.complete();
    expect(second['followState']()).toBe('not-following');

    setFollow.mockReturnValueOnce(of({ status: 'ACCEPTED' }));
    component['followOrUnfollow'](click);
    expect(second['followState']()).toBe('following');
    create()['toggleMenu'](click);
    expect(getUser).toHaveBeenCalledOnce();

    runInInjectionContext(injector, () => new SessionLifecycleService()).clearAll();
    create()['toggleMenu'](click);
    expect(getUser).toHaveBeenCalledTimes(2);
    injector.destroy();
  });

  it('cancels a pending follow lookup at logout', () => {
    const { component, create, injector, pending, getUser } = openMenu();
    component['toggleMenu'](click);
    expect(pending.observed).toBe(true);

    runInInjectionContext(injector, () => new SessionLifecycleService()).clearAll();

    expect(pending.observed).toBe(false);
    pending.next({ viewerRelation: 'FOLLOWING' });
    create()['toggleMenu'](click);
    expect(getUser).toHaveBeenCalledTimes(2);
    injector.destroy();
  });


  it.each([
    ['follow status', ({ component, getUser }) => {
      component['toggleMenu'](click);
      expect(getUser).toHaveBeenCalledExactlyOnceWith('author');
    }],
    ['follow', ({ component, setFollow }) => {
      component['followOrUnfollow'](click);
      expect(setFollow).toHaveBeenCalledExactlyOnceWith('author', true);
    }],
    ['block', ({ component, blockUser }) => {
      component['blockAuthor'](click);
      component['confirmUserAction']();
      expect(blockUser).toHaveBeenCalledExactlyOnceWith('author');
    }],
    ['report', ({ component, createReport }) => {
      component['openReport']('comment', click);
      component['selectReportReason']('SPAM_OR_MISLEADING');
      component['submitReport'](submit);
      expect(createReport).toHaveBeenCalledExactlyOnceWith({
        targetType: 'COMMENT', targetId: 'comment', reason: 'SPAM_OR_MISLEADING',
      });
    }],
  ] satisfies Array<[string, (menu: ReturnType<typeof openMenu>) => void]>)
    ('cancels an in-flight %s request on destruction', (_action, start) => {
      const menu = openMenu();
      const completed = vi.fn();
      const actions = menu.component.actionCompleted.subscribe(completed);
      start(menu);
      expect(menu.pending.observed).toBe(true);

      menu.injector.destroy();

      expect(menu.pending.observed).toBe(false);
      menu.pending.next({ viewerRelation: 'FOLLOWING' });
      expect(completed).not.toHaveBeenCalled();
      expect(menu.toasts.success).not.toHaveBeenCalled();
      actions.unsubscribe();
    });
});
