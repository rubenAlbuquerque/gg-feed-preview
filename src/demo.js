// Modo demonstração: só funciona em localhost, sem Drive.
// Imagens geradas com o texto "Exemplo". Nenhum dado real de evento (sala, preço, data, DJ...).

import { HttpError, classify, pieceWarnings } from './drive.js';

const PALETTES = [
  ['#1f1c2c', '#928dab'],
  ['#0f2027', '#2c5364'],
  ['#3a1c71', '#d76d77'],
  ['#232526', '#414345'],
  ['#42275a', '#734b6d'],
];

function svg(label, n, total, palette, w = 1080, h = 1350) {
  const [a, b] = palette;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
<rect width="100%" height="100%" fill="url(#g)"/>
<text x="50%" y="46%" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="72" fill="#fff" opacity="0.92">${label}</text>
<text x="50%" y="54%" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-size="44" fill="#fff" opacity="0.7">slide ${n} de ${total} · exemplo</text>
</svg>`;
}

const LONG_CAPTION =
  'Texto de exemplo. A legenda real vem do ficheiro legenda.txt dentro da subpasta da peça, em Rascunhos.\n\n' +
  'Segunda linha para testar quebras de linha e o botão "mais". Este texto não tem dados de evento.';

function makePieces() {
  const now = Date.now();
  const defs = [
    { name: 'Exemplo 01 - carrossel', slides: 4, caption: LONG_CAPTION, ratio: [1080, 1350] },
    { name: 'Exemplo 02 - imagem única', slides: 1, caption: 'Legenda curta de exemplo.', ratio: [1080, 1080] },
    { name: 'Exemplo 03 - sem legenda', slides: 2, caption: null, ratio: [1080, 1350] },
  ];
  const media = new Map();
  const pieces = defs.map((d, i) => {
    const id = `demo-piece-${String(i + 1).padStart(4, '0')}`;
    const items = [];
    for (let s = 1; s <= d.slides; s++) {
      const mid = `demo-media-${i + 1}-${String(s).padStart(4, '0')}`;
      media.set(mid, svg(`Exemplo ${i + 1}`, s, d.slides, PALETTES[(i + s) % PALETTES.length], ...d.ratio));
      items.push({ id: mid, name: `${String(s).padStart(2, '0')}.svg`, mimeType: 'image/svg+xml', kind: 'image', width: d.ratio[0], height: d.ratio[1] });
    }
    return {
      id,
      name: d.name,
      source: 'folder',
      type: classify(items),
      createdTime: new Date(now - i * 3600_000).toISOString(),
      modifiedTime: new Date(now - i * 3600_000).toISOString(),
      caption: d.caption,
      media: items,
      warnings: pieceWarnings(items, d.caption ? 'ok' : 'missing'),
      _where: 'draft',
    };
  });
  return { pieces, media };
}

export class DemoBackend {
  constructor() {
    const { pieces, media } = makePieces();
    this.pieces = pieces;
    this.mediaStore = media;
    this.notes = new Map();
  }

  get mode() {
    return 'demo';
  }

  async listPieces() {
    return this.pieces
      .filter((p) => p._where === 'draft')
      .map(({ _where, ...p }) => p)
      .sort((a, b) => b.createdTime.localeCompare(a.createdTime));
  }

  async media(id) {
    const body = this.mediaStore.get(id);
    if (!body) throw new HttpError(404, 'Não encontrado.');
    return new Response(body, { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'private, max-age=300' } });
  }

  async decide(id, decision, note) {
    const p = this.pieces.find((x) => x.id === id);
    if (!p || p._where !== 'draft') throw new HttpError(409, 'Esta peça já não está em Rascunhos.');
    p._where = decision === 'like' ? 'final' : 'improve';
    let noteId = null;
    if (decision === 'dislike') {
      noteId = `demo-note-${id}`;
      this.notes.set(noteId, note);
    }
    return { id, decision, destination: decision === 'like' ? 'Conteudo final' : 'A melhorar', noteId };
  }

  async undo(id, noteId) {
    const p = this.pieces.find((x) => x.id === id);
    if (!p || p._where === 'draft') throw new HttpError(409, 'A peça já não está em Conteudo final nem em A melhorar.');
    if (noteId) this.notes.delete(noteId);
    p._where = 'draft';
    return { id, restored: true };
  }
}
