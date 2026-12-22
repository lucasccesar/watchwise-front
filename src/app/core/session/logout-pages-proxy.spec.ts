import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequest } from '../../../../functions/api/v1/[[path]].js';

const env = { WATCHWISE_API_ORIGIN: 'https://api.watchwise.test' };

describe('the Pages API proxy', () => {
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
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('rejects paths outside the API prefix without contacting the upstream', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const response = await onRequest({ request: new Request('https://watchwise.test/about'), env });
    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects an encoded path that normalizes outside the API prefix', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const request = new Request('https://watchwise.test/api/v1/%2e%2e/%2e%2e/actuator/health');
    expect((await onRequest({ request, env })).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ignores invalid Connection names and still removes valid hop-by-hop headers', async () => {
    const fetchMock = vi.fn(async (request: Request) => {
      expect(request.headers.get('Connection')).toBeNull();
      expect(request.headers.get('X-Hop')).toBeNull();
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const request = new Request('https://watchwise.test/api/v1/users/me/session', {
      headers: { Connection: 'bad header, X-Hop', 'X-Hop': 'local' },
    });
    expect((await onRequest({ request, env })).status).toBe(204);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('forwards the request body and Cloudflare IP with regenerated forwarding headers', async () => {
    const fetchMock = vi.fn(async (request: Request, init: RequestInit) => {
      expect(init.redirect).toBe('manual');
      expect(request.url).toBe('https://api.watchwise.test/api/v1/settings?section=profile');
      expect(request.headers.get('X-Forwarded-For')).toBe('203.0.113.10');
      expect(request.headers.get('X-Forwarded-Host')).toBe('watchwise.test');
      expect(request.headers.get('X-Forwarded-Proto')).toBe('https');
      expect(request.headers.get('Forwarded')).toBeNull();
      expect(request.headers.get('X-Real-IP')).toBeNull();
      expect(request.headers.get('X-XSRF-TOKEN')).toBe('csrf-value');
      expect(await request.json()).toEqual({ name: 'Novo nome' });
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const request = new Request('https://watchwise.test/api/v1/settings?section=profile', {
      method: 'PATCH',
      body: JSON.stringify({ name: 'Novo nome' }),
      headers: {
        'Content-Type': 'application/json',
        'X-XSRF-TOKEN': 'csrf-value',
        'CF-Connecting-IP': '203.0.113.10',
        'X-Forwarded-For': '192.0.2.10',
        'X-Forwarded-Host': 'example.test',
        'X-Forwarded-Proto': 'http',
        'X-Real-IP': '192.0.2.10',
        Forwarded: 'for=192.0.2.10',
      },
    });
    expect((await onRequest({ request, env })).status).toBe(204);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('rejects an upstream redirect to a different site', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(null, { status: 302, headers: { Location: 'https://external.test/' } }),
    ));
    const request = new Request('https://watchwise.test/api/v1/users/me/session');
    expect((await onRequest({ request, env })).status).toBe(502);
  });

  it('returns a non-cacheable JSON 404 from the unversioned API fallback', async () => {
    const { onRequest: fallback } = await import('../../../../functions/api/[[path]].js');
    const response = await fallback();
    expect(response.status).toBe(404);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });
});

