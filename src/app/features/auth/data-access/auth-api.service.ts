import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';

export interface LoginRequest {
  identifier: string;
  password: string;
  rememberMe?: boolean;
}

export interface RegisterRequest {
  username: string;
  name: string;
  email: string;
  password: string;
}

export interface AuthenticatedUser {
  id: string;
  username: string;
  email: string;
}

export function isAlreadyAuthenticated(error: unknown): boolean {
  if (!(error instanceof HttpErrorResponse) || error.status !== 409) return false;
  const body: unknown = error.error;
  return typeof body === 'object' && body !== null
    && 'message' in body && body.message === 'Already authenticated';
}

@Injectable({ providedIn: 'root' })
export class AuthApiService {
  constructor(private readonly http: HttpClient) {}

  login(credentials: LoginRequest): Observable<AuthenticatedUser> {
    return this.http.post<AuthenticatedUser>('/api/v1/auth/login', credentials);
  }

  loginWithGoogle(token: string): Observable<AuthenticatedUser> {
    return this.http.post<AuthenticatedUser>('/api/v1/auth/oauth/google', { token });
  }

  register(account: RegisterRequest): Observable<void> {
    return this.http.post<void>('/api/v1/auth/register', account);
  }

  requestPasswordReset(email: string): Observable<void> {
    return this.http.post<void>('/api/v1/auth/password-reset/request', { email });
  }

  confirmPasswordReset(token: string, password: string): Observable<void> {
    return this.http.post<void>('/api/v1/auth/password-reset/confirm', { token, password });
  }

  confirmRegistration(token: string): Observable<void> {
    return this.http.post<void>('/api/v1/auth/confirm-email', { token });
  }

  resendRegistration(email: string): Observable<void> {
    return this.http.post<void>('/api/v1/auth/confirm-email/resend', { email });
  }

  logout(): Observable<void> {
    return this.http.post<void>('/api/v1/auth/logout', null);
  }

  logoutAll(): Observable<void> {
    return this.http.post<void>('/api/v1/auth/logout-all', null);
  }
}
