import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { applyParsed, createEmptyNet } from '../model/netOps';
import { lineColumn, parseNotation, type Diagnostic, type ParseResult } from '../model/parser';
import { notationParts, serializeNet } from '../model/serialize';
import { postsetMultiset, presetMultiset } from '../model/semantics';
import { copyText } from '../lib/files';
import { useActiveNet, useStore } from '../store/store';
import { Icon } from './Icons';

const APPLY_DELAY = 350;

const canonicalOf = (r: ParseResult) => (r.ok ? serializeNet(applyParsed(createEmptyNet(), r.net)) : null);

/**
 * Textfeld für (P, T, W, m0). Gültige Eingaben werden nach kurzer Pause in
 * den Graphen übernommen; Änderungen am Graphen schreiben den Text neu,
 * sobald das Feld nicht fokussiert ist.
 */
export function NotationPanel() {
  const net = useActiveNet();
  const applyNotation = useStore((s) => s.applyNotation);
  const toast = useStore((s) => s.toast);
  const mode = useStore((s) => s.mode);

  const canonical = useMemo(() => serializeNet(net), [net]);
  const [draft, setDraft] = useState(canonical);
  const [result, setResult] = useState<ParseResult>(() => parseNotation(canonical));
  const [focused, setFocused] = useState(false);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const netIdRef = useRef(net.id);

  // Graph → Text
  useEffect(() => {
    const switched = netIdRef.current !== net.id;
    netIdRef.current = net.id;
    if (!switched) {
      if (focused) return;
      if (dirty.current && !result.ok) return; // fehlerhaften Entwurf nicht überschreiben
    }
    clearTimeout(timer.current);
    dirty.current = false;
    setDraft(canonical);
    setResult(parseNotation(canonical));
  }, [canonical, net.id, focused]); // eslint-disable-line react-hooks/exhaustive-deps

  // Text → Graph
  const commit = useCallback(
    (text: string) => {
      const r = parseNotation(text);
      setResult(r);
      if (!r.ok) return;
      const next = canonicalOf(r);
      const current = serializeNet(useStore.getState().nets[useStore.getState().activeId]);
      if (next !== current) applyNotation(r.net);
    },
    [applyNotation],
  );

  const onChange = (text: string) => {
    setDraft(text);
    dirty.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => commit(text), APPLY_DELAY);
  };

  const onBlur = () => {
    clearTimeout(timer.current);
    if (dirty.current) commit(draft);
    setFocused(false);
  };

  useEffect(() => () => clearTimeout(timer.current), []);

  // Die Analyse soll sagen, dass sie nicht zum fehlerhaften Text passt
  const setNotationError = useStore((s) => s.setNotationError);
  useEffect(() => setNotationError(!result.ok), [result.ok, setNotationError]);

  const restore = () => {
    dirty.current = false;
    setDraft(canonical);
    setResult(parseNotation(canonical));
  };

  const jumpTo = (d: Diagnostic) => {
    const ta = textRef.current;
    if (!ta) return;
    ta.focus();
    ta.setSelectionRange(d.from, Math.max(d.to, d.from + 1));
  };

  const copy = async (style: 'unicode' | 'ascii') => {
    if (await copyText(serializeNet(net, style))) toast(`Notation (${style === 'unicode' ? 'Unicode' : 'ASCII'}) kopiert.`);
  };

  const outOfSync = !result.ok && dirty.current && !focused;

  return (
    <section className="panel notation-panel" aria-label="Notation">
      <div className="section-head">
        <h2 className="pixel-heading">Notation</h2>
        <div className="head-actions">
          <button className="btn btn-small" onClick={() => copy('unicode')} title="Als Unicode kopieren: (𝑝1, 𝐴), 2 ⋅ (…)">
            <Icon name="copy" size={14} /> 𝑝₁
          </button>
          <button className="btn btn-small" onClick={() => copy('ascii')} title="Als ASCII kopieren: (p1, A), 2*(…)">
            <Icon name="copy" size={14} /> ASCII
          </button>
        </div>
      </div>
      <textarea
        ref={textRef}
        className={`notation-input ${result.ok ? '' : 'has-error'}`}
        value={draft}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        aria-label="Petrinetz in Tupel-Notation (P, T, W, m₀)"
        aria-invalid={!result.ok}
        readOnly={mode === 'simulate'}
        title={mode === 'simulate' ? 'Im Simulationsmodus ist die Notation schreibgeschützt.' : undefined}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={onBlur}
        onKeyDown={(e) => {
          if (e.key === 'Escape') (e.target as HTMLTextAreaElement).blur();
        }}
        rows={5}
      />
      <ParseStatus draft={draft} result={result} onJump={jumpTo} />
      {outOfSync && (
        <div className="banner banner-warn">
          Der Text ist fehlerhaft und deshalb nicht mit dem Graphen synchron.
          <button className="btn btn-small" onClick={restore}>
            Aus Graph wiederherstellen
          </button>
        </div>
      )}
      <FormalView />
    </section>
  );
}

function ParseStatus({ draft, result, onJump }: { draft: string; result: ParseResult; onJump: (d: Diagnostic) => void }) {
  const net = useActiveNet();
  if (!result.ok) {
    const { line, column } = lineColumn(draft, result.error.from);
    const from = result.error.from;
    const to = Math.max(result.error.to, from + 1);
    const before = draft.slice(Math.max(0, from - 24), from);
    const bad = draft.slice(from, to) || '⏎';
    const after = draft.slice(to, to + 16);
    return (
      <div className="parse-status error" role="alert">
        <button className="link-btn" onClick={() => onJump(result.error)}>
          Zeile {line}, Spalte {column}
        </button>
        : {result.error.message}
        <code className="excerpt">
          {from > 24 && '…'}
          {before}
          <mark>{bad}</mark>
          {after}
          {to + 16 < draft.length && '…'}
        </code>
      </div>
    );
  }
  return (
    <div className="parse-status ok">
      <Icon name="check" size={14} /> {net.places.length} {net.places.length === 1 ? 'Stelle' : 'Stellen'} · {net.transitions.length}{' '}
      {net.transitions.length === 1 ? 'Transition' : 'Transitionen'} · {net.arcs.length} {net.arcs.length === 1 ? 'Kante' : 'Kanten'}
      {result.warnings.map((w, i) => (
        <div key={i} className="parse-warning">
          <button className="link-btn" onClick={() => onJump(w)}>
            Hinweis
          </button>
          : {w.message}
        </div>
      ))}
    </div>
  );
}

function FormalView() {
  const net = useActiveNet();
  const mode = useStore((s) => s.mode);
  const sim = useStore((s) => s.sim);
  const parts = notationParts(net, 'plain');
  const order = net.places.map((p) => p.name).join(', ');
  const m0 = net.places.map((p) => p.tokens).join(', ');
  const m = net.places.map((p) => sim.marking[p.id] ?? 0).join(', ');
  const tName = (id: string) => net.transitions.find((t) => t.id === id)?.name ?? '?';

  return (
    <details className="formal" open>
      <summary>Formale Sicht</summary>
      <dl>
        <dt>P</dt>
        <dd className="math">{parts.P}</dd>
        <dt>T</dt>
        <dd className="math">{parts.T}</dd>
        <dt>W</dt>
        <dd className="math">{parts.W}</dd>
        <dt>
          m<sub>0</sub>
        </dt>
        <dd className="math">
          {net.places.length ? `(${m0})` : '()'}
          {net.places.length > 0 && <span className="vector-order"> für ({order})</span>}
        </dd>
        {parts.i && parts.o && (
          <>
            <dt>i, o</dt>
            <dd className="math">
              {parts.i}, {parts.o} <span className="vector-order">Anfangs- und Endstelle des Workflownetzes</span>
            </dd>
          </>
        )}
        {parts.Sigma !== undefined && (
          <>
            <dt>Σ</dt>
            <dd className="math">{parts.Sigma}</dd>
            <dt>λ</dt>
            <dd className="math">{parts.lambda}</dd>
          </>
        )}
        {mode === 'simulate' && (
          <>
            <dt>m</dt>
            <dd className="math current">
              ({m}){' '}
              {sim.trace.length > 0 && (
                <span className="vector-order">
                  m<sub>0</sub> [{sim.trace.map(tName).join(' ')}⟩ m
                </span>
              )}
            </dd>
          </>
        )}
      </dl>
      {net.transitions.length > 0 && (
        <details className="formal-sub">
          <summary>Vor- und Nachbereiche</summary>
          <div className="vorbereiche">
            <span className="head">t</span>
            <span className="head">•t</span>
            <span className="head">t•</span>
            {net.transitions.map((t) => (
              <Fragment key={t.id}>
                <span className="math">{t.name}</span>
                <span className="math">{presetMultiset(net, t.id)}</span>
                <span className="math">{postsetMultiset(net, t.id)}</span>
              </Fragment>
            ))}
          </div>
        </details>
      )}
    </details>
  );
}
