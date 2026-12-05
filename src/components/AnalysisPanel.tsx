import { useEffect, useMemo, useState } from 'react';
import { analyze, FEEDBACK_ID, feedbackNet, type AnalysisResult, type PropertyResult, type TransitionLevel, type Tri, type Witness, type WorkflowResult } from '../model/analysis';
import { uid } from '../model/ids';
import { formatWeights, invariantReport, weightedSum } from '../model/invariants';
import { initialMarking, markingMultiset } from '../model/semantics';
import { serializeNet } from '../model/serialize';
import { analyzeStructure } from '../model/structure';
import type { PetriNet } from '../model/types';
import { useActiveNet, useStore } from '../store/store';
import { Icon } from './Icons';

/** Kurzdefinitionen der geprüften Eigenschaften (zum Aufklappen an jeder Karte). */
const DEFINITIONS = {
  connected:
    'Lässt man die Pfeilrichtung weg, ist jeder Knoten (Stelle oder Transition) von jedem anderen aus über Kanten erreichbar. Das Netz zerfällt also nicht in getrennte Teile.',
  strongly:
    'Jeder Knoten ist von jedem anderen aus über einen gerichteten Pfad erreichbar, also entlang der Pfeilrichtung.',
  freeChoice:
    'Teilen sich zwei Transitionen eine Eingangsstelle, dann haben sie denselben Vorbereich (als Multimenge verglichen). Konflikte entstehen so nur zwischen Transitionen, die genau dieselben Marken verlangen.',
  bounded:
    'Von m₀ aus sind nur endlich viele verschiedene Markierungen erreichbar. Unbeschränkt ist das Netz genau dann, wenn es erreichbare Markierungen m und m′ gibt, wobei m′ von m aus erreichbar ist und m′ echt größer als m ist (überall mindestens gleich viele Marken, an einer Stelle mehr). Die Schaltfolge von m nach m′ lässt sich dann beliebig oft wiederholen.',
  terminating:
    'Es gibt nur endlich viele in m₀ aktivierte Schaltfolgen. Gleichwertig: Im Erreichbarkeitsgraphen gibt es keinen Kreis, und er ist endlich.',
  deadlock: 'In keiner erreichbaren Markierung bleibt das Netz stehen: Jede erreichbare Markierung aktiviert mindestens eine Transition.',
  live: 'Egal, welche Markierung erreicht wurde: Von dort aus lässt sich weiterschalten, sodass jede Transition noch mindestens einmal vorkommt.',
  workflow:
    'Ein Workflownetz hat genau eine Startstelle i ohne eingehende und genau eine Endstelle o ohne ausgehende Kanten. Ergänzt man eine zusätzliche Transition von o zurück nach i, wird das Netz stark zusammenhängend – jeder Knoten liegt also auf einem Weg von i nach o.',
  sound:
    'Ein Workflownetz ist sound, wenn (1) von jeder ab [i] erreichbaren Markierung aus die Endmarkierung [o] erreichbar bleibt, (2) beim Erreichen von o keine Marken mehr im Netz liegen und (3) jede Transition in irgendeiner erreichbaren Markierung aktiviert ist. Bedingung (2) folgt bereits aus (1). Gleichwertiger Test: Das um eine Transition von o nach i erweiterte Netz mit Anfangsmarkierung i ist lebendig und beschränkt.',
};

const LEVEL_LABEL: Record<TransitionLevel, string> = {
  dead: 'tot',
  quasi: 'quasi-lebendig',
  live: 'lebendig',
  fires: 'schaltbar',
  unknown: 'unbekannt',
};

const LEVEL_TITLE: Record<TransitionLevel, string> = {
  dead: 'Kann in keiner erreichbaren Markierung schalten.',
  quasi: 'Kann schalten, aber es gibt eine erreichbare Markierung, ab der sie nie wieder schalten kann.',
  live: 'Kann von jeder erreichbaren Markierung aus wieder schalten.',
  fires: 'Kann mindestens einmal schalten. Ob sie lebendig ist, lässt sich am Überdeckungsgraphen nicht ablesen.',
  unknown: 'Nicht entschieden (Zustandsraum zu groß).',
};

export function AnalysisPanel() {
  const net = useActiveNet();
  const key = useMemo(() => serializeNet(net), [net]);
  const structure = useMemo(() => analyzeStructure(net), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  // Eine Stelleninvariante, die alle Stellen überdeckt, belegt Beschränktheit unabhängig vom Zustandsraum
  const covering = useMemo(() => (net.places.length ? invariantReport(net).covering : null), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const [result, setResult] = useState<{ key: string; r: AnalysisResult } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const notationError = useStore((s) => s.notationError);

  useEffect(() => {
    const t = setTimeout(() => {
      try {
        const s = useStore.getState();
        setResult({ key, r: analyze(s.nets[s.activeId]) });
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    }, 200);
    return () => clearTimeout(t);
  }, [key]);

  if (net.transitions.length === 0 && net.places.length === 0) {
    return (
      <div className="analysis">
        <p className="muted">Zeichne ein Netz, dann erscheinen hier Zusammenhang, free-choice, Beschränktheit, Terminiertheit, Verklemmungsfreiheit und Lebendigkeit.</p>
      </div>
    );
  }
  if (error) return <div className="analysis banner banner-warn">Analyse fehlgeschlagen: {error}</div>;
  if (!result) return <div className="analysis muted">Analysiere …</div>;
  const r = result.r;
  const stale = result.key !== key;

  return (
    <div className={`analysis ${stale ? 'stale' : ''}`} aria-busy={stale}>
      {notationError && (
        <div className="banner banner-warn" role="status">
          Der Notationstext ist fehlerhaft. Die Analyse zeigt den letzten gültigen Stand des Netzes.
        </div>
      )}
      <h3 className="analysis-section pixel-heading">
        Petrinetz <span className="tuple">(P, T, W)</span>
      </h3>
      <PropertyCard title="zusammenhängend" result={structure.connected} definition={DEFINITIONS.connected} net={net} />
      <PropertyCard title="stark zusammenhängend" result={structure.stronglyConnected} definition={DEFINITIONS.strongly} net={net} />
      <PropertyCard title="free-choice" result={structure.freeChoice} definition={DEFINITIONS.freeChoice} net={net} />

      <h3 className="analysis-section pixel-heading">
        Markiertes Petrinetz <span className="tuple">(P, T, W, m₀)</span>
      </h3>
      <p className="graph-info">
        {r.graphKind === 'reachability' && (
          <>
            Erreichbarkeitsgraph: <strong>{r.nodeCount}</strong> {r.nodeCount === 1 ? 'Markierung' : 'Markierungen'}, <strong>{r.edgeCount}</strong>{' '}
            {r.edgeCount === 1 ? 'Schaltvorgang' : 'Schaltvorgänge'}.
          </>
        )}
        {r.graphKind === 'coverability' && <>Der Erreichbarkeitsgraph ist unendlich. Überdeckungsgraph mit ω: {r.nodeCount} Knoten.</>}
        {r.graphKind === 'partial' && (
          <>
            Abbruch nach <strong>{r.nodeCount}</strong> Markierungen (Grenze {r.limit}). Aussagen gelten nur, wo sie als bewiesen markiert sind.
          </>
        )}
      </p>
      <PropertyCard title="beschränkt" result={r.bounded} definition={DEFINITIONS.bounded} net={net}>
        {covering && (
          <p className="muted small">
            Zusätzlicher Beleg: Die Stelleninvariante <span className="math">{formatWeights(net, covering)}</span> überdeckt alle Stellen. Ihre
            gewichtete Markensumme bleibt immer {weightedSum(net, covering, initialMarking(net))}, also ist das Netz für jede Anfangsmarkierung
            beschränkt (Reiter „Invarianten“).
          </p>
        )}
      </PropertyCard>
      <PropertyCard title="terminiert" result={r.terminating} definition={DEFINITIONS.terminating} net={net} />
      <PropertyCard title="verklemmungsfrei" result={r.deadlockFree} definition={DEFINITIONS.deadlock} net={net}>
        {r.workflow && isFinalMarking(r.deadlockFree.witness?.marking, r.workflow.sinkId) && (
          <p className="muted small">
            Diese Verklemmung ist die Endmarkierung [o] des Workflownetzes – dort soll der Prozess enden. Für Workflownetze ist Soundness
            (unten) das passendere Kriterium.
          </p>
        )}
      </PropertyCard>
      <PropertyCard title="lebendig" result={r.live} definition={DEFINITIONS.live} net={net} />

      <h3 className="analysis-section pixel-heading">
        Workflownetz <span className="tuple">(P, T, W, i, o)</span>
      </h3>
      {r.workflow ? (
        <WorkflowCard wf={r.workflow} net={net} />
      ) : (
        <section className="prop-card prop-unknown">
          <header>
            <h4>Workflownetz?</h4>
            <Status status="no" />
          </header>
          <p>{r.workflowReason}</p>
          <details className="definition">
            <summary>Definition</summary>
            <p>{DEFINITIONS.workflow}</p>
          </details>
        </section>
      )}

      <details className="extras">
        <summary>Weitere Begriffe</summary>
        <div className="extras-body">
          <div className="sub-result">
            <div className="sub-head">
              <span>Schranke je Stelle</span>
              <Status status={r.safe.status} yes="sicher" no="nicht sicher" />
            </div>
            <div className="bounds">
              {net.places.map((p) => {
                const b = r.bounded.placeBounds[p.id];
                return (
                  <span key={p.id} className={`bound ${b === null ? 'omega' : ''}`} title={b === null ? 'unbeschränkt' : `höchstens ${b}`}>
                    <span className="math">{p.name}</span> ≤ {b === null ? 'ω' : b}
                  </span>
                );
              })}
            </div>
            <p className="muted small">Sicher heißt: Jede Stelle trägt in jeder erreichbaren Markierung höchstens eine Marke.</p>
          </div>
          <SubResult label="reversibel (m₀ immer wieder erreichbar)" result={r.reversible} net={net} />
          <div className="sub-result">
            <div className="sub-head">
              <span>Lebendigkeit je Transition</span>
            </div>
            <table className="levels">
              <tbody>
                {r.transitions.map((t) => {
                  const tr = net.transitions.find((x) => x.id === t.id);
                  return (
                    <tr key={t.id}>
                      <td className="math">{tr?.name}</td>
                      <td>
                        <span className={`level level-${t.level}`} title={LEVEL_TITLE[t.level]}>
                          {LEVEL_LABEL[t.level]}
                        </span>
                      </td>
                      <td>{t.witness && <WitnessView witness={t.witness} net={net} compact />}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </details>
      <p className="muted small">Die Verhaltenseigenschaften beziehen sich auf die Anfangsmarkierung m₀, nicht auf den aktuellen Simulationsstand.</p>
    </div>
  );
}

function isFinalMarking(marking: Witness['marking'], sinkId: string): boolean {
  if (!marking) return false;
  return Object.entries(marking).every(([id, v]) => (id === sinkId ? v === 1 : v === 0));
}

function Status({ status, yes = 'ja', no = 'nein' }: { status: Tri; yes?: string; no?: string }) {
  const label = status === 'yes' ? yes : status === 'no' ? no : 'unbekannt';
  return (
    <span className={`status status-${status}`}>
      <Icon name={status === 'yes' ? 'check' : status === 'no' ? 'close' : 'help'} size={13} /> {label}
    </span>
  );
}

function PropertyCard({
  title,
  result,
  definition,
  net,
  children,
}: {
  title: string;
  result: PropertyResult;
  definition: string;
  net: PetriNet;
  children?: React.ReactNode;
}) {
  return (
    <section className={`prop-card prop-${result.status}`}>
      <header>
        <h4>{title}</h4>
        <Status status={result.status} />
      </header>
      <p>{result.summary}</p>
      {result.witness && <WitnessView witness={result.witness} net={net} />}
      {children}
      <details className="definition">
        <summary>Definition</summary>
        <p>{definition}</p>
      </details>
    </section>
  );
}

function SubResult({ label, result, net, extraNames }: { label: string; result: PropertyResult; net: PetriNet; extraNames?: Record<string, string> }) {
  return (
    <div className="sub-result">
      <div className="sub-head">
        <span>{label}</span>
        <Status status={result.status} />
      </div>
      <p className="muted">{result.summary}</p>
      {result.witness && <WitnessView witness={result.witness} net={net} extraNames={extraNames} />}
    </div>
  );
}

const seqText = (ids: string[], name: (id: string) => string) => (ids.length ? ids.map(name).join(' ') : 'ε');

function WitnessView({
  witness,
  net,
  compact,
  extraNames,
}: {
  witness: Witness;
  net: PetriNet;
  compact?: boolean;
  /** Namen für Transitionen, die es nur in einem abgeleiteten Netz gibt (z. B. t′) */
  extraNames?: Record<string, string>;
}) {
  const playSequence = useStore((s) => s.playSequence);
  const name = (id: string) => extraNames?.[id] ?? net.transitions.find((t) => t.id === id)?.name ?? '?';
  const playable = ![...witness.sequence, ...(witness.loop ?? [])].some((id) => extraNames && id in extraNames);
  const loop = witness.loop ?? [];
  const play = () => playSequence([...witness.sequence, ...loop]);
  const playLabel = loop.length ? 'σ σ′ im Simulator abspielen' : 'Im Simulator abspielen';

  if (compact) {
    return (
      <button className="link-btn witness-compact" onClick={play} title={`Ab m₀: ${seqText(witness.sequence, name)} – im Simulator abspielen`}>
        <Icon name="play" size={12} /> Zeuge
      </button>
    );
  }

  // Beleg für einen unendlichen Erreichbarkeitsgraphen: m < m′
  if (witness.pair) {
    const { m, mPrime } = witness.pair;
    const grown = net.places.filter((p) => (mPrime[p.id] ?? 0) > (m[p.id] ?? 0)).map((p) => p.name);
    return (
      <div className="witness">
        <div className="witness-grid">
          <span className="muted">m</span>
          <span className="math">= {markingMultiset(net, m)}</span>
          <span className="muted">erreichbar</span>
          <span className="math">
            m₀ [{seqText(witness.sequence, name)}⟩ m
          </span>
          <span className="muted">m′</span>
          <span className="math">= {markingMultiset(net, mPrime)}</span>
          <span className="muted">von m aus</span>
          <span className="math">
            m [{seqText(loop, name)}⟩ m′
          </span>
        </div>
        <p className="small">
          <span className="math">m &lt; m′</span>: In {grown.join(', ')} liegt mehr, sonst gleich viel.
        </p>
        {playable ? (
          <button className="btn btn-small" onClick={play}>
            <Icon name="play" size={12} /> {playLabel}
          </button>
        ) : (
          <p className="muted small">Enthält die Rückkopplungs-Transition – abspielbar im rückgekoppelten Netz (Kopie öffnen).</p>
        )}
      </div>
    );
  }

  const marking = witness.marking ? markingMultiset(net, witness.marking) : null;
  return (
    <div className="witness">
      <div className="witness-seq">
        <span className="muted">Zeuge:</span>{' '}
        <span className="math">
          m₀ [{seqText(witness.sequence, name)}⟩ m{marking !== null && <> = {marking}</>}
        </span>
      </div>
      {loop.length > 0 && (
        <p className="small">
          Von m aus führt <span className="math">{seqText(loop, name)}</span> zurück zu m – beliebig oft wiederholbar.
        </p>
      )}
      {witness.missing && witness.missing.length > 0 && (
        <p className="small">
          Ab {witness.sequence.length ? 'm' : 'm₀'} nie mehr enthalten: <span className="math">{witness.missing.map(name).join(', ')}</span>
        </p>
      )}
      {playable ? (
        <button className="btn btn-small" onClick={play}>
          <Icon name="play" size={12} /> {playLabel}
        </button>
      ) : (
        <p className="muted small">Enthält die Rückkopplungs-Transition – abspielbar im rückgekoppelten Netz (Kopie öffnen).</p>
      )}
    </div>
  );
}

/** Soundness auf beiden Wegen: drei Eigenschaften direkt und die Rückkopplung ( t′). */
function WorkflowCard({ wf, net }: { wf: WorkflowResult; net: PetriNet }) {
  const importNets = useStore((s) => s.importNets);
  const toast = useStore((s) => s.toast);
  const iName = net.places.find((p) => p.id === wf.sourceId)?.name;
  const oName = net.places.find((p) => p.id === wf.sinkId)?.name;
  const sc = wf.feedback;
  const extra = sc ? { [FEEDBACK_ID]: prime(sc.tName) } : undefined;

  const openFeedback = () => {
    const { net: scNet, tName } = feedbackNet(net, wf.sourceId, wf.sinkId);
    const tid = uid('t');
    const fix = (id: string) => (id === FEEDBACK_ID ? tid : id);
    const now = Date.now();
    importNets([
      {
        ...scNet,
        id: uid('net'),
        name: `${net.name} (rückgekoppelt)`,
        workflow: undefined,
        description: `Rückgekoppeltes Netz: zusätzliche Transition ${tName} von ${oName} nach ${iName}, Anfangsmarkierung ${iName}.`,
        transitions: scNet.transitions.map((t) => ({ ...t, id: fix(t.id) })),
        arcs: scNet.arcs.map((a) => ({ ...a, id: `${fix(a.source)}->${fix(a.target)}`, source: fix(a.source), target: fix(a.target) })),
        createdAt: now,
        updatedAt: now,
      },
    ]);
    toast('Rückgekoppeltes Netz als Kopie geöffnet.');
  };

  return (
    <section className="prop-card workflow">
      <header>
        <h4>sound</h4>
        <Status status={wf.sound.status} />
      </header>
      <p>
        Workflownetz mit <span className="math">i = {iName}</span> und <span className="math">o = {oName}</span>.
        {!wf.initialIsSource && ' Geprüft wird ab der Markierung i (deine Anfangsmarkierung weicht davon ab).'}
      </p>

      <div className="way">
        <div className="way-head">
          <span>Weg 1: die drei Eigenschaften</span>
          <Status status={wf.sound.status} />
        </div>
        <SubResult label="Option zu terminieren" result={wf.optionToComplete} net={net} />
        <SubResult label="richtig terminieren" result={wf.properCompletion} net={net} />
        <p className="muted small">Jedes Workflownetz mit der Option zu terminieren terminiert richtig – diese Eigenschaft folgt also bereits aus der ersten.</p>
        <SubResult label="keine überflüssigen Transitionen" result={wf.noDeadTransitions} net={net} />
      </div>

      {sc && (
        <div className="way">
          <div className="way-head">
            <span>Weg 2: Rückkopplung</span>
            <Status status={sc.sound} />
          </div>
          <p className="small">
            Rückgekoppeltes Netz{' '}
            <span className="math">
              (P, T ∪ {'{'}
              {prime(sc.tName)}
              {'}'}, W + ({oName}, {prime(sc.tName)}) + ({prime(sc.tName)}, {iName}), {iName})
            </span>{' '}
            – sound genau dann, wenn es lebendig und beschränkt ist.
          </p>
          <SubResult label="lebendig" result={{ ...sc.live, summary: prime(sc.live.summary) }} net={net} extraNames={extra} />
          <SubResult label="beschränkt" result={sc.bounded} net={net} extraNames={extra} />
          <button className="btn btn-small" onClick={openFeedback}>
            <Icon name="duplicate" size={12} /> Rückgekoppeltes Netz als Kopie öffnen
          </button>
        </div>
      )}

      <details className="definition">
        <summary>Definitionen</summary>
        <p>{DEFINITIONS.workflow}</p>
        <p>{DEFINITIONS.sound}</p>
      </details>
    </section>
  );
}

/** t' → t′ für die Anzeige */
const prime = (name: string) => name.replace(/'/g, '′');
