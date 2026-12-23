// Testes com um Google Drive e um login Google simulados (nada real é tocado).
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { _resetAuthCaches, b64urlToBytes, createSessionValue } from '../src/auth.js';
import { _resetTokenCache } from '../src/drive.js';

const CLIENT_ID = 'client-123.apps.googleusercontent.com';
const CLIENT_SECRET = 'test-client-secret';
const HOST = 'https://gg-feed-preview.example.workers.dev';
const CEO = 'ceo@example.com';
const IDS = {
  draft: 'DRAFT_FOLDER_0001',
  final: 'FINAL_FOLDER_0001',
  improve: 'IMPROVE_FOLDER_01',
  other: 'OTHER_FOLDER_0001',
};
const enc = new TextEncoder();
const b64url = (buf) => Buffer.from(buf).toString('base64url');

let googleKeys, saKeys, saPem, googleJwk;
let nextIdClaims; // claims do próximo ID token que o Google simulado devolve
let lastTokenRequest;
let drive; // id -> file
let calls;
const realFetch = globalThis.fetch;

function baseEnv(extra = {}) {
  return {
    BRAND_NAME: 'Grand Gallery Lisboa',
    FOLDER_RASCUNHOS: IDS.draft,
    FOLDER_CONTEUDO_FINAL: IDS.final,
    FOLDER_A_MELHORAR: IDS.improve,
    GOOGLE_OAUTH_CLIENT_ID: CLIENT_ID,
    GOOGLE_OAUTH_CLIENT_SECRET: CLIENT_SECRET,
    ALLOWED_EMAILS: CEO,
    GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'sa@test.iam.gserviceaccount.com', private_key: saPem }),
    ASSETS: { fetch: async () => new Response('<html>app</html>', { headers: { 'content-type': 'text/html' } }) },
    ...extra,
  };
}

async function signJwt(payload, key = googleKeys.privateKey, kid = 'k1') {
  const h = b64url(enc.encode(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' })));
  const p = b64url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(`${h}.${p}`));
  return `${h}.${p}.${b64url(sig)}`;
}

function idClaims(over = {}) {
  const now = Math.floor(Date.now() / 1000);
  return { aud: CLIENT_ID, iss: 'https://accounts.google.com', email: CEO, email_verified: true, exp: now + 3600, iat: now, ...over };
}

// Sessão válida do CEO (como se tivesse feito login).
const session = (email = CEO, env = baseEnv(), ttl) => createSessionValue(env, email, ttl);

async function req(path, { method = 'GET', body, headers = {}, token, host = HOST, env } = {}) {
  const h = new Headers(headers);
  if (token !== null) h.append('cookie', `gg_session=${token ?? (await session())}`);
  if (body !== undefined) {
    h.set('content-type', 'application/json');
    if (!h.has('x-gg-app')) h.set('x-gg-app', '1');
  }
  const r = new Request(host + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  return worker.fetch(r, env || baseEnv());
}

function addFile(f) {
  drive[f.id] = { trashed: false, createdTime: '2026-12-20T10:00:00Z', modifiedTime: '2026-12-20T10:00:00Z', ...f };
}

function seedDrive() {
  drive = {};
  for (const id of Object.values(IDS)) addFile({ id, name: id, mimeType: 'application/vnd.google-apps.folder', parents: ['ROOT'] });
  // Carrossel com legenda
  addFile({ id: 'PIECE_CAROUSEL_01', name: 'Teste carrossel', mimeType: 'application/vnd.google-apps.folder', parents: [IDS.draft], createdTime: '2026-12-21T10:00:00Z' });
  addFile({ id: 'MEDIA_C_10_00001', name: '10.jpg', mimeType: 'image/jpeg', parents: ['PIECE_CAROUSEL_01'], content: 'img10', imageMediaMetadata: { width: 1080, height: 1350 } });
  addFile({ id: 'MEDIA_C_02_00001', name: '2.jpg', mimeType: 'image/jpeg', parents: ['PIECE_CAROUSEL_01'], content: 'img2', imageMediaMetadata: { width: 1080, height: 1350 } });
  addFile({ id: 'MEDIA_C_01_00001', name: '1.jpg', mimeType: 'image/jpeg', parents: ['PIECE_CAROUSEL_01'], content: 'img1', imageMediaMetadata: { width: 1080, height: 1350 } });
  addFile({ id: 'CAPTION_C_000001', name: 'legenda.txt', mimeType: 'text/plain', parents: ['PIECE_CAROUSEL_01'], content: '\uFEFFLegenda de teste\r\nlinha 2' });
  // Reel com legenda em Google Doc
  addFile({ id: 'PIECE_REEL_00001', name: 'Teste reel', mimeType: 'application/vnd.google-apps.folder', parents: [IDS.draft], createdTime: '2026-12-22T10:00:00Z' });
  addFile({ id: 'MEDIA_R_VIDEO_01', name: 'reel.mp4', mimeType: 'video/mp4', parents: ['PIECE_REEL_00001'], content: '0123456789abcdef', videoMediaMetadata: { width: 1080, height: 1920 } });
  addFile({ id: 'CAPTION_DOC_0001', name: 'Legenda reel', mimeType: 'application/vnd.google-apps.document', parents: ['PIECE_REEL_00001'], content: 'Texto do doc' });
  // Pasta vazia e ficheiros soltos (não são peças: imagem solta, calendário, textos .md)
  addFile({ id: 'PIECE_EMPTY_0001', name: 'Vazia', mimeType: 'application/vnd.google-apps.folder', parents: [IDS.draft], createdTime: '2026-12-19T10:00:00Z' });
  addFile({ id: 'LOOSE_IMAGE_0001', name: 'solta.png', mimeType: 'image/png', parents: [IDS.draft], content: 'png', createdTime: '2026-12-18T10:00:00Z' });
  addFile({ id: 'LOOSE_CALENDAR_1', name: 'Calendario rascunho', mimeType: 'application/vnd.google-apps.spreadsheet', parents: [IDS.draft] });
  addFile({ id: 'LOOSE_MD_000001', name: 'qa.md', mimeType: 'text/markdown', parents: [IDS.draft], content: '# qa' });
  // Peças já em Conteudo final e em A melhorar (com uma nota.txt antiga) e ficheiro fora das pastas
  addFile({ id: 'PIECE_FINAL_0001', name: 'Já final', mimeType: 'application/vnd.google-apps.folder', parents: [IDS.final] });
  addFile({ id: 'MEDIA_F_00000001', name: 'f.jpg', mimeType: 'image/jpeg', parents: ['PIECE_FINAL_0001'], content: 'final' });
  addFile({ id: 'PIECE_IMPROVE_01', name: 'Para corrigir', mimeType: 'application/vnd.google-apps.folder', parents: [IDS.improve] });
  addFile({ id: 'MEDIA_I_00000001', name: 'i.jpg', mimeType: 'image/jpeg', parents: ['PIECE_IMPROVE_01'], content: 'improve' });
  addFile({ id: 'OLD_NOTE_000001', name: 'nota.txt', mimeType: 'text/plain', parents: ['PIECE_IMPROVE_01'], content: 'Nota: antiga' });
  addFile({ id: 'SECRET_FILE_0001', name: 'privado.jpg', mimeType: 'image/jpeg', parents: [IDS.other], content: 'secret' });
  // Peça apagada (lixo)
  addFile({ id: 'PIECE_TRASH_0001', name: 'No lixo', mimeType: 'application/vnd.google-apps.folder', parents: [IDS.draft], trashed: true });
}

function pick(f, fieldsParam) {
  const { content, ...meta } = f;
  return meta;
}

async function mockFetch(input, init = {}) {
  const url = new URL(typeof input === 'string' ? input : input.url);
  const method = (init.method || 'GET').toUpperCase();
  calls.push(`${method} ${url.host}${url.pathname}`);
  const headers = new Headers(init.headers || {});

  if (url.href === 'https://www.googleapis.com/oauth2/v3/certs') {
    return Response.json({ keys: [googleJwk] });
  }
  if (url.href === 'https://oauth2.googleapis.com/token') {
    const params = new URLSearchParams(init.body.toString());
    if (params.get('grant_type') === 'authorization_code') {
      lastTokenRequest = params;
      if (params.get('code') !== 'good-code' || params.get('client_secret') !== CLIENT_SECRET) {
        return Response.json({ error: 'invalid_grant' }, { status: 400 });
      }
      return Response.json({ access_token: 'user-token', id_token: await signJwt(nextIdClaims) });
    }
    assert.equal(params.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
    const [h, p, s] = params.get('assertion').split('.');
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', saKeys.publicKey, b64urlToBytes(s), enc.encode(`${h}.${p}`));
    assert.ok(ok, 'assinatura da conta de serviço válida');
    const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
    assert.equal(claims.scope, 'https://www.googleapis.com/auth/drive');
    return Response.json({ access_token: 'drive-token', expires_in: 3600 });
  }
  if (url.hostname !== 'www.googleapis.com') throw new Error('rede real bloqueada no teste: ' + url.href);
  assert.equal(headers.get('authorization'), 'Bearer drive-token');
  assert.equal(url.searchParams.get('supportsAllDrives'), 'true');

  // Upload multipart (criar nota)
  if (url.pathname === '/upload/drive/v3/files' && method === 'POST') {
    const body = init.body;
    const meta = JSON.parse(body.match(/\r\n\r\n(\{.*?\})\r\n--/s)[1]);
    const content = body.split('Content-Type: text/plain; charset=UTF-8\r\n\r\n')[1].split('\r\n--')[0];
    const id = 'NOTE_' + Math.random().toString(36).slice(2, 14).toUpperCase().padEnd(12, 'X');
    addFile({ id, name: meta.name, mimeType: meta.mimeType, parents: meta.parents, content });
    return Response.json({ id });
  }

  const list = url.pathname === '/drive/v3/files';
  if (list && method === 'GET') {
    const q = url.searchParams.get('q');
    const parents = [...q.matchAll(/'([^']+)' in parents/g)].map((m) => m[1]);
    const onlyMime = q.match(/mimeType = '([^']+)'/)?.[1];
    const files = Object.values(drive)
      .filter((f) => !f.trashed && f.parents.some((p) => parents.includes(p)))
      .filter((f) => !onlyMime || f.mimeType === onlyMime)
      .map((f) => pick(f));
    return Response.json({ files });
  }

  const m = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)(\/export)?$/);
  if (!m) return new Response('not found', { status: 404 });
  const f = drive[m[1]];
  if (!f) return new Response('not found', { status: 404 });

  if (m[2]) return new Response(f.content, { headers: { 'content-type': 'text/plain' } });

  if (method === 'GET' && url.searchParams.get('alt') === 'media') {
    const data = enc.encode(f.content || '');
    const range = headers.get('range');
    if (range) {
      const [, s, e] = range.match(/bytes=(\d*)-(\d*)/);
      const start = Number(s || 0);
      const end = e ? Number(e) : data.length - 1;
      return new Response(data.slice(start, end + 1), {
        status: 206,
        headers: { 'content-type': f.mimeType, 'content-range': `bytes ${start}-${end}/${data.length}`, 'content-length': String(end - start + 1) },
      });
    }
    return new Response(data, { headers: { 'content-type': f.mimeType, 'content-length': String(data.length) } });
  }
  if (method === 'GET') return Response.json(pick(f));

  if (method === 'PATCH') {
    const add = url.searchParams.get('addParents');
    const remove = url.searchParams.get('removeParents');
    if (remove) f.parents = f.parents.filter((p) => p !== remove);
    if (add) f.parents.push(add);
    const b = init.body ? JSON.parse(init.body) : {};
    if (b.trashed) f.trashed = true;
    return Response.json({ id: f.id, parents: f.parents });
  }
  return new Response('unsupported', { status: 400 });
}

before(async () => {
  const alg = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
  googleKeys = await crypto.subtle.generateKey(alg, true, ['sign', 'verify']);
  saKeys = await crypto.subtle.generateKey(alg, true, ['sign', 'verify']);
  googleJwk = { ...(await crypto.subtle.exportKey('jwk', googleKeys.publicKey)), kid: 'k1' };
  const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', saKeys.privateKey)).toString('base64');
  saPem = `-----BEGIN PRIVATE KEY-----\n${pkcs8.match(/.{1,64}/g).join('\n')}\n-----END PRIVATE KEY-----\n`;
  globalThis.fetch = mockFetch;
});

beforeEach(() => {
  seedDrive();
  calls = [];
  _resetAuthCaches();
  nextIdClaims = null;
  lastTokenRequest = null;
  _resetTokenCache();
});

after(() => {
  globalThis.fetch = realFetch;
});

// ---------- Login privado (Google) ----------
const getCookieFrom = (res, name) => {
  for (const c of res.headers.getSetCookie()) {
    const [kv] = c.split(';');
    const [k, ...v] = kv.split('=');
    if (k === name) return { value: v.join('='), raw: c };
  }
  return null;
};

// Faz /auth/login e devolve o que o browser levaria ao Google e de volta.
async function startLogin(env = baseEnv()) {
  const r = await req('/auth/login', { token: null, env });
  assert.equal(r.status, 302);
  const to = new URL(r.headers.get('location'));
  const state = getCookieFrom(r, 'gg_oauth');
  return { r, to, stateCookie: state };
}

async function callback(query, stateCookie, env = baseEnv()) {
  const headers = stateCookie ? { cookie: `gg_oauth=${stateCookie}` } : {};
  return req(`/auth/callback?${new URLSearchParams(query)}`, { token: null, headers, env });
}

test('sem login Google configurado: recusa tudo (fecha por defeito)', async () => {
  for (const env of [
    baseEnv({ GOOGLE_OAUTH_CLIENT_ID: '' }),
    baseEnv({ GOOGLE_OAUTH_CLIENT_SECRET: '' }),
    baseEnv({ ALLOWED_EMAILS: ' , ' }),
  ]) {
    assert.equal((await req('/api/feed', { env, token: null })).status, 503);
    const page = await req('/', { env, token: null });
    assert.equal(page.status, 503);
    assert.match(await page.text(), /Acesso privado ainda não configurado/);
    assert.equal((await req('/auth/login', { env, token: null })).status, 503);
  }
});

test('DEV_ALLOW_LOCAL só funciona em localhost', async () => {
  const env = baseEnv({ GOOGLE_OAUTH_CLIENT_ID: '', DEV_ALLOW_LOCAL: '1' });
  assert.equal((await req('/api/config', { env, token: null })).status, 503);
  assert.equal((await req('/api/config', { env, token: null, host: 'http://localhost:8787' })).status, 200);
});

test('sem sessão: API 401 e página com botão "Entrar com Google"', async () => {
  assert.equal((await req('/api/feed', { token: null })).status, 401);
  const page = await req('/', { token: null });
  assert.equal(page.status, 401);
  const html = await page.text();
  assert.match(html, /href="\/auth\/login"/);
  assert.match(html, /Entrar com Google/);
  assert.doesNotMatch(page.headers.get('content-security-policy'), /script-src/);
});

test('sessão falsa, expirada, alterada ou de email fora da lista: recusa', async () => {
  const other = baseEnv({ GOOGLE_OAUTH_CLIENT_SECRET: 'outro-segredo' });
  assert.equal((await req('/api/feed', { token: await session(CEO, other) })).status, 401, 'assinada com outra chave');
  assert.equal((await req('/api/feed', { token: await session(CEO, baseEnv(), -10) })).status, 401, 'expirada');
  assert.equal((await req('/api/feed', { token: 'abc.def' })).status, 401, 'lixo');
  const [body, sig] = (await session()).split('.');
  const tampered = Buffer.from(JSON.stringify({ v: 1, email: 'intruso@x.pt', exp: 9999999999 })).toString('base64url');
  assert.equal((await req('/api/feed', { token: `${tampered}.${sig}` })).status, 401, 'conteúdo alterado');
  assert.ok(body);
  assert.equal((await req('/api/feed', { token: await session('outra@pessoa.pt') })).status, 403, 'fora da lista');
  // Tirar o email da lista corta a sessão de imediato.
  assert.equal((await req('/api/feed', { env: baseEnv({ ALLOWED_EMAILS: 'outra@pessoa.pt' }) })).status, 403);
});

test('login Google completo: PKCE, state, nonce e cookie de sessão', async () => {
  const { r, to, stateCookie } = await startLogin();
  assert.equal(to.origin + to.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(to.searchParams.get('client_id'), CLIENT_ID);
  assert.equal(to.searchParams.get('redirect_uri'), `${HOST}/auth/callback`);
  assert.equal(to.searchParams.get('scope'), 'openid email');
  assert.equal(to.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(to.searchParams.get('state') && to.searchParams.get('nonce'));
  assert.match(stateCookie.raw, /HttpOnly/);
  assert.match(stateCookie.raw, /Secure/);
  assert.match(stateCookie.raw, /SameSite=Lax/);
  assert.ok(r.headers.get('cache-control').includes('no-store'));

  nextIdClaims = idClaims({ email: 'CEO@Example.com', nonce: to.searchParams.get('nonce') });
  const cb = await callback({ code: 'good-code', state: to.searchParams.get('state') }, stateCookie.value);
  assert.equal(cb.status, 302);
  assert.equal(cb.headers.get('location'), '/');
  // PKCE: o verificador enviado ao Google corresponde ao desafio do início.
  const verifier = lastTokenRequest.get('code_verifier');
  const digest = Buffer.from(await crypto.subtle.digest('SHA-256', enc.encode(verifier))).toString('base64url');
  assert.equal(digest, to.searchParams.get('code_challenge'));
  assert.equal(lastTokenRequest.get('redirect_uri'), `${HOST}/auth/callback`);

  const sess = getCookieFrom(cb, 'gg_session');
  assert.ok(sess && sess.value);
  assert.match(sess.raw, /HttpOnly/);
  assert.match(sess.raw, /Secure/);
  assert.equal(getCookieFrom(cb, 'gg_oauth').value, '', 'estado do login apagado');
  const feed = await req('/api/feed', { token: sess.value });
  assert.equal(feed.status, 200);
});

test('callback recusa: state trocado, sem cookie, código mau, nonce, conta não verificada, outra app, email fora da lista', async () => {
  let { to, stateCookie } = await startLogin();
  const state = to.searchParams.get('state');
  const nonce = to.searchParams.get('nonce');

  assert.equal((await callback({ code: 'good-code', state: 'outro' }, stateCookie.value)).status, 400);
  assert.equal((await callback({ code: 'good-code', state }, null)).status, 400);
  assert.equal((await callback({ error: 'access_denied', state }, stateCookie.value)).status, 403);

  nextIdClaims = idClaims({ nonce });
  assert.equal((await callback({ code: 'bad-code', state }, stateCookie.value)).status, 502);

  for (const bad of [
    idClaims({ nonce: 'outro' }),
    idClaims({ nonce, email_verified: false }),
    idClaims({ nonce, aud: 'outra-app.apps.googleusercontent.com' }),
    idClaims({ nonce, iss: 'https://evil.example' }),
    idClaims({ nonce, exp: 1000 }),
  ]) {
    nextIdClaims = bad;
    const r = await callback({ code: 'good-code', state }, stateCookie.value);
    assert.equal(r.status, 403, JSON.stringify(bad));
    assert.ok(!getCookieFrom(r, 'gg_session'), 'sem sessão');
  }

  nextIdClaims = idClaims({ nonce, email: 'intruso@gmail.com' });
  const r = await callback({ code: 'good-code', state }, stateCookie.value);
  assert.equal(r.status, 403);
  assert.match(await r.text(), /intruso@gmail\.com não tem acesso/);
  assert.ok(!getCookieFrom(r, 'gg_session'));
});

test('ID token com assinatura falsa: recusa', async () => {
  const { to, stateCookie } = await startLogin();
  const fake = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign']);
  const realKeys = googleKeys;
  googleKeys = fake; // o Google simulado passa a assinar com uma chave que não está nos certificados
  try {
    nextIdClaims = idClaims({ nonce: to.searchParams.get('nonce') });
    const r = await callback({ code: 'good-code', state: to.searchParams.get('state') }, stateCookie.value);
    assert.equal(r.status, 403);
  } finally {
    googleKeys = realKeys;
  }
});

test('sair: apaga o cookie de sessão', async () => {
  const r = await req('/auth/logout');
  assert.equal(r.status, 200);
  const c = getCookieFrom(r, 'gg_session');
  assert.equal(c.value, '');
  assert.match(c.raw, /Max-Age=0/);
});

test('login válido: abre a app com cabeçalhos de privacidade', async () => {
  const r = await req('/');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
});

// ---------- Leitura do Drive: 3 pastas ----------
const folderNames = (folders) => Object.fromEntries(Object.entries(folders).map(([k, v]) => [k, v.map((p) => p.name)]));
const where = (id) => drive[id].parents;
const move = (id, body, opts = {}) => req(`/api/pieces/${id}/move`, { method: 'POST', body, ...opts });

test('config: 3 tabs pela ordem A melhorar | Rascunhos | Conteudo final', async () => {
  const c = await (await req('/api/config')).json();
  assert.deepEqual(c.folders.map((f) => f.name), ['A melhorar', 'Rascunhos', 'Conteudo final']);
  assert.ok(!('noteMax' in c));
});

test('feed: lê as 3 pastas em direto; só subpastas de peça, nunca ficheiros soltos', async () => {
  const r = await req('/api/feed');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const { folders } = await r.json();
  assert.deepEqual(Object.keys(folders), ['improve', 'draft', 'final']);
  assert.deepEqual(folderNames(folders), {
    improve: ['Para corrigir'],
    draft: ['Teste reel', 'Teste carrossel', 'Vazia'],
    final: ['Já final'],
  });
  const [reel, carousel, empty] = folders.draft;
  assert.equal(reel.type, 'reel');
  assert.equal(reel.folder, 'draft');
  assert.equal(reel.caption, 'Texto do doc');
  assert.equal(reel.media[0].kind, 'video');
  assert.equal(carousel.type, 'carousel');
  assert.deepEqual(carousel.media.map((m) => m.name), ['1.jpg', '2.jpg', '10.jpg']);
  assert.equal(carousel.caption, 'Legenda de teste\nlinha 2');
  assert.equal(empty.type, 'empty');
  assert.ok(empty.warnings.some((w) => /Sem imagens/.test(w)));
  assert.equal(folders.final[0].folder, 'final');
  assert.equal(folders.improve[0].folder, 'improve');
  assert.equal(folders.improve[0].caption, null, 'nota.txt antiga não é legenda');
  const all = Object.values(folders).flat().map((p) => p.name);
  for (const n of ['solta.png', 'Calendario rascunho', 'qa.md', 'No lixo']) assert.ok(!all.includes(n), n);
});

test('feed reflete mudanças no Drive no pedido seguinte (sem cache)', async () => {
  await req('/api/feed');
  addFile({ id: 'PIECE_NEW_000001', name: 'Nova', mimeType: 'application/vnd.google-apps.folder', parents: [IDS.final], createdTime: '2026-12-23T10:00:00Z' });
  addFile({ id: 'MEDIA_NEW_000001', name: '01.jpg', mimeType: 'image/jpeg', parents: ['PIECE_NEW_000001'], content: 'x' });
  drive.PIECE_REEL_00001.parents = [IDS.improve];
  const { folders } = await (await req('/api/feed')).json();
  assert.equal(folders.final[0].name, 'Nova');
  assert.deepEqual(folders.improve.map((p) => p.name).sort(), ['Para corrigir', 'Teste reel']);
});

test('média: serve imagens e vídeos de peças das 3 pastas, com Range; nada de fora', async () => {
  const ok = await req('/api/media/MEDIA_C_01_00001');
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), 'img1');
  const part = await req('/api/media/MEDIA_R_VIDEO_01', { headers: { range: 'bytes=0-3' } });
  assert.equal(part.status, 206);
  assert.equal(await part.text(), '0123');
  assert.equal(part.headers.get('content-range'), 'bytes 0-3/16');
  assert.equal(await (await req('/api/media/MEDIA_F_00000001')).text(), 'final');
  assert.equal(await (await req('/api/media/MEDIA_I_00000001')).text(), 'improve');
  assert.equal((await req('/api/media/LOOSE_IMAGE_0001')).status, 404, 'solto não é peça');
  assert.equal((await req('/api/media/SECRET_FILE_0001')).status, 404);
  assert.equal((await req('/api/media/CAPTION_C_000001')).status, 404);
  assert.equal((await req('/api/media/..%2F..%2Fx')).status, 400);
});

// ---------- Mover entre as 3 pastas ----------
test('mover: cada peça vai para qualquer das outras 2 pastas (move a subpasta, não copia)', async () => {
  const steps = [
    ['draft', 'final'],
    ['final', 'improve'],
    ['improve', 'draft'],
    ['draft', 'improve'],
    ['improve', 'final'],
    ['final', 'draft'],
  ];
  for (const [from, to] of steps) {
    const r = await move('PIECE_CAROUSEL_01', { from, to });
    assert.equal(r.status, 200, `${from} -> ${to}`);
    const body = await r.json();
    assert.equal(body.from, from);
    assert.equal(body.to, to);
    assert.deepEqual(where('PIECE_CAROUSEL_01'), [IDS[to]]);
    const { folders } = await (await req('/api/feed')).json();
    assert.ok(folders[to].some((p) => p.id === 'PIECE_CAROUSEL_01'));
    assert.ok(!folders[from].some((p) => p.id === 'PIECE_CAROUSEL_01'));
  }
  assert.equal(Object.values(drive).filter((f) => f.name === 'Teste carrossel').length, 1, 'sem cópias');
  // Os slides e a legenda continuam dentro da subpasta.
  assert.deepEqual(where('MEDIA_C_01_00001'), ['PIECE_CAROUSEL_01']);
  assert.deepEqual(where('CAPTION_C_000001'), ['PIECE_CAROUSEL_01']);
});

test('mover para A melhorar: só move, sem nota e sem nota.txt', async () => {
  const before = Object.keys(drive).length;
  const r = await move('PIECE_REEL_00001', { from: 'draft', to: 'improve' });
  assert.equal(r.status, 200);
  assert.deepEqual(where('PIECE_REEL_00001'), [IDS.improve]);
  assert.equal(Object.keys(drive).length, before, 'nenhum ficheiro criado');
  assert.ok(!calls.some((c) => c.includes('/upload/')), 'nenhum upload');
});

test('Anular: o mesmo movimento ao contrário devolve a peça à pasta de onde saiu', async () => {
  await move('PIECE_FINAL_0001', { from: 'final', to: 'improve' });
  const u = await move('PIECE_FINAL_0001', { from: 'improve', to: 'final' });
  assert.equal(u.status, 200);
  assert.deepEqual(where('PIECE_FINAL_0001'), [IDS.final]);
});

test('mover recusa: destino inválido, mesma pasta, peça já mudou, ficheiro solto, pastas de sistema, fora das 3', async () => {
  assert.equal((await move('PIECE_CAROUSEL_01', { to: 'publish' })).status, 400);
  assert.equal((await move('PIECE_CAROUSEL_01', {})).status, 400);
  assert.equal((await move('PIECE_CAROUSEL_01', { to: 'final', from: 'x' })).status, 400);
  assert.equal((await move('PIECE_CAROUSEL_01', { to: 'draft' })).status, 409, 'já está lá');
  assert.equal((await move('PIECE_CAROUSEL_01', { from: 'final', to: 'improve' })).status, 409, 'a app via-a noutra pasta');
  assert.equal((await move('LOOSE_IMAGE_0001', { to: 'final' })).status, 409, 'solto não é peça');
  assert.equal((await move(IDS.draft, { to: 'final' })).status, 409, 'pasta de sistema');
  assert.equal((await move('MEDIA_C_01_00001', { to: 'final' })).status, 409, 'slide sozinho');
  assert.equal((await move('SECRET_FILE_0001', { to: 'final' })).status, 409);
  assert.deepEqual(where('PIECE_CAROUSEL_01'), [IDS.draft]);
  assert.deepEqual(where('LOOSE_IMAGE_0001'), [IDS.draft]);
  assert.deepEqual(where(IDS.draft), ['ROOT']);
});

test('rotas antigas (Gosto/Não gosto/undo) já não existem', async () => {
  assert.equal((await req('/api/pieces/PIECE_CAROUSEL_01/decision', { method: 'POST', body: { decision: 'like' } })).status, 404);
  assert.equal((await req('/api/pieces/PIECE_CAROUSEL_01/undo', { method: 'POST', body: {} })).status, 404);
  assert.deepEqual(where('PIECE_CAROUSEL_01'), [IDS.draft]);
});

test('escritas só da própria app: outra origem ou sem cabeçalho = 403; GET = 405', async () => {
  assert.equal((await move('PIECE_CAROUSEL_01', { to: 'final' }, { headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await move('PIECE_CAROUSEL_01', { to: 'final' }, { headers: { 'x-gg-app': '0' } })).status, 403);
  assert.equal((await req('/api/pieces/PIECE_CAROUSEL_01/move')).status, 405);
  assert.equal((await move('PIECE_CAROUSEL_01', { to: 'final' }, { token: null })).status, 401, 'sem login');
  assert.deepEqual(where('PIECE_CAROUSEL_01'), [IDS.draft]);
});

test('sem chave Google: erro claro, sem expor segredos', async () => {
  const r = await req('/api/feed', { env: baseEnv({ GOOGLE_SERVICE_ACCOUNT_JSON: undefined }) });
  assert.equal(r.status, 503);
  assert.match((await r.json()).error, /GOOGLE_SERVICE_ACCOUNT_JSON/);
});

test('Drive API desligada: mensagem diz exatamente o que ligar', async () => {
  const prev = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const u = new URL(typeof input === 'string' ? input : input.url);
    if (u.hostname === 'www.googleapis.com' && u.pathname === '/drive/v3/files') {
      return Response.json(
        { error: { code: 403, status: 'PERMISSION_DENIED', errors: [{ reason: 'accessNotConfigured' }], details: [{ reason: 'SERVICE_DISABLED' }] } },
        { status: 403 }
      );
    }
    return prev(input, init);
  };
  try {
    const r = await req('/api/feed');
    assert.equal(r.status, 502);
    assert.match((await r.json()).error, /Google Drive API está desligada/);
  } finally {
    globalThis.fetch = prev;
  }
});

test('modo demonstração: só em localhost', async () => {
  const env = baseEnv({ DEMO_MODE: '1' });
  assert.equal((await req('/api/feed', { env })).status, 503);
  const local = baseEnv({ DEMO_MODE: '1', GOOGLE_OAUTH_CLIENT_ID: '', DEV_ALLOW_LOCAL: '1' });
  const host = 'http://localhost:8787';
  const r = await req('/api/feed', { env: local, token: null, host });
  assert.equal(r.status, 200);
  const { folders } = await r.json();
  assert.deepEqual([folders.improve.length, folders.draft.length, folders.final.length], [1, 3, 1]);
  const id = folders.draft[0].id;
  const m = await req(`/api/pieces/${id}/move`, { method: 'POST', body: { from: 'draft', to: 'final' }, env: local, token: null, host });
  assert.equal(m.status, 200);
  const after = (await (await req('/api/feed', { env: local, token: null, host })).json()).folders;
  assert.ok(after.final.some((p) => p.id === id));
  await req(`/api/pieces/${id}/move`, { method: 'POST', body: { from: 'final', to: 'draft' }, env: local, token: null, host });
});

test('nunca chama a API da Cloudflare nem serviços de publicação', async () => {
  await req('/api/feed');
  await move('PIECE_CAROUSEL_01', { from: 'draft', to: 'final' });
  assert.ok(!calls.some((c) => /instagram|facebook|graph|api\.cloudflare\.com/i.test(c)));
});
