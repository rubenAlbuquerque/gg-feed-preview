// Login privado com Google (OpenID Connect, fluxo "authorization code" com PKCE).
// Só entram contas Google com email verificado que estejam em ALLOWED_EMAILS.
// A sessão é um cookie assinado (HMAC) no próprio Worker. Sem configuração, recusa tudo.

const enc = new TextEncoder();
const dec = new TextDecoder();

const SESSION_COOKIE = 'gg_session';
const STATE_COOKIE = 'gg_oauth';
const SESSION_SECONDS = 30 * 24 * 60 * 60; // 30 dias
const STATE_SECONDS = 10 * 60; // 10 minutos para concluir o login

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

let jwksCache = { keys: null, at: 0 };
const JWKS_TTL_MS = 60 * 60 * 1000;
let hmacCache = { secret: null, key: null };

// ---------- utilitários ----------
export function isLocalRequest(url) {
  const h = new URL(url).hostname;
  return h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
}

export function b64urlToBytes(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=');
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToB64url(bytes) {
  let bin = '';
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const randomToken = () => bytesToB64url(crypto.getRandomValues(new Uint8Array(32)));
const nowSec = () => Math.floor(Date.now() / 1000);

function getCookie(request, name) {
  const raw = request.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

function cookie(name, value, { path = '/', maxAge }) {
  return `${name}=${value}; Path=${path}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function allowedEmails(env) {
  return (env.ALLOWED_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function oauthConfig(env) {
  const clientId = (env.GOOGLE_OAUTH_CLIENT_ID || '').trim();
  const clientSecret = (env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim();
  const allowed = allowedEmails(env);
  if (!clientId || !clientSecret || allowed.length === 0) return null;
  return { clientId, clientSecret, allowed };
}

// ---------- página de acesso privado ----------
const PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

export function privatePage(status, reason, { loginButton = false, headers = {} } = {}) {
  const button = loginButton
    ? '<p><a class="btn" href="/auth/login">Entrar com Google</a></p>'
    : '';
  const html = `<!doctype html><html lang="pt-PT"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">
<title>Acesso privado</title>
<style>body{font-family:system-ui,sans-serif;padding:2rem;max-width:30rem;margin:auto;color:#111}
h1{font-size:1.3rem}.btn{display:inline-block;padding:.8rem 1.2rem;border-radius:.6rem;background:#111;color:#fff;text-decoration:none;font-weight:600}</style>
</head><body><h1>Acesso privado</h1><p>${escapeHtml(reason)}</p>${button}<p>Esta app só abre com login autorizado.</p></body></html>`;
  const h = new Headers({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': PAGE_CSP });
  for (const [k, v] of Object.entries(headers)) h.append(k, v);
  return new Response(html, { status, headers: h });
}

// ---------- valores assinados (sessão e estado do login) ----------
async function hmacKey(env) {
  // Chave própria se existir; senão derivada do segredo do cliente OAuth (HKDF).
  const secret = (env.SESSION_SECRET || env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim();
  if (!secret) throw new Error('no_secret');
  if (hmacCache.secret === secret) return hmacCache.key;
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('gg-feed-preview'), info: enc.encode('session-v1') },
    base,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign', 'verify']
  );
  hmacCache = { secret, key };
  return key;
}

async function signValue(env, data) {
  const body = bytesToB64url(enc.encode(JSON.stringify(data)));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(env), enc.encode(body));
  return `${body}.${bytesToB64url(sig)}`;
}

async function readSigned(env, value) {
  if (!value || typeof value !== 'string') return null;
  const [body, sig, extra] = value.split('.');
  if (!body || !sig || extra !== undefined) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(env), b64urlToBytes(sig), enc.encode(body));
    if (!ok) return null;
    const data = JSON.parse(dec.decode(b64urlToBytes(body)));
    if (typeof data.exp !== 'number' || data.exp < nowSec()) return null;
    return data;
  } catch {
    return null;
  }
}

export async function createSessionValue(env, email, ttl = SESSION_SECONDS) {
  return signValue(env, { v: 1, email: String(email).toLowerCase(), exp: nowSec() + ttl });
}

// ---------- ID token do Google ----------
async function getGoogleKeys(force = false) {
  if (!force && jwksCache.keys && Date.now() - jwksCache.at < JWKS_TTL_MS) return jwksCache.keys;
  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) throw new Error('certs_unavailable');
  const body = await res.json();
  jwksCache = { keys: body.keys || [], at: Date.now() };
  return jwksCache.keys;
}

export async function verifyGoogleIdToken(token, { clientId, nonce }) {
  const parts = String(token).split('.');
  if (parts.length !== 3) throw new Error('malformed');
  const header = JSON.parse(dec.decode(b64urlToBytes(parts[0])));
  const payload = JSON.parse(dec.decode(b64urlToBytes(parts[1])));
  if (header.alg !== 'RS256') throw new Error('alg');

  let keys = await getGoogleKeys();
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await getGoogleKeys(true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) throw new Error('kid');

  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`));
  if (!ok) throw new Error('signature');

  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(clientId)) throw new Error('aud');
  if (!GOOGLE_ISSUERS.includes(payload.iss)) throw new Error('iss');
  const now = nowSec();
  if (typeof payload.exp !== 'number' || payload.exp < now) throw new Error('exp');
  if (typeof payload.iat === 'number' && payload.iat > now + 300) throw new Error('iat');
  if (payload.nonce !== nonce) throw new Error('nonce');
  if (payload.email_verified !== true && payload.email_verified !== 'true') throw new Error('email_unverified');
  return payload;
}

// ---------- verificação em cada pedido ----------
/**
 * @returns {{ok:true,email:string,mode:'google'|'local'} | {ok:false,status:number,reason:string,login?:boolean}}
 */
export async function authenticate(request, env) {
  const cfg = oauthConfig(env);
  if (!cfg) {
    // Só para desenvolvimento neste computador: nunca funciona num endereço público.
    if (env.DEV_ALLOW_LOCAL === '1' && isLocalRequest(request.url)) {
      return { ok: true, email: 'local', mode: 'local' };
    }
    return { ok: false, status: 503, reason: 'Acesso privado ainda não configurado.' };
  }

  const session = await readSigned(env, getCookie(request, SESSION_COOKIE));
  if (!session || session.v !== 1) {
    return { ok: false, status: 401, reason: 'Precisa de entrar com login.', login: true };
  }
  const email = String(session.email || '').toLowerCase();
  if (!cfg.allowed.includes(email)) {
    // Email retirado da lista: a sessão deixa de valer de imediato.
    return { ok: false, status: 403, reason: 'Este email não tem acesso.', login: true };
  }
  return { ok: true, email, mode: 'google' };
}

// ---------- rotas /auth/* ----------
function redirect(location, cookies = []) {
  const h = new Headers({ location, 'cache-control': 'no-store' });
  for (const c of cookies) h.append('set-cookie', c);
  return new Response(null, { status: 302, headers: h });
}

const clearState = cookie(STATE_COOKIE, '', { path: '/auth', maxAge: 0 });

/** Trata /auth/login, /auth/callback e /auth/logout. Devolve null para outros caminhos. */
export async function handleAuthRoute(request, env, url) {
  if (!url.pathname.startsWith('/auth/')) return null;
  if (request.method !== 'GET') return privatePage(405, 'Método não permitido.');

  if (url.pathname === '/auth/logout') {
    return privatePage(200, 'Saiu da app.', {
      loginButton: !!oauthConfig(env),
      headers: { 'set-cookie': cookie(SESSION_COOKIE, '', { maxAge: 0 }) },
    });
  }

  const cfg = oauthConfig(env);
  if (!cfg) return privatePage(503, 'Acesso privado ainda não configurado.');
  const redirectUri = `${url.origin}/auth/callback`;

  if (url.pathname === '/auth/login') {
    const state = randomToken();
    const nonce = randomToken();
    const verifier = randomToken();
    const challenge = bytesToB64url(await crypto.subtle.digest('SHA-256', enc.encode(verifier)));
    const stateValue = await signValue(env, { s: state, n: nonce, cv: verifier, exp: nowSec() + STATE_SECONDS });
    const params = new URLSearchParams({
      client_id: cfg.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'openid email',
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    return redirect(`${GOOGLE_AUTH_URL}?${params}`, [cookie(STATE_COOKIE, stateValue, { path: '/auth', maxAge: STATE_SECONDS })]);
  }

  if (url.pathname === '/auth/callback') {
    const fail = (status, reason) => privatePage(status, reason, { loginButton: true, headers: { 'set-cookie': clearState } });
    if (url.searchParams.get('error')) return fail(403, 'O login foi cancelado.');

    const saved = await readSigned(env, getCookie(request, STATE_COOKIE));
    const state = url.searchParams.get('state');
    const code = url.searchParams.get('code');
    if (!saved || !state || saved.s !== state || !code) {
      return fail(400, 'O login expirou ou não é válido. Tente de novo.');
    }

    let res;
    try {
      res = await fetch(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          client_id: cfg.clientId,
          client_secret: cfg.clientSecret,
          redirect_uri: redirectUri,
          code_verifier: saved.cv,
        }),
      });
    } catch {
      res = null;
    }
    if (!res || !res.ok) {
      console.error('google_token_exchange_failed', res?.status);
      return fail(502, 'O Google não confirmou o login. Tente de novo.');
    }
    const body = await res.json().catch(() => ({}));

    let claims;
    try {
      claims = await verifyGoogleIdToken(body.id_token, { clientId: cfg.clientId, nonce: saved.n });
    } catch (e) {
      console.error('google_id_token_invalid', e?.message);
      return fail(403, 'Login Google inválido. Tente de novo.');
    }

    const email = String(claims.email || '').toLowerCase();
    if (!cfg.allowed.includes(email)) {
      return fail(403, `A conta ${email} não tem acesso. Entre com outra conta Google.`);
    }
    const session = await createSessionValue(env, email);
    return redirect('/', [clearState, cookie(SESSION_COOKIE, session, { maxAge: SESSION_SECONDS })]);
  }

  return privatePage(404, 'Não encontrado.');
}

// Só para testes
export function _resetAuthCaches() {
  jwksCache = { keys: null, at: 0 };
  hmacCache = { secret: null, key: null };
}
