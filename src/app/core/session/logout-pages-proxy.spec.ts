import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequest } from '../../../../functions/api/v1/[[path]].js';

describe('logout through the Pages proxy', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('passes the scoped logout redirect to the browser', async () => {
    const fetchMock = vi.fn().mockImplementation((_: Request, init: RequestInit) => {
      const relative = '/api/v1/auth/refresh/logout';
      if (init.redirect === 'manual') {
        return Promise.resolve(new Response(null, { status: 307, headers: { Location: relative } }));
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const response = await onRequest({
      request: new Request('https://watchwise.test/api/v1/auth/logout', { method: 'POST' }),
      env: { WATCHWISE_API_ORIGIN: 'https://api.watchwise.test' },
    });
    expect(response.status).toBe(307);
    expect(response.headers.get('Location')).toBe('/api/v1/auth/refresh/logout');
  });
});

