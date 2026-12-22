const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

const noStoreHeaders = {
  'Cache-Control': 'no-store',
  Pragma: 'no-cache',
};

const strippedHeaders = [
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade', 'forwarded',
  'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-port',
  'x-forwarded-prefix', 'x-real-ip',
];

const errorHeaders = {
  ...securityHeaders,
  ...noStoreHeaders,
  'Content-Type': 'application/json; charset=utf-8',
};

function errorResponse(status, message) {
  return new Response(JSON.stringify({ message }), {
    status,
    headers: errorHeaders,
  });
}

function isApiPath(pathname) {
  if (pathname !== '/api/v1' && !pathname.startsWith('/api/v1/')) return false;
  try {
    const decoded = decodeURIComponent(pathname);
    return !decoded.includes('\\') && !decoded.includes('\0')
      && !decoded.split('/').some(segment => segment === '.' || segment === '..');
  } catch {
    return false;
  }
}

function upstreamHeaders(request, requestUrl) {
  const headers = new Headers(request.headers);
  const connectionHeaders = headers.get('Connection')?.split(',') ?? [];
  for (const name of [...connectionHeaders.map(header => header.trim()), ...strippedHeaders]) {
    if (/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name)) headers.delete(name);
  }
  const clientIp = request.headers.get('CF-Connecting-IP');
  if (clientIp) headers.set('X-Forwarded-For', clientIp);
  headers.set('X-Forwarded-Host', requestUrl.host);
  headers.set('X-Forwarded-Proto', 'https');
  return headers;
}

export async function onRequest({ request, env }) {
  const apiOrigin = env.WATCHWISE_API_ORIGIN;
  if (!apiOrigin) {
    return errorResponse(502, 'O destino da API não está configurado.');
  }

  let apiBase;
  try {
    apiBase = new URL(apiOrigin);
  } catch {
    return errorResponse(502, 'O destino da API está configurado incorretamente.');
  }

  if (apiBase.protocol !== 'https:') {
    return errorResponse(502, 'O destino da API deve usar HTTPS.');
  }

  const requestUrl = new URL(request.url);
  if (!isApiPath(requestUrl.pathname)) {
    return errorResponse(400, 'Caminho de requisição fora do prefixo autorizado.');
  }
  const targetUrl = new URL(`${requestUrl.pathname}${requestUrl.search}`, apiBase.origin);
  if (targetUrl.origin !== apiBase.origin || !isApiPath(targetUrl.pathname)) {
    return errorResponse(400, 'Caminho de requisição fora do prefixo autorizado.');
  }

  try {
    const upstreamRequest = new Request(new Request(targetUrl, request), {
      headers: upstreamHeaders(request, requestUrl),
      redirect: 'manual',
    });
    const logout = request.method === 'POST' && requestUrl.pathname === '/api/v1/auth/logout';
    const upstreamResponse = await fetch(upstreamRequest, {
      cache: 'no-store',
      redirect: 'manual',
    });
    const { status } = upstreamResponse;
    if (status >= 300 && status < 400 && status !== 304) {
      const location = upstreamResponse.headers.get('Location');
      if (logout && (status !== 307 || location !== '/api/v1/auth/refresh/logout')) {
        return errorResponse(502, 'A API retornou um destino inválido para o encerramento da sessão.');
      }
      if (!location || !isApiPath(location.split(/[?#]/, 1)[0])) {
        return errorResponse(502, 'A API retornou um redirecionamento não autorizado.');
      }
    }
    const responseHeaders = new Headers(upstreamResponse.headers);
    const setCookies = upstreamResponse.headers.getSetCookie?.() ?? [];

    if (setCookies.length > 0) {
      responseHeaders.delete('Set-Cookie');
      for (const cookie of setCookies) {
        responseHeaders.append('Set-Cookie', cookie);
      }
    }

    for (const [name, value] of Object.entries({ ...securityHeaders, ...noStoreHeaders })) {
      responseHeaders.set(name, value);
    }

    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: responseHeaders,
    });
  } catch {
    return errorResponse(502, 'Não foi possível conectar à API.');
  }
}
