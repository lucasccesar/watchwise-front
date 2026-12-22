import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthSessionService } from './session.service';
import { SessionLifecycleService } from './session-lifecycle.service';

const authenticationPaths = new Set([
  '/api/v1/auth/login',
  '/api/v1/auth/oauth/google',
  '/api/v1/auth/refresh',
  '/api/v1/auth/logout',
  '/api/v1/auth/refresh/logout',
  '/api/v1/auth/register',
  '/api/v1/auth/confirm-email',
  '/api/v1/auth/confirm-email/resend',
  '/api/v1/auth/password-reset/request',
  '/api/v1/auth/password-reset/confirm',
  '/api/v1/users/me/session',
]);

function isUnauthorized(error: unknown): error is HttpErrorResponse {
  return error instanceof HttpErrorResponse && error.status === 401;
}

export const authSessionInterceptor: HttpInterceptorFn = (request, next) => {
  const path = request.url.split(/[?#]/, 1)[0];
  if (!path.startsWith('/api/v1/') || authenticationPaths.has(path)) {
    return next(request);
  }

  const session = inject(AuthSessionService);
  const lifecycle = inject(SessionLifecycleService);
  const revision = session.revision;

  return next(request).pipe(catchError((error: unknown) => {
    if (!isUnauthorized(error) || !session.canRenew(revision)) {
      return throwError(() => error);
    }

    return session.refreshSession().pipe(switchMap((refreshed) => {
      if (!session.canRenew(revision)) return throwError(() => error);
      if (!refreshed) {
        lifecycle.clearAll({ navigateToLogin: true });
        return throwError(() => error);
      }
      return next(request).pipe(catchError((retryError: unknown) => {
        if (isUnauthorized(retryError) && session.canRenew(revision)) {
          lifecycle.clearAll({ navigateToLogin: true });
        }
        return throwError(() => retryError);
      }));
    }));
  }));
};
