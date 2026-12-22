// Aviso no fundo do ecrã, com Anular durante 10 segundos.
import { useEffect, useState } from 'react';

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
      <span id="toast-text">{toast.text}</span>
      {toast.onUndo && (
        <button
          id="toast-undo"
          type="button"
          onClick={() => {
            onClose();
            toast.onUndo();
          }}
        >
          Anular <span>({left})</span>
        </button>
      )}
    </div>
  );
}
