import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, signal } from '@angular/core';
import { Observable, Subject, catchError, defaultIfEmpty, finalize, of, shareReplay, switchMap, takeUntil, tap } from 'rxjs';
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

@Injectable({ providedIn: 'root' })
export class AuthSessionService {
  private readonly userState = signal<SessionUser | null>(null);
  private restoreRequest: Observable<SessionUser | null> | null = null;
  private readonly discardRestore = new Subject<void>();
  private signingOut = false;
  private signedOut = false;

  readonly user = this.userState.asReadonly();

  constructor(private readonly http: HttpClient) {}

  setUser(user: AuthenticatedUser): void {
    this.signedOut = false;
    this.userState.set(user);
  }

  updateUser(user: SessionUser): void {
    if (!this.signingOut && !this.signedOut) {
      this.userState.set(user);
    }
  }

  beginSignOut(): void {
    this.signingOut = true;
    this.discardRestore.next();
  }

  endSignOut(): void {
    this.signingOut = false;
  }

  clear(): void {
    this.signedOut ||= this.signingOut;
    this.discardRestore.next();
    this.userState.set(null);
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
      takeUntil(this.discardRestore),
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
        return this.http.post<void>('/api/v1/auth/refresh', null).pipe(
          switchMap(() => this.http.get<SessionUser>(SESSION_IDENTITY_URL)),
          catchError(() => of(null)),
        );
      }),
      tap((user) => this.userState.set(user)),
    );
  }
}
