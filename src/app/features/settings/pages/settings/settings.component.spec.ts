import '@angular/compiler';
import { HttpErrorResponse } from '@angular/common/http';
import { Injector, runInInjectionContext, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { NEVER, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { SessionLifecycleService } from '../../../../core/session/session-lifecycle.service';
import { AuthSessionService } from '../../../../core/session/session.service';
import { ToastNotificationsService } from '../../../../shared/components/toast-notifications/toast-notifications.service';
import { AuthApiService } from '../../../auth/data-access/auth-api.service';
import { NotificationsApiService } from '../../../notifications/data-access/notifications-api.service';
import { SettingsApiService } from '../../data-access/settings-api.service';
import { SettingsComponent } from './settings.component';

function createSettings() {
  const settingsApi = {
    getBlockedUsers: () => NEVER,
    updateUser: vi.fn(() => of(undefined)),
    deleteAccount: vi.fn(() => of(undefined)),
  };
  const session = {
    user: signal({ id: 'viewer', username: 'viewer', email: 'viewer@example.test' }),
    ensureUser: () => NEVER,
    clear: vi.fn(),
    beginSignOut: vi.fn(),
    endSignOut: vi.fn(),
  };
  const authApi = { logout: vi.fn(() => of(undefined)), logoutAll: vi.fn(() => of(undefined)) };
  const lifecycle = { clearAll: vi.fn() };
  const toasts = { warning: vi.fn(), error: vi.fn() };
  const injector = Injector.create({ providers: [
    { provide: ActivatedRoute, useValue: { fragment: of(null) } },
    { provide: Router, useValue: { navigateByUrl: vi.fn() } },
    { provide: AuthApiService, useValue: authApi },
    { provide: AuthSessionService, useValue: session },
    { provide: SessionLifecycleService, useValue: lifecycle },
    { provide: NotificationsApiService, useValue: { getFollowRequests: () => NEVER } },
    { provide: SettingsApiService, useValue: settingsApi },
    { provide: ToastNotificationsService, useValue: toasts },
  ] });
  const component = runInInjectionContext(injector, () => new SettingsComponent());
  return { component, settingsApi, authApi, lifecycle, toasts };
}

function submitPassword(component: SettingsComponent, password: string) {
  component['passwordCurrentPassword'].set('Current1');
  component['newPassword'].set(password);
  component['confirmPassword'].set(password);
  component['updatePassword']();
}

describe('Settings account changes and image preview', () => {
  it('rejects a password exceeding 72 UTF-8 bytes before updating settings', () => {
    const { component, settingsApi, toasts } = createSettings();
    submitPassword(component, 'Aa1' + 'é'.repeat(35));
    expect(settingsApi.updateUser).not.toHaveBeenCalled();
    expect(toasts.warning).toHaveBeenCalledWith('A nova senha deve ter no máximo 72 bytes.');
  });

  it('clears the session after updating a password at the UTF-8 byte limit', () => {
    const { component, settingsApi, lifecycle } = createSettings();
    const password = 'Aa12' + 'é'.repeat(34);
    submitPassword(component, password);
    expect(settingsApi.updateUser).toHaveBeenCalledExactlyOnceWith({ password, currentPassword: 'Current1' });
    expect(lifecycle.clearAll).toHaveBeenCalledExactlyOnceWith({ navigateToLogin: true });
  });

  it('rejects images larger than 5 MiB before reading the file', () => {
    const { component, toasts } = createSettings();
    const file = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'image.png', { type: 'image/png' });
    component['onPhotoSelected']({ target: { files: [file] } } as unknown as Event, 'profile');
    expect(toasts.warning).toHaveBeenCalledWith('A imagem deve ter no máximo 5 MB.');
  });

  it.each([204, 401])('clears session state after logout status %s', (status) => {
    const { component, authApi, lifecycle } = createSettings();
    if (status === 401) {
      authApi.logout.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status })));
    }
    component['logoutHere']();
    expect(lifecycle.clearAll).toHaveBeenCalledExactlyOnceWith({ navigateToLogin: true });
  });

  it.each([204, 401, 403])('handles confirmation to close all sessions with status %s', (status) => {
    const { component, authApi, lifecycle, toasts } = createSettings();
    if (status !== 204) {
      authApi.logoutAll.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status })));
    }
    component['openDialog']('all-sessions');
    expect(authApi.logoutAll).not.toHaveBeenCalled();

    component['logoutAllSessions']();

    expect(authApi.logoutAll).toHaveBeenCalledOnce();
    if (status === 403) {
      expect(component['dialog']()).toBe('all-sessions');
      expect(lifecycle.clearAll).not.toHaveBeenCalled();
      expect(toasts.error).toHaveBeenCalledOnce();
    } else {
      expect(component['dialog']()).toBeNull();
      expect(lifecycle.clearAll).toHaveBeenCalledExactlyOnceWith({ navigateToLogin: true });
    }
  });

  it('closes the dialog and clears session state after account deletion', () => {
    const { component, settingsApi, lifecycle } = createSettings();
    component['openDialog']('delete');
    component['deleteAccountPassword'].set('Current1');
    component['deleteAccount']();
    expect(settingsApi.deleteAccount).toHaveBeenCalledExactlyOnceWith('Current1');
    expect(component['dialog']()).toBeNull();
    expect(lifecycle.clearAll).toHaveBeenCalledExactlyOnceWith({ navigateToLogin: true });
  });
});
