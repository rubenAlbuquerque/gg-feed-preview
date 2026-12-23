// Modo demonstração: só funciona em localhost, sem Drive.
// Imagens geradas com o texto "Exemplo". Nenhum dado real de evento (sala, preço, data, DJ...).

import { FOLDER_KEYS, FOLDER_NAMES, HttpError, classify, isFolderKey, pieceWarnings } from './drive.js';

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
    { name: 'Exemplo 01 - carrossel', slides: 4, caption: LONG_CAPTION, ratio: [1080, 1350], folder: 'draft' },
    { name: 'Exemplo 02 - imagem única', slides: 1, caption: 'Legenda curta de exemplo.', ratio: [1080, 1080], folder: 'draft' },
    { name: 'Exemplo 03 - sem legenda', slides: 2, caption: null, ratio: [1080, 1350], folder: 'draft' },
    { name: 'Exemplo 04 - carrossel pronto', slides: 3, caption: 'Exemplo já em Conteudo final.', ratio: [1080, 1350], folder: 'final' },
    { name: 'Exemplo 05 - para corrigir', slides: 2, caption: 'Exemplo em A melhorar.', ratio: [1080, 1080], folder: 'improve' },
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
      type: classify(items),
      createdTime: new Date(now - i * 3600_000).toISOString(),
      modifiedTime: new Date(now - i * 3600_000).toISOString(),
      caption: d.caption,
      media: items,
      warnings: pieceWarnings(items, d.caption ? 'ok' : 'missing'),
      folder: d.folder,
    };
  });
  return { pieces, media };
}

export class DemoBackend {
  constructor() {
    const { pieces, media } = makePieces();
    this.pieces = pieces;
    this.mediaStore = media;
  }

  get mode() {
    return 'demo';
  }

  async listAll() {
    const out = Object.fromEntries(FOLDER_KEYS.map((k) => [k, []]));
    for (const p of this.pieces) out[p.folder].push({ ...p });
    for (const k of FOLDER_KEYS) out[k].sort((a, b) => b.createdTime.localeCompare(a.createdTime));
    return out;
  }

  async media(id) {
    const body = this.mediaStore.get(id);
    if (!body) throw new HttpError(404, 'Não encontrado.');
    return new Response(body, { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'private, max-age=300' } });
  }

  async movePiece(id, to, expectedFrom = null) {
    if (!isFolderKey(to)) throw new HttpError(400, 'Pasta de destino inválida.');
    const p = this.pieces.find((x) => x.id === id);
    if (!p) throw new HttpError(409, 'Esta peça não está em nenhuma das 3 pastas.');
    const from = p.folder;
    if (expectedFrom && expectedFrom !== from) throw new HttpError(409, `Esta peça já está em ${FOLDER_NAMES[from]}. Atualize o feed.`);
    if (from === to) throw new HttpError(409, `Esta peça já está em ${FOLDER_NAMES[to]}.`);
    p.folder = to;
    return { id, from, to, fromName: FOLDER_NAMES[from], toName: FOLDER_NAMES[to] };
  }
}
