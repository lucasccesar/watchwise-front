import '@angular/compiler';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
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

function createSettings(http?: HttpClient) {
  const settingsApi = {
    getBlockedUsers: () => NEVER,
    updateUser: vi.fn(() => of(undefined)),
    deleteAccount: vi.fn(() => of(undefined)),
  };
  const session = {
    user: signal({ id: 'viewer', username: 'viewer', email: 'viewer@example.test' }),
    ensureUser: () => http ? of(session.user()) : NEVER,
    updateUser: vi.fn(),
    clear: vi.fn(),
    beginSignOut: vi.fn(),
    endSignOut: vi.fn(),
  };
  const authApi = { logout: vi.fn(() => of(undefined)), logoutAll: vi.fn(() => of(undefined)) };
  const lifecycle = { clearAll: vi.fn() };
  const toasts = { warning: vi.fn(), error: vi.fn(), success: vi.fn() };
  const injector = Injector.create({ providers: [
    { provide: ActivatedRoute, useValue: { fragment: of(null) } },
    { provide: Router, useValue: { navigateByUrl: vi.fn() } },
    { provide: AuthApiService, useValue: authApi },
    { provide: AuthSessionService, useValue: session },
    { provide: SessionLifecycleService, useValue: lifecycle },
    { provide: NotificationsApiService, useValue: http ? new NotificationsApiService(http) : { getFollowRequests: () => NEVER } },
    { provide: SettingsApiService, useValue: http ? new SettingsApiService(http) : settingsApi },
    { provide: ToastNotificationsService, useValue: toasts },
  ] });
  const component = runInInjectionContext(injector, () => new SettingsComponent());
  return { component, settingsApi, authApi, lifecycle, toasts, session };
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

const previewUsers = Array.from({ length: 10 }, (_, index) => ({
  id: String(index), username: 'user' + index, name: 'User ' + index, profilePicture: null,
  createdAt: '2026-01-02T10:00:00Z',
}));

function openSettings(total: number) {
  const settings = {
    profile: { id: 'viewer', username: 'viewer', name: 'Viewer', description: null,
      profilePicture: null, banner: null, isProfilePublic: false },
    privacy: { followersCount: 0, followingCount: 0, pendingFollowRequestsCount: total,
      pendingFollowRequests: previewUsers, blockedUsersCount: total, blockedUsers: previewUsers },
    account: { email: 'viewer@example.test' },
    contentPreferences: { preferredLanguage: null, preferredRegion: null },
  };
  const requests = [...previewUsers, ...previewUsers.slice(0, 5).map(user => ({
    ...user, id: 'extra-' + user.id,
  }))].map(user => ({ ...user, createdAt: '2026-01-02' }));
  const blocked = requests.map(user => ({
    user: { ...user, description: null, isProfilePublic: null }, createdAt: user.createdAt,
  }));
  const get = vi.fn((url: string, _opts?: { params: HttpParams }) => {
    if (url === '/api/v1/users/me/settings' || url === '/api/v1/users/me/settings/form') return of(settings);
    return of({
      content: url.endsWith('/blocked') ? blocked : requests,
      page: 1, size: 20, totalElements: total, totalPages: 1, hasNext: false,
    });
  });
  const patch = vi.fn(() => of({
    ...settings.profile, ...settings.account, ...settings.contentPreferences, name: 'Novo nome',
  }));
  return { ...createSettings({ get, patch } as unknown as HttpClient), get, patch };
}

describe('Settings consolidated read', () => {
  it('opens Settings with one HTTP request and preserves dates in both previews', () => {
    const { component, get } = openSettings(10);

    expect(get.mock.calls.map(([url]) => url)).toEqual(['/api/v1/users/me/settings']);
    expect(component['followRequests']()).toHaveLength(10);
    expect(component['followRequests']()[0]).toMatchObject({ createdAt: '2026-01-02T10:00:00Z', description: null, isProfilePublic: null });
    expect(component['blockedUsers']()).toHaveLength(10);
    expect(component['blockedUsers']()[0].createdAt).toBe('2026-01-02T10:00:00Z');
    expect(component['blockedUsersHasNext']()).toBe(false);
    expect(component['followRequestsHasNext']()).toBe(false);
  });

  it('fetches the first full page on demand with no duplicates from the preview', () => {
    const { component, get } = openSettings(15);
    expect(component['followRequestsHasNext']()).toBe(true);
    expect(component['blockedUsersHasNext']()).toBe(true);
    get.mockClear();

    component['loadMoreFollowRequests']();
    component['loadMoreBlockedUsers']();

    expect(get.mock.calls.map(([url, options]) => [url, options?.params.toString()])).toEqual([
      ['/api/v1/users/me/follow-requests', 'page=1&size=20'],
      ['/api/v1/users/me/blocked', 'page=1&size=20'],
    ]);
    expect(component['followRequests']()).toHaveLength(15);
    expect(component['blockedUsers']()).toHaveLength(15);
    expect(component['followRequests']()[0].createdAt).toBe('2026-01-02');
    expect(component['blockedUsers']()[0].createdAt).toBe('2026-01-02');
  });

  it('updates the profile and its baseline after PATCH without a second read', () => {
    const { component, get, patch, session } = openSettings(10);
    get.mockClear();
    component['displayName'].set('  Novo nome  ');

    component['saveProfile']();

    expect(patch).toHaveBeenCalledExactlyOnceWith('/api/v1/users/me', { name: 'Novo nome' }, { context: undefined });
    expect(get).not.toHaveBeenCalled();
    expect(component['displayName']()).toBe('Novo nome');
    expect(component['isProfileDirty']()).toBe(false);
    expect(session.updateUser).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Novo nome' }));
  });
});
