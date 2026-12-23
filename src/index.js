// Grand Gallery Lisboa: pré-visualização privada do feed.
// Não publica, não partilha, não agenda, não comenta. Mostra as peças das 3 pastas
// (A melhorar, Rascunhos, Conteudo final) e move a subpasta de uma peça entre elas.

import { authenticate, handleAuthRoute, isLocalRequest, privatePage } from './auth.js';
import { DriveBackend, FOLDER_KEYS, FOLDER_NAMES, HttpError, isFolderKey, isValidId } from './drive.js';
import { DemoBackend } from './demo.js';

const POLL_SECONDS = 15;
let demoBackend = null;

const SECURITY_HEADERS = {
  'x-robots-tag': 'noindex, nofollow, noarchive',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy':
    "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self'; " +
    "script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};

function withSecurity(res) {
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    // As páginas de login trazem a sua própria CSP (ainda mais restrita, sem scripts).
    if (k === 'content-security-policy' && r.headers.has(k)) continue;
    r.headers.set(k, v);
  }
  return r;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function getBackend(env, request) {
  if (env.DEMO_MODE === '1') {
    if (!isLocalRequest(request.url)) throw new HttpError(503, 'Modo demonstração só funciona neste computador.');
    demoBackend ??= new DemoBackend();
    return demoBackend;
  }
  return new DriveBackend(env);
}

async function readJsonBody(request) {
  const text = await request.text();
  if (text.length > 4096) throw new HttpError(413, 'Pedido demasiado grande.');
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new HttpError(400, 'Pedido inválido.');
  }
}

// Pedidos que mudam dados: só da própria app (mesma origem + cabeçalho próprio).
function assertSameOriginWrite(request, url) {
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) throw new HttpError(403, 'Origem não autorizada.');
  if (request.headers.get('x-gg-app') !== '1') throw new HttpError(403, 'Pedido não autorizado.');
}

async function route(request, env, url) {
  const { pathname } = url;
  const method = request.method;

  if (pathname === '/api/config' && method === 'GET') {
    return json({
      brandName: env.BRAND_NAME || 'Grand Gallery Lisboa',
      mode: env.DEMO_MODE === '1' ? 'demo' : 'drive',
      pollSeconds: POLL_SECONDS,
      folders: FOLDER_KEYS.map((key) => ({ key, name: FOLDER_NAMES[key] })),
    });
  }

  if (pathname === '/api/feed' && method === 'GET') {
    const backend = getBackend(env, request);
    const folders = await backend.listAll();
    return json({ folders, fetchedAt: new Date().toISOString(), mode: backend.mode });
  }

  let m = pathname.match(/^\/api\/media\/([^/]+)$/);
  if (m && (method === 'GET' || method === 'HEAD')) {
    const id = decodeURIComponent(m[1]);
    if (!isValidId(id)) throw new HttpError(400, 'Identificador inválido.');
    return getBackend(env, request).media(id, request);
  }

  m = pathname.match(/^\/api\/pieces\/([^/]+)\/move$/);
  if (m) {
    if (method !== 'POST') throw new HttpError(405, 'Método não permitido.');
    assertSameOriginWrite(request, url);
    const id = decodeURIComponent(m[1]);
    if (!isValidId(id)) throw new HttpError(400, 'Identificador inválido.');
    const body = await readJsonBody(request);
    if (!isFolderKey(body.to)) throw new HttpError(400, 'Pasta de destino inválida.');
    if (body.from != null && !isFolderKey(body.from)) throw new HttpError(400, 'Pasta de origem inválida.');
    return json(await getBackend(env, request).movePiece(id, body.to, body.from ?? null));
  }

  if (pathname.startsWith('/api/')) throw new HttpError(404, 'Não encontrado.');
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const isApi = url.pathname.startsWith('/api/');

    const authRoute = await handleAuthRoute(request, env, url);
    if (authRoute) return withSecurity(authRoute);

    const auth = await authenticate(request, env);
    if (!auth.ok) {
      return withSecurity(
        isApi ? json({ error: auth.reason }, auth.status) : privatePage(auth.status, auth.reason, { loginButton: !!auth.login })
      );
    }

    try {
      return withSecurity(await route(request, env, url));
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      const message = err instanceof HttpError ? err.message : 'Erro inesperado.';
      if (!(err instanceof HttpError)) console.error('unexpected', err?.stack || err);
      return withSecurity(json({ error: message }, status));
    }
  },
};
