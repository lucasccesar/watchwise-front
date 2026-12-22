import '@angular/compiler';
import { HttpErrorResponse } from '@angular/common/http';
import { Injector, runInInjectionContext, signal, ɵChangeDetectionScheduler, ɵEffectScheduler } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthSessionService, SessionUser } from '../../../core/session/session.service';
import { ImportJob, ImportsApiService } from './imports-api.service';
import { ImportProgressMonitorService, isImportSettingsRoute } from './import-progress-monitor.service';

const user: SessionUser = {
  id: 'viewer-1', username: 'viewer', email: 'viewer@example.test', name: 'Viewer',
};

function job(state: ImportJob['state'] = 'IMPORTING'): ImportJob {
  return {
    id: 'import-1', inputKind: 'PLATFORM_ARCHIVE', sourceFormat: 'TRAKT_ZIP', platform: 'TRAKT',
    state, version: 1, previewVersion: 1, previewDigest: null, createdAt: '', updatedAt: '', expiresAt: null,
    inventory: null, progress: { totalItems: 100, processedItems: 20, stagedItems: 35, appliedItems: 0, skippedItems: 0 },
  };
}

function setup(options?: { currentUser?: SessionUser | null; getImport?: ReturnType<typeof vi.fn>; route?: string }) {
  const events = new Subject<unknown>();
  const router = { url: options?.route ?? '/settings', events };
  const currentUser = signal<SessionUser | null>(options?.currentUser === undefined ? user : options.currentUser);
  const session = {
    user: currentUser,
    ensureUser: vi.fn(() => of(currentUser())),
  };
  const api = {
    getImport: options?.getImport ?? vi.fn(() => of(job())),
  };
  const effectScheduler = { add: vi.fn(), schedule: vi.fn(), remove: vi.fn() };
  const injector = Injector.create({ providers: [
    { provide: ɵChangeDetectionScheduler, useValue: { notify: vi.fn() } },
    { provide: ɵEffectScheduler, useValue: effectScheduler },
    { provide: Router, useValue: router },
    { provide: AuthSessionService, useValue: session },
    { provide: ImportsApiService, useValue: api },
  ] });
  const service = runInInjectionContext(injector, () => new ImportProgressMonitorService());
  return { service, api, currentUser, events, injector, session };
}

afterEach(() => {
  storage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const storage = (() => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
    clear: () => values.clear(),
  };
})();
Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: storage });

describe('ImportProgressMonitorService', () => {
  it('recognizes the Settings import deep link without matching other pages', () => {
    expect(isImportSettingsRoute('/settings#settings-imports')).toBe(true);
    expect(isImportSettingsRoute('/settings?section=imports')).toBe(true);
    expect(isImportSettingsRoute('/lists?return=/settings')).toBe(false);
  });

  it('persists only the owner-scoped id and removes it after a terminal result', () => {
    const { service } = setup();

    service.track(job());

    expect(JSON.parse(sessionStorage.getItem('watchwise.active-import') ?? '{}')).toEqual({
      userId: user.id,
      importId: 'import-1',
    });

    service.track(job('COMPLETED'));

    expect(service.job()?.state).toBe('COMPLETED');
    expect(sessionStorage.getItem('watchwise.active-import')).toBeNull();
  });

  it('restores a persisted import for the current user after application start', async () => {
    sessionStorage.setItem('watchwise.active-import', JSON.stringify({ userId: user.id, importId: 'import-1' }));
    const getImport = vi.fn(() => of(job()));
    const { service } = setup({ getImport });

    service.start();
    await vi.waitFor(() => expect(getImport).toHaveBeenCalledWith('import-1'));

    expect(service.job()?.id).toBe('import-1');
  });

  it('remembers that an account was provided when restoring the selection prompt', () => {
    const awaiting = job('AWAITING_SELECTION');
    setup().service.track(awaiting, true);

    const { service, api } = setup({ getImport: vi.fn(() => of(awaiting)) });
    service.start();

    expect(api.getImport).toHaveBeenCalledWith(awaiting.id);
    expect(service.hasSourceAccount(awaiting.id)).toBe(true);
    expect(service.hasSourceAccount('another-import')).toBe(false);
    expect(JSON.parse(sessionStorage.getItem('watchwise.active-import') ?? '{}')).toEqual({
      userId: user.id, importId: awaiting.id, accountProvided: true,
    });
  });

  it('does not request a persisted import for a different signed-in user', async () => {
    sessionStorage.setItem('watchwise.active-import', JSON.stringify({ userId: 'another-user', importId: 'import-1' }));
    const getImport = vi.fn(() => of(job()));
    const { service } = setup({ getImport });

    service.start();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(getImport).not.toHaveBeenCalled();
    expect(service.job()).toBeNull();
  });

  it('leaves session restoration to the authenticated router', () => {
    const { service, session, api } = setup({ currentUser: null, route: '/login' });
    service.start();
    expect(session.ensureUser).not.toHaveBeenCalled();
    expect(api.getImport).not.toHaveBeenCalled();
  });

  it.each([401, 403, 404])('stops polling after an unavailable import response (%s)', (status) => {
    vi.useFakeTimers();
    const getImport = vi.fn(() => throwError(() => new HttpErrorResponse({ status })));
    const { service } = setup({ getImport, route: '/home' });
    service.track(job());
    vi.advanceTimersByTime(30_000);

    expect(getImport).toHaveBeenCalledExactlyOnceWith('import-1');
    expect(service.job()).toBeNull();
    if (status === 404) expect(sessionStorage.getItem('watchwise.active-import')).toBeNull();
  });

  it('does not resume polling on navigation after five consecutive failures', () => {
    vi.useFakeTimers();
    const getImport = vi.fn(() => throwError(() => new HttpErrorResponse({ status: 503 })));
    const { service, events } = setup({ getImport, route: '/home' });
    service.track(job());
    vi.advanceTimersByTime(15_000);
    events.next(new NavigationEnd(1, '/home', '/home'));
    vi.advanceTimersByTime(15_000);

    expect(getImport).toHaveBeenCalledTimes(5);
    expect(service.job()?.state).toBe('IMPORTING');
  });

  it('removes the visibility listener when the service is destroyed', () => {
    const document = { addEventListener: vi.fn(), removeEventListener: vi.fn() };
    vi.stubGlobal('document', document);
    const { injector } = setup();
    expect(document.addEventListener).toHaveBeenCalledOnce();
    injector.destroy();
    expect(document.removeEventListener).toHaveBeenCalledWith(...document.addEventListener.mock.calls[0]);
  });
});
