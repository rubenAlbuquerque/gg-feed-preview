// Separador "Decididas": decisões feitas neste telemóvel.

export default function HistoryList({ history }) {
  return (
    <section className="history">
      <p className="history-note">
        Decisões feitas neste telemóvel. As peças estão no Drive, nas pastas Conteudo final e A melhorar.
      </p>
      <ul id="history-list" className="history-list">
        {history.length === 0 && <li className="empty">Ainda sem decisões.</li>}
        {history.map((h, i) => {
          const tagText = h.decision === 'like' ? 'Gosto → Conteudo final' : 'Não gosto → A melhorar';
          return (
            <li key={`${h.id}-${h.at}-${i}`}>
              <div className="h-top">
                <span className="h-name">{h.name}</span>
                <span className={`h-tag ${h.undone ? 'undone' : h.decision}`}>
                  {h.undone ? `${tagText} (anulado)` : tagText}
                </span>
              </div>
              {h.note && <div className="h-note">Nota: {h.note}</div>}
              <div className="h-time">{new Date(h.at).toLocaleString('pt-PT')}</div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
