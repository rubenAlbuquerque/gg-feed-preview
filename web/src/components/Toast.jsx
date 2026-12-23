// Aviso no fundo do ecrã, com Anular durante 10 segundos (barra fina mostra o tempo que falta).
import { useEffect, useState } from 'react';
import Icon from './Icons.jsx';

const UNDO_SECONDS = 10;

export default function Toast({ toast, onClose }) {
  const [left, setLeft] = useState(UNDO_SECONDS);

  useEffect(() => {
    const t = setInterval(() => setLeft((l) => l - 1), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (left <= 0) onClose();
  }, [left, onClose]);

  return (
    <div id="toast" className="toast" role="status">
      <span className="toast-icon">
        <Icon name="check" size={16} />
      </span>
      <span id="toast-text" className="toast-text">
        {toast.text}
      </span>
      {toast.onUndo && (
        <button
          id="toast-undo"
          type="button"
          onClick={() => {
            onClose();
            toast.onUndo();
          }}
        >
          Anular <span className="toast-left">{left}s</span>
        </button>
      )}
      <span className="toast-bar" style={{ animationDuration: `${UNDO_SECONDS}s` }} aria-hidden="true" />
    </div>
  );
}
