// Login privado com Cloudflare Access.
// Cada pedido tem de trazer um JWT válido emitido pelo Access da equipa,
// para a aplicação certa (AUD) e para um email autorizado. Sem configuração, recusa tudo.

const enc = new TextEncoder();
const dec = new TextDecoder();
let jwksCache = { url: null, keys: null, at: 0 };
const JWKS_TTL_MS = 60 * 60 * 1000;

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

function decodePart(part) {
  return JSON.parse(dec.decode(b64urlToBytes(part)));
}

function getCookie(request, name) {
  const raw = request.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

export function normalizeTeamDomain(value) {
  let t = (value || '').trim().replace(/\/+$/, '');
  if (!t) return '';
  if (!/^https:\/\//i.test(t)) t = 'https://' + t.replace(/^http:\/\//i, '');
  return t;
}

async function getJwks(team, force = false) {
  const url = `${team}/cdn-cgi/access/certs`;
  if (!force && jwksCache.url === url && jwksCache.keys && Date.now() - jwksCache.at < JWKS_TTL_MS) {
    return jwksCache.keys;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error('certs_unavailable');
  const body = await res.json();
  jwksCache = { url, keys: body.keys || [], at: Date.now() };
  return jwksCache.keys;
}

export async function verifyAccessJwt(token, team, aud, nowSec = Math.floor(Date.now() / 1000)) {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('malformed');
  const header = decodePart(parts[0]);
  const payload = decodePart(parts[1]);
  if (header.alg !== 'RS256') throw new Error('alg');

  let keys = await getJwks(team);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await getJwks(team, true);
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
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    b64urlToBytes(parts[2]),
    enc.encode(`${parts[0]}.${parts[1]}`)
  );
  if (!ok) throw new Error('signature');

  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(aud)) throw new Error('aud');
  if (payload.iss !== team) throw new Error('iss');
  if (typeof payload.exp !== 'number' || payload.exp < nowSec) throw new Error('exp');
  if (typeof payload.nbf === 'number' && payload.nbf > nowSec + 60) throw new Error('nbf');
  return payload;
}

function allowedEmails(env) {
  return (env.ALLOWED_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * @returns {{ok:true,email:string,mode:'access'|'local'} | {ok:false,status:number,reason:string}}
 */
export async function authenticate(request, env) {
  const team = normalizeTeamDomain(env.ACCESS_TEAM_DOMAIN);
  const aud = (env.ACCESS_AUD || '').trim();

  if (!team || !aud) {
    // Só para desenvolvimento neste computador: nunca funciona num endereço público.
    if (env.DEV_ALLOW_LOCAL === '1' && isLocalRequest(request.url)) {
      return { ok: true, email: 'local', mode: 'local' };
    }
    return { ok: false, status: 503, reason: 'Acesso privado ainda não configurado.' };
  }

  const allowed = allowedEmails(env);
  if (allowed.length === 0) {
    return { ok: false, status: 503, reason: 'Lista de emails autorizados vazia.' };
  }

  const token = request.headers.get('Cf-Access-Jwt-Assertion') || getCookie(request, 'CF_Authorization');
  if (!token) return { ok: false, status: 401, reason: 'Precisa de entrar com login.' };

  let payload;
  try {
    payload = await verifyAccessJwt(token, team, aud);
  } catch {
    return { ok: false, status: 403, reason: 'Sessão inválida ou expirada.' };
  }
  const email = String(payload.email || '').toLowerCase();
  if (!allowed.includes(email)) {
    return { ok: false, status: 403, reason: 'Este email não tem acesso.' };
  }
  return { ok: true, email, mode: 'access' };
}

// Só para testes
export function _resetJwksCache() {
  jwksCache = { url: null, keys: null, at: 0 };
}
