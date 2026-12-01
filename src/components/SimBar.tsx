import { useEffect, useRef, useState } from 'react';
import { enabledTransitions } from '../model/semantics';
import { useActiveNet, useStore } from '../store/store';
import { Icon } from './Icons';

const AUTOPLAY_MS = 750;

export function SimBar() {
  const net = useActiveNet();
  const sim = useStore((s) => s.sim);
  const { fire, stepBack, resetSim, adoptMarking, toast } = useStore.getState();
  const [playing, setPlaying] = useState(false);
  const traceRef = useRef<HTMLDivElement>(null);
  const enabled = enabledTransitions(net, sim.marking);
  const name = (id: string) => net.transitions.find((t) => t.id === id)?.name ?? '?';

  const randomStep = () => {
    const now = useStore.getState();
    const en = enabledTransitions(net, now.sim.marking);
    if (!en.length) {
      setPlaying(false);
      toast('Verklemmung: Keine Transition ist aktiviert.', 'error');
      return;
    }
    fire(en[Math.floor(Math.random() * en.length)]);
  };

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(randomStep, AUTOPLAY_MS);
    return () => clearInterval(id);
  }, [playing, net]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    traceRef.current?.scrollTo({ left: traceRef.current.scrollWidth });
  }, [sim.trace.length]);

  useEffect(() => () => setPlaying(false), []);

  return (
    <div className="simbar" role="region" aria-label="Simulation">
      <div className="simbar-buttons">
        <button className="icon-btn" onClick={resetSim} title="Zurück zu m0 (R)" aria-label="Zurück zu m0" disabled={!sim.trace.length}>
          <Icon name="reset" />
        </button>
        <button className="icon-btn" onClick={stepBack} title="Schritt zurück (Strg+Z)" aria-label="Schritt zurück" disabled={!sim.history.length}>
          <Icon name="back" />
        </button>
        <button className="icon-btn" onClick={randomStep} title="Zufällige aktivierte Transition schalten (N)" aria-label="Zufälliger Schritt" disabled={!enabled.length}>
          <Icon name="dice" />
        </button>
        <button
          className={`icon-btn ${playing ? 'active' : ''}`}
          onClick={() => setPlaying((p) => !p)}
          title={playing ? 'Autoplay anhalten (Leertaste)' : 'Autoplay: zufällig weiterschalten (Leertaste)'}
          aria-label={playing ? 'Autoplay anhalten' : 'Autoplay starten'}
          data-autoplay
          disabled={!playing && !enabled.length}
        >
          <Icon name={playing ? 'pause' : 'play'} />
        </button>
      </div>
      <div className="simbar-trace" ref={traceRef} title="Bisherige Schaltfolge σ">
        <span className="sigma">σ =</span>
        {sim.trace.length === 0 ? (
          <span className="muted">ε (noch nichts geschaltet)</span>
        ) : (
          sim.trace.map((t, i) => (
            <span key={i} className="trace-item">
              {name(t)}
            </span>
          ))
        )}
      </div>
      <div className="simbar-status">
        {enabled.length ? (
          <span>
            <span className="dot dot-on" /> aktiviert: <em>{enabled.map(name).join(', ')}</em>
          </span>
        ) : (
          <span className="deadlock">
            <span className="dot dot-off" /> Verklemmung
          </span>
        )}
      </div>
      <button className="btn btn-small" onClick={adoptMarking} disabled={!sim.trace.length} title="Die aktuelle Markierung m als neue Anfangsmarkierung m0 speichern">
        Als m0 übernehmen
      </button>
    </div>
  );
}
