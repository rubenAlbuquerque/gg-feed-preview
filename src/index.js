// Grand Gallery Lisboa: pré-visualização privada do feed (só rascunhos).
// Não publica, não partilha, não agenda, não comenta. Só lê Rascunhos e move peças
// para Conteudo final (Gosto) ou A melhorar (Não gosto, com nota).

import { authenticate, handleAuthRoute, isLocalRequest, privatePage } from './auth.js';
import { DriveBackend, HttpError, isValidId } from './drive.js';
import { DemoBackend } from './demo.js';

const NOTE_MAX = 140;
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

function cleanNote(raw) {
  return String(raw ?? '')
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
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
      noteMax: NOTE_MAX,
    });
  }

  if (pathname === '/api/feed' && method === 'GET') {
    const backend = getBackend(env, request);
    const pieces = await backend.listPieces();
    return json({ pieces, fetchedAt: new Date().toISOString(), mode: backend.mode });
  }

  let m = pathname.match(/^\/api\/media\/([^/]+)$/);
  if (m && (method === 'GET' || method === 'HEAD')) {
    const id = decodeURIComponent(m[1]);
    if (!isValidId(id)) throw new HttpError(400, 'Identificador inválido.');
    return getBackend(env, request).media(id, request);
  }

  m = pathname.match(/^\/api\/pieces\/([^/]+)\/(decision|undo)$/);
  if (m) {
    if (method !== 'POST') throw new HttpError(405, 'Método não permitido.');
    assertSameOriginWrite(request, url);
    const id = decodeURIComponent(m[1]);
    if (!isValidId(id)) throw new HttpError(400, 'Identificador inválido.');
    const body = await readJsonBody(request);
    const backend = getBackend(env, request);

    if (m[2] === 'decision') {
      const decision = body.decision;
      if (decision !== 'like' && decision !== 'dislike') throw new HttpError(400, 'Decisão inválida.');
      let note = null;
      if (decision === 'dislike') {
        note = cleanNote(body.note);
        if (!note) throw new HttpError(400, 'Escreva uma nota curta do que falhou.');
        if (note.length > NOTE_MAX) throw new HttpError(400, `A nota tem de ter até ${NOTE_MAX} caracteres.`);
      }
      return json(await backend.decide(id, decision, note));
    }

    const noteId = body.noteId == null ? null : String(body.noteId);
    if (noteId && !isValidId(noteId)) throw new HttpError(400, 'Identificador inválido.');
    return json(await backend.undo(id, noteId));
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
