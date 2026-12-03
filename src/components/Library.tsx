import { useRef, useState } from 'react';
import { EXAMPLES } from '../model/examples';
import type { PetriNet } from '../model/types';
import { downloadText, slugify } from '../lib/files';
import { exportPayload, parseImport } from '../store/persistence';
import { useStore } from '../store/store';
import { Icon } from './Icons';
import { ConfirmDialog } from './Modal';

const rtf = new Intl.RelativeTimeFormat('de', { numeric: 'auto' });

function relativeTime(ts: number): string {
  const diff = (ts - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 45) return 'gerade eben';
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day');
  return new Date(ts).toLocaleDateString('de-DE');
}

export function Library() {
  const nets = useStore((s) => s.nets);
  const order = useStore((s) => s.order);
  const activeId = useStore((s) => s.activeId);
  const { newNet, openNet, duplicateNet, deleteNet, deleteAllNets, renameNet, openExample, importNets, toast } = useStore.getState();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<PetriNet | null>(null);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const onImport = async (file: File) => {
    try {
      const { nets: imported, skipped } = parseImport(await file.text());
      importNets(imported);
      toast(`${imported.length} ${imported.length === 1 ? 'Netz' : 'Netze'} importiert${skipped ? `, ${skipped} übersprungen` : ''}.`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Import fehlgeschlagen.', 'error');
    }
  };

  return (
    <aside className="library" aria-label="Bibliothek">
      <section className="lib-section lib-own">
        <div className="section-head">
          <h2 className="pixel-heading">Meine Netze</h2>
          <div className="head-actions">
            <button
              className="icon-btn icon-btn-small danger"
              title="Alle Netze löschen"
              aria-label="Alle Netze löschen"
              onClick={() => setConfirmDeleteAll(true)}
            >
              <Icon name="trash" size={14} />
            </button>
            <button className="btn btn-small" onClick={newNet} title="Neues leeres Netz">
              <Icon name="plus" size={14} /> Neu
            </button>
          </div>
        </div>
        <ul className="net-list">
          {order.map((id) => {
            const n = nets[id];
            if (!n) return null;
            const active = id === activeId;
            return (
              <li key={id} className={`net-item ${active ? 'active' : ''}`}>
                {renaming === id ? (
                  <input
                    className="net-rename"
                    defaultValue={n.name}
                    autoFocus
                    aria-label="Neuer Name"
                    onFocus={(e) => e.target.select()}
                    onBlur={(e) => {
                      renameNet(id, e.target.value);
                      setRenaming(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                      if (e.key === 'Escape') setRenaming(null);
                    }}
                  />
                ) : (
                  <button className="net-open" onClick={() => openNet(id)} onDoubleClick={() => setRenaming(id)} aria-current={active}>
                    <span className="net-title">{n.name}</span>
                    <span className="net-meta">
                      {n.places.length} S · {n.transitions.length} T · {relativeTime(n.updatedAt)}
                    </span>
                  </button>
                )}
                <div className="net-actions">
                  <button className="icon-btn icon-btn-small" title="Umbenennen" aria-label={`${n.name} umbenennen`} onClick={() => setRenaming(id)}>
                    <Icon name="edit" size={14} />
                  </button>
                  <button className="icon-btn icon-btn-small" title="Duplizieren" aria-label={`${n.name} duplizieren`} onClick={() => duplicateNet(id)}>
                    <Icon name="duplicate" size={14} />
                  </button>
                  <button
                    className="icon-btn icon-btn-small"
                    title="Als JSON exportieren"
                    aria-label={`${n.name} exportieren`}
                    onClick={() => downloadText(exportPayload([n]), `${slugify(n.name)}.petrilab.json`, 'application/json')}
                  >
                    <Icon name="download" size={14} />
                  </button>
                  <button className="icon-btn icon-btn-small danger" title="Löschen" aria-label={`${n.name} löschen`} onClick={() => setConfirmDelete(n)}>
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="lib-section">
        <div className="section-head">
          <h2 className="pixel-heading">Beispiele</h2>
        </div>
        <ul className="example-list">
          {EXAMPLES.map((ex) => (
            <li key={ex.key}>
              <button className="example" onClick={() => openExample(ex.key)} title="Als eigene Kopie öffnen">
                <span className="net-title">{ex.name}</span>
                <span className="net-meta">{ex.description}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <footer className="lib-footer">
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImport(f);
            e.target.value = '';
          }}
        />
        <button className="btn btn-small" onClick={() => fileRef.current?.click()}>
          <Icon name="upload" size={14} /> Importieren
        </button>
        <button
          className="btn btn-small"
          onClick={() => downloadText(exportPayload(order.map((id) => nets[id]).filter(Boolean)), 'petrilab-bibliothek.json', 'application/json')}
        >
          <Icon name="download" size={14} /> Alle exportieren
        </button>
      </footer>

      {confirmDeleteAll && (
        <ConfirmDialog
          title="Alle Netze löschen?"
          message={
            <>
              {order.length === 1 ? 'Dein Netz wird' : `Alle ${order.length} Netze werden`} endgültig aus dem Browser-Speicher entfernt. Danach ist
              nur ein leeres neues Netz da. Sichere sie vorher mit „Alle exportieren“, wenn du sie behalten willst.
            </>
          }
          confirmLabel="Alle löschen"
          danger
          onConfirm={() => {
            deleteAllNets();
            toast('Alle Netze gelöscht.');
          }}
          onClose={() => setConfirmDeleteAll(false)}
        />
      )}
      {confirmDelete && (
        <ConfirmDialog
          title="Netz löschen?"
          message={
            <>
              „{confirmDelete.name}“ wird endgültig aus dem Browser-Speicher entfernt. Exportiere es vorher als JSON, wenn du es
              behalten willst.
            </>
          }
          confirmLabel="Löschen"
          danger
          onConfirm={() => deleteNet(confirmDelete.id)}
          onClose={() => setConfirmDelete(null)}
        />
      )}
    </aside>
  );
}
