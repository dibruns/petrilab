import { downloadText } from '../lib/files';
import { exportPayload } from '../store/persistence';
import { saveNow, useStore } from '../store/store';
import { Icon } from './Icons';

/**
 * Dauerhafter Hinweis, solange das Speichern im Browser fehlschlägt (Speicher voll
 * oder blockiert). Verschwindet erst, wenn ein Speicherversuch wieder gelingt.
 */
export function SaveFailedBanner() {
  const saveFailed = useStore((s) => s.saveFailed);
  const toast = useStore((s) => s.toast);
  if (!saveFailed) return null;

  const exportAll = () => {
    const s = useStore.getState();
    downloadText(exportPayload(s.order.map((id) => s.nets[id]).filter(Boolean)), 'petrilab-bibliothek.json', 'application/json');
  };
  const retry = () => {
    if (saveNow()) toast('Gespeichert.');
    else toast('Speichern ist weiterhin nicht möglich.', 'error');
  };

  return (
    <div className="save-failed banner banner-warn" role="alert">
      <span>
        <strong>Speichern im Browser fehlgeschlagen</strong> (Speicher voll oder blockiert). Deine Änderungen sind nur in diesem Tab vorhanden
        und gehen beim Schließen verloren. Exportiere deine Netze als JSON.
      </span>
      <span className="save-failed-actions">
        <button className="btn btn-small" onClick={exportAll}>
          <Icon name="download" size={14} /> Alle exportieren
        </button>
        <button className="btn btn-small" onClick={retry}>
          <Icon name="reset" size={14} /> Erneut versuchen
        </button>
      </span>
    </div>
  );
}
