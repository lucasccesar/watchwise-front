import { HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { EMPTY, Subject, Subscription, catchError, exhaustMap, filter, timer } from 'rxjs';
import { AuthSessionService, SessionUser } from '../../../core/session/session.service';
import { ImportJob, ImportJobState, ImportsApiService } from './imports-api.service';

interface PersistedImport {
  userId: string;
  importId: string;
  accountProvided?: true;
}

const STORAGE_KEY = 'watchwise.active-import';
export const MAX_IMPORT_POLL_FAILURES = 5;
const TERMINAL_STATES: readonly ImportJobState[] = [
  'COMPLETED',
  'COMPLETED_WITH_WARNINGS',
  'FAILED',
  'CANCELLED',
  'EXPIRED',
];

export function isImportSettingsRoute(url: string): boolean {
  const path = url.split(/[?#]/, 1)[0];
  return path === '/settings' || path.startsWith('/settings/');
}

/**
 * Keeps the current import alive independently of the Settings route.
 * Only the owner, server-side job id and existence of an account id are persisted; all job data is read
 * back from the owner-scoped API after a reload.
 */
@Injectable({ providedIn: 'root' })
export class ImportProgressMonitorService {
  private readonly destroyRef = inject(DestroyRef);
  private readonly importsApi = inject(ImportsApiService);
  private readonly router = inject(Router);
  private readonly session = inject(AuthSessionService);
  private readonly jobState = signal<ImportJob | null>(null);
  private readonly jobUpdates = new Subject<ImportJob | null>();
  private readonly pollingVisibilityHandler = (): void => {
    if (this.documentVisibility() === 'visible') this.resumePolling();
    else this.stopPolling();
  };
  private ownerId: string | null = null;
  private accountProvidedFor: string | null = null;
  private restoreRequest: Subscription | null = null;
  private polling: Subscription | null = null;
  private pollingId: string | null = null;
  private failedPolls = 0;

  readonly job = this.jobState.asReadonly();
  readonly changes = this.jobUpdates.asObservable();

  constructor() {
    effect(() => {
      const user = this.session.user();
      untracked(() => this.syncCurrentUser(user));
    });
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(() => {
      this.syncCurrentUser(this.session.user());
      if (this.isSettingsRoute()) this.stopPolling();
      else this.resumePolling();
    });
    const documentRef = globalThis.document;
    documentRef?.addEventListener('visibilitychange', this.pollingVisibilityHandler);
    this.destroyRef.onDestroy(() => {
      this.stopPolling();
      this.restoreRequest?.unsubscribe();
      documentRef?.removeEventListener('visibilitychange', this.pollingVisibilityHandler);
    });
  }

  start(): void {
    this.syncCurrentUser(this.session.user());
  }

  /** Registers a server response from the Settings workflow. */
  track(job: ImportJob, accountProvided = false): void {
    const currentUserId = this.session.user()?.id;
    if (!currentUserId || (this.ownerId && this.ownerId !== currentUserId)) return;
    this.ownerId = currentUserId;
    this.failedPolls = 0;
    if (accountProvided) this.accountProvidedFor = job.id;
    this.jobState.set(job);
    this.jobUpdates.next(job);
    if (this.isTerminal(job.state)) {
      this.removePersistedImport();
      this.stopPolling();
      return;
    }
    this.persistImport(job.id, currentUserId);
    this.resumePolling();
  }

  hasSourceAccount(importId: string): boolean {
    return this.accountProvidedFor === importId && this.ownerId === this.session.user()?.id;
  }

  clear(): void {
    this.restoreRequest?.unsubscribe();
    this.restoreRequest = null;
    this.ownerId = null;
    this.failedPolls = 0;
    this.stopPolling();
    this.jobState.set(null);
    this.accountProvidedFor = null;
    this.jobUpdates.next(null);
    this.removePersistedImport();
  }

  dismissTerminal(): void {
    if (this.jobState() && this.isTerminal(this.jobState()!.state)) this.clear();
  }

  isTerminal(state: ImportJobState): boolean {
    return TERMINAL_STATES.includes(state);
  }

  shouldPoll(job: ImportJob): boolean {
    if (this.isTerminal(job.state) || job.state === 'AWAITING_SELECTION' || job.state === 'READY') return false;
    return job.state === 'ANALYZING'
      || job.state === 'IMPORTING'
      || (job.state === 'RESOLVING' && job.resolutionProgress?.phase !== 'WAITING_FOR_REVIEW');
  }

  private restoreForUser(userId: string): void {
    const persisted = this.readPersistedImport();
    if (!persisted || persisted.userId !== userId) return;
    this.restoreRequest = this.importsApi.getImport(persisted.importId).subscribe({
      next: (job) => {
        if (this.session.user()?.id === userId) this.track(job, persisted.accountProvided === true);
      },
      error: (error: unknown) => {
        if (this.session.user()?.id === userId && error instanceof HttpErrorResponse && error.status === 404) {
          this.removePersistedImport();
        }
      },
    });
  }

  private syncCurrentUser(user: SessionUser | null): void {
    const userId = user?.id ?? null;
    if (this.ownerId === userId) return;
    this.restoreRequest?.unsubscribe();
    this.restoreRequest = null;
    this.ownerId = userId;
    this.failedPolls = 0;
    this.accountProvidedFor = null;
    this.jobState.set(null);
    this.stopPolling();
    this.jobUpdates.next(null);
    if (userId) this.restoreForUser(userId);
  }

  private resumePolling(): void {
    const job = this.jobState();
    if (!job || !this.session.user() || !this.shouldPoll(job) || this.isSettingsRoute()
      || this.documentVisibility() === 'hidden' || this.failedPolls >= MAX_IMPORT_POLL_FAILURES) {
      this.stopPolling();
      return;
    }
    if (this.pollingId !== job.id) {
      this.stopPolling();
      this.pollingId = job.id;
    }
    if (this.polling) return;
    this.polling = timer(0, 2500).pipe(
      exhaustMap(() => this.importsApi.getImport(job.id).pipe(
        catchError((error: unknown) => {
          const status = error instanceof HttpErrorResponse ? error.status : 0;
          if (status === 401 || status === 403 || status === 404) {
            this.stopPolling();
            this.jobState.set(null);
            this.jobUpdates.next(null);
            if (status === 404) this.removePersistedImport();
          } else if (++this.failedPolls >= MAX_IMPORT_POLL_FAILURES) {
            this.stopPolling();
          }
          return EMPTY;
        }),
      )),
    ).subscribe((updatedJob) => this.track(updatedJob));
  }

  private stopPolling(): void {
    this.polling?.unsubscribe();
    this.polling = null;
    this.pollingId = null;
  }

  private isSettingsRoute(): boolean {
    return isImportSettingsRoute(this.router.url);
  }

  private documentVisibility(): DocumentVisibilityState | 'visible' {
    return typeof document === 'undefined' ? 'visible' : document.visibilityState;
  }

  private readPersistedImport(): PersistedImport | null {
    try {
      if (typeof sessionStorage === 'undefined') return null;
      const value: unknown = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null');
      if (!this.isRecord(value) || typeof value['userId'] !== 'string' || typeof value['importId'] !== 'string') {
        this.removePersistedImport();
        return null;
      }
      return {
        userId: value['userId'], importId: value['importId'],
        ...(value['accountProvided'] === true ? { accountProvided: true } as const : {}),
      };
    } catch {
      return null;
    }
  }

  private persistImport(importId: string, userId: string): void {
    try {
      if (typeof sessionStorage !== 'undefined') {
        const account = this.accountProvidedFor === importId ? { accountProvided: true } as const : {};
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ userId, importId, ...account } satisfies PersistedImport));
      }
    } catch {
      // A storage restriction must not interrupt a running server-side import.
    }
  }

  private removePersistedImport(): void {
    try {
      if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // A storage restriction must not interrupt a running server-side import.
    }
  }

  private isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}
