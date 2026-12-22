// Folha "Não gosto": nota curta obrigatória antes de mover para A melhorar.
import { useEffect, useRef, useState } from 'react';

export default function NoteSheet({ piece, noteMax, onCancel, onSave }) {
  const [note, setNote] = useState('');
  const ref = useRef(null);
  useEffect(() => {
    const t = setTimeout(() => ref.current?.focus(), 50);
    return () => clearTimeout(t);
  }, []);

  const submit = (e) => {
    e.preventDefault();
    const clean = note.trim();
    if (clean) onSave(clean);
  };

  return (
    <>
      <div id="sheet-backdrop" className="sheet-backdrop" onClick={onCancel} />
      <form id="sheet" className="sheet" onSubmit={submit}>
        <h2 className="sheet-title">Não gosto</h2>
        <p className="sheet-sub">{piece.name}</p>
        <label htmlFor="note" className="sheet-label">
          O que falhou? (nota curta)
        </label>
        <textarea
          id="note"
          ref={ref}
          maxLength={noteMax}
          rows={3}
          required
          placeholder="Ex.: texto longo demais no slide 2"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="sheet-row">
          <span id="note-count" className="note-count">{`${note.length}/${noteMax}`}</span>
          <div className="sheet-buttons">
            <button type="button" id="sheet-cancel" className="btn btn-ghost" onClick={onCancel}>
              Cancelar
            </button>
            <button type="submit" id="sheet-save" className="btn btn-danger" disabled={!note.trim()}>
              Guardar e mover
            </button>
          </div>
        </div>
      </form>
    </>
  );
}
