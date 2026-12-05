import { useMemo, useState } from 'react';
import {
  checkMarkingAnswer,
  evaluateSteps,
  formatStep,
  formatSteps,
  formatVector,
  minimalForTransitions,
  minimalMarking,
  parseMarkingInput,
  parseStepInput,
  sameMarking,
  sequentialOrdering,
  stepKindLabel,
} from '../model/calculator';
import { setMarking } from '../model/netOps';
import { initialMarking, markingMultiset } from '../model/semantics';
import type { Marking, PetriNet } from '../model/types';
import { useActiveNet, useStore } from '../store/store';
import { Icon } from './Icons';

/**
 * Rechnen mit Markierungen – typische Fragestellungen:
 *  1) Ist eine Schaltfolge / ein Schritt / eine Schrittfolge in m aktiviert, welche Markierung wird erreicht?
 *  2) Kleinste Markierung, die sie aktiviert
 *  3) Kleinste Markierung, in der bestimmte Transitionen aktiviert sind (einzeln / gleichzeitig)
 * Erst selbst rechnen, dann prüfen – der Rechenweg kommt auf Knopfdruck.
 */
export function CalculatorPanel() {
  const net = useActiveNet();
  const reveal = useStore((s) => s.settings.revealSolutions);
  const updateSettings = useStore((s) => s.updateSettings);
  // Neuer Schlüssel = alle Karten frisch: Eingaben, Antworten, aufgeklappte Rechenwege
  const [round, setRound] = useState(0);
  // Merkt sich, wie m₀ vor der ersten Übernahme durch den Rechner aussah (und was der Rechner zuletzt gesetzt hat)
  const [m0Change, setM0Change] = useState<{ netId: string; before: Marking; after: Marking } | null>(null);
  const commit = useStore((s) => s.commit);
  const toast = useStore((s) => s.toast);
  const ownChange = m0Change && m0Change.netId === net.id ? m0Change : null;

  const onAdoptM0 = (before: Marking, after: Marking) =>
    setM0Change((c) => (c && c.netId === net.id ? { ...c, after } : { netId: net.id, before, after }));

  const startOver = () => {
    if (ownChange) {
      if (sameMarking(net, initialMarking(net), ownChange.after)) {
        commit((n) => setMarking(n, ownChange.before));
        toast(`Neu begonnen – m₀ ist wieder ${markingMultiset(net, ownChange.before)}.`);
      } else {
        toast('Neu begonnen. m₀ wurde inzwischen von Hand geändert und bleibt deshalb so.');
      }
    }
    setM0Change(null);
    setRound((r) => r + 1);
  };

  if (net.transitions.length === 0) {
    return (
      <div className="panel calc">
        <p className="muted">Das Netz hat noch keine Transitionen. Zeichne ein Netz oder gib es in der Ansicht „Netz“ als Notation ein.</p>
      </div>
    );
  }

  return (
    <div className="panel calc">
      <div className="calc-toolbar">
        <label className="switch">
          <input type="checkbox" checked={reveal} onChange={(e) => updateSettings({ revealSolutions: e.target.checked })} />
          <span>Lösungen sofort zeigen</span>
        </label>
        <button
          className="btn btn-small"
          onClick={startOver}
          title={
            ownChange
              ? 'Alle Eingaben, Antworten und Rechenwege leeren und m₀ auf den Stand vor der Übernahme zurücksetzen'
              : 'Alle Eingaben, Antworten und Rechenwege leeren – das Netz bleibt unverändert'
          }
        >
          <Icon name="reset" size={14} /> Neu beginnen
        </button>
      </div>
      {ownChange && (
        <p className="muted small calc-note">
          m₀ wurde hier auf <span className="math">{markingMultiset(net, ownChange.after)}</span> gesetzt. „Neu beginnen“ stellt{' '}
          <span className="math">{markingMultiset(net, ownChange.before)}</span> wieder her.
        </p>
      )}
      <div key={`${net.id}-${round}`} className="calc-cards">
        <SequenceCard net={net} reveal={reveal} onAdoptM0={onAdoptM0} />
        <EnabledCard net={net} reveal={reveal} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

export function MarkingText({ net, m }: { net: PetriNet; m: Marking }) {
  return (
    <span className="marking">
      <span className="math">{markingMultiset(net, m)}</span> <span className="muted vec">{formatVector(net, m)}</span>
    </span>
  );
}

function AnswerField({ net, label, expected, placeholder }: { net: PetriNet; label: string; expected: Marking | null; placeholder?: string }) {
  const [text, setText] = useState('');
  const [checked, setChecked] = useState(false);
  const result = expected ? checkMarkingAnswer(net, text, expected) : null;
  return (
    <div className="answer">
      <label className="field">
        <span>{label}</span>
        <div className="answer-row">
          <input
            value={text}
            placeholder={placeholder ?? 'z. B. p1 + 2·p3'}
            spellCheck={false}
            onChange={(e) => {
              setText(e.target.value);
              setChecked(false);
            }}
            onKeyDown={(e) => e.key === 'Enter' && setChecked(true)}
          />
          <button className="btn btn-small" onClick={() => setChecked(true)} disabled={!text.trim()}>
            Prüfen
          </button>
        </div>
      </label>
      {checked && result && (
        <p className={`answer-feedback ${result.status}`} role="status">
          {result.status === 'correct' && '✓ Richtig.'}
          {result.status === 'wrong' && `✗ Noch nicht richtig – prüfe ${result.places.length === 1 ? 'die Stelle' : 'die Stellen'} ${result.places.join(', ')}.`}
          {result.status === 'invalid' && `Eingabe nicht verstanden: ${result.error}`}
        </p>
      )}
    </div>
  );
}

/** Antwort auf „aktiviert? – welche Markierung?“ */
function EnabledAnswer({ net, enabled, reached }: { net: PetriNet; enabled: boolean; reached: Marking | null }) {
  const [claim, setClaim] = useState<'yes' | 'no' | null>(null);
  const [text, setText] = useState('');
  const [checked, setChecked] = useState(false);
  let feedback: { ok: boolean; text: string } | null = null;
  if (checked && claim) {
    if (claim === 'no') feedback = enabled ? { ok: false, text: '✗ Sie ist aktiviert – rechne Schritt für Schritt nach.' } : { ok: true, text: '✓ Richtig, sie ist nicht aktiviert.' };
    else if (!enabled) feedback = { ok: false, text: '✗ Sie ist nicht aktiviert – irgendwo fehlen Marken.' };
    else {
      const r = checkMarkingAnswer(net, text, reached!);
      if (r.status === 'correct') feedback = { ok: true, text: '✓ Richtig: aktiviert, und die erreichte Markierung stimmt.' };
      else if (r.status === 'wrong') feedback = { ok: false, text: `✗ Aktiviert stimmt, aber die erreichte Markierung nicht – prüfe ${r.places.join(', ')}.` };
      else if (r.status === 'invalid') feedback = { ok: false, text: `Eingabe nicht verstanden: ${r.error}` };
      else feedback = { ok: false, text: 'Aktiviert stimmt – gib noch die erreichte Markierung an.' };
    }
  }
  return (
    <div className="answer">
      <div className="radio-row">
        <label>
          <input type="radio" checked={claim === 'yes'} onChange={() => { setClaim('yes'); setChecked(false); }} /> aktiviert, erreicht:
        </label>
        <input
          className="mono small-input"
          aria-label="Erreichte Markierung"
          value={text}
          disabled={claim !== 'yes'}
          placeholder="z. B. p1 + p4"
          onChange={(e) => { setText(e.target.value); setChecked(false); }}
          onKeyDown={(e) => e.key === 'Enter' && setChecked(true)}
        />
        <label>
          <input type="radio" checked={claim === 'no'} onChange={() => { setClaim('no'); setChecked(false); }} /> nicht aktiviert
        </label>
        <button className="btn btn-small" disabled={!claim} onClick={() => setChecked(true)}>
          Prüfen
        </button>
      </div>
      {feedback && <p className={`answer-feedback ${feedback.ok ? 'correct' : 'wrong'}`} role="status">{feedback.text}</p>}
    </div>
  );
}

export function Solution({ reveal, children, label = 'Rechenweg anzeigen' }: { reveal: boolean; children: React.ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  if (reveal || open) return <div className="solution">{children}</div>;
  return (
    <button className="btn btn-small solution-toggle" onClick={() => setOpen(true)}>
      <Icon name="eye" size={14} /> {label}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Karte 1: Schaltfolge / Schritt / Schrittfolge                        */
/* ------------------------------------------------------------------ */

function SequenceCard({ net, reveal, onAdoptM0 }: { net: PetriNet; reveal: boolean; onAdoptM0: (before: Marking, after: Marking) => void }) {
  const [input, setInput] = useState('');
  const [startMode, setStartMode] = useState<'m0' | 'custom'>('m0');
  const [startText, setStartText] = useState('');
  const commit = useStore((s) => s.commit);
  const playSequence = useStore((s) => s.playSequence);
  const toast = useStore((s) => s.toast);

  const parsed = useMemo(() => (input.trim() ? parseStepInput(net, input) : null), [net, input]);
  const start = useMemo(() => {
    if (startMode === 'm0') return { ok: true as const, marking: initialMarking(net) };
    return parseMarkingInput(net, startText);
  }, [net, startMode, startText]);

  const ok = parsed?.ok ? parsed : null;
  const evaluation = ok && start.ok ? evaluateSteps(net, start.marking, ok.steps) : null;
  const minimal = ok ? minimalMarking(net, ok.steps) : null;
  const what = ok ? stepKindLabel(ok.kind) : 'Folge';
  // Mit Artikel: die Schaltfolge, der Schritt, die Schrittfolge
  const theWhat = ok ? `${ok.kind === 'step' ? 'der' : 'die'} ${what}` : 'die Folge';
  // Schritte lassen sich immer auch nacheinander schalten (m ≥ •S)
  const flat = ok ? ok.steps.flatMap((s) => s.flatMap(({ tId, n }) => Array<string>(n).fill(tId))) : [];
  const sourceName = (startMode === 'm0' ? 'm₀' : 'm').toString();
  const resetKey = `${input}|${startMode}|${startText}|${net.id}`;

  return (
    <section className="calc-card">
      <h3>Schaltfolge, Schritt oder Schrittfolge</h3>
      <label className="field">
        <span>Eingabe</span>
        <input
          className="mono"
          value={input}
          placeholder="A B C · 2·A + B · (A+B)(B+C)"
          spellCheck={false}
          onChange={(e) => setInput(e.target.value)}
          aria-invalid={parsed ? !parsed.ok : undefined}
        />
      </label>
      {parsed && !parsed.ok && <p className="parse-status error">{parsed.error}</p>}
      {ok && (
        <p className="muted small">
          Erkannt: {what} <span className="math">{formatSteps(net, ok.kind, ok.steps)}</span>
          {ok.kind !== 'step' && ` mit ${ok.steps.length} ${ok.steps.length === 1 ? 'Schritt' : 'Schritten'}`}.
        </p>
      )}

      <div className="field">
        <span>Ausgangsmarkierung</span>
        <div className="radio-row">
          <label>
            <input type="radio" checked={startMode === 'm0'} onChange={() => setStartMode('m0')} /> m₀ = <span className="math">{markingMultiset(net, initialMarking(net))}</span>
          </label>
          <label>
            <input type="radio" checked={startMode === 'custom'} onChange={() => setStartMode('custom')} /> andere:
          </label>
          {startMode === 'custom' && (
            <input className="mono small-input" aria-label="Andere Ausgangsmarkierung" value={startText} placeholder="p1 + 2·p3 oder (1, 0, 2)" onChange={(e) => setStartText(e.target.value)} spellCheck={false} />
          )}
        </div>
        {!start.ok && <p className="parse-status error">{start.error}</p>}
      </div>

      {ok && evaluation && minimal && (
        <div key={resetKey}>
          <div className="question">
            <p className="q">
              a) Ist {theWhat} in {sourceName} aktiviert? Wenn ja: Welche Markierung wird erreicht?
            </p>
            <EnabledAnswer net={net} enabled={evaluation.enabled} reached={evaluation.reached} />
            <Solution reveal={reveal}>
              <StepTable net={net} evaluation={evaluation} sourceName={sourceName} />
              {evaluation.enabled ? (
                <p className="verdict yes">
                  Aktiviert. Erreicht wird <MarkingText net={net} m={evaluation.reached!} />.
                </p>
              ) : (
                <p className="verdict no">
                  Nicht aktiviert: Schritt {evaluation.failedAt! + 1} braucht{' '}
                  {evaluation.rows[evaluation.failedAt!].shortage.map((s) => `${s.needs}× ${net.places.find((p) => p.id === s.placeId)?.name}`).join(', ')}, vorhanden{' '}
                  {evaluation.rows[evaluation.failedAt!].shortage.map((s) => `${s.has}`).join(', ')}.
                </p>
              )}
              {!evaluation.enabled && <StepVsSequenceHint net={net} row={evaluation.rows[evaluation.failedAt!]} />}
              {evaluation.enabled && startMode === 'm0' && (
                <button className="btn btn-small" onClick={() => playSequence(flat)}>
                  <Icon name="play" size={12} /> Im Simulator abspielen
                </button>
              )}
            </Solution>
          </div>

          <div className="question">
            <p className="q">b) Kleinste Markierung, in der {theWhat} aktiviert ist</p>
            <AnswerField net={net} label="Deine Antwort" expected={minimal.minimal} />
            <Solution reveal={reveal}>
              <MinimalTable net={net} rows={minimal.rows} />
              <p className="verdict yes">
                Kleinste Markierung: <MarkingText net={net} m={minimal.minimal} />
              </p>
              <button
                className="btn btn-small"
                onClick={() => {
                  onAdoptM0(initialMarking(net), minimal.minimal);
                  commit((n) => setMarking(n, minimal.minimal));
                  toast('Kleinste Markierung als m₀ übernommen (rückgängig mit Strg+Z).');
                }}
              >
                Als m₀ übernehmen
              </button>
            </Solution>
          </div>
        </div>
      )}
    </section>
  );
}

function StepTable({ net, evaluation, sourceName }: { net: PetriNet; evaluation: ReturnType<typeof evaluateSteps>; sourceName: string }) {
  const name = (id: string) => net.places.find((p) => p.id === id)?.name ?? '?';
  const mName = (k: number): React.ReactNode => (k === 0 ? sourceName : <>m<sub>{k}</sub></>);
  return (
    <div className="steps-log">
      {evaluation.rows.map((r, k) => (
        <div key={k} className={`step-block ${r.enabled ? '' : 'fail'}`}>
          <div className="step-title">
            Schritt {k + 1}: <span className="math">S<sub>{k + 1}</sub> = {formatStep(net, r.step)}</span>
          </div>
          <div className="step-grid">
            <span className="math">{mName(k)}</span>
            <span className="vec">{formatVector(net, r.before)}</span>
            <span className="math">•S<sub>{k + 1}</sub></span>
            <span className="vec">
              {formatVector(net, r.pre)} {r.enabled ? <span className="ok">✓ {mName(k)} ≥ •S<sub>{k + 1}</sub></span> : <span className="bad">✗ {r.shortage.map((x) => `${name(x.placeId)}: ${x.has} < ${x.needs}`).join(', ')}</span>}
            </span>
            {r.after && (
              <>
                <span className="math">S<sub>{k + 1}</sub>•</span>
                <span className="vec">{formatVector(net, r.post)}</span>
                <span className="math">{mName(k + 1)}</span>
                <span className="vec">
                  {formatVector(net, r.after)} <span className="muted">= {mName(k)} − •S<sub>{k + 1}</sub> + S<sub>{k + 1}</sub>•</span>
                </span>
              </>
            )}
          </div>
        </div>
      ))}
      <p className="muted small">Vektoren in der Reihenfolge ({net.places.map((p) => p.name).join(', ')}).</p>
    </div>
  );
}

function MinimalTable({ net, rows }: { net: PetriNet; rows: ReturnType<typeof minimalMarking>['rows'] }) {
  return (
    <div className="steps-log">
      {rows.map((r, k) => (
        <div key={k} className="step-block">
          <div className="step-title">
            Schritt {k + 1}: <span className="math">S<sub>{k + 1}</sub> = {formatStep(net, r.step)}</span>
          </div>
          <div className="step-grid">
            <span className="math">•S<sub>{k + 1}</sub></span>
            <span className="vec">{formatVector(net, r.pre)}</span>
            <span className="math">S<sub>{k + 1}</sub>•</span>
            <span className="vec">{formatVector(net, r.post)}</span>
            <span className="math">d<sub>{k + 1}</sub></span>
            <span className="vec">{formatVector(net, r.demand)}</span>
          </div>
        </div>
      ))}
      <p className="muted small">
        dₖ = •S₁ + … + •Sₖ − (S₁• + … + Sₖ₋₁•): so viele Marken müssen vor Schritt k insgesamt da gewesen sein. Die kleinste Markierung
        ist je Stelle das Maximum aus 0 und allen dₖ. Vektoren in der Reihenfolge ({net.places.map((p) => p.name).join(', ')}).
      </p>
    </div>
  );
}


/* ------------------------------------------------------------------ */
/* Karte 2: kleinste Markierung für mehrere Transitionen                */
/* ------------------------------------------------------------------ */

function EnabledCard({ net, reveal }: { net: PetriNet; reveal: boolean }) {
  const [chosen, setChosen] = useState<string[]>([]);
  const valid = chosen.filter((id) => net.transitions.some((t) => t.id === id));
  const r = valid.length ? minimalForTransitions(net, valid) : null;
  const names = valid.map((id) => net.transitions.find((t) => t.id === id)!.name);
  const differs = r && net.places.some((p) => r.individually[p.id] !== r.together[p.id]);

  return (
    <section className="calc-card">
      <h3>Kleinste Markierung, in der Transitionen aktiviert sind</h3>
      <div className="chips">
        {net.transitions.map((t) => (
          <button
            key={t.id}
            className={`chip ${valid.includes(t.id) ? 'chip-on' : ''}`}
            aria-pressed={valid.includes(t.id)}
            onClick={() => setChosen((c) => (c.includes(t.id) ? c.filter((x) => x !== t.id) : [...c, t.id]))}
          >
            <span className="math">{t.name}</span>
          </button>
        ))}
      </div>
      {r && (
        <div key={valid.join(',')}>
          <div className="question">
            <p className="q">
              a) Kleinste Markierung, in der {names.join(' und ')} {names.length > 1 ? 'jeweils' : ''} aktiviert {names.length > 1 ? 'sind' : 'ist'}
            </p>
            <AnswerField net={net} label="Deine Antwort" expected={r.individually} />
          </div>
          {names.length > 1 && (
            <div className="question">
              <p className="q">b) Kleinste Markierung, in der der Schritt {names.join(' + ')} aktiviert ist (gleichzeitig)</p>
              <AnswerField net={net} label="Deine Antwort" expected={r.together} />
            </div>
          )}
          <Solution reveal={reveal}>
            <ul className="calc-list">
              {valid.map((id, i) => (
                <li key={id}>
                  <span className="math">
                    •{names[i]} = {markingMultiset(net, minimalForTransitions(net, [id]).together)}
                  </span>
                </li>
              ))}
            </ul>
            <p className="verdict yes">
              {names.length > 1 ? 'Jeweils (komponentenweises Maximum): ' : 'Kleinste Markierung: '}
              <MarkingText net={net} m={r.individually} />
            </p>
            {names.length > 1 && (
              <p className="verdict yes">
                Gleichzeitig als Schritt (Summe): <MarkingText net={net} m={r.together} />
              </p>
            )}
            {names.length > 1 && !differs && <p className="muted small">Hier fallen beide Lesarten zusammen, weil sich die Vorbereiche keine Stelle teilen.</p>}
            {differs && (
              <p className="muted small">
                Achtung, typische Falle: „{names.join(' und ')} sind aktiviert“ heißt jede für sich. Sollen sie <em>gleichzeitig</em> schalten, braucht
                man die Summe der Vorbereiche.
              </p>
            )}
          </Solution>
        </div>
      )}
    </section>
  );
}

/**
 * Typische Falle: Ein Schritt ist nicht aktiviert, seine Transitionen ließen
 * sich aber nacheinander schalten (zurückgelegte Marken werden wiederverwendet).
 */
function StepVsSequenceHint({ net, row }: { net: PetriNet; row: ReturnType<typeof evaluateSteps>['rows'][number] }) {
  const occurrences = row.step.reduce((s, x) => s + x.n, 0);
  if (occurrences < 2) return null;
  const order = sequentialOrdering(net, row.before, row.step);
  if (!order) return null;
  const name = (id: string) => net.transitions.find((t) => t.id === id)?.name ?? '?';
  return (
    <p className="hint">
      <strong>Achtung, Unterschied zur Schaltfolge:</strong> Nacheinander als Schaltfolge{' '}
      <span className="math">{order.map(name).join(' ')}</span> ginge es. Ein Schritt schaltet aber alle seine Transitionen{' '}
      <em>gleichzeitig</em>: Er braucht m ≥ •S = <span className="math">{markingMultiset(net, row.pre)}</span>. Marken, die eine
      Transition des Schritts zurücklegt, stehen erst nach dem Schritt wieder zur Verfügung.
    </p>
  );
}
