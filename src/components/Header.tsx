import { useEffect, useRef, useState } from 'react';
import { serializeNet } from '../model/serialize';
import { exportPayload } from '../store/persistence';
import { useActiveNet, useStore } from '../store/store';
import { buildSvgExport, copyText, downloadBlob, downloadText, slugify, svgToPngBlob } from '../lib/files';
import { Icon, type IconName } from './Icons';
import { Logo } from './Logo';

export function Header({ onHelp }: { onHelp: () => void }) {
  const net = useActiveNet();
  const mode = useStore((s) => s.mode);
  const setMode = useStore((s) => s.setMode);
  const canUndo = useStore((s) => (s.mode === 'simulate' ? s.sim.history.length > 0 : s.past.length > 0));
  const canRedo = useStore((s) => s.mode === 'edit' && s.future.length > 0);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const settings = useStore((s) => s.settings);
  const updateSettings = useStore((s) => s.updateSettings);
  const renameNet = useStore((s) => s.renameNet);

  const [name, setName] = useState(net.name);
  useEffect(() => setName(net.name), [net.name, net.id]);

  const themeIcon: IconName = settings.theme === 'light' ? 'sun' : settings.theme === 'dark' ? 'moon' : 'auto';
  const themeLabel = settings.theme === 'light' ? 'Hell' : settings.theme === 'dark' ? 'Dunkel' : 'System';
  const nextTheme = settings.theme === 'system' ? 'light' : settings.theme === 'light' ? 'dark' : 'system';

  return (
    <header className="app-header">
      <button
        className="icon-btn"
        onClick={() => updateSettings({ libraryOpen: !settings.libraryOpen })}
        title={settings.libraryOpen ? 'Bibliothek ausblenden' : 'Bibliothek einblenden'}
        aria-label="Bibliothek umschalten"
        aria-pressed={settings.libraryOpen}
      >
        <Icon name="sidebar" />
      </button>
      <div className="brand">
        <Logo />
        <div className="brand-text">
          <span className="brand-name">PetriLab</span>
          <span className="brand-sub">Petrinetz-Werkbank</span>
        </div>
      </div>

      <input
        className="net-name"
        value={name}
        aria-label="Name des Netzes"
        onChange={(e) => setName(e.target.value)}
        onBlur={() => {
          if (!name.trim()) setName(net.name);
          else renameNet(net.id, name);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setName(net.name);
            (e.target as HTMLInputElement).blur();
          }
        }}
      />

      <div className="segmented" role="tablist" aria-label="Modus">
        <button role="tab" aria-selected={mode === 'edit'} className={mode === 'edit' ? 'active' : ''} onClick={() => setMode('edit')} title="Bearbeiten (E)">
          <Icon name="edit" size={16} /> Bearbeiten
        </button>
        <button
          role="tab"
          aria-selected={mode === 'simulate'}
          className={mode === 'simulate' ? 'active' : ''}
          onClick={() => setMode('simulate')}
          title="Simulieren (S)"
        >
          <Icon name="play" size={16} /> Simulieren
        </button>
      </div>

      <div className="header-actions">
        <button className="icon-btn" onClick={undo} disabled={!canUndo} title={mode === 'simulate' ? 'Schritt zurück (Strg+Z)' : 'Rückgängig (Strg+Z)'} aria-label="Rückgängig">
          <Icon name="undo" />
        </button>
        <button className="icon-btn" onClick={redo} disabled={!canRedo} title="Wiederholen (Strg+Y)" aria-label="Wiederholen">
          <Icon name="redo" />
        </button>
        <span className="divider" />
        <ExportMenu />
        <button className="icon-btn" onClick={() => updateSettings({ theme: nextTheme })} title={`Farbschema: ${themeLabel}`} aria-label={`Farbschema: ${themeLabel}`}>
          <Icon name={themeIcon} />
        </button>
        <button className="icon-btn" onClick={onHelp} title="Hilfe & Tastenkürzel (?)" aria-label="Hilfe">
          <Icon name="help" />
        </button>
      </div>
    </header>
  );
}

function ExportMenu() {
  const net = useActiveNet();
  const toast = useStore((s) => s.toast);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const run = async (fn: () => Promise<void> | void) => {
    setOpen(false);
    try {
      await fn();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Export fehlgeschlagen.', 'error');
    }
  };
  const base = slugify(net.name);

  const items: { icon: IconName; label: string; hint: string; action: () => Promise<void> | void }[] = [
    {
      icon: 'image',
      label: 'Bild als SVG',
      hint: 'Vektorgrafik, ideal für LaTeX und Übungsblätter',
      action: () => {
        const r = buildSvgExport();
        if (!r) throw new Error('Das Netz ist leer – nichts zu exportieren.');
        downloadText(r.svg, `${base}.svg`, 'image/svg+xml');
      },
    },
    {
      icon: 'image',
      label: 'Bild als PNG',
      hint: 'Rastergrafik in doppelter Auflösung',
      action: async () => {
        const r = buildSvgExport();
        if (!r) throw new Error('Das Netz ist leer – nichts zu exportieren.');
        downloadBlob(await svgToPngBlob(r.svg, r.width, r.height), `${base}.png`);
      },
    },
    {
      icon: 'copy',
      label: 'Notation kopieren (Unicode)',
      hint: serializeNet(net, 'unicode').slice(0, 48) + '…',
      action: async () => {
        if (await copyText(serializeNet(net, 'unicode'))) toast('Notation (Unicode) kopiert.');
      },
    },
    {
      icon: 'code',
      label: 'Notation kopieren (ASCII)',
      hint: 'p1, 2*(p3, C) – für Code, Foren und E-Mails',
      action: async () => {
        if (await copyText(serializeNet(net, 'ascii'))) toast('Notation (ASCII) kopiert.');
      },
    },
    {
      icon: 'download',
      label: 'Netz als JSON',
      hint: 'Mit Layout – lässt sich wieder importieren',
      action: () => downloadText(exportPayload([net]), `${base}.petrilab.json`, 'application/json'),
    },
  ];

  return (
    <div className="menu" ref={ref}>
      <button className="btn" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        <Icon name="download" size={16} /> Export
      </button>
      {open && (
        <div className="menu-popover" role="menu">
          {items.map((it) => (
            <button key={it.label} role="menuitem" className="menu-item" onClick={() => run(it.action)}>
              <Icon name={it.icon} size={16} />
              <span>
                <span className="menu-label">{it.label}</span>
                <span className="menu-hint">{it.hint}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
