import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import { ActivatedRouteSnapshot, DefaultUrlSerializer, Router, RouterStateSnapshot } from '@angular/router';
import { firstValueFrom, isObservable, of, Subject, type Observable } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { authenticatedGuard } from './authenticated.guard';
import { AuthSessionService, type SessionUser } from './session.service';

const viewer = { id: 'viewer', username: 'lucas', email: 'lucas@example.test' };

function activate(session: Observable<SessionUser | null>) {
  const ensureUser = vi.fn(() => session);
  const parseUrl = vi.fn((url: string) => new DefaultUrlSerializer().parse(url));
  const injector = Injector.create({ providers: [
    { provide: AuthSessionService, useValue: { ensureUser } },
    { provide: Router, useValue: { parseUrl } },
  ] });
  const result = runInInjectionContext(injector, () =>
    authenticatedGuard(new ActivatedRouteSnapshot(), {} as RouterStateSnapshot),
  );
  if (!isObservable(result)) throw new Error('The session guard must await the session lookup');
  return { result: firstValueFrom(result), ensureUser, parseUrl };
}

describe('authenticatedGuard', () => {
  it('allows navigation after the session resolves an authenticated user', async () => {
    const session = new Subject<SessionUser | null>();
    const { result, ensureUser, parseUrl } = activate(session);
    expect(ensureUser).toHaveBeenCalledTimes(1);
    expect(session.observed).toBe(true);
    session.next(viewer);
    expect(await result).toBe(true);
    expect(parseUrl).not.toHaveBeenCalled();
    expect(session.observed).toBe(false);
  });

  it('returns a login UrlTree when the session is absent', async () => {
    const { result, parseUrl } = activate(of(null));
    expect((await result).toString()).toBe('/login');
    expect(parseUrl).toHaveBeenCalledExactlyOnceWith('/login');
  });
});
