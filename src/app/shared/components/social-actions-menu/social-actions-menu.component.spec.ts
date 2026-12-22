import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { Subject } from 'rxjs';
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
  const setFollow = vi.fn(() => pending);
  const blockUser = vi.fn(() => pending);
  const createReport = vi.fn(() => pending);
  const toasts = { success: vi.fn(), error: vi.fn() };
  const injector = Injector.create({ providers: [
    { provide: AuthSessionService, useValue: { user: () => ({ id: 'viewer' }) } },
    { provide: ProfileApiService, useValue: { getUser, setFollow } },
    { provide: SettingsApiService, useValue: { blockUser } },
    { provide: ReportApiService, useValue: { createReport } },
    { provide: ToastNotificationsService, useValue: toasts },
  ] });
  const component = runInInjectionContext(injector, () => new SocialActionsMenuComponent());
  component.author = { id: 'author', username: 'writer' };
  component.itemId = 'comment';
  return { component, injector, pending, toasts, getUser, setFollow, blockUser, createReport };
}

const click = { stopPropagation: () => undefined } as MouseEvent;
const submit = { preventDefault: () => undefined } as Event;

describe('SocialActionsMenuComponent', () => {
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
