import { Fragment, useMemo, useState } from 'react';
import { formatVector, parseMarkingInput } from '../model/calculator';
import {
  binaryInvariant,
  boundsFromInvariant,
  checkInvariant,
  formatWeights,
  incidenceMatrix,
  invariantReport,
  isBinary,
  MAX_BINARY_PLACES,
  smallestContaining,
  weightedSum,
  type InvariantReport,
  type Weights,
} from '../model/invariants';
import { initialMarking, markingMultiset } from '../model/semantics';
import { serializeNet } from '../model/serialize';
import type { PetriNet } from '../model/types';
import { useActiveNet, useStore } from '../store/store';
import { Solution } from './CalculatorPanel';
import { Icon } from './Icons';

/**
 * Stelleninvarianten: Kandidaten prüfen, minimale Invarianten (Farkas),
 * Überdeckung, Gewichte 0/1, konstante Markensumme, Inzidenzmatrix.
 * Erst selbst rechnen, dann prüfen – Lösungen auf Knopfdruck.
 */
export function InvariantsPanel({ active }: { active: boolean }) {
  const net = useActiveNet();
  const key = useMemo(() => serializeNet(net), [net]);
  const reveal = useStore((s) => s.settings.revealSolutions);
  const updateSettings = useStore((s) => s.updateSettings);
  const [round, setRound] = useState(0);
  // Nur rechnen, wenn die Ansicht sichtbar ist (die 0/1-Suche kann teuer sein)
  const report = useMemo(() => (active ? invariantReport(net) : null), [key, active]); // eslint-disable-line react-hooks/exhaustive-deps

  if (net.places.length === 0) {
    return (
      <div className="panel calc">
        <p className="muted">Das Netz hat noch keine Stellen. Zeichne ein Netz oder gib es in der Ansicht „Netz“ als Notation ein.</p>
      </div>
    );
  }
  if (!report) return <div className="panel calc muted">Berechne …</div>;

  return (
    <div className="panel calc">
      <div className="calc-toolbar">
        <label className="switch">
          <input type="checkbox" checked={reveal} onChange={(e) => updateSettings({ revealSolutions: e.target.checked })} />
          <span>Lösungen sofort zeigen</span>
        </label>
        <button className="btn btn-small" onClick={() => setRound((r) => r + 1)} title="Alle Eingaben, Antworten und Lösungen leeren">
          <Icon name="reset" size={14} /> Neu beginnen
        </button>
      </div>
      <div key={`${net.id}-${round}`} className="calc-cards">
        <MatrixCard net={net} />
        <CheckCard net={net} report={report} />
        <QuestionsCard net={net} report={report} reveal={reveal} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

const signed = (v: number) => (v < 0 ? `−${-v}` : v > 0 ? `+${v}` : '0');
const placeName = (net: PetriNet, id: string) => net.places.find((p) => p.id === id)?.name ?? '?';
const transName = (net: PetriNet, id: string) => net.transitions.find((t) => t.id === id)?.name ?? '?';
const total = (s: Weights) => Object.values(s).reduce((a, v) => a + v, 0);

function WeightsText({ net, s }: { net: PetriNet; s: Weights }) {
  return (
    <span className="marking">
      <span className="math">{formatWeights(net, s)}</span> <span className="muted vec">{formatVector(net, s)}</span>
    </span>
  );
}

/** Zeile „s = … · Σ s(p)·m₀(p) = k“ für eine gefundene Invariante. */
function InvariantLine({ net, s }: { net: PetriNet; s: Weights }) {
  const m0 = initialMarking(net);
  return (
    <li>
      <WeightsText net={net} s={s} />{' '}
      <span className="muted small">
        · Summe bei m₀: {weightedSum(net, s, m0)}
        {isBinary(net, s) ? ' · nur 0/1' : ' · Gewichte > 1'}
      </span>
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* Inzidenzmatrix                                                       */
/* ------------------------------------------------------------------ */

function MatrixCard({ net }: { net: PetriNet }) {
  const inc = incidenceMatrix(net);
  const rowsPlaces = useStore((s) => s.settings.matrixRowsPlaces);
  const updateSettings = useStore((s) => s.updateSettings);
  // Zeilen und Spalten je nach Konvention (beide Darstellungen sind verbreitet); der Eintrag bleibt W(t, p) − W(p, t)
  const rows = rowsPlaces ? net.places : net.transitions;
  const cols = rowsPlaces ? net.transitions : net.places;
  const entry = (r: number, c: number) => (rowsPlaces ? inc.C[c][r] : inc.C[r][c]);
  return (
    <section className="calc-card">
      <details open>
        <summary>
          <h3 className="inline-h3">Inzidenzmatrix C</h3>
        </summary>
        <div className="segmented segmented-small matrix-orientation" role="radiogroup" aria-label="Zeilen der Inzidenzmatrix">
          <button role="radio" aria-checked={!rowsPlaces} className={rowsPlaces ? '' : 'active'} onClick={() => updateSettings({ matrixRowsPlaces: false })}>
            Zeilen: Transitionen
          </button>
          <button role="radio" aria-checked={rowsPlaces} className={rowsPlaces ? 'active' : ''} onClick={() => updateSettings({ matrixRowsPlaces: true })}>
            Zeilen: Stellen
          </button>
        </div>
        <div className="table-wrap">
          <table className="calc-table inc-table">
            <thead>
              <tr>
                <th />
                {cols.map((n) => (
                  <th key={n.id} className="math">
                    {n.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((n, i) => (
                <tr key={n.id}>
                  <th className="math">{n.name}</th>
                  {cols.map((_, j) => {
                    const v = entry(i, j);
                    return (
                      <td key={j} className={`vec ${v > 0 ? 'pos' : v < 0 ? 'neg' : 'zero'}`}>
                        {signed(v)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rowsPlaces ? (
          <p className="muted small">
            Zeilen Stellen, Spalten Transitionen. C(p, t) = W(t, p) − W(p, t): Wie viele Marken das Schalten von t auf p ändert. Eine
            Gewichtung s ist genau dann eine Stelleninvariante, wenn für jede Spalte t gilt: Σ s(p)·C(p, t) = 0 (kurz sᵀ · C = 0).
          </p>
        ) : (
          <p className="muted small">
            Zeilen Transitionen, Spalten Stellen. C(t, p) = W(t, p) − W(p, t): Wie viele Marken das Schalten von t auf p ändert. Eine
            Gewichtung s ist genau dann eine Stelleninvariante, wenn für jede Zeile t gilt: Σ C(t, p)·s(p) = 0 (kurz C · s = 0).
          </p>
        )}
      </details>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Kandidat prüfen                                                      */
/* ------------------------------------------------------------------ */

function CheckCard({ net, report }: { net: PetriNet; report: InvariantReport }) {
  const [text, setText] = useState('');
  const parsed = useMemo(() => (text.trim() ? parseMarkingInput(net, text) : null), [net, text]);
  const s = parsed?.ok ? parsed.marking : null;
  const check = s ? checkInvariant(net, s) : null;
  const m0 = initialMarking(net);
  const covers = s && net.places.every((p) => s[p.id] > 0);

  return (
    <section className="calc-card">
      <h3>Gewichtung prüfen</h3>
      <div className="muted small card-intro">
        <p>
          Gib jeder Stelle ein Gewicht <span className="math">s(p)</span>; nicht genannte Stellen haben das Gewicht 0. Für jede Markierung{' '}
          <span className="math">m</span> ergibt sich daraus die gewichtete Markensumme
        </p>
        <p className="formula">
          <span className="math">Σ s(p)·m(p)</span> <span>(Marken jeder Stelle mal ihr Gewicht, alles addiert).</span>
        </p>
        <p>
          Beim Schalten dürfen sich Marken zwischen den Stellen verschieben – entscheidend ist nur, ob sich diese Summe ändert. PetriLab
          rechnet das unten für jede Transition vor: Ist die Änderung überall 0, bleibt die Summe immer gleich, und s ist eine
          Stelleninvariante.
        </p>
      </div>
      <label className="field">
        <span>Gewichtung s</span>
        <input
          className="mono"
          value={text}
          placeholder="z. B. p1 + 2·p3 oder (1, 0, 2)"
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          aria-invalid={parsed ? !parsed.ok : undefined}
        />
      </label>
      {parsed && !parsed.ok && <p className="parse-status error">{parsed.error}</p>}
      {s && check && check.isZero && (
        <p className="hint">Das ist die Nullgewichtung. Sie erfüllt C · s = 0 trivial und zählt nicht als Stelleninvariante.</p>
      )}
      {s && check && !check.isZero && (
        <>
          <div className="table-wrap">
            <table className="calc-table">
              <thead>
                <tr>
                  <th>Transition</th>
                  <th>
                    Änderung der Summe beim Schalten <span className="math th-formula">Σ C(t, p)·s(p)</span>
                  </th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {check.rows.map((r) => (
                  <tr key={r.tId} className={r.sum !== 0 ? 'fail' : ''}>
                    <td className="math">{transName(net, r.tId)}</td>
                    <td className="vec">
                      {r.terms.length === 0
                        ? '0'
                        : r.terms.map((x, i) => (
                            <Fragment key={x.placeId}>
                              {i > 0 && ' + '}
                              <span title={`C(${transName(net, r.tId)}, ${placeName(net, x.placeId)}) · s(${placeName(net, x.placeId)})`}>
                                ({signed(x.c)})·{x.s}
                                <sub>{placeName(net, x.placeId)}</sub>
                              </span>
                            </Fragment>
                          ))}{' '}
                      = {r.sum < 0 ? `−${-r.sum}` : r.sum}
                    </td>
                    <td>{r.sum === 0 ? '✓' : '✗'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            So liest du einen Summanden, z. B. (−1)·2<sub>p</sub>: Die Transition nimmt 1 Marke von p (Eintrag C(t, p) der Matrix oben),
            und p hat Gewicht 2 – die Summe sinkt dadurch um 2. Stellen mit Gewicht 0 oder ohne Änderung tragen nichts bei und fehlen.
          </p>
          {check.isInvariant ? (
            <>
              <p className="verdict yes">
                ✓ s = <span className="math">{formatWeights(net, s)}</span> ist eine Stelleninvariante.
              </p>
              <p className="muted small">
                Gewichtete Markensumme bei m₀ = <span className="math">{markingMultiset(net, m0)}</span>: Σ s(p)·m₀(p) ={' '}
                <strong>{weightedSum(net, s, m0)}</strong>. Dieser Wert bleibt bei jedem Schalten gleich.
                {covers ? ' s überdeckt alle Stellen.' : ` Nicht überdeckt: ${net.places.filter((p) => !(s[p.id] > 0)).map((p) => p.name).join(', ')}.`}
                {isBinary(net, s) ? ' Nur Gewichte 0 und 1.' : ' Enthält Gewichte größer als 1.'}
                {!report.invariants.some((x) => net.places.every((p) => x[p.id] === s[p.id])) &&
                  report.status === 'ok' &&
                  ' Sie ist nicht minimal (oder nicht normiert).'}
              </p>
            </>
          ) : (
            <p className="verdict no">
              ✗ Keine Stelleninvariante: Das Schalten von {check.violating.map((id) => transName(net, id)).join(', ')} verändert die gewichtete
              Summe (rot markierte Zeilen).
            </p>
          )}
        </>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Fragen                                                               */
/* ------------------------------------------------------------------ */

type Requirement = { kind: 'any' } | { kind: 'contains'; placeId: string } | { kind: 'covers' };

/** Antwortfeld: eine Gewichtung angeben oder „gibt es nicht“ wählen. Verrät nicht die Lösung. */
function InvariantAnswer({ net, report, req }: { net: PetriNet; report: InvariantReport; req: Requirement }) {
  const [claim, setClaim] = useState<'some' | 'none' | null>(null);
  const [text, setText] = useState('');
  const [checked, setChecked] = useState(false);

  const exists: boolean | null =
    req.kind === 'any'
      ? report.exists
      : req.kind === 'covers'
        ? report.covering
          ? true
          : report.status === 'ok'
            ? false
            : null
        : report.status === 'ok'
          ? report.covered.includes(req.placeId)
          : null;

  let feedback: { ok: boolean; text: string } | null = null;
  if (checked && claim === 'none') {
    if (exists === null) feedback = { ok: false, text: 'Das lässt sich hier nicht entscheiden (Netz zu groß für die vollständige Berechnung).' };
    else feedback = exists ? { ok: false, text: '✗ Es gibt eine.' } : { ok: true, text: '✓ Richtig, es gibt keine.' };
  } else if (checked && claim === 'some') {
    const r = parseMarkingInput(net, text);
    if (!r.ok) feedback = { ok: false, text: `Eingabe nicht verstanden: ${r.error}` };
    else {
      const c = checkInvariant(net, r.marking);
      const s = r.marking;
      if (c.isZero) feedback = { ok: false, text: '✗ Die Nullgewichtung zählt nicht.' };
      else if (!c.isInvariant)
        feedback = { ok: false, text: `✗ Keine Stelleninvariante – prüfe ${c.violating.length === 1 ? 'die Transition' : 'die Transitionen'} ${c.violating.map((id) => transName(net, id)).join(', ')}.` };
      else if (req.kind === 'contains' && !(s[req.placeId] > 0))
        feedback = { ok: false, text: `✗ Eine Stelleninvariante, aber ${placeName(net, req.placeId)} ist nicht enthalten.` };
      else if (req.kind === 'covers' && net.places.some((p) => !(s[p.id] > 0)))
        feedback = {
          ok: false,
          text: `✗ Eine Stelleninvariante, aber nicht überdeckt: ${net.places.filter((p) => !(s[p.id] > 0)).map((p) => p.name).join(', ')}.`,
        };
      else if (req.kind === 'contains') {
        const best = smallestContaining(report, req.placeId);
        feedback = best && total(s) > total(best) ? { ok: true, text: '✓ Richtig – es geht aber noch kleiner.' } : { ok: true, text: '✓ Richtig.' };
      } else feedback = { ok: true, text: '✓ Richtig.' };
    }
  }

  return (
    <div className="answer">
      <div className="radio-row">
        <label>
          <input type="radio" checked={claim === 'some'} onChange={() => { setClaim('some'); setChecked(false); }} /> s =
        </label>
        <input
          className="mono small-input"
          aria-label="Stelleninvariante s"
          value={text}
          disabled={claim !== 'some'}
          placeholder="z. B. p1 + 2·p3"
          spellCheck={false}
          onChange={(e) => { setText(e.target.value); setChecked(false); }}
          onKeyDown={(e) => e.key === 'Enter' && setChecked(true)}
        />
        <label>
          <input type="radio" checked={claim === 'none'} onChange={() => { setClaim('none'); setChecked(false); }} /> gibt es nicht
        </label>
        <button className="btn btn-small" disabled={!claim || (claim === 'some' && !text.trim())} onClick={() => setChecked(true)}>
          Prüfen
        </button>
      </div>
      {feedback && <p className={`answer-feedback ${feedback.ok ? 'correct' : 'wrong'}`} role="status">{feedback.text}</p>}
    </div>
  );
}

function QuestionsCard({ net, report, reveal }: { net: PetriNet; report: InvariantReport; reveal: boolean }) {
  const [placeId, setPlaceId] = useState<string | null>(null);
  const [binaryClaim, setBinaryClaim] = useState<'yes' | 'no' | null>(null);
  const [binaryChecked, setBinaryChecked] = useState(false);
  const chosen = placeId && net.places.some((p) => p.id === placeId) ? placeId : null;
  const m0 = initialMarking(net);
  const limited = report.status === 'limit';

  // report ändert sich nur mit der Netzstruktur – Verschieben von Knoten löst keine neue 0/1-Suche aus
  const binary = useMemo(() => binaryInvariant(net, report), [report]); // eslint-disable-line react-hooks/exhaustive-deps
  const smallest = chosen ? smallestContaining(report, chosen) : null;
  const bounds = report.covering ? boundsFromInvariant(net, report.covering, m0) : null;

  let binaryFeedback: { ok: boolean; text: string } | null = null;
  if (binaryChecked && binaryClaim) {
    if (binary.status === 'unknown') binaryFeedback = { ok: false, text: 'Das lässt sich hier nicht entscheiden (zu viele Stellen).' };
    else {
      const truth = binary.status === 'found';
      binaryFeedback = (binaryClaim === 'yes') === truth ? { ok: true, text: '✓ Richtig.' } : { ok: false, text: '✗ Nicht richtig.' };
    }
  }

  return (
    <section className="calc-card">
      <h3>Fragen zu Stelleninvarianten</h3>
      {limited && (
        <p className="hint">
          Die minimalen Stelleninvarianten ließen sich nicht vollständig berechnen (zu viele Zwischenergebnisse). Antworten, die das
          brauchen, bleiben offen.
        </p>
      )}

      <div className="question">
        <p className="q">a) Existenz einer Stelleninvariante</p>
        <p className="muted small q-hint">Gibt es überhaupt eine? Wenn ja, gib eine an, sonst wähle „gibt es nicht“.</p>
        <InvariantAnswer net={net} report={report} req={{ kind: 'any' }} />
        <Solution reveal={reveal} label="Alle minimalen Stelleninvarianten anzeigen">
          {report.invariants.length > 0 ? (
            <>
              <p className="verdict yes">
                {report.invariants.length === 1 ? 'Eine minimale Stelleninvariante' : `${report.invariants.length} minimale Stelleninvarianten`}{' '}
                (minimaler Träger, ggT 1):
              </p>
              <ul className="calc-list">
                {report.invariants.map((s, i) => (
                  <InvariantLine key={i} net={net} s={s} />
                ))}
              </ul>
              <p className="muted small">
                Jede Stelleninvariante ist eine nichtnegative Kombination dieser minimalen. Berechnet mit dem Farkas-Algorithmus: Gewichtungen
                (anfangs eine je Stelle) werden so kombiniert, dass die Summe Σ C(t, p)·s(p) für eine Transition nach der anderen 0 wird;
                Gewichtungen mit nicht minimalem Träger fallen weg.
              </p>
            </>
          ) : limited ? (
            <p className="muted">Nicht vollständig berechnet.</p>
          ) : (
            <p className="verdict no">
              Keine. Der Farkas-Algorithmus endet ohne Ergebnis: Keine Gewichtung außer 0 hält die gewichtete Markensumme bei jeder Transition gleich.
            </p>
          )}
        </Solution>
      </div>

      <div className="question">
        <p className="q">b) Kleinste Stelleninvariante mit einer gewählten Stelle</p>
        <p className="muted small q-hint">Wähle eine Stelle p. Gesucht ist eine Stelleninvariante mit s(p) &gt; 0 und möglichst kleinen Gewichten.</p>
        <div className="chips">
          {net.places.map((p) => (
            <button key={p.id} className={`chip ${chosen === p.id ? 'chip-on' : ''}`} aria-pressed={chosen === p.id} onClick={() => setPlaceId(p.id)}>
              <span className="math">{p.name}</span>
            </button>
          ))}
        </div>
        {chosen && (
          <div key={chosen}>
            <InvariantAnswer net={net} report={report} req={{ kind: 'contains', placeId: chosen }} />
            <Solution reveal={reveal}>
              {smallest ? (
                <>
                  <p className="verdict yes">
                    <WeightsText net={net} s={smallest} />
                  </p>
                  <p className="muted small">
                    Unter den minimalen Stelleninvarianten mit s({placeName(net, chosen)}) &gt; 0 die mit der kleinsten Gewichtssumme. Summe bei
                    m₀: {weightedSum(net, smallest, m0)}.
                  </p>
                </>
              ) : limited ? (
                <p className="muted">Nicht vollständig berechnet.</p>
              ) : (
                <p className="verdict no">Keine: {placeName(net, chosen)} kommt in keiner minimalen Stelleninvariante vor – also in gar keiner.</p>
              )}
            </Solution>
          </div>
        )}
      </div>

      <div className="question">
        <p className="q">c) Überdeckende Stelleninvariante</p>
        <p className="muted small q-hint">Jede Stelle bekommt ein Gewicht größer als 0.</p>
        <InvariantAnswer net={net} report={report} req={{ kind: 'covers' }} />
        <Solution reveal={reveal}>
          {report.covering ? (
            <>
              <p className="verdict yes">
                <WeightsText net={net} s={report.covering} />
              </p>
              <p className="muted small">
                {report.binaryCovering
                  ? 'Hier genügt Gewicht 1 für jede Stelle.'
                  : 'Summe minimaler Stelleninvarianten, die zusammen jede Stelle enthalten (gekürzt). Mit Gewicht 1 für jede Stelle geht es hier nicht.'}{' '}
                Die Summe bei m₀ ist {weightedSum(net, report.covering, m0)}. Weil jede Stelle ein positives Gewicht hat, ist das Netz damit für
                jede Anfangsmarkierung beschränkt
                {bounds && (
                  <>
                    ; bei m₀ gilt{' '}
                    {net.places.map((p, i) => (
                      <Fragment key={p.id}>
                        {i > 0 && ', '}
                        <span className="math">
                          {p.name} ≤ {bounds[p.id]}
                        </span>
                      </Fragment>
                    ))}
                  </>
                )}
                .
              </p>
            </>
          ) : limited ? (
            <p className="muted">Nicht vollständig berechnet.</p>
          ) : (
            <p className="verdict no">
              Nicht möglich:{' '}
              {report.uncovered.map((id) => placeName(net, id)).join(', ')}{' '}
              {report.uncovered.length === 1 ? 'kommt' : 'kommen'} in keiner Stelleninvariante vor.
            </p>
          )}
        </Solution>
      </div>

      <div className="question">
        <p className="q">d) Stelleninvariante nur mit Gewichten 0 und 1</p>
        <p className="muted small q-hint">Gibt es eine, die ohne Gewichte größer als 1 auskommt?</p>
        <div className="radio-row">
          <label>
            <input type="radio" checked={binaryClaim === 'yes'} onChange={() => { setBinaryClaim('yes'); setBinaryChecked(false); }} /> ja
          </label>
          <label>
            <input type="radio" checked={binaryClaim === 'no'} onChange={() => { setBinaryClaim('no'); setBinaryChecked(false); }} /> nein, Gewichte
            &gt; 1 nötig
          </label>
          <button className="btn btn-small" disabled={!binaryClaim} onClick={() => setBinaryChecked(true)}>
            Prüfen
          </button>
        </div>
        {binaryFeedback && <p className={`answer-feedback ${binaryFeedback.ok ? 'correct' : 'wrong'}`} role="status">{binaryFeedback.text}</p>}
        <Solution reveal={reveal}>
          {binary.status === 'found' && (
            <p className="verdict yes">
              Ja, z. B. <WeightsText net={net} s={binary.invariant} />
            </p>
          )}
          {binary.status === 'none' && (
            <p className="verdict no">
              {report.invariants.length ? 'Nein – jede Stelleninvariante braucht ein Gewicht größer als 1.' : 'Nein – es gibt überhaupt keine Stelleninvariante.'}
            </p>
          )}
          {binary.status === 'unknown' && (
            <p className="muted">Nicht entschieden: Bei mehr als {MAX_BINARY_PLACES} Stellen werden nicht alle 0/1-Gewichtungen durchsucht.</p>
          )}
          <p className="muted small">
            Eine Stelleninvariante, die alle Stellen mit Gewicht 1 überdeckt, gibt es genau dann, wenn „jede Stelle 1“ eine ist – hier:{' '}
            {report.binaryCovering ? 'ja' : 'nein'}.
          </p>
        </Solution>
      </div>
    </section>
  );
}
