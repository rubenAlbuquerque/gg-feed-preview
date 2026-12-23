// Uma peça no feed: cabeçalho, imagem/carrossel/reel, 2 botões de mover, legenda e avisos.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { TYPE_LABEL, mediaUrl } from '../api.js';

function frameRatio(p) {
  if (p.type === 'reel') return 4 / 5; // no feed o reel aparece recortado; o ecrã inteiro mostra 9:16
  const first = p.media[0];
  if (!first || !first.width || !first.height) return 4 / 5;
  return Math.min(1.91, Math.max(0.8, first.width / first.height));
}

function usePageVisible() {
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  useEffect(() => {
    const on = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }, []);
  return visible;
}

function Caption({ brandName, text }) {
  const [open, setOpen] = useState(false);
  const [overflow, setOverflow] = useState(false);
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) setOverflow(el.scrollHeight > el.clientHeight + 1);
  }, [text]);
  // O texto aparece tal como está no Drive: a app não escreve nem completa texto.
  return (
    <div className={`caption${open ? ' open' : ''}`}>
      <div className="cap-text" ref={ref}>
        <strong>{brandName} </strong>
        {text}
      </div>
      {!open && overflow && (
        <button type="button" className="more" onClick={() => setOpen(true)}>
          mais
        </button>
      )}
    </div>
  );
}

export default function PieceCard({
  piece: p,
  folders,
  brandName,
  muted,
  paused,
  isNew,
  leaving,
  gone,
  onToggleMute,
  onMove,
  onExpand,
}) {
  const [current, setCurrent] = useState(0);
  const [inView, setInView] = useState(false);
  const pageVisible = usePageVisible();
  const mediaRef = useRef(null);
  const videoRefs = useRef([]);
  const total = p.media.length;
  const here = folders.find((f) => f.key === p.folder);
  const targets = folders.filter((f) => f.key !== p.folder);
  const hasVideo = p.media.some((m) => m.kind === 'video');
  const initials = brandName
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  // Vídeo: toca só quando o cartão está à vista (60%) e o slide está ativo
  useEffect(() => {
    const el = mediaRef.current;
    if (!el || !hasVideo) return undefined;
    const io = new IntersectionObserver(([e]) => setInView(e.intersectionRatio >= 0.6), { threshold: [0, 0.6, 1] });
    io.observe(el);
    return () => io.disconnect();
  }, [hasVideo]);

  useEffect(() => {
    videoRefs.current.forEach((v, i) => {
      if (!v) return;
      v.muted = muted;
      if (inView && i === current && pageVisible && !paused) v.play().catch(() => {});
      else v.pause();
    });
  }, [inView, current, muted, pageVisible, paused]);

  const onScroll = (e) => {
    const t = e.currentTarget;
    const i = Math.round(t.scrollLeft / Math.max(1, t.clientWidth));
    if (i !== current) setCurrent(i);
  };

  // Setas para rato (no telemóvel desliza-se com o dedo, como no Instagram)
  const trackRef = useRef(null);
  const target = useRef(null); // destino da animação em curso, para cliques rápidos seguidos
  const targetTimer = useRef(0);
  const goTo = (i) => {
    const t = trackRef.current;
    if (!t) return;
    const next = Math.max(0, Math.min(total - 1, i));
    target.current = next;
    clearTimeout(targetTimer.current);
    targetTimer.current = setTimeout(() => {
      target.current = null;
    }, 1000);
    t.scrollTo({ left: next * t.clientWidth, behavior: 'smooth' });
  };
  const step = (delta) => goTo((target.current ?? current) + delta);

  const cls = ['card', isNew && 'is-new', (leaving || gone) && 'leaving', gone && 'gone'].filter(Boolean).join(' ');

  return (
    <article className={cls} data-id={p.id}>
      <header className="card-head">
        <div className="avatar" aria-hidden="true">
          {initials}
        </div>
        <div className="head-text">
          <div className="head-name">{brandName}</div>
          <div className="head-piece">{p.name}</div>
        </div>
        <div className="badges">
          <span className={`badge badge-${p.folder}`}>{here?.name || p.folder}</span>
          <span className="badge badge-age">18+</span>
        </div>
      </header>

      <div className="media" ref={mediaRef} style={{ aspectRatio: String(frameRatio(p)) }}>
        {total === 0 ? (
          <div className="media-empty">Sem imagens nem vídeo nesta pasta.</div>
        ) : (
          <>
            <div className="track" ref={trackRef} onScroll={onScroll}>
              {p.media.map((m, i) => (
                <div className="slide" key={m.id}>
                  {m.kind === 'video' ? (
                    <video
                      ref={(v) => {
                        videoRefs.current[i] = v;
                      }}
                      src={mediaUrl(m.id)}
                      playsInline
                      loop
                      muted
                      preload="metadata"
                    />
                  ) : (
                    <img src={mediaUrl(m.id)} alt={m.name || 'slide'} loading="lazy" decoding="async" />
                  )}
                </div>
              ))}
            </div>
            {total > 1 && <div className="counter">{`${current + 1}/${total}`}</div>}
            {total > 1 && current > 0 && (
              <button type="button" className="nav-btn nav-prev" aria-label="Slide anterior" onClick={() => step(-1)}>
                ‹
              </button>
            )}
            {total > 1 && current < total - 1 && (
              <button type="button" className="nav-btn nav-next" aria-label="Slide seguinte" onClick={() => step(1)}>
                ›
              </button>
            )}
            <div className="reel-tag">{TYPE_LABEL[p.type] || p.type}</div>
            {hasVideo && (
              <button type="button" className="media-btn mute-btn" aria-label="Som" onClick={onToggleMute}>
                {muted ? '🔇' : '🔊'}
              </button>
            )}
            <button
              type="button"
              className="media-btn expand-btn"
              aria-label="Ecrã inteiro"
              onClick={() => onExpand(current)}
            >
              ⤢
            </button>
          </>
        )}
      </div>
      <div className="dots">
        {total > 1 &&
          p.media.map((m, i) => (
            <span key={m.id} className={i === current ? 'dot active' : 'dot'} onClick={() => goTo(i)} />
          ))}
      </div>

      {/* Únicas ações: mover para uma das outras duas pastas */}
      <div className="actions">
        {targets.map((f) => (
          <button
            key={f.key}
            type="button"
            className={`btn btn-to-${f.key}`}
            data-to={f.key}
            disabled={leaving || gone}
            onClick={() => onMove(f.key)}
          >
            {f.name}
          </button>
        ))}
      </div>

      {p.caption && <Caption brandName={brandName} text={p.caption} />}

      {p.warnings?.length > 0 && (
        <ul className="warnings">
          {p.warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <div className="checklist">Antes de publicar, confirmar: sala, preço, lotação, licença, DJ e data.</div>
    </article>
  );
}
