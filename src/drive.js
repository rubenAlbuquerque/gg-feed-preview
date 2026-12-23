// Leitura e movimento de peças no Google Drive da marca, com uma conta de serviço Google.
// Lê sempre em direto (sem cache do feed). Só mexe nas três pastas configuradas.

import { b64urlToBytes } from './auth.js';

const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
const DOC_MIME = 'application/vnd.google-apps.document';
const ID_RE = /^[A-Za-z0-9_-]{10,200}$/;
const MAX_CAPTION = 8000;
const NOTE_NAME = 'nota.txt';
const FILE_FIELDS =
  'id,name,mimeType,parents,trashed,createdTime,modifiedTime,size,' +
  'imageMediaMetadata(width,height,rotation),videoMediaMetadata(width,height,durationMillis)';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function isValidId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

const enc = new TextEncoder();

function bytesToB64url(bytes) {
  let bin = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function strToB64url(s) {
  return bytesToB64url(enc.encode(s));
}

function pemToBytes(pem) {
  const b64 = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  return b64urlToBytes(b64.replace(/\+/g, '-').replace(/\//g, '_'));
}

let tokenCache = null;

export function _resetTokenCache() {
  tokenCache = null;
}

async function getAccessToken(env) {
  const raw = env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) {
    throw new HttpError(503, 'Falta a chave da conta de serviço Google (GOOGLE_SERVICE_ACCOUNT_JSON).');
  }
  let sa;
  try {
    sa = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    throw new HttpError(503, 'A chave GOOGLE_SERVICE_ACCOUNT_JSON não é JSON válido.');
  }
  if (!sa.client_email || !sa.private_key) {
    throw new HttpError(503, 'A chave da conta de serviço Google está incompleta.');
  }
  const now = Math.floor(Date.now() / 1000);
  if (tokenCache && tokenCache.email === sa.client_email && tokenCache.exp - 120 > now) {
    return tokenCache.token;
  }

  const header = strToB64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = strToB64url(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/drive',
      aud: TOKEN_URL,
      iat: now,
      exp: now + 3600,
    })
  );
  let key;
  try {
    key = await crypto.subtle.importKey(
      'pkcs8',
      pemToBytes(sa.private_key),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign']
    );
  } catch {
    throw new HttpError(503, 'A chave privada da conta de serviço Google não é válida.');
  }
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, enc.encode(`${header}.${claims}`));
  const assertion = `${header}.${claims}.${bytesToB64url(sig)}`;

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  if (!res.ok) throw new HttpError(502, `O Google recusou a conta de serviço (${res.status}).`);
  const body = await res.json();
  tokenCache = { email: sa.client_email, token: body.access_token, exp: now + (body.expires_in || 3600) };
  return tokenCache.token;
}

// Motivo do erro dado pelo Google (ex. accessNotConfigured, SERVICE_DISABLED, insufficientFilePermissions).
export function driveErrorReason(bodyText) {
  try {
    const e = JSON.parse(bodyText).error || {};
    const reasons = [
      ...(e.errors || []).map((x) => x.reason),
      ...(e.details || []).map((x) => x.reason),
      e.status,
    ].filter(Boolean);
    return reasons.join(',');
  } catch {
    return '';
  }
}

export function driveErrorMessage(status, reason = '') {
  if (/accessNotConfigured|SERVICE_DISABLED/i.test(reason)) {
    return 'A Google Drive API está desligada no projeto da conta de serviço. Ligue-a em Google Cloud → APIs & Services → Google Drive API → Enable (pode levar alguns minutos).';
  }
  if (status === 403) return 'Sem permissão no Drive. Confirme que as pastas estão partilhadas com a conta de serviço.';
  if (status === 404) return 'Ficheiro ou pasta não encontrado no Drive.';
  if (status === 429) return 'O Drive pediu para esperar. Tente de novo dentro de momentos.';
  return `Erro do Google Drive (${status}).`;
}

const naturalCompare = (a, b) => a.localeCompare(b, 'pt', { numeric: true, sensitivity: 'base' });

export function isMedia(f) {
  return typeof f.mimeType === 'string' && (f.mimeType.startsWith('image/') || f.mimeType.startsWith('video/'));
}

function isCaptionCandidate(f) {
  const n = (f.name || '').toLowerCase();
  if (n.endsWith(NOTE_NAME)) return false;
  if (f.mimeType === DOC_MIME) return true;
  return f.mimeType === 'text/plain' || f.mimeType === 'text/markdown' || n.endsWith('.txt') || n.endsWith('.md');
}

function pickCaption(files) {
  const cands = files.filter(isCaptionCandidate);
  if (!cands.length) return null;
  const score = (f) => {
    const n = f.name.toLowerCase();
    if (n === 'legenda.txt' || n === 'legenda.md' || n === 'legenda') return 0;
    if (n.startsWith('legenda')) return 1;
    if (f.mimeType === DOC_MIME) return 3;
    return 2;
  };
  return cands.sort((a, b) => score(a) - score(b) || naturalCompare(a.name, b.name))[0];
}

function mediaView(f) {
  const meta = f.imageMediaMetadata || f.videoMediaMetadata || {};
  let width = meta.width || null;
  let height = meta.height || null;
  if (f.imageMediaMetadata && (meta.rotation === 1 || meta.rotation === 3)) [width, height] = [height, width];
  return {
    id: f.id,
    name: f.name,
    mimeType: f.mimeType,
    kind: f.mimeType.startsWith('video/') ? 'video' : 'image',
    width,
    height,
  };
}

export function classify(media) {
  if (media.length === 0) return 'empty';
  if (media.length === 1) return media[0].kind === 'video' ? 'reel' : 'post';
  return 'carousel';
}

export function pieceWarnings(media, captionState) {
  const w = [];
  if (media.length === 0) w.push('Sem imagens nem vídeo nesta pasta.');
  if (media.length > 20) w.push('Mais de 20 slides: confirmar o limite do carrossel.');
  if (captionState === 'missing') w.push('Legenda em falta (por confirmar).');
  if (captionState === 'error') w.push('Não foi possível ler a legenda.');
  return w;
}

function noteText(pieceName, note) {
  return [
    'A melhorar (Não gosto)',
    `Peça: ${pieceName}`,
    `Data: ${new Date().toISOString()}`,
    `Nota: ${note}`,
    '',
  ].join('\r\n');
}

export class DriveBackend {
  constructor(env) {
    this.env = env;
    this.ids = {
      draft: env.FOLDER_RASCUNHOS,
      final: env.FOLDER_CONTEUDO_FINAL,
      improve: env.FOLDER_A_MELHORAR,
    };
    for (const [k, v] of Object.entries(this.ids)) {
      if (!isValidId(v)) throw new HttpError(503, `Pasta do Drive não configurada (${k}).`);
    }
  }

  get mode() {
    return 'drive';
  }

  async api(path, { method = 'GET', params = {}, body, headers = {}, raw = false, base = DRIVE } = {}) {
    const token = await getAccessToken(this.env);
    const u = new URL(base + path);
    u.searchParams.set('supportsAllDrives', 'true');
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    const res = await fetch(u.toString(), {
      method,
      headers: { authorization: `Bearer ${token}`, ...headers },
      body,
    });
    if (raw) return res;
    if (!res.ok) {
      const reason = driveErrorReason(await res.text().catch(() => ''));
      console.error('drive_error', res.status, reason);
      throw new HttpError(res.status === 404 ? 404 : 502, driveErrorMessage(res.status, reason));
    }
    if (res.status === 204) return null;
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  async list(q) {
    const out = [];
    let pageToken;
    do {
      const params = {
        q,
        fields: `nextPageToken,files(${FILE_FIELDS})`,
        pageSize: '1000',
        includeItemsFromAllDrives: 'true',
        corpora: 'allDrives',
      };
      if (pageToken) params.pageToken = pageToken;
      const body = await this.api('/files', { params });
      out.push(...(body.files || []));
      pageToken = body.nextPageToken;
    } while (pageToken);
    return out;
  }

  async getMeta(id) {
    if (!isValidId(id)) throw new HttpError(400, 'Identificador inválido.');
    return this.api(`/files/${id}`, { params: { fields: FILE_FIELDS } });
  }

  async readCaption(f) {
    const res =
      f.mimeType === DOC_MIME
        ? await this.api(`/files/${f.id}/export`, { params: { mimeType: 'text/plain' }, raw: true })
        : await this.api(`/files/${f.id}`, { params: { alt: 'media' }, raw: true });
    if (!res.ok) throw new HttpError(502, driveErrorMessage(res.status));
    let text = await res.text();
    text = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim();
    return text.length > MAX_CAPTION ? text.slice(0, MAX_CAPTION) : text;
  }

  async listPieces() {
    const top = await this.list(`'${this.ids.draft}' in parents and trashed = false`);
    const folders = top.filter((f) => f.mimeType === FOLDER_MIME);
    const loose = top.filter(isMedia);

    const children = new Map(folders.map((f) => [f.id, []]));
    for (let i = 0; i < folders.length; i += 25) {
      const chunk = folders.slice(i, i + 25);
      const q = `(${chunk.map((f) => `'${f.id}' in parents`).join(' or ')}) and trashed = false`;
      for (const f of await this.list(q)) {
        for (const p of f.parents || []) if (children.has(p)) children.get(p).push(f);
      }
    }

    const folderPieces = await Promise.all(
      folders.map(async (folder) => {
        const files = children.get(folder.id);
        const media = files.filter(isMedia).sort((a, b) => naturalCompare(a.name, b.name)).map(mediaView);
        const capFile = pickCaption(files);
        let caption = null;
        let captionState = 'missing';
        if (capFile) {
          try {
            caption = await this.readCaption(capFile);
            captionState = caption ? 'ok' : 'missing';
          } catch {
            captionState = 'error';
          }
        }
        const times = [folder.modifiedTime, ...files.map((f) => f.modifiedTime)].filter(Boolean).sort();
        return {
          id: folder.id,
          name: folder.name,
          source: 'folder',
          type: classify(media),
          createdTime: folder.createdTime,
          modifiedTime: times[times.length - 1] || folder.modifiedTime,
          caption,
          media,
          warnings: pieceWarnings(media, captionState),
        };
      })
    );

    const loosePieces = loose.map((f) => {
      const media = [mediaView(f)];
      return {
        id: f.id,
        name: f.name,
        source: 'file',
        type: classify(media),
        createdTime: f.createdTime,
        modifiedTime: f.modifiedTime,
        caption: null,
        media,
        warnings: [...pieceWarnings(media, 'missing'), 'Ficheiro solto: para juntar legenda, ponha-o numa subpasta.'],
      };
    });

    return [...folderPieces, ...loosePieces].sort((a, b) =>
      String(b.createdTime || '').localeCompare(String(a.createdTime || ''))
    );
  }

  // Só serve ficheiros que estão em Rascunhos (soltos ou numa subpasta de Rascunhos).
  async assertMediaInDrafts(id) {
    const meta = await this.getMeta(id);
    if (meta.trashed || !isMedia(meta)) throw new HttpError(404, 'Não encontrado.');
    const parents = meta.parents || [];
    if (parents.includes(this.ids.draft)) return meta;
    for (const p of parents) {
      if (!isValidId(p)) continue;
      const pm = await this.getMeta(p).catch(() => null);
      if (pm && !pm.trashed && pm.mimeType === FOLDER_MIME && (pm.parents || []).includes(this.ids.draft)) return meta;
    }
    throw new HttpError(404, 'Não encontrado.');
  }

  async media(id, request) {
    await this.assertMediaInDrafts(id);
    const headers = {};
    const range = request.headers.get('range');
    if (range && /^bytes=\d*-\d*$/.test(range)) headers.range = range;
    const res = await this.api(`/files/${id}`, { params: { alt: 'media' }, headers, raw: true });
    if (!(res.status === 200 || res.status === 206)) {
      if (res.status === 416) return new Response(null, { status: 416 });
      throw new HttpError(502, driveErrorMessage(res.status));
    }
    const out = new Headers();
    for (const h of ['content-type', 'content-length', 'content-range', 'etag', 'last-modified']) {
      const v = res.headers.get(h);
      if (v) out.set(h, v);
    }
    out.set('accept-ranges', 'bytes');
    out.set('cache-control', 'private, max-age=300');
    return new Response(res.body, { status: res.status, headers: out });
  }

  async createText(name, content, parentId) {
    const boundary = 'gg' + crypto.randomUUID().replace(/-/g, '');
    const metadata = JSON.stringify({ name, parents: [parentId], mimeType: 'text/plain' });
    const body =
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n` +
      `--${boundary}\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${content}\r\n` +
      `--${boundary}--`;
    const created = await this.api('/files', {
      base: UPLOAD,
      method: 'POST',
      params: { uploadType: 'multipart', fields: 'id' },
      headers: { 'content-type': `multipart/related; boundary=${boundary}` },
      body,
    });
    return created.id;
  }

  async move(id, from, to) {
    await this.api(`/files/${id}`, {
      method: 'PATCH',
      params: { addParents: to, removeParents: from, fields: 'id,parents' },
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
  }

  async decide(id, decision, note) {
    const meta = await this.getMeta(id);
    if (meta.trashed || !(meta.parents || []).includes(this.ids.draft)) {
      throw new HttpError(409, 'Esta peça já não está em Rascunhos.');
    }
    const isFolder = meta.mimeType === FOLDER_MIME;
    if (!isFolder && !isMedia(meta)) throw new HttpError(400, 'Isto não é uma peça.');
    const dest = decision === 'like' ? this.ids.final : this.ids.improve;

    let noteId = null;
    if (decision === 'dislike' && isFolder) {
      noteId = await this.createText(NOTE_NAME, noteText(meta.name, note), meta.id);
    }
    await this.move(meta.id, this.ids.draft, dest);
    if (decision === 'dislike' && !isFolder) {
      noteId = await this.createText(`${meta.name} - ${NOTE_NAME}`, noteText(meta.name, note), this.ids.improve);
    }
    return {
      id: meta.id,
      decision,
      destination: decision === 'like' ? 'Conteudo final' : 'A melhorar',
      noteId,
    };
  }

  async undo(id, noteId) {
    const meta = await this.getMeta(id);
    const parents = meta.parents || [];
    const from = parents.find((p) => p === this.ids.final || p === this.ids.improve);
    if (meta.trashed || !from) throw new HttpError(409, 'A peça já não está em Conteudo final nem em A melhorar.');
    if (noteId) {
      const nm = await this.getMeta(noteId).catch(() => null);
      const np = nm?.parents || [];
      if (nm && !nm.trashed && nm.name.endsWith(NOTE_NAME) && (np.includes(id) || np.includes(this.ids.improve))) {
        await this.api(`/files/${noteId}`, {
          method: 'PATCH',
          params: { fields: 'id' },
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ trashed: true }),
        });
      }
    }
    await this.move(id, from, this.ids.draft);
    return { id, restored: true };
  }
}
