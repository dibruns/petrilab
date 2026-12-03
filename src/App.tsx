import { useEffect, useState } from 'react';
import { Canvas } from './canvas/Canvas';
import { Header } from './components/Header';
import { HelpDialog } from './components/HelpDialog';
import { SaveFailedBanner } from './components/SaveFailedBanner';
import { Library } from './components/Library';
import { SideBar } from './components/SideBar';
import { SimBar } from './components/SimBar';
import { Toasts } from './components/Toasts';
import { Toolbar } from './components/Toolbar';
import { BuildGraphStage, FrozenBadge, useFrozenMarking } from './components/GraphBuilder';
import { findNode } from './model/netOps';
import { enabledTransitions } from './model/semantics';
import { selectSplit, useStore } from './store/store';

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

function useKeyboardShortcuts(openHelp: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || document.querySelector('dialog[open]')) return;
      const s = useStore.getState();
      // Beim Aufbau eines Zustandsgraphen ist das Netz nur zum Ansehen da
      if (selectSplit(s)) return;
      const net = s.nets[s.activeId];
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (mod && key === 'z') {
        e.preventDefault();
        return e.shiftKey ? s.redo() : s.undo();
      }
      if (mod && key === 'y') {
        e.preventDefault();
        return s.redo();
      }
      if (mod && key === 'a') {
        // Kein „Alles markieren“ der Oberfläche außerhalb von Textfeldern
        e.preventDefault();
        return;
      }
      if (mod || e.altKey) return;

      const sel = s.selection;
      const step = (d: number) => {
        if (!sel || s.mode !== 'edit') return;
        if (sel.kind === 'place') {
          const p = net.places.find((x) => x.id === sel.id);
          if (p) s.setTokens(p.id, Math.max(0, p.tokens + d));
        } else if (sel.kind === 'arc') {
          const a = net.arcs.find((x) => x.id === sel.id);
          if (a && a.weight + d >= 1) s.setArcWeight(a.id, a.weight + d);
        }
      };

      let handled = true;
      switch (e.key) {
        case 'v':
        case 'V':
          s.setTool('select');
          break;
        case 'p':
        case 'P':
          s.setTool('place');
          break;
        case 't':
        case 'T':
          s.setTool('transition');
          break;
        case 'a':
        case 'A':
          s.setTool('arc');
          break;
        case 'e':
        case 'E':
          s.setMode('edit');
          break;
        case 's':
        case 'S':
          s.setMode('simulate');
          break;
        case 'l':
        case 'L':
          s.updateSettings({ autoLayout: !s.settings.autoLayout });
          break;
        case '0':
          s.requestFit();
          break;
        case 'f':
        case 'F':
          if (sel && sel.kind !== 'arc' && findNode(net, sel.id)) s.togglePin(sel.id);
          break;
        case 'Delete':
        case 'Backspace':
          s.deleteSelection();
          break;
        case '+':
        case '=':
          step(1);
          break;
        case '-':
        case '_':
          step(-1);
          break;
        case 'Escape':
          s.select(null);
          if (s.mode === 'edit') s.setTool('select');
          break;
        case '?':
          openHelp();
          break;
        case 'n':
        case 'N': {
          if (s.mode !== 'simulate') break;
          const en = enabledTransitions(net, s.sim.marking);
          if (en.length) s.fire(en[Math.floor(Math.random() * en.length)]);
          else s.toast('Verklemmung: Keine Transition ist aktiviert.', 'error');
          break;
        }
        case 'r':
        case 'R':
          if (s.mode === 'simulate') s.resetSim();
          break;
        case ' ':
          if (s.mode === 'simulate') document.querySelector<HTMLButtonElement>('[data-autoplay]')?.click();
          else handled = false;
          break;
        default:
          handled = false;
      }
      if (handled) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openHelp]);
}

function useTheme() {
  const theme = useStore((s) => s.settings.theme);
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'system') delete root.dataset.theme;
    else root.dataset.theme = theme;
  }, [theme]);
}

export function App() {
  const [help, setHelp] = useState(false);
  const libraryOpen = useStore((s) => s.settings.libraryOpen);
  const mode = useStore((s) => s.mode);
  const sidebarWidth = useStore((s) => s.settings.sidebarWidth);
  const split = useStore(selectSplit);
  const buildWide = useStore((s) => s.buildWide);
  const frozen = useFrozenMarking();
  useTheme();
  useKeyboardShortcuts(() => setHelp(true));

  return (
    <div className={`app ${libraryOpen ? 'with-library' : ''}`} style={{ '--sidebar-w': `${sidebarWidth}px` } as React.CSSProperties}>
      <Header onHelp={() => setHelp(true)} />
      <div className="app-alerts">
        <SaveFailedBanner />
      </div>
      <div className="workspace">
        {libraryOpen && <Library />}
        <main className={`stage ${split ? 'stage-split' : ''} ${split && buildWide ? 'stage-wide' : ''}`}>
          <div className="stage-pane">
            <Canvas frozen={split ? frozen : undefined}>
              {!split && <Toolbar />}
              {split && <FrozenBadge />}
              {!split && mode === 'simulate' && <SimBar />}
            </Canvas>
          </div>
          {split && (
            <div className="stage-pane stage-graph">
              <BuildGraphStage />
            </div>
          )}
        </main>
        <SideBar />
      </div>
      <Toasts />
      {help && <HelpDialog onClose={() => setHelp(false)} />}
    </div>
  );
}
