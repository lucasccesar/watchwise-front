import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, signal } from '@angular/core';
import { Observable, Subject, catchError, defaultIfEmpty, finalize, map, of, shareReplay, switchMap, takeUntil, tap } from 'rxjs';
import type { AuthenticatedUser } from '../../features/auth/data-access/auth-api.service';

export interface SessionUser {
  id: string;
  username: string;
  email: string;
  name?: string;
  description?: string | null;
  profilePicture?: string | null;
  banner?: string | null;
  isProfilePublic?: boolean | null;
  preferredLanguage?: string | null;
  preferredRegion?: string | null;
}

const SESSION_IDENTITY_URL = '/api/v1/users/me/session';
const SESSION_REFRESH_URL = '/api/v1/auth/refresh';

@Injectable({ providedIn: 'root' })
export class AuthSessionService {
  private readonly userState = signal<SessionUser | null>(null);
  private restoreRequest: Observable<SessionUser | null> | null = null;
  private refreshRequest: Observable<boolean> | null = null;
  private readonly discardRequests = new Subject<void>();
  private sessionRevision = 0;
  private signingOut = false;
  private signedOut = false;

  readonly user = this.userState.asReadonly();

  constructor(private readonly http: HttpClient) {}

  get revision(): number {
    return this.sessionRevision;
  }

  canRenew(revision: number): boolean {
    return revision === this.sessionRevision && !this.signingOut && !this.signedOut;
  }

  setUser(user: AuthenticatedUser): void {
    this.signedOut = false;
    this.userState.set(user);
    this.invalidateRequests();
  }

  resetSignedOut(): void {
    this.signedOut = false;
  }

  updateUser(user: SessionUser): void {
    if (!this.signingOut && !this.signedOut) {
      this.userState.set(user);
    }
  }

  beginSignOut(): void {
    this.signingOut = true;
    this.invalidateRequests();
  }

  endSignOut(): void {
    this.signingOut = false;
  }

  clear(): void {
    this.signedOut ||= this.signingOut;
    this.userState.set(null);
    this.invalidateRequests();
  }

  refreshSession(): Observable<boolean> {
    if (!this.canRenew(this.revision)) return of(false);
    if (!this.refreshRequest) {
      const request = this.http.post<SessionUser | null>(SESSION_REFRESH_URL, null).pipe(
        tap(user => {
          if (user && typeof user.id === 'string' && typeof user.username === 'string'
            && typeof user.email === 'string') this.updateUser(user);
        }),
        map(() => true),
        catchError(() => of(false)),
        takeUntil(this.discardRequests),
        defaultIfEmpty(false),
        finalize(() => {
          if (this.refreshRequest === request) this.refreshRequest = null;
        }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
      this.refreshRequest = request;
    }
    return this.refreshRequest;
  }

  ensureUser(): Observable<SessionUser | null> {
    if (this.signingOut || this.signedOut) {
      return of(null);
    }
    const currentUser = this.userState();
    if (currentUser) {
      return of(currentUser);
    }
    if (this.restoreRequest) {
      return this.restoreRequest;
    }

    const request = this.fetchCurrentUser().pipe(
      takeUntil(this.discardRequests),
      defaultIfEmpty(null),
      finalize(() => {
        if (this.restoreRequest === request) {
          this.restoreRequest = null;
        }
      }),
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    this.restoreRequest = request;
    return request;
  }

  private fetchCurrentUser(): Observable<SessionUser | null> {
    return this.http.get<SessionUser>(SESSION_IDENTITY_URL).pipe(
      catchError((error: unknown) => {
        if (!(error instanceof HttpErrorResponse) || error.status !== 401) {
          return of(null);
        }
        return this.refreshSession().pipe(
          switchMap((refreshed) => {
            if (!refreshed) return of(null);
            const renewedUser = this.userState();
            return renewedUser ? of(renewedUser) : this.http.get<SessionUser>(SESSION_IDENTITY_URL);
          }),
          catchError(() => of(null)),
        );
      }),
      tap((user) => this.userState.set(user)),
    );
  }

  private invalidateRequests(): void {
    this.sessionRevision += 1;
    this.restoreRequest = null;
    this.refreshRequest = null;
    this.discardRequests.next();
  }
}
