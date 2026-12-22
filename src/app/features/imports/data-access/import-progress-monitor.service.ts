import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { EMPTY, Subject, Subscription, catchError, exhaustMap, filter, timer } from 'rxjs';
import { AuthSessionService } from '../../../core/session/session.service';
import { ImportJob, ImportJobState, ImportsApiService } from './imports-api.service';

interface PersistedImport {
  userId: string;
  importId: string;
  accountProvided?: true;
}

const STORAGE_KEY = 'watchwise.active-import';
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
  private readonly importsApi = inject(ImportsApiService);
  private readonly router = inject(Router);
  private readonly session = inject(AuthSessionService);
  private readonly jobState = signal<ImportJob | null>(null);
  private readonly jobUpdates = new Subject<ImportJob | null>();
  private readonly pollingVisibilityHandler = (): void => {
    if (this.documentVisibility() === 'visible') this.resumePolling();
    else this.stopPolling();
  };
  private started = false;
  private ownerId: string | null = null;
  private accountProvidedFor: string | null = null;
  private restoreRequestId: string | null = null;
  private polling: Subscription | null = null;
  private pollingId: string | null = null;

  readonly job = this.jobState.asReadonly();
  readonly changes = this.jobUpdates.asObservable();

  constructor() {
    this.router.events.pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd)).subscribe(() => {
      this.syncCurrentUser();
      if (this.isSettingsRoute()) this.stopPolling();
      else this.resumePolling();
    });
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.pollingVisibilityHandler);
    }
  }

  /** Starts identity restoration once the application root is mounted. */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.session.ensureUser().subscribe((user) => {
      if (!user) return;
      this.ownerId = user.id;
      this.restoreForUser(user.id);
    });
  }

  /** Registers a server response from the Settings workflow. */
  track(job: ImportJob, accountProvided = false): void {
    const currentUserId = this.session.user()?.id;
    if (!currentUserId || (this.ownerId && this.ownerId !== currentUserId)) return;
    this.ownerId = currentUserId;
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
    if (this.restoreRequestId === persisted.importId) return;
    this.restoreRequestId = persisted.importId;
    this.importsApi.getImport(persisted.importId).subscribe({
      next: (job) => {
        this.restoreRequestId = null;
        if (this.session.user()?.id === userId) this.track(job, persisted.accountProvided === true);
      },
      error: (error: unknown) => {
        this.restoreRequestId = null;
        if (error instanceof HttpErrorResponse && error.status === 404) this.removePersistedImport();
      },
    });
  }

  private syncCurrentUser(): void {
    const user = this.session.user();
    if (!user) {
      this.ownerId = null;
      this.accountProvidedFor = null;
      this.stopPolling();
      this.jobState.set(null);
      this.jobUpdates.next(null);
      return;
    }
    if (this.ownerId === user.id) return;
    this.ownerId = user.id;
    this.accountProvidedFor = null;
    this.jobState.set(null);
    this.stopPolling();
    this.restoreForUser(user.id);
  }

  private resumePolling(): void {
    const job = this.jobState();
    if (!job || !this.session.user() || !this.shouldPoll(job) || this.isSettingsRoute() || this.documentVisibility() === 'hidden') {
      if (!job || !this.session.user() || !this.shouldPoll(job) || this.isSettingsRoute()) this.stopPolling();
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
          if (error instanceof HttpErrorResponse && error.status === 401) {
            this.stopPolling();
            this.jobState.set(null);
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
