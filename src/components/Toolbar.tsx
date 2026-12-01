import { useEffect, useState } from 'react';
import type { Tool } from '../model/types';
import { useStore } from '../store/store';
import { Icon, type IconName } from './Icons';

const TOOLS: { tool: Tool; icon: IconName; label: string; key: string; hint: string }[] = [
  { tool: 'select', icon: 'select', label: 'Auswählen & Verschieben', key: 'V', hint: 'Knoten ziehen, Fläche verschieben. Umschalt+Ziehen zeichnet eine Kante.' },
  { tool: 'place', icon: 'place', label: 'Stelle', key: 'P', hint: 'Klicke auf die Fläche, um eine Stelle zu setzen.' },
  { tool: 'transition', icon: 'transition', label: 'Transition', key: 'T', hint: 'Klicke auf die Fläche, um eine Transition zu setzen.' },
  { tool: 'arc', icon: 'arc', label: 'Kante', key: 'A', hint: 'Ziehe von einem Knoten zu einem Knoten der anderen Art. Erneut ziehen erhöht das Gewicht.' },
];

export function Toolbar() {
  const mode = useStore((s) => s.mode);
  const tool = useStore((s) => s.tool);
  const setTool = useStore((s) => s.setTool);
  const autoLayout = useStore((s) => s.settings.autoLayout);
  const updateSettings = useStore((s) => s.updateSettings);
  const current = TOOLS.find((t) => t.tool === tool);
  // Hinweis nur kurz nach einem Werkzeugwechsel zeigen
  const [showHint, setShowHint] = useState(true);
  useEffect(() => {
    setShowHint(true);
    const t = setTimeout(() => setShowHint(false), 4500);
    return () => clearTimeout(t);
  }, [tool, mode]);

  return (
    <div className="toolbar" role="toolbar" aria-label="Werkzeuge">
      {mode === 'edit' &&
        TOOLS.map((t) => (
          <button
            key={t.tool}
            className={`tool-btn ${tool === t.tool ? 'active' : ''}`}
            onClick={() => setTool(t.tool)}
            title={`${t.label} (${t.key})`}
            aria-label={t.label}
            aria-pressed={tool === t.tool}
          >
            <Icon name={t.icon} />
            <span className="tool-key">{t.key}</span>
          </button>
        ))}
      {mode === 'edit' && <span className="toolbar-sep" />}
      <button
        className={`tool-btn ${autoLayout ? 'active' : ''}`}
        onClick={() => updateSettings({ autoLayout: !autoLayout })}
        title={autoLayout ? 'Feder-Layout an: Knoten ordnen sich selbst (L)' : 'Feder-Layout aus: nur Kollisionsschutz (L)'}
        aria-label="Feder-Layout"
        aria-pressed={autoLayout}
      >
        <Icon name="springs" />
        <span className="tool-key">L</span>
      </button>
      {mode === 'edit' && current && showHint && <div className="tool-hint">{current.hint}</div>}
    </div>
  );
}
