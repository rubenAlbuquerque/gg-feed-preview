// Pedidos à API do próprio Worker. Erros de sessão (login expirado) ficam marcados.

export async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(path, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...opts,
      headers: {
        'x-gg-app': '1',
        ...(opts.body ? { 'content-type': 'application/json' } : {}),
        ...(opts.headers || {}),
      },
    });
  } catch {
    throw Object.assign(new Error('Sem ligação ou sessão expirada.'), { session: true });
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* resposta sem JSON, p. ex. página de login */
  }
  if (!res.ok || data == null) {
    const err = new Error(data?.error || `Erro ${res.status}`);
    err.session = res.status === 401 || res.status === 403 || data == null;
    throw err;
  }
  return data;
}

export const mediaUrl = (id) => `/api/media/${encodeURIComponent(id)}`;

export const pieceSig = (p) => JSON.stringify([p.modifiedTime, p.caption, p.media.map((m) => m.id), p.warnings]);

export const TYPE_LABEL = { carousel: 'Carrossel', reel: 'Reel', post: 'Imagem', empty: 'Vazia' };

// Histórico de decisões: só neste telemóvel.
const HISTORY_KEY = 'gg-feed-history-v1';

export function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY)) || [];
  } catch {
    return [];
  }
}

export function saveHistory(list) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 100)));
  } catch {
    /* sem espaço */
  }
}
