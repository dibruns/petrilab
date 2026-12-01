import { useEffect, useRef } from 'react';
import { MAX_SIDEBAR, MIN_SIDEBAR } from '../store/persistence';
import { useStore, type SideView } from '../store/store';
import { AnalysisPanel } from './AnalysisPanel';
import { CalculatorPanel } from './CalculatorPanel';
import { Icon, type IconName } from './Icons';
import { Inspector } from './Inspector';
import { NotationPanel } from './NotationPanel';
import { InvariantsPanel } from './InvariantsPanel';
import { StateGraphPanel } from './StateGraphPanel';

/**
 * Rechte Spalte („Werkbank“): mehrere Ansichten auf dasselbe Netz.
 * Neue Werkzeuge (Graphen, Prozessnetze, Training) werden hier registriert.
 */
const VIEWS: { id: SideView; label: string; icon: IconName; title: string }[] = [
  { id: 'netz', label: 'Netz', icon: 'code', title: 'Notation, Element und Analyse' },
  { id: 'rechnen', label: 'Rechnen', icon: 'sigma', title: 'Schaltfolgen, Schritte und kleinste Markierungen' },
  { id: 'graph', label: 'Graph', icon: 'graph', title: 'Erreichbarkeits- bzw. Überdeckungsgraph' },
  { id: 'invarianten', label: 'Invarianten', icon: 'scale', title: 'Stelleninvarianten und Inzidenzmatrix' },
];


export function SideBar() {
  const view = useStore((s) => s.sideView);
  const setSideView = useStore((s) => s.setSideView);
  const tab = useStore((s) => s.inspectorTab);
  const setTab = useStore((s) => s.setInspectorTab);

  // Zurück/Vor im Browser bzw. geänderte Adresse
  useEffect(() => {
    const onHash = () => {
      const h = location.hash.replace(/^#\/?/, '');
      setSideView(VIEWS.some((v) => v.id === h) ? (h as SideView) : 'netz');
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [setSideView]);

  return (
    <aside className="sidebar" aria-label="Werkbank">
      <Resizer />
      <nav className="view-tabs" role="tablist" aria-label="Ansichten">
        {VIEWS.map((v) => (
          <button
            key={v.id}
            role="tab"
            aria-selected={view === v.id}
            className={view === v.id ? 'active' : ''}
            onClick={() => setSideView(v.id)}
            title={v.title}
          >
            <Icon name={v.icon} size={15} /> {v.label}
          </button>
        ))}
      </nav>
      <div className="view-body">
        {/* Ansichten bleiben beim Wechsel erhalten (Eingaben gehen nicht verloren), nur ausgeblendet */}
        <div className="view-pane" hidden={view !== 'netz'}>
          <>
            <NotationPanel />
            <section className="panel tabs-panel">
              <div className="tabs" role="tablist">
                <button role="tab" aria-selected={tab === 'element'} className={tab === 'element' ? 'active' : ''} onClick={() => setTab('element')}>
                  Element
                </button>
                <button role="tab" aria-selected={tab === 'analysis'} className={tab === 'analysis' ? 'active' : ''} onClick={() => setTab('analysis')}>
                  Analyse
                </button>
              </div>
              <div className="tab-body" role="tabpanel">
                {tab === 'element' ? <Inspector /> : <AnalysisPanel />}
              </div>
            </section>
          </>
        </div>
        <div className="view-pane" hidden={view !== 'rechnen'}>
          <CalculatorPanel />
        </div>
        <div className="view-pane" hidden={view !== 'graph'}>
          <StateGraphPanel active={view === 'graph'} />
        </div>
        <div className="view-pane" hidden={view !== 'invarianten'}>
          <InvariantsPanel active={view === 'invarianten'} />
        </div>
      </div>
    </aside>
  );
}

/** Griff am linken Rand der Werkbank: Breite per Ziehen ändern, Doppelklick setzt zurück. */
function Resizer() {
  const updateSettings = useStore((s) => s.updateSettings);
  const width = useStore((s) => s.settings.sidebarWidth);
  const drag = useRef<{ x: number; w: number } | null>(null);

  return (
    <div
      className="sidebar-resizer"
      role="separator"
      aria-orientation="vertical"
      aria-label="Breite der Werkbank ändern"
      tabIndex={0}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, w: width };
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const w = Math.min(MAX_SIDEBAR, Math.max(MIN_SIDEBAR, drag.current.w + drag.current.x - e.clientX));
        updateSettings({ sidebarWidth: Math.round(w) });
      }}
      onPointerUp={() => (drag.current = null)}
      onDoubleClick={() => updateSettings({ sidebarWidth: 384 })}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') updateSettings({ sidebarWidth: Math.min(MAX_SIDEBAR, width + 24) });
        if (e.key === 'ArrowRight') updateSettings({ sidebarWidth: Math.max(MIN_SIDEBAR, width - 24) });
      }}
    />
  );
}
