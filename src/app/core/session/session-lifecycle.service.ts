import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { AppShellStateService } from '../ui/app-shell-state.service';
import { ImportProgressMonitorService } from '../../features/imports/data-access/import-progress-monitor.service';
import { UserFollowStateCacheService } from '../../shared/data-access/user-follow-state-cache.service';
import { AuthSessionService } from './session.service';

const SESSION_STORAGE_PREFIXES = ['watchwise:publication:'];
const SESSION_STORAGE_KEYS = ['watchwise.active-import'];

@Injectable({ providedIn: 'root' })
export class SessionLifecycleService {
  private readonly session = inject(AuthSessionService);
  private readonly shellState = inject(AppShellStateService);
  private readonly importMonitor = inject(ImportProgressMonitorService);
  private readonly router = inject(Router);
  private readonly followStateCache = inject(UserFollowStateCacheService);

  clearAll(options: { navigateToLogin?: boolean } = {}): void {
    this.session.beginSignOut();
    this.session.clear();
    this.session.endSignOut();
    this.shellState.clearHomeState();
    this.importMonitor.clear();
    this.followStateCache.clear();
    this.clearSessionStorage();
    if (options.navigateToLogin) {
      void this.router.navigateByUrl('/login', { replaceUrl: true });
    }
  }

  private clearSessionStorage(): void {
    try {
      if (typeof sessionStorage === 'undefined') return;
      for (const key of SESSION_STORAGE_KEYS) {
        sessionStorage.removeItem(key);
      }
      const keysToRemove: string[] = [];
      for (let index = 0; index < sessionStorage.length; index += 1) {
        const key = sessionStorage.key(index);
        if (key && SESSION_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
          keysToRemove.push(key);
        }
      }
      for (const key of keysToRemove) {
        sessionStorage.removeItem(key);
      }
    } catch {
      // Ignore storage access errors in restricted browsing contexts.
    }
  }
}
