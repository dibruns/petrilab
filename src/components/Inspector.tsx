import { useEffect, useRef, useState } from 'react';
import { findNode, nodeName } from '../model/netOps';
import { isEnabled, postset, postsetMultiset, preset, presetMultiset, shortages } from '../model/semantics';
import type { Arc, PetriNet, Place, Transition } from '../model/types';
import { useActiveNet, useStore } from '../store/store';
import { Icon } from './Icons';

export function Inspector() {
  const net = useActiveNet();
  const selection = useStore((s) => s.selection);

  if (!selection) return <NetOverview net={net} />;
  if (selection.kind === 'arc') {
    const arc = net.arcs.find((a) => a.id === selection.id);
    return arc ? <ArcInspector net={net} arc={arc} /> : <NetOverview net={net} />;
  }
  const node = findNode(net, selection.id);
  if (!node) return <NetOverview net={net} />;
  return selection.kind === 'place' ? <PlaceInspector net={net} place={node as Place} /> : <TransitionInspector net={net} t={node as Transition} />;
}

function NetOverview({ net }: { net: PetriNet }) {
  const setDescription = useStore((s) => s.setDescription);
  const mode = useStore((s) => s.mode);
  const [desc, setDesc] = useState(net.description ?? '');
  useEffect(() => setDesc(net.description ?? ''), [net.id, net.description]);
  return (
    <div className="inspector">
      <p className="muted">Kein Element ausgewählt. Klicke eine Stelle, Transition oder Kante an.</p>
      <label className="field">
        <span>Notizen zum Netz</span>
        <textarea
          rows={3}
          value={desc}
          placeholder="z. B. Aufgabe 3b, Übungsblatt 5"
          onChange={(e) => setDesc(e.target.value)}
          onBlur={() => desc !== (net.description ?? '') && setDescription(desc)}
        />
      </label>
      <div className="tips">
        <h3 className="pixel-heading">{mode === 'edit' ? 'Zeichnen' : 'Simulieren'}</h3>
        {mode === 'edit' ? (
          <ul>
            <li>
              <kbd>P</kbd> / <kbd>T</kbd> wählen, dann auf die Fläche klicken
            </li>
            <li>
              <kbd>A</kbd> oder <kbd>Umschalt</kbd> + Ziehen: Kante zeichnen
            </li>
            <li>
              Doppelklick: umbenennen · <kbd>Entf</kbd>: löschen
            </li>
            <li>
              <kbd>+</kbd> / <kbd>−</kbd>: Marken bzw. Kantengewicht ändern
            </li>
          </ul>
        ) : (
          <ul>
            <li>Aktivierte Transitionen leuchten grün – klicken zum Schalten</li>
            <li>Über einer Transition: Vorbereich (rot) und Nachbereich (grün)</li>
            <li>
              <kbd>N</kbd>: zufälliger Schritt · <kbd>Leertaste</kbd>: Autoplay
            </li>
          </ul>
        )}
      </div>
    </div>
  );
}

function NameField({ id, name }: { id: string; name: string }) {
  const rename = useStore((s) => s.rename);
  const focusRequest = useStore((s) => s.focusRequest);
  const mode = useStore((s) => s.mode);
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setValue(name);
    setError(null);
  }, [id, name]);
  useEffect(() => {
    if (focusRequest?.field === 'name') {
      ref.current?.focus();
      ref.current?.select();
    }
  }, [focusRequest]);
  const submit = () => {
    const err = rename(id, value);
    setError(err);
    if (err) setValue(name);
  };
  return (
    <label className="field">
      <span>Name</span>
      <input
        ref={ref}
        value={value}
        disabled={mode === 'simulate'}
        onChange={(e) => {
          setValue(e.target.value);
          setError(null);
        }}
        onBlur={submit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setValue(name);
            (e.target as HTMLInputElement).blur();
          }
        }}
        aria-invalid={!!error}
      />
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

function Stepper({
  label,
  value,
  min,
  onChange,
  focusField,
  disabled,
}: {
  label: string;
  value: number;
  min: number;
  onChange: (n: number) => void;
  focusField?: 'weight' | 'tokens';
  disabled?: boolean;
}) {
  const focusRequest = useStore((s) => s.focusRequest);
  const ref = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  useEffect(() => {
    if (focusField && focusRequest?.field === focusField) {
      ref.current?.focus();
      ref.current?.select();
    }
  }, [focusRequest, focusField]);
  const commit = () => {
    const n = Number.parseInt(text, 10);
    if (Number.isFinite(n) && n >= min && n !== value) onChange(Math.min(n, 9999));
    else setText(String(value));
  };
  return (
    <label className="field">
      <span>{label}</span>
      <div className="stepper">
        <button type="button" className="icon-btn" onClick={() => onChange(Math.max(min, value - 1))} disabled={disabled || value <= min} aria-label={`${label} verringern`}>
          −
        </button>
        <input
          ref={ref}
          inputMode="numeric"
          value={text}
          disabled={disabled}
          onChange={(e) => setText(e.target.value.replace(/[^0-9]/g, ''))}
          onBlur={commit}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        <button type="button" className="icon-btn" onClick={() => onChange(Math.min(9999, value + 1))} disabled={disabled} aria-label={`${label} erhöhen`}>
          +
        </button>
      </div>
    </label>
  );
}

function NodeFooter({ id, pinned }: { id: string; pinned?: boolean }) {
  const togglePin = useStore((s) => s.togglePin);
  const deleteSelection = useStore((s) => s.deleteSelection);
  const mode = useStore((s) => s.mode);
  return (
    <div className="inspector-actions">
      <button className={`btn btn-small ${pinned ? 'active' : ''}`} onClick={() => togglePin(id)} aria-pressed={!!pinned} title="Position fixieren (F)">
        <Icon name="pin" size={14} /> {pinned ? 'Fixiert' : 'Fixieren'}
      </button>
      {mode === 'edit' && (
        <button className="btn btn-small btn-danger" onClick={deleteSelection} title="Löschen (Entf)">
          <Icon name="trash" size={14} /> Löschen
        </button>
      )}
    </div>
  );
}

function ArcList({ net, arcs, side }: { net: PetriNet; arcs: Arc[]; side: 'source' | 'target' }) {
  const select = useStore((s) => s.select);
  if (!arcs.length) return <span className="muted">∅</span>;
  return (
    <span className="chips">
      {arcs.map((a) => {
        const id = a[side];
        return (
          <button key={a.id} className="chip" onClick={() => select(kindFor(net, id) === 'place' ? { kind: 'place', id } : { kind: 'transition', id })}>
            {a.weight > 1 && <span className="chip-weight">{a.weight}·</span>}
            <span className="math">{nodeName(net, id)}</span>
          </button>
        );
      })}
    </span>
  );
}

const kindFor = (net: PetriNet, id: string) => (net.places.some((p) => p.id === id) ? 'place' : 'transition');

function PlaceInspector({ net, place }: { net: PetriNet; place: Place }) {
  const mode = useStore((s) => s.mode);
  const sim = useStore((s) => s.sim);
  const setTokens = useStore((s) => s.setTokens);
  return (
    <div className="inspector">
      <div className="inspector-kind">
        <span className="kind-icon place" /> Stelle
      </div>
      <NameField id={place.id} name={place.name} />
      <RoleField net={net} placeId={place.id} />
      {mode === 'edit' ? (
        <Stepper label="Anfangsmarkierung m₀" value={place.tokens} min={0} onChange={(n) => setTokens(place.id, n)} focusField="tokens" />
      ) : (
        <div className="field">
          <span>Markierung</span>
          <div className="math">
            m({place.name}) = {sim.marking[place.id] ?? 0} &nbsp;<span className="muted">(m₀: {place.tokens})</span>
          </div>
        </div>
      )}
      <div className="field">
        <span>
          Vorbereich •<span className="math">{place.name}</span>
        </span>
        <ArcList net={net} arcs={preset(net, place.id)} side="source" />
      </div>
      <div className="field">
        <span>
          Nachbereich <span className="math">{place.name}</span>•
        </span>
        <ArcList net={net} arcs={postset(net, place.id)} side="target" />
      </div>
      <NodeFooter id={place.id} pinned={place.pinned} />
    </div>
  );
}

function TransitionInspector({ net, t }: { net: PetriNet; t: Transition }) {
  const mode = useStore((s) => s.mode);
  const sim = useStore((s) => s.sim);
  const fire = useStore((s) => s.fire);
  const pre = preset(net, t.id);
  const post = postset(net, t.id);
  const enabled = isEnabled(net, sim.marking, t.id);
  const missing = shortages(net, sim.marking, t.id);

  // Effekt Δ = W(t, ·) − W(·, t)
  const delta = new Map<string, number>();
  pre.forEach((a) => delta.set(a.source, (delta.get(a.source) ?? 0) - a.weight));
  post.forEach((a) => delta.set(a.target, (delta.get(a.target) ?? 0) + a.weight));
  const effect = [...delta.entries()].filter(([, d]) => d !== 0);

  return (
    <div className="inspector">
      <div className="inspector-kind">
        <span className="kind-icon transition" /> Transition
      </div>
      <NameField id={t.id} name={t.name} />
      <LabelField net={net} t={t} />
      <div className="field">
        <span>
          Vorbereich <span className="muted">(verbraucht)</span>
        </span>
        <span className="math">
          •{t.name} = {presetMultiset(net, t.id)}
        </span>
        <ArcList net={net} arcs={pre} side="source" />
      </div>
      <div className="field">
        <span>
          Nachbereich <span className="muted">(erzeugt)</span>
        </span>
        <span className="math">
          {t.name}• = {postsetMultiset(net, t.id)}
        </span>
        <ArcList net={net} arcs={post} side="target" />
      </div>
      <div className="field">
        <span>Wirkung beim Schalten</span>
        {effect.length ? (
          <span className="chips">
            {effect.map(([id, d]) => (
              <span key={id} className={`chip ${d > 0 ? 'chip-plus' : 'chip-minus'}`}>
                <span className="math">{nodeName(net, id)}</span> {d > 0 ? `+${d}` : `−${-d}`}
              </span>
            ))}
          </span>
        ) : (
          <span className="muted">keine Änderung der Markierung</span>
        )}
      </div>
      {mode === 'simulate' && (
        <div className={`fire-box ${enabled ? 'on' : 'off'}`}>
          {enabled ? (
            <>
              <span>
                <strong>{t.name}</strong> ist aktiviert.
              </span>
              <button className="btn btn-primary btn-small" onClick={() => fire(t.id)}>
                Schalten
              </button>
            </>
          ) : (
            <span>
              <strong>{t.name}</strong> ist nicht aktiviert:{' '}
              {missing.length
                ? missing.map((s) => `${nodeName(net, s.placeId)} hat ${s.has}, braucht ${s.needs}`).join('; ')
                : ''}
            </span>
          )}
        </div>
      )}
      <NodeFooter id={t.id} pinned={t.pinned} />
    </div>
  );
}

function ArcInspector({ net, arc }: { net: PetriNet; arc: Arc }) {
  const mode = useStore((s) => s.mode);
  const setArcWeight = useStore((s) => s.setArcWeight);
  const deleteSelection = useStore((s) => s.deleteSelection);
  const s = nodeName(net, arc.source);
  const t = nodeName(net, arc.target);
  const fromPlace = net.places.some((p) => p.id === arc.source);
  return (
    <div className="inspector">
      <div className="inspector-kind">
        <span className="kind-icon arc" /> Kante <span className="math">({s}, {t})</span>
      </div>
      <Stepper label={`Gewicht W(${s}, ${t})`} value={arc.weight} min={1} onChange={(n) => setArcWeight(arc.id, n)} focusField="weight" disabled={mode === 'simulate'} />
      <p className="explain">
        {fromPlace ? (
          <>
            <span className="math">{t}</span> ist nur aktiviert, wenn <span className="math">{s}</span> mindestens {arc.weight}{' '}
            {arc.weight === 1 ? 'Marke' : 'Marken'} trägt, und verbraucht beim Schalten {arc.weight === 1 ? 'diese' : 'diese ' + arc.weight}.
          </>
        ) : (
          <>
            Schaltet <span className="math">{s}</span>, legt sie {arc.weight} {arc.weight === 1 ? 'Marke' : 'Marken'} in{' '}
            <span className="math">{t}</span> ab.
          </>
        )}
      </p>
      {mode === 'edit' && (
        <div className="inspector-actions">
          <button className="btn btn-small btn-danger" onClick={deleteSelection}>
            <Icon name="trash" size={14} /> Kante löschen
          </button>
        </div>
      )}
    </div>
  );
}

/** Rolle einer Stelle im Workflownetz (P, T, W, i, o). */
function RoleField({ net, placeId }: { net: PetriNet; placeId: string }) {
  const setWorkflowRole = useStore((s) => s.setWorkflowRole);
  const mode = useStore((s) => s.mode);
  const role = net.workflow?.sourceId === placeId ? 'i' : net.workflow?.sinkId === placeId ? 'o' : null;
  const options: { value: 'i' | 'o' | null; label: string; title: string }[] = [
    { value: null, label: '–', title: 'Keine besondere Rolle' },
    { value: 'i', label: 'Anfangsstelle i', title: 'Workflownetz: Anfangsstelle i (Anfangsmarkierung wird i)' },
    { value: 'o', label: 'Endstelle o', title: 'Workflownetz: Endstelle o' },
  ];
  return (
    <div className="field">
      <span>Rolle im Workflownetz</span>
      <div className="segmented segmented-small" role="radiogroup" aria-label="Rolle im Workflownetz">
        {options.map((o) => (
          <button
            key={o.label}
            role="radio"
            aria-checked={role === o.value}
            className={role === o.value ? 'active' : ''}
            disabled={mode === 'simulate'}
            title={o.title}
            onClick={() => setWorkflowRole(placeId, o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Beschriftung λ(t) einer Transition (beschriftetes Workflownetz). */
function LabelField({ net, t }: { net: PetriNet; t: Transition }) {
  const setTransitionLabel = useStore((s) => s.setTransitionLabel);
  const mode = useStore((s) => s.mode);
  const [value, setValue] = useState(t.label ?? '');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setValue(t.label ?? '');
    setError(null);
  }, [t.id, t.label]);
  const listId = `activities-${net.id}`;
  const submit = () => {
    if (value.trim() === (t.label ?? '')) return;
    const err = setTransitionLabel(t.id, value);
    setError(err);
    if (err) setValue(t.label ?? '');
  };
  return (
    <label className="field">
      <span>
        Beschriftung <span className="math">λ({t.name})</span> <span className="muted">(Aktivität oder τ, leer = keine)</span>
      </span>
      <input
        value={value}
        list={listId}
        disabled={mode === 'simulate'}
        placeholder="z. B. check"
        onChange={(e) => {
          setValue(e.target.value);
          setError(null);
        }}
        onBlur={submit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            setValue(t.label ?? '');
            (e.target as HTMLInputElement).blur();
          }
        }}
        aria-invalid={!!error}
      />
      <datalist id={listId}>
        {[...(net.activities ?? []), 'τ'].map((a) => (
          <option key={a} value={a} />
        ))}
      </datalist>
      {error && <span className="field-error">{error}</span>}
      {t.label && !net.workflow?.sourceId && (
        <span className="muted small">Beschriftungen erscheinen in der Notation, sobald i und o festgelegt sind (beschriftetes Workflownetz).</span>
      )}
    </label>
  );
}
