// Ecrã inteiro: reel em 9:16 com som e controlos, ou carrossel com deslize, setas e teclado.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { mediaUrl } from '../api.js';
import Icon from './Icons.jsx';

export default function Viewer({ piece, start = 0, onClose }) {
  const trackRef = useRef(null);
  const [index, setIndex] = useState(start);
  const total = piece.media.length;

  useLayoutEffect(() => {
    const t = trackRef.current;
    if (!t) return;
    t.scrollLeft = start * t.clientWidth;
    t.children[start]?.querySelector('video')?.play().catch(() => {});
  }, [start]);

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
  const step = (delta) => goTo((target.current ?? index) + delta);

  // Setas do teclado no computador
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const onScroll = (e) => {
    const t = e.currentTarget;
    const i = Math.round(t.scrollLeft / Math.max(1, t.clientWidth));
    if (i === index) return;
    setIndex(i);
    [...t.querySelectorAll('video')].forEach((v, k) => {
      if (k !== i) v.pause();
    });
  };

  return (
    <div id="viewer" className="viewer">
      <button id="viewer-close" className="viewer-close" type="button" aria-label="Fechar" onClick={onClose}>
        <Icon name="close" size={20} />
      </button>
      <div id="viewer-track" className="viewer-track" ref={trackRef} onScroll={onScroll}>
        {piece.media.map((m) => (
          <div key={m.id} className={`viewer-slide${piece.type === 'reel' ? ' reel' : ''}`}>
            {m.kind === 'video' ? (
              <video src={mediaUrl(m.id)} controls playsInline loop preload="metadata" />
            ) : (
              <img src={mediaUrl(m.id)} alt={m.name || 'slide'} />
            )}
          </div>
        ))}
      </div>
      {total > 1 && index > 0 && (
        <button type="button" className="nav-btn nav-prev viewer-nav" aria-label="Slide anterior" onClick={() => step(-1)}>
          <Icon name="left" size={22} />
        </button>
      )}
      {total > 1 && index < total - 1 && (
        <button type="button" className="nav-btn nav-next viewer-nav" aria-label="Slide seguinte" onClick={() => step(1)}>
          <Icon name="right" size={22} />
        </button>
      )}
      <div id="viewer-count" className="viewer-count">
        {total > 1 ? `${index + 1}/${total}` : ''}
      </div>
    </div>
  );
}
