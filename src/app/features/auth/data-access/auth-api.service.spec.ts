import '@angular/compiler';
import { HttpClient } from '@angular/common/http';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthApiService } from './auth-api.service';

describe('AuthApiService registration', () => {
  it('posts the supported registration fields to the relative API path', () => {
    const http = { post: vi.fn().mockReturnValue(of(undefined)) };
    const ServiceWithHttp = AuthApiService as unknown as new (
      http: unknown,
    ) => AuthApiService;
    const service = new ServiceWithHttp(http as unknown as HttpClient);
    const payload = {
      username: 'maria.silva',
      name: 'Maria Silva',
      email: 'maria@example.com',
      password: 'SecurePass1',
    };

    service.register(payload).subscribe();

    expect(http.post).toHaveBeenCalledWith('/api/v1/auth/register', payload);
  });
});

it('posts to the endpoint that closes all sessions', () => {
  const http = { post: vi.fn().mockReturnValue(of(undefined)) };
  const service = new AuthApiService(http as unknown as HttpClient);

  service.logoutAll().subscribe();

  expect(http.post).toHaveBeenCalledExactlyOnceWith('/api/v1/auth/logout-all', null);
});

describe('Password recovery contract', () => {
  it('uses the two public endpoints without storing the code in a URL', () => {
    const http = { post: vi.fn().mockReturnValue(of(undefined)) };
    const service = new AuthApiService(http as unknown as HttpClient);

    service.requestPasswordReset('user@example.invalid').subscribe();
    service.confirmPasswordReset('synthetic-code', 'SyntheticPass1').subscribe();

    expect(http.post.mock.calls).toEqual([
      ['/api/v1/auth/password-reset/request', { email: 'user@example.invalid' }],
      ['/api/v1/auth/password-reset/confirm', { token: 'synthetic-code', password: 'SyntheticPass1' }],
    ]);
  });
});
