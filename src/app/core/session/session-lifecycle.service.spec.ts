import '@angular/compiler';
import { UserFollowStateCacheService } from '../../shared/data-access/user-follow-state-cache.service';
import { Injector, runInInjectionContext } from '@angular/core';
import { ProfileApiService } from '../../features/profile/data-access/profile-api.service';
import { Router } from '@angular/router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShellStateService } from '../ui/app-shell-state.service';
import { ImportProgressMonitorService } from '../../features/imports/data-access/import-progress-monitor.service';
import { AuthSessionService } from './session.service';
import { SessionLifecycleService } from './session-lifecycle.service';

describe('SessionLifecycleService', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('clears session, shell state, import monitor, and sessionStorage keys on clearAll', () => {
    const store = new Map<string, string>([
      ['watchwise.active-import', '{"userId":"u1","importId":"i1"}'],
      ['watchwise:publication:list:u1', '{"key":"k1","body":{}}'],
      ['unrelated', 'keep'],
    ]);
    vi.stubGlobal('sessionStorage', {
      get length() { return store.size; },
      key: (index: number) => [...store.keys()][index] ?? null,
      getItem: (key: string) => store.get(key) ?? null,
      removeItem: (key: string) => store.delete(key),
    });

    const session = { beginSignOut: vi.fn(), clear: vi.fn(), endSignOut: vi.fn() };
    const shellState = { clearHomeState: vi.fn() };
    const importMonitor = { clear: vi.fn() };
    const router = { navigateByUrl: vi.fn() };

    const injector = Injector.create({
      providers: [
        { provide: AuthSessionService, useValue: session },
        { provide: AppShellStateService, useValue: shellState },
        { provide: ImportProgressMonitorService, useValue: importMonitor },
        { provide: Router, useValue: router },
        { provide: ProfileApiService, useValue: {} },
        UserFollowStateCacheService,
      ],
    });

    const lifecycle = runInInjectionContext(injector, () => new SessionLifecycleService());
    lifecycle.clearAll({ navigateToLogin: true });

    expect(session.beginSignOut).toHaveBeenCalledOnce();
    expect(session.clear).toHaveBeenCalledOnce();
    expect(session.endSignOut).toHaveBeenCalledOnce();
    expect(shellState.clearHomeState).toHaveBeenCalledOnce();
    expect(importMonitor.clear).toHaveBeenCalledOnce();
    expect(store.has('watchwise.active-import')).toBe(false);
    expect(store.has('watchwise:publication:list:u1')).toBe(false);
    expect(store.get('unrelated')).toBe('keep');
    expect(router.navigateByUrl).toHaveBeenCalledWith('/login', { replaceUrl: true });
  });
});
