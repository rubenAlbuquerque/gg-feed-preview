// Pré-visualização privada: 3 tabs, uma por pasta do Drive (A melhorar | Rascunhos | Conteudo final).
// Cada peça tem 2 botões com o nome das outras duas pastas; um toque move a subpasta inteira.
// Sem publicar, partilhar, agendar ou comentar. Mover para Conteudo final não é publicar.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, pieceSig } from './api.js';
import PieceCard from './components/PieceCard.jsx';
import Toast from './components/Toast.jsx';
import Icon, { FOLDER_ICON } from './components/Icons.jsx';
import Viewer from './components/Viewer.jsx';

const FOLDERS = [
  { key: 'improve', name: 'A melhorar' },
  { key: 'draft', name: 'Rascunhos' },
  { key: 'final', name: 'Conteudo final' },
];
const DEFAULT_CONFIG = { brandName: 'Grand Gallery Lisboa', pollSeconds: 15, mode: 'drive', folders: FOLDERS };
const EMPTY_TEXT = {
  improve: 'Nada em A melhorar.',
  draft: 'Sem rascunhos para rever.',
  final: 'Nada em Conteudo final.',
};

const without = (set, id) => {
  if (!set.has(id)) return set;
  const n = new Set(set);
  n.delete(id);
  return n;
};
const withId = (set, id) => (set.has(id) ? set : new Set(set).add(id));
const byNewest = (a, b) => String(b.createdTime || '').localeCompare(String(a.createdTime || ''));

// Muda a peça de lista neste ecrã, sem esperar pela próxima leitura do Drive.
function relocate(lists, id, from, to) {
  const piece = lists?.[from]?.find((p) => p.id === id);
  if (!piece) return lists;
  return {
    ...lists,
    [from]: lists[from].filter((p) => p.id !== id),
    [to]: [{ ...piece, folder: to }, ...lists[to].filter((p) => p.id !== id)].sort(byNewest),
  };
}

export default function App() {
  const [config, setConfig] = useState(DEFAULT_CONFIG);
  const [lists, setLists] = useState(null); // null = ainda não carregou
  const [tab, setTab] = useState('draft');
  const [leaving, setLeaving] = useState(() => new Set());
  const [gone, setGone] = useState(() => new Set());
  const [newIds, setNewIds] = useState(() => new Set());
  const [banner, setBanner] = useState(null);
  const [toast, setToast] = useState(null);
  const [viewer, setViewer] = useState(null);
  const [muted, setMuted] = useState(true);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [loading, setLoading] = useState(false);

  const loadingRef = useRef(false);
  const againRef = useRef(false);
  const epochRef = useRef(0); // sobe a cada movimento: leituras antigas do Drive são ignoradas
  const knownRef = useRef(null);

  const loadFeed = useCallback(async () => {
    if (loadingRef.current) {
      againRef.current = true;
      return;
    }
    loadingRef.current = true;
    setLoading(true);
    const epoch = epochRef.current;
    try {
      const data = await api('/api/feed');
      if (epoch !== epochRef.current) {
        againRef.current = true; // houve um movimento a meio: ler outra vez
        return;
      }
      const next = data.folders || {};
      const all = Object.values(next).flat();
      const prev = knownRef.current;
      if (prev) {
        const fresh = all.filter((p) => prev.get(p.id) !== pieceSig(p)).map((p) => p.id);
        if (fresh.length) setNewIds((s) => new Set([...s, ...fresh]));
      }
      knownRef.current = new Map(all.map((p) => [p.id, pieceSig(p)]));
      setLists(next);
      setBanner(null);
      setUpdatedAt(new Date());
    } catch (e) {
      setBanner({ message: e.message, session: e.session });
    } finally {
      loadingRef.current = false;
      setLoading(false);
      if (againRef.current) {
        againRef.current = false;
        setTimeout(loadFeed, 0);
      }
    }
  }, []);

  // Arranque: configuração e primeira leitura
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const c = await api('/api/config');
        if (!cancelled) setConfig((x) => ({ ...x, ...c }));
      } catch (e) {
        if (!cancelled) setBanner({ message: e.message, session: e.session });
      }
      if (!cancelled) loadFeed();
    })();
    return () => {
      cancelled = true;
    };
  }, [loadFeed]);

  // Tempo real: relê o Drive com a app à vista e ao voltar à app
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') loadFeed();
    }, config.pollSeconds * 1000);
    const onVis = () => {
      if (document.visibilityState === 'visible') loadFeed();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [config.pollSeconds, loadFeed]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') setViewer(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const folderName = (key) => config.folders.find((f) => f.key === key)?.name || key;

  // Move a subpasta da peça. `undoOf` marca um Anular (devolve à pasta de onde saiu).
  async function move(p, from, to, undoOf = false) {
    setLeaving((s) => withId(s, p.id));
    try {
      await api(`/api/pieces/${encodeURIComponent(p.id)}/move`, {
        method: 'POST',
        body: JSON.stringify({ from, to }),
      });
      epochRef.current += 1;
      setGone((s) => withId(s, p.id));
      setTimeout(() => {
        setLists((l) => relocate(l, p.id, from, to));
        setGone((s) => without(s, p.id));
      }, 300);
      setToast({
        key: Date.now(),
        text: undoOf ? `Anulado: voltou a ${folderName(to)}.` : `Movida para ${folderName(to)}.`,
        onUndo: undoOf ? null : () => move({ ...p, folder: to }, to, from, true),
      });
      setTimeout(loadFeed, 400);
    } catch (e) {
      setBanner({ message: undoOf ? `Não foi possível anular: ${e.message}` : e.message, session: e.session });
      loadFeed();
    } finally {
      setLeaving((s) => without(s, p.id));
    }
  }

  const count = (key) => (lists?.[key] || []).filter((p) => !gone.has(p.id)).length;
  const shown = lists?.[tab] || [];

  return (
    <>
      <div className="app">
        <header className="appbar">
          <div className="topbar">
            <div className="topbar-title">
              <strong id="brand" className="wordmark">
                {config.brandName}
              </strong>
              <span className="topbar-sub">
                <Icon name="lock" size={12} />
                Pré-visualização privada · não publica
              </span>
            </div>
            <div className="topbar-right">
              <span className="updated" aria-live="polite">
                {updatedAt?.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' })}
              </span>
              <button
                id="refresh"
                className={`icon-btn${loading ? ' spin' : ''}`}
                type="button"
                aria-label="Atualizar feed"
                onClick={loadFeed}
              >
                <Icon name="refresh" size={20} />
              </button>
            </div>
          </div>

          <nav className="tabs" role="tablist" aria-label="Pastas do Drive">
            {config.folders.map(({ key, name }) => (
              <button
                key={key}
                type="button"
                role="tab"
                data-tab={key}
                className={`tab${tab === key ? ' active' : ''}`}
                aria-selected={tab === key}
                onClick={() => setTab(key)}
              >
                <span className="tab-name">{name}</span>
                {lists && <span className="count">{count(key)}</span>}
              </button>
            ))}
          </nav>
        </header>

        {config.mode === 'demo' && (
          <div className="banner banner-info">
            <Icon name="info" size={16} />
            <span>Modo demonstração neste computador: imagens de exemplo, sem ligação ao Drive.</span>
          </div>
        )}
        {banner && (
          <div id="banner" className="banner banner-error" role="alert">
            <Icon name="alert" size={16} />
            <span>
              {banner.message}
              {banner.session && (
                <button type="button" onClick={() => location.reload()}>
                  Entrar de novo
                </button>
              )}
            </span>
          </div>
        )}

        <main>
          <div className="feed">
            {shown.map((p) => (
              <PieceCard
                key={`${p.id}:${pieceSig(p)}`}
                piece={p}
                folders={config.folders}
                brandName={config.brandName}
                muted={muted}
                paused={viewer != null}
                isNew={newIds.has(p.id)}
                leaving={leaving.has(p.id)}
                gone={gone.has(p.id)}
                onToggleMute={() => setMuted((m) => !m)}
                onMove={(to) => move(p, p.folder, to)}
                onExpand={(start) => setViewer({ piece: p, start })}
              />
            ))}
          </div>
          {lists === null && !banner && (
            <div className="feed" aria-busy="true" aria-label="A carregar o feed">
              {[0, 1].map((i) => (
                <div key={i} className="card skeleton" aria-hidden="true">
                  <div className="sk-head">
                    <span className="sk sk-avatar" />
                    <span className="sk sk-line" />
                  </div>
                  <div className="sk sk-media" />
                  <div className="sk sk-line sk-wide" />
                </div>
              ))}
            </div>
          )}
          {lists !== null && count(tab) === 0 && (
            <div className="empty">
              <div className="empty-icon">
                <Icon name={FOLDER_ICON[tab] || 'inbox'} size={26} />
              </div>
              <p className="empty-title">{EMPTY_TEXT[tab]}</p>
              <p className="empty-text">
                Cada carrossel, reel ou imagem fica numa subpasta de <em>{folderName(tab)}</em> no Drive. O feed
                atualiza sozinho.
              </p>
            </div>
          )}
        </main>
      </div>

      {toast && <Toast key={toast.key} toast={toast} onClose={() => setToast(null)} />}

      {viewer && <Viewer piece={viewer.piece} start={viewer.start} onClose={() => setViewer(null)} />}
    </>
  );
}
