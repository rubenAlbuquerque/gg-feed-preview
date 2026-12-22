// Testes com um Google Drive e um Cloudflare Access simulados (nada real é tocado).
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { _resetJwksCache, b64urlToBytes } from '../src/auth.js';
import { _resetTokenCache } from '../src/drive.js';

const TEAM = 'https://gg-test.cloudflareaccess.com';
const AUD = 'aud-test-123';
const CEO = 'ceo@example.com';
const IDS = {
  draft: 'DRAFT_FOLDER_0001',
  final: 'FINAL_FOLDER_0001',
  improve: 'IMPROVE_FOLDER_01',
  other: 'OTHER_FOLDER_0001',
};
const enc = new TextEncoder();
const b64url = (buf) => Buffer.from(buf).toString('base64url');

let accessKeys, saKeys, saPem, accessJwk;
let drive; // id -> file
let calls;
const realFetch = globalThis.fetch;

function baseEnv(extra = {}) {
  return {
    BRAND_NAME: 'Grand Gallery Lisboa',
    FOLDER_RASCUNHOS: IDS.draft,
    FOLDER_CONTEUDO_FINAL: IDS.final,
    FOLDER_A_MELHORAR: IDS.improve,
    ACCESS_TEAM_DOMAIN: TEAM,
    ACCESS_AUD: AUD,
    ALLOWED_EMAILS: CEO,
    GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: 'sa@test.iam.gserviceaccount.com', private_key: saPem }),
    ASSETS: { fetch: async () => new Response('<html>app</html>', { headers: { 'content-type': 'text/html' } }) },
    ...extra,
  };
}

async function signJwt(payload, key = accessKeys.privateKey, kid = 'k1') {
  const h = b64url(enc.encode(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' })));
  const p = b64url(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(`${h}.${p}`));
  return `${h}.${p}.${b64url(sig)}`;
}

async function accessToken(over = {}) {
  const now = Math.floor(Date.now() / 1000);
  return signJwt({ aud: [AUD], iss: TEAM, email: CEO, exp: now + 3600, iat: now, ...over });
}

async function req(path, { method = 'GET', body, headers = {}, token, host = 'https://gg-feed-preview.example.workers.dev', env } = {}) {
  const h = new Headers(headers);
  if (token !== null) h.set('Cf-Access-Jwt-Assertion', token ?? (await accessToken()));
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
  // Pasta vazia e ficheiro solto
  addFile({ id: 'PIECE_EMPTY_0001', name: 'Vazia', mimeType: 'application/vnd.google-apps.folder', parents: [IDS.draft], createdTime: '2026-12-19T10:00:00Z' });
  addFile({ id: 'LOOSE_IMAGE_0001', name: 'solta.png', mimeType: 'image/png', parents: [IDS.draft], content: 'png', createdTime: '2026-12-18T10:00:00Z' });
  // Peça já em Conteudo final e ficheiro fora das pastas
  addFile({ id: 'PIECE_FINAL_0001', name: 'Já final', mimeType: 'application/vnd.google-apps.folder', parents: [IDS.final] });
  addFile({ id: 'MEDIA_F_00000001', name: 'f.jpg', mimeType: 'image/jpeg', parents: ['PIECE_FINAL_0001'], content: 'final' });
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

  if (url.href === `${TEAM}/cdn-cgi/access/certs`) {
    return Response.json({ keys: [accessJwk] });
  }
  if (url.href === 'https://oauth2.googleapis.com/token') {
    const params = new URLSearchParams(init.body.toString());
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
    const files = Object.values(drive)
      .filter((f) => !f.trashed && f.parents.some((p) => parents.includes(p)))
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
  accessKeys = await crypto.subtle.generateKey(alg, true, ['sign', 'verify']);
  saKeys = await crypto.subtle.generateKey(alg, true, ['sign', 'verify']);
  accessJwk = { ...(await crypto.subtle.exportKey('jwk', accessKeys.publicKey)), kid: 'k1' };
  const pkcs8 = Buffer.from(await crypto.subtle.exportKey('pkcs8', saKeys.privateKey)).toString('base64');
  saPem = `-----BEGIN PRIVATE KEY-----\n${pkcs8.match(/.{1,64}/g).join('\n')}\n-----END PRIVATE KEY-----\n`;
  globalThis.fetch = mockFetch;
});

beforeEach(() => {
  seedDrive();
  calls = [];
  _resetJwksCache();
  _resetTokenCache();
});

after(() => {
  globalThis.fetch = realFetch;
});

// ---------- Login privado ----------
test('sem Access configurado: recusa tudo (fecha por defeito)', async () => {
  const env = baseEnv({ ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '' });
  const api = await req('/api/feed', { env, token: null });
  assert.equal(api.status, 503);
  const page = await req('/', { env, token: null });
  assert.equal(page.status, 503);
  assert.match(await page.text(), /Acesso privado/);
});

test('DEV_ALLOW_LOCAL só funciona em localhost', async () => {
  const env = baseEnv({ ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_ALLOW_LOCAL: '1' });
  assert.equal((await req('/api/config', { env, token: null })).status, 503);
  assert.equal((await req('/api/config', { env, token: null, host: 'http://localhost:8787' })).status, 200);
});

test('sem token: 401; token de outra app, expirado, de outro email ou com assinatura falsa: 403', async () => {
  assert.equal((await req('/api/feed', { token: null })).status, 401);
  assert.equal((await req('/api/feed', { token: await accessToken({ aud: ['outra-app'] }) })).status, 403);
  assert.equal((await req('/api/feed', { token: await accessToken({ exp: 1000 }) })).status, 403);
  assert.equal((await req('/api/feed', { token: await accessToken({ email: 'outra@pessoa.pt' }) })).status, 403);
  assert.equal((await req('/api/feed', { token: await accessToken({ iss: 'https://evil.cloudflareaccess.com' }) })).status, 403);
  const fake = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign']);
  const now = Math.floor(Date.now() / 1000);
  const forged = await signJwt({ aud: [AUD], iss: TEAM, email: CEO, exp: now + 60 }, fake.privateKey);
  assert.equal((await req('/api/feed', { token: forged })).status, 403);
});

test('lista de emails vazia: recusa', async () => {
  assert.equal((await req('/api/feed', { env: baseEnv({ ALLOWED_EMAILS: '' }) })).status, 503);
});

test('login válido: abre a app com cabeçalhos de privacidade', async () => {
  const r = await req('/');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/);
});

// ---------- Leitura do Drive ----------
test('feed: lê Rascunhos em direto, classifica carrossel/reel/imagem e ordena slides', async () => {
  const r = await req('/api/feed');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const { pieces } = await r.json();
  assert.deepEqual(pieces.map((p) => p.name), ['Teste reel', 'Teste carrossel', 'Vazia', 'solta.png']);
  const [reel, carousel, empty, loose] = pieces;
  assert.equal(reel.type, 'reel');
  assert.equal(reel.caption, 'Texto do doc');
  assert.equal(reel.media[0].kind, 'video');
  assert.equal(carousel.type, 'carousel');
  assert.deepEqual(carousel.media.map((m) => m.name), ['1.jpg', '2.jpg', '10.jpg']);
  assert.equal(carousel.caption, 'Legenda de teste\nlinha 2');
  assert.equal(empty.type, 'empty');
  assert.ok(empty.warnings.some((w) => /Sem imagens/.test(w)));
  assert.equal(loose.type, 'post');
  assert.ok(!pieces.some((p) => p.name === 'Já final' || p.name === 'No lixo'));
});

test('feed reflete mudanças no Drive no pedido seguinte (sem cache)', async () => {
  await req('/api/feed');
  addFile({ id: 'PIECE_NEW_000001', name: 'Nova', mimeType: 'application/vnd.google-apps.folder', parents: [IDS.draft], createdTime: '2026-12-23T10:00:00Z' });
  addFile({ id: 'MEDIA_NEW_000001', name: '01.jpg', mimeType: 'image/jpeg', parents: ['PIECE_NEW_000001'], content: 'x' });
  const { pieces } = await (await req('/api/feed')).json();
  assert.equal(pieces[0].name, 'Nova');
});

test('média: serve só ficheiros dentro de Rascunhos, com suporte a Range para vídeo', async () => {
  const ok = await req('/api/media/MEDIA_C_01_00001');
  assert.equal(ok.status, 200);
  assert.equal(await ok.text(), 'img1');
  const part = await req('/api/media/MEDIA_R_VIDEO_01', { headers: { range: 'bytes=0-3' } });
  assert.equal(part.status, 206);
  assert.equal(await part.text(), '0123');
  assert.equal(part.headers.get('content-range'), 'bytes 0-3/16');
  assert.equal((await req('/api/media/LOOSE_IMAGE_0001')).status, 200);
  assert.equal((await req('/api/media/SECRET_FILE_0001')).status, 404);
  assert.equal((await req('/api/media/MEDIA_F_00000001')).status, 404);
  assert.equal((await req('/api/media/CAPTION_C_000001')).status, 404);
  assert.equal((await req('/api/media/..%2F..%2Fx')).status, 400);
});

// ---------- Gosto / Não gosto / Anular ----------
test('Gosto: move a subpasta para Conteudo final (move, não copia)', async () => {
  const r = await req('/api/pieces/PIECE_CAROUSEL_01/decision', { method: 'POST', body: { decision: 'like' } });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.destination, 'Conteudo final');
  assert.deepEqual(drive.PIECE_CAROUSEL_01.parents, [IDS.final]);
  assert.equal(Object.values(drive).filter((f) => f.name === 'Teste carrossel').length, 1);
  const { pieces } = await (await req('/api/feed')).json();
  assert.ok(!pieces.some((p) => p.id === 'PIECE_CAROUSEL_01'));
});

test('Não gosto: exige nota curta, grava nota.txt dentro da peça e move para A melhorar', async () => {
  assert.equal((await req('/api/pieces/PIECE_REEL_00001/decision', { method: 'POST', body: { decision: 'dislike' } })).status, 400);
  assert.equal((await req('/api/pieces/PIECE_REEL_00001/decision', { method: 'POST', body: { decision: 'dislike', note: '   ' } })).status, 400);
  assert.equal((await req('/api/pieces/PIECE_REEL_00001/decision', { method: 'POST', body: { decision: 'dislike', note: 'x'.repeat(141) } })).status, 400);
  assert.deepEqual(drive.PIECE_REEL_00001.parents, [IDS.draft], 'nada mexe sem nota válida');

  const r = await req('/api/pieces/PIECE_REEL_00001/decision', { method: 'POST', body: { decision: 'dislike', note: 'Som alto demais no início' } });
  assert.equal(r.status, 200);
  const { noteId, destination } = await r.json();
  assert.equal(destination, 'A melhorar');
  assert.deepEqual(drive.PIECE_REEL_00001.parents, [IDS.improve]);
  assert.equal(drive[noteId].name, 'nota.txt');
  assert.deepEqual(drive[noteId].parents, ['PIECE_REEL_00001']);
  assert.match(drive[noteId].content, /Nota: Som alto demais no início/);
});

test('Não gosto num ficheiro solto: nota fica ao lado, em A melhorar', async () => {
  const r = await req('/api/pieces/LOOSE_IMAGE_0001/decision', { method: 'POST', body: { decision: 'dislike', note: 'Imagem escura' } });
  const { noteId } = await r.json();
  assert.deepEqual(drive.LOOSE_IMAGE_0001.parents, [IDS.improve]);
  assert.equal(drive[noteId].name, 'solta.png - nota.txt');
  assert.deepEqual(drive[noteId].parents, [IDS.improve]);
});

test('Anular: volta a Rascunhos e manda a nota para o lixo', async () => {
  const r = await req('/api/pieces/PIECE_REEL_00001/decision', { method: 'POST', body: { decision: 'dislike', note: 'Teste' } });
  const { noteId } = await r.json();
  const u = await req('/api/pieces/PIECE_REEL_00001/undo', { method: 'POST', body: { noteId } });
  assert.equal(u.status, 200);
  assert.deepEqual(drive.PIECE_REEL_00001.parents, [IDS.draft]);
  assert.equal(drive[noteId].trashed, true);
  const { pieces } = await (await req('/api/feed')).json();
  assert.ok(pieces.some((p) => p.id === 'PIECE_REEL_00001'));
});

test('não mexe em peças fora de Rascunhos nem em pastas de sistema', async () => {
  assert.equal((await req('/api/pieces/PIECE_FINAL_0001/decision', { method: 'POST', body: { decision: 'like' } })).status, 409);
  assert.equal((await req(`/api/pieces/${IDS.draft}/decision`, { method: 'POST', body: { decision: 'like' } })).status, 409);
  assert.equal((await req('/api/pieces/SECRET_FILE_0001/undo', { method: 'POST', body: {} })).status, 409);
  assert.equal((await req('/api/pieces/PIECE_CAROUSEL_01/decision', { method: 'POST', body: { decision: 'publish' } })).status, 400);
});

test('escritas só da própria app: outra origem ou sem cabeçalho = 403; GET = 405', async () => {
  assert.equal((await req('/api/pieces/PIECE_CAROUSEL_01/decision', { method: 'POST', body: { decision: 'like' }, headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await req('/api/pieces/PIECE_CAROUSEL_01/decision', { method: 'POST', body: { decision: 'like' }, headers: { 'x-gg-app': '0' } })).status, 403);
  assert.equal((await req('/api/pieces/PIECE_CAROUSEL_01/decision')).status, 405);
  assert.deepEqual(drive.PIECE_CAROUSEL_01.parents, [IDS.draft]);
});

test('sem chave Google: erro claro, sem expor segredos', async () => {
  const r = await req('/api/feed', { env: baseEnv({ GOOGLE_SERVICE_ACCOUNT_JSON: undefined }) });
  assert.equal(r.status, 503);
  assert.match((await r.json()).error, /GOOGLE_SERVICE_ACCOUNT_JSON/);
});

test('modo demonstração: só em localhost', async () => {
  const env = baseEnv({ DEMO_MODE: '1' });
  assert.equal((await req('/api/feed', { env })).status, 503);
  const local = baseEnv({ DEMO_MODE: '1', ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '', DEV_ALLOW_LOCAL: '1' });
  const r = await req('/api/feed', { env: local, token: null, host: 'http://localhost:8787' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).pieces.length, 3);
});

test('nunca chama a API da Cloudflare nem serviços de publicação', async () => {
  await req('/api/feed');
  await req('/api/pieces/PIECE_CAROUSEL_01/decision', { method: 'POST', body: { decision: 'like' } });
  assert.ok(!calls.some((c) => /instagram|facebook|graph|api\.cloudflare\.com/i.test(c)));
});
