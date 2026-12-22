import '@angular/compiler';
import { HttpClient, HttpErrorResponse, HttpRequest, HttpResponse } from '@angular/common/http';
import { Injector, runInInjectionContext } from '@angular/core';
import { Subject, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { authSessionInterceptor } from './auth-session.interceptor';
import { AuthSessionService } from './session.service';
import { SessionLifecycleService } from './session-lifecycle.service';

const user = { id: 'viewer', username: 'viewer', email: 'viewer@example.test' };
const unauthorized = new HttpErrorResponse({ status: 401 });
const protectedRequest = new HttpRequest('GET', '/api/v1/lists/example');

function setup() {
  const http = { post: vi.fn() };
  const lifecycle = { clearAll: vi.fn() };
  const session = new AuthSessionService(http as unknown as HttpClient);
  session.setUser(user);
  const injector = Injector.create({ providers: [
    { provide: AuthSessionService, useValue: session },
    { provide: SessionLifecycleService, useValue: lifecycle },
  ] });
  return { http, session, lifecycle, injector };
}

describe('authSessionInterceptor', () => {
  it('shares one refresh then retries each of two unauthorized requests', () => {
    const { injector, http, lifecycle } = setup();
    const refresh = new Subject<void>();
    http.post.mockReturnValue(refresh);
    const response = new HttpResponse({ status: 200, body: { id: 'example' } });
    const next = vi.fn()
      .mockReturnValueOnce(throwError(() => unauthorized))
      .mockReturnValueOnce(throwError(() => unauthorized))
      .mockReturnValue(of(response));
    const result = vi.fn();
    runInInjectionContext(injector, () => authSessionInterceptor(protectedRequest, next)).subscribe(result);
    runInInjectionContext(injector, () => authSessionInterceptor(protectedRequest, next)).subscribe(result);

    expect(http.post).toHaveBeenCalledExactlyOnceWith('/api/v1/auth/refresh', null);
    refresh.next();
    refresh.complete();

    expect(next).toHaveBeenCalledTimes(4);
    expect(result.mock.calls).toEqual([[response], [response]]);
    expect(lifecycle.clearAll).not.toHaveBeenCalled();
  });

  it.each([true, false])('expires a session after the 401 flow fails (refresh=%s)', (refreshSucceeds) => {
    const { injector, http, lifecycle } = setup();
    http.post.mockReturnValue(refreshSucceeds ? of(undefined) : throwError(() => unauthorized));
    const next = vi.fn(() => throwError(() => unauthorized));
    const error = vi.fn();
    runInInjectionContext(injector, () => authSessionInterceptor(protectedRequest, next)).subscribe({ error });
    expect(next).toHaveBeenCalledTimes(refreshSucceeds ? 2 : 1);
    expect(lifecycle.clearAll).toHaveBeenCalledExactlyOnceWith({ navigateToLogin: true });
    expect(error).toHaveBeenCalledExactlyOnceWith(unauthorized);
  });

  it.each([
    '/api/v1/auth/login?source=menu', '/api/v1/auth/refresh',
    '/api/v1/auth/logout', '/api/v1/users/me/session', 'https://external.test/api/v1/example',
  ])('does not renew on 401 from %s', (url) => {
    const { injector, http, lifecycle } = setup();
    const next = vi.fn(() => throwError(() => unauthorized));
    const error = vi.fn();
    runInInjectionContext(injector, () => authSessionInterceptor(new HttpRequest('GET', url), next))
      .subscribe({ error });
    expect(http.post).not.toHaveBeenCalled();
    expect(lifecycle.clearAll).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledExactlyOnceWith(unauthorized);
  });

  it('does not expire a newly signed-in user for a late 401 from the prior session', () => {
    const { injector, http, lifecycle, session } = setup();
    const previous = new Subject<HttpResponse<unknown>>();
    const error = vi.fn();
    runInInjectionContext(injector, () => authSessionInterceptor(protectedRequest, () => previous))
      .subscribe({ error });
    session.setUser({ ...user, id: 'another-user' });
    previous.error(unauthorized);
    expect(error).toHaveBeenCalledExactlyOnceWith(unauthorized);
    expect(http.post).not.toHaveBeenCalled();
    expect(lifecycle.clearAll).not.toHaveBeenCalled();
  });
});
