// Feed de pré-visualização. Só mostra rascunhos. Sem publicar, partilhar, agendar ou comentar.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, loadHistory, pieceSig, saveHistory } from './api.js';
import PieceCard from './components/PieceCard.jsx';
import NoteSheet from './components/NoteSheet.jsx';
import Toast from './components/Toast.jsx';
import Viewer from './components/Viewer.jsx';
import HistoryList from './components/HistoryList.jsx';

const DEFAULT_CONFIG = { brandName: 'Grand Gallery Lisboa', pollSeconds: 15, noteMax: 140, mode: 'drive' };

const without = (set, id) => {
  if (!set.has(id)) return set;
  const n = new Set(set);
  n.delete(id);
  return n;
};
const withId = (set, id) => (set.has(id) ? set : new Set(set).add(id));
const onlyIn = (set, ids) => {
  const n = new Set([...set].filter((id) => ids.has(id)));
  return n.size === set.size ? set : n;
};

export default function App() {
  const [config, setConfig] = useState(DEFAULT_CONFIG);
  const [pieces, setPieces] = useState(null); // null = ainda não carregou
  const [hidden, setHidden] = useState(() => new Set()); // decididas, escondidas até o feed confirmar
  const [leaving, setLeaving] = useState(() => new Set());
  const [gone, setGone] = useState(() => new Set());
  const [newIds, setNewIds] = useState(() => new Set());
  const [tab, setTab] = useState('feed');
  const [banner, setBanner] = useState(null);
  const [toast, setToast] = useState(null);
  const [sheetPiece, setSheetPiece] = useState(null);
  const [viewer, setViewer] = useState(null);
  const [muted, setMuted] = useState(true);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState(loadHistory);

  const loadingRef = useRef(false);
  const knownRef = useRef(null);
  const sheetOpenRef = useRef(false);
  sheetOpenRef.current = sheetPiece != null;

  const loadFeed = useCallback(async () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    try {
      const data = await api('/api/feed');
      const list = data.pieces || [];
      const prev = knownRef.current;
      if (prev) {
        const fresh = list.filter((p) => prev.get(p.id) !== pieceSig(p)).map((p) => p.id);
        if (fresh.length) setNewIds((s) => new Set([...s, ...fresh]));
      }
      knownRef.current = new Map(list.map((p) => [p.id, pieceSig(p)]));
      const ids = new Set(list.map((p) => p.id));
      setHidden((s) => onlyIn(s, ids));
      setGone((s) => onlyIn(s, ids));
      setPieces(list);
      setBanner(null);
      setUpdatedAt(new Date());
    } catch (e) {
      setBanner({ message: e.message, session: e.session });
    } finally {
      loadingRef.current = false;
      setLoading(false);
    }
  }, []);

  // Arranque: configuração e primeiro feed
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
      if (document.visibilityState === 'visible' && !sheetOpenRef.current) loadFeed();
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
      if (e.key === 'Escape') {
        setViewer(null);
        setSheetPiece(null);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const updateHistory = (fn) => {
    setHistory((list) => {
      const next = fn(list).slice(0, 100);
      saveHistory(next);
      return next;
    });
  };

  async function undo(p, noteId) {
    try {
      await api(`/api/pieces/${encodeURIComponent(p.id)}/undo`, { method: 'POST', body: JSON.stringify({ noteId }) });
      setHidden((s) => without(s, p.id));
      setGone((s) => without(s, p.id));
      updateHistory((list) => {
        let done = false;
        return list.map((h) => {
          if (!done && h.id === p.id && !h.undone) {
            done = true;
            return { ...h, undone: true };
          }
          return h;
        });
      });
      setToast({ key: Date.now(), text: 'Anulado: a peça voltou a Rascunhos.', onUndo: null });
      await loadFeed();
    } catch (e) {
      setBanner({ message: `Não foi possível anular: ${e.message}`, session: e.session });
    }
  }

  async function decide(p, decision, note = null) {
    setLeaving((s) => withId(s, p.id));
    try {
      const r = await api(`/api/pieces/${encodeURIComponent(p.id)}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision, note }),
      });
      setGone((s) => withId(s, p.id));
      setTimeout(() => setHidden((s) => withId(s, p.id)), 300);
      updateHistory((list) => [
        { id: p.id, name: p.name, decision, note, at: new Date().toISOString(), noteId: r.noteId || null },
        ...list,
      ]);
      setToast({
        key: Date.now(),
        text: decision === 'like' ? 'Gosto: movida para Conteudo final.' : 'Não gosto: movida para A melhorar.',
        onUndo: () => undo(p, r.noteId || null),
      });
    } catch (e) {
      setBanner({ message: e.message, session: e.session });
    } finally {
      setLeaving((s) => without(s, p.id));
    }
  }

  const shown = (pieces || []).filter((p) => !hidden.has(p.id));
  const count = shown.filter((p) => !gone.has(p.id)).length;

  return (
    <>
      <div className="app">
        <header className="topbar">
          <div className="topbar-title">
            <strong id="brand">{config.brandName}</strong>
            <span className="topbar-sub">Pré-visualização privada · só rascunhos</span>
          </div>
          <div className="topbar-right">
            <span className="updated" aria-live="polite">
              {updatedAt?.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </span>
            <button
              id="refresh"
              className={`icon-btn${loading ? ' spin' : ''}`}
              type="button"
              aria-label="Atualizar feed"
              onClick={loadFeed}
            >
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                <path fill="currentColor" d="M12 4a8 8 0 0 1 7.75 6h-2.1A6 6 0 1 0 18 14h2.05A8 8 0 1 1 12 4zm7-1v6h-6l2.2-2.2L19 3z" />
              </svg>
            </button>
          </div>
        </header>

        <nav className="tabs" role="tablist">
          {[
            ['feed', <>Rascunhos <span className="count">{count ? `(${count})` : ''}</span></>],
            ['history', 'Decididas'],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              data-tab={id}
              className={`tab${tab === id ? ' active' : ''}`}
              aria-selected={tab === id}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </nav>

        {config.mode === 'demo' && (
          <div className="banner banner-info">
            Modo demonstração neste computador: imagens de exemplo, sem ligação ao Drive.
          </div>
        )}
        {banner && (
          <div id="banner" className="banner banner-error" role="alert">
            {banner.message}
            {banner.session && (
              <button type="button" onClick={() => location.reload()}>
                Entrar de novo
              </button>
            )}
          </div>
        )}

        {tab === 'feed' ? (
          <main>
            <div className="feed">
              {shown.map((p) => (
                <PieceCard
                  key={`${p.id}:${pieceSig(p)}`}
                  piece={p}
                  brandName={config.brandName}
                  muted={muted}
                  paused={viewer != null}
                  isNew={newIds.has(p.id)}
                  leaving={leaving.has(p.id)}
                  gone={gone.has(p.id)}
                  onToggleMute={() => setMuted((m) => !m)}
                  onLike={() => decide(p, 'like')}
                  onDislike={() => setSheetPiece(p)}
                  onExpand={(start) => setViewer({ piece: p, start })}
                />
              ))}
            </div>
            {pieces === null && !banner && <div className="empty">A carregar o feed…</div>}
            {pieces !== null && count === 0 && (
              <div className="empty">
                <p>
                  <strong>Sem rascunhos para rever.</strong>
                </p>
                <p>
                  Ponha cada carrossel ou reel numa subpasta de <em>Rascunhos</em> no Drive. O feed atualiza sozinho.
                </p>
              </div>
            )}
          </main>
        ) : (
          <HistoryList history={history} />
        )}
      </div>

      {toast && <Toast key={toast.key} toast={toast} onClose={() => setToast(null)} />}

      {sheetPiece && (
        <NoteSheet
          piece={sheetPiece}
          noteMax={config.noteMax}
          onCancel={() => setSheetPiece(null)}
          onSave={(note) => {
            const p = sheetPiece;
            setSheetPiece(null);
            decide(p, 'dislike', note);
          }}
        />
      )}

      {viewer && <Viewer piece={viewer.piece} start={viewer.start} onClose={() => setViewer(null)} />}
    </>
  );
}
