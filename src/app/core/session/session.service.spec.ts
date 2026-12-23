import '@angular/compiler';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Subject, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthSessionService } from './session.service';

const path = '/api/v1/users/me/session';
const user = {
  id: 'viewer', username: 'viewer', email: 'viewer@example.test', name: 'Viewer',
  description: null, profilePicture: null, banner: null, isProfilePublic: false,
  preferredLanguage: 'pt-BR', preferredRegion: 'BR',
};

function setup() {
  const http = { get: vi.fn(), post: vi.fn() };
  const service = new AuthSessionService(http as unknown as HttpClient);
  return { http, service };
}

describe('AuthSessionService restoration', () => {
  it('shares restoration and reuses identity in memory on subsequent navigation', () => {
    const { http, service } = setup();
    const response = new Subject<typeof user>();
    http.get.mockReturnValue(response);
    const first = vi.fn();
    const second = vi.fn();
    service.ensureUser().subscribe(first);
    service.ensureUser().subscribe(second);
    expect(http.get).toHaveBeenCalledExactlyOnceWith(path);
    response.next(user);
    response.complete();
    expect(first).toHaveBeenCalledWith(user);
    expect(second).toHaveBeenCalledWith(user);
    service.ensureUser().subscribe(value => expect(value).toEqual(user));
    expect(http.get).toHaveBeenCalledTimes(1);
    expect(http.post).not.toHaveBeenCalled();
  });

  it('restores the session from the refresh identity without a second identity request', () => {
    const { http, service } = setup();
    const refresh = new Subject<typeof user>();
    const first = vi.fn();
    const second = vi.fn();
    http.get.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 401 })))
      .mockReturnValueOnce(of(user));
    http.post.mockReturnValueOnce(refresh);

    service.ensureUser().subscribe(first);
    service.ensureUser().subscribe(second);
    refresh.next(user);
    refresh.complete();

    expect(http.get).toHaveBeenCalledExactlyOnceWith(path);
    expect(http.post).toHaveBeenCalledExactlyOnceWith('/api/v1/auth/refresh', null);
    expect(first).toHaveBeenCalledExactlyOnceWith(user);
    expect(second).toHaveBeenCalledExactlyOnceWith(user);
    expect(service.user()).toEqual(user);
  });

  it('reads identity again after a successful refresh with an empty body', () => {
    const { http, service } = setup();
    http.get.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 401 })))
      .mockReturnValueOnce(of(user));
    http.post.mockReturnValue(of(null));
    service.ensureUser().subscribe(value => expect(value).toEqual(user));
    expect(http.get.mock.calls).toEqual([[path], [path]]);
    expect(http.post).toHaveBeenCalledExactlyOnceWith('/api/v1/auth/refresh', null);
  });

  it('returns no identity if refresh fails and avoids refresh for other errors', () => {
    const { http, service } = setup();
    http.get.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 401 })))
      .mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 503 })));
    http.post.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 401 })));
    const values = vi.fn();
    service.ensureUser().subscribe(values);
    service.ensureUser().subscribe(values);
    expect(values.mock.calls).toEqual([[null], [null]]);
    expect(http.get.mock.calls).toEqual([[path], [path]]);
    expect(http.post).toHaveBeenCalledTimes(1);
    expect(service.user()).toBeNull();
  });

  it('clearing discards an in-flight identity before it can restore the session', () => {
    const { http, service } = setup();
    const response = new Subject<typeof user>();
    http.get.mockReturnValue(response);
    const served = vi.fn();
    service.ensureUser().subscribe(served);
    service.clear();

    response.next(user);
    response.complete();

    expect(served).toHaveBeenCalledWith(null);
    expect(service.user()).toBeNull();
  });

  it('stops refresh-driven restoration throughout sign-out and can retry after uncertainty', () => {
    const { http, service } = setup();
    const refresh = new Subject<typeof user>();
    http.get.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 401 })))
      .mockReturnValueOnce(of(user));
    http.post.mockReturnValue(refresh);
    const served = vi.fn();
    service.ensureUser().subscribe(served);

    service.beginSignOut();
    service.ensureUser().subscribe(value => expect(value).toBeNull());
    refresh.next(user);
    refresh.complete();
    expect(served).toHaveBeenCalledWith(null);
    expect(http.get).toHaveBeenCalledTimes(1);
    expect(service.user()).toBeNull();

    service.endSignOut();
    service.ensureUser().subscribe(value => expect(value).toEqual(user));
  });

  it('ignores a late profile response after a confirmed logout', () => {
    const { http, service } = setup();
    service.setUser(user);
    service.beginSignOut();
    service.clear();
    service.endSignOut();
    service.updateUser({ ...user, name: 'Late response' });

    service.ensureUser().subscribe(value => expect(value).toBeNull());
    expect(http.get).not.toHaveBeenCalled();
    expect(service.user()).toBeNull();
    service.setUser(user);
    expect(service.user()).toEqual(user);
  });

  it('reads a different identity after clearing and preserves updates in memory', () => {
    const { http, service } = setup();
    const next = { ...user, id: 'other', username: 'other' };
    http.get.mockReturnValueOnce(of(user)).mockReturnValueOnce(of(next));
    service.ensureUser().subscribe();
    service.updateUser({ ...user, name: 'Updated' });
    expect(service.user()?.name).toBe('Updated');
    service.clear();
    expect(service.user()).toBeNull();
    service.ensureUser().subscribe();
    expect(service.user()).toEqual(next);
    expect(http.get.mock.calls).toEqual([[path], [path]]);
  });

  it('preserves a new login when an earlier identity request completes', () => {
    const { http, service } = setup();
    const oldSession = new Subject<typeof user>();
    http.get.mockReturnValue(oldSession);
    service.ensureUser().subscribe();
    const next = { ...user, id: 'new', username: 'new' };
    service.setUser(next);
    oldSession.next(user);
    expect(service.user()).toEqual(next);
  });

  it('shares a pending refresh across callers and starts a fresh one after completion', () => {
    const { http, service } = setup();
    const response = new Subject<void>();
    http.post.mockReturnValueOnce(response).mockReturnValueOnce(of(undefined));
    const first = vi.fn();
    const second = vi.fn();
    service.refreshSession().subscribe(first);
    service.refreshSession().subscribe(second);
    expect(http.post).toHaveBeenCalledExactlyOnceWith('/api/v1/auth/refresh', null);
    response.next();
    response.complete();
    expect(first).toHaveBeenCalledExactlyOnceWith(true);
    expect(second).toHaveBeenCalledExactlyOnceWith(true);
    service.refreshSession().subscribe(second);
    expect(http.post).toHaveBeenCalledTimes(2);
  });

  it('can restore a newly confirmed session after a prior logout', () => {
    const { http, service } = setup();
    service.beginSignOut();
    service.clear();
    service.endSignOut();
    const restored = vi.fn();
    http.get.mockReturnValue(of(user));

    service.resetSignedOut();
    service.ensureUser().subscribe(restored);

    expect(restored).toHaveBeenCalledExactlyOnceWith(user);
  });
});
