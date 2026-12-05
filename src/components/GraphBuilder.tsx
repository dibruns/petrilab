import { Fragment, useMemo, useState } from 'react';
import { gridLayout } from '../canvas/graphLayout';
import {
  applyStep,
  checkStep,
  findNode,
  isComplete,
  MAX_BUILD_NODES,
  netKeyOf,
  openNodes,
  parseOmegaMarking,
  startBuild,
  toStateGraph,
  type BuildKind,
  type BuildState,
  type OmegaVec,
  type StepIssue,
  type StepResult,
} from '../model/graphBuilder';
import type { Marking, PetriNet } from '../model/types';
import { useActiveNet, useStore } from '../store/store';
import { Icon } from './Icons';
import { deltasOf, GraphCanvas, GraphOptions, type Arrangement, type Format } from './StateGraphPanel';

/**
 * Erreichbarkeits- bzw. Überdeckungsgraph selbst aufbauen.
 * Werkbank (Reiter „Graph“ → „Selbst aufbauen“): Aufbau-Spalte.
 * Hauptfläche geteilt: links das Netz in der untersuchten Markierung, rechts der eigene Graph.
 */

const KIND_LABEL: Record<BuildKind, string> = { reachability: 'Erreichbarkeitsgraph', coverability: 'Überdeckungsgraph' };

const sub = (i: number) => String(i).replace(/\d/g, (d) => '₀₁₂₃₄₅₆₇₈₉'[Number(d)]);
const mName = (i: number) => `m${sub(i)}`;

/** Markierung als Multimenge, z. B. „2·unterwegs + ω·q“ (leer: „∅“). */
function multiset(net: PetriNet, m: OmegaVec): string {
  const parts = net.places
    .map((p, i) => ({ name: p.name, v: m[i] }))
    .filter(({ v }) => v === null || v > 0)
    .map(({ name, v }) => (v === null ? `ω·${name}` : v === 1 ? name : `${v}·${name}`));
  return parts.length ? parts.join(' + ') : '∅';
}

/** Aufbau, der zum aktiven Netz passt (sonst null). */
function useValidBuild(net: PetriNet): { build: BuildState | null; stale: boolean } {
  const build = useStore((s) => s.build);
  return useMemo(() => {
    if (!build || build.netId !== net.id) return { build: null, stale: false };
    if (build.netKey !== netKeyOf(net)) return { build: null, stale: true };
    return { build, stale: false };
  }, [build, net]);
}

/** Markierung, die links im Netz gezeigt wird: die gerade untersuchte (ω als Infinity). */
export function useFrozenMarking(): Marking {
  const net = useActiveNet();
  const { build } = useValidBuild(net);
  return useMemo(() => {
    if (!build || build.current === null) return Object.fromEntries(net.places.map((p) => [p.id, p.tokens]));
    const m = build.nodes[build.current].marking;
    return Object.fromEntries(net.places.map((p, i) => [p.id, m[i] === null ? Infinity : (m[i] as number)]));
  }, [build, net]);
}

/* ------------------------------------------------------------------ */
/* Hinweis über dem Netz                                                */
/* ------------------------------------------------------------------ */

export function FrozenBadge() {
  const net = useActiveNet();
  const { build } = useValidBuild(net);
  return (
    <div className="frozen-badge" role="status">
      <Icon name="eye" size={13} />{' '}
      {build && build.current !== null ? (
        <>
          Netz in {mName(build.current)} = <Vec m={build.nodes[build.current].marking} /> ={' '}
          <span className="math">{multiset(net, build.nodes[build.current].marking)}</span>
        </>
      ) : (
        'Netz in m₀'
      )}{' '}
      · nur ansehen
    </div>
  );
}

/** Vektor mit ω in Mathe-Schrift (in Festbreitenschrift sähe ω wie w aus). */
function Vec({ m }: { m: OmegaVec }) {
  return (
    <>
      (
      {m.map((v, i) => (
        <Fragment key={i}>
          {i > 0 && ', '}
          {v === null ? <span className="omega">ω</span> : v}
        </Fragment>
      ))}
      )
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Rechte Hälfte der Hauptfläche: der eigene Graph                      */
/* ------------------------------------------------------------------ */

export function BuildGraphStage() {
  const net = useActiveNet();
  const { build } = useValidBuild(net);
  const setBuild = useStore((s) => s.setBuild);
  const toast = useStore((s) => s.toast);
  const [format, setFormat] = useState<Format>('vector');
  const [arrangement, setArrangement] = useState<Arrangement | null>(null);
  const wide = useStore((s) => s.buildWide);
  const setBuildWide = useStore((s) => s.setBuildWide);

  const graph = useMemo(() => (build ? toStateGraph(net, build) : null), [build, net]);
  const grid = useMemo(() => (graph ? gridLayout(graph, deltasOf(net), net.transitions.map((t) => t.id)) : null), [graph]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!build || !graph) {
    return (
      <div className="build-stage-empty muted">
        <p>Hier entsteht dein Graph. Starte den Aufbau rechts in der Werkbank.</p>
      </div>
    );
  }
  // Automatisch: Raster, solange es eine überschneidungsfreie Anordnung gibt (nicht nach Qualität – sonst springt die Anordnung beim Aufbau hin und her)
  const effective: Arrangement = arrangement === 'layers' ? 'layers' : grid ? 'grid' : 'layers';
  const tName = (id: string) => net.transitions.find((t) => t.id === id)?.name ?? '?';
  const onPick = (i: number) => {
    if (build.nodes[i].expanded) toast(`${mName(i)} ist schon untersucht.`);
    else setBuild({ ...build, current: i });
  };

  return (
    <div className="build-stage">
      <div className="build-stage-head">
        <strong>Dein {KIND_LABEL[build.kind]}</strong>
        <button
          className="btn btn-small"
          onClick={() => setBuildWide(!wide)}
          title={wide ? 'Netz wieder links neben dem Graphen zeigen' : 'Netz ausblenden, Graph über die ganze Fläche'}
        >
          <Icon name={wide ? 'sidebar' : 'fit'} size={14} /> {wide ? 'Netz zeigen' : 'Großansicht'}
        </button>
        <GraphOptions net={net} format={format} setFormat={setFormat} arrangement={effective} setArrangement={setArrangement} gridAvailable={!!grid} />
      </div>
      <GraphCanvas
        net={net}
        graph={graph}
        format={format}
        currentIndex={build.current ?? -1}
        tName={tName}
        onPick={onPick}
        grid={effective === 'grid' ? grid : null}
        tall
        nodeClass={(i) => (build.nodes[i].expanded ? '' : 'open')}
      />
      <p className="muted small build-legend">
        Gestrichelt: noch offen. Hervorgehoben: wird gerade untersucht. Klick auf eine offene Markierung wählt sie aus.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Werkbank: Aufbau-Spalte                                              */
/* ------------------------------------------------------------------ */

export function BuildPanel() {
  const net = useActiveNet();
  const { build, stale } = useValidBuild(net);
  const setBuild = useStore((s) => s.setBuild);
  const [kind, setKind] = useState<BuildKind>('reachability');
  const [notice, setNotice] = useState<{ text: string; restartAs?: BuildKind } | null>(null);

  if (net.places.length === 0) return <p className="muted">Zeichne zuerst ein Netz.</p>;

  if (!build) {
    return (
      <div className="build-panel">
        {stale && <p className="hint">Das Netz wurde geändert. Der angefangene Graph passt nicht mehr dazu, bitte neu beginnen.</p>}
        <p className="muted small">
          Du baust den Graphen Schritt für Schritt auf: Markierung wählen, aktivierte Transitionen ankreuzen, Folgemarkierungen eintragen.
          Jeder Schritt wird sofort geprüft. Links siehst du das Netz in der Markierung, die du gerade untersuchst.
        </p>
        <div className="field">
          <span>Welchen Graphen baust du auf?</span>
          <div className="radio-row">
            <label>
              <input type="radio" checked={kind === 'reachability'} onChange={() => setKind('reachability')} /> Erreichbarkeitsgraph
            </label>
            <label>
              <input type="radio" checked={kind === 'coverability'} onChange={() => setKind('coverability')} /> Überdeckungsgraph
            </label>
          </div>
        </div>
        <button
          className="btn btn-primary"
          onClick={() => {
            setNotice(null);
            setBuild(startBuild(net, kind));
          }}
        >
          <Icon name="play" size={13} /> Aufbau starten
        </button>
      </div>
    );
  }

  const open = openNodes(build);
  const done = build.nodes.length - open.length;
  const complete = isComplete(build);
  const restart = (k: BuildKind) => {
    setNotice(null);
    setKind(k);
    setBuild(startBuild(net, k));
  };

  return (
    <div className="build-panel">
      <div className="build-head">
        <strong>{KIND_LABEL[build.kind]}</strong>
        <span className="muted small">
          {done} untersucht · {open.length} offen
        </span>
        <button className="btn btn-small" onClick={() => setBuild(null)} title="Aufbau verwerfen und von vorn anfangen">
          <Icon name="reset" size={13} /> Neu beginnen
        </button>
      </div>
      <p className="muted small">
        Vektoren in der Reihenfolge ({net.places.map((p) => p.name).join(', ')}).
        {build.kind === 'coverability' && ' ω kannst du als ω oder w eingeben.'}
      </p>

      {notice && (
        <div className="hint">
          {notice.text}
          {notice.restartAs && (
            <div>
              <button className="btn btn-small" onClick={() => restart(notice.restartAs!)}>
                Als {KIND_LABEL[notice.restartAs]} neu beginnen
              </button>
            </div>
          )}
        </div>
      )}

      {!complete && (
        <div className="field">
          <span>Offene Markierungen</span>
          <div className="chips">
            {open.map((i) => (
              <button
                key={i}
                className={`chip mono ${i === build.current ? 'chip-on' : ''}`}
                aria-pressed={i === build.current}
                title={multiset(net, build.nodes[i].marking)}
                onClick={() => setBuild({ ...build, current: i })}
              >
                {mName(i)} = <Vec m={build.nodes[i].marking} />
              </button>
            ))}
          </div>
        </div>
      )}

      {complete ? (
        <div className="calc-card">
          <p className="verdict yes">
            ✓ Fertig: Dein {KIND_LABEL[build.kind]} ist vollständig und richtig.
          </p>
          <p className="muted small">
            {build.nodes.length} {build.nodes.length === 1 ? 'Zustand' : 'Zustände'}, {build.edges.length}{' '}
            {build.edges.length === 1 ? 'Schaltvorgang' : 'Schaltvorgänge'}.
            {build.kind === 'coverability' &&
              ' Beim Überdeckungsgraphen hängt das Ergebnis von der Reihenfolge ab. Unter „Lösung ansehen“ kann er deshalb anders aussehen und ist trotzdem ebenso richtig.'}
          </p>
        </div>
      ) : build.nodes.length >= MAX_BUILD_NODES ? (
        <p className="hint">Der Graph hat schon {build.nodes.length} Zustände. Für den Aufbau von Hand ist das zu groß.</p>
      ) : build.current !== null ? (
        <StepCard
          key={`${build.current}-${build.nodes.length}`}
          net={net}
          build={build}
          node={build.current}
          onApplied={(next, result) => {
            setBuild(next);
            if (result.unbounded) {
              const t = net.transitions.find((x) => x.id === result.unbounded!.tId)?.name;
              setNotice({
                text: `Die Folgemarkierung von ${t} ist echt größer als ${mName(result.unbounded.ancestor)} auf ihrem Weg. Das Netz ist also unbeschränkt, und der Erreichbarkeitsgraph wird unendlich.`,
                restartAs: 'coverability',
              });
            }
          }}
        />
      ) : (
        <p className="muted">Wähle eine offene Markierung.</p>
      )}
    </div>
  );
}

function StepCard({
  net,
  build,
  node,
  onApplied,
}: {
  net: PetriNet;
  build: BuildState;
  node: number;
  onApplied: (next: BuildState, result: StepResult) => void;
}) {
  const [enabled, setEnabled] = useState<string[]>([]);
  /** Folgemarkierung je Transition, ein Eintrag je Stelle (Zahl, ω oder w) */
  const [cells, setCells] = useState<Record<string, string[]>>({});
  const [result, setResult] = useState<StepResult | null>(null);
  const m = build.nodes[node].marking;
  const tName = (id: string) => net.transitions.find((t) => t.id === id)?.name ?? '?';
  const pNames = (ps: number[]) => ps.map((p) => net.places[p].name).join(', ');
  const chosen = net.transitions.filter((t) => enabled.includes(t.id));

  /** Vollständig ausgefüllte Zeile als Vektor-Text, sonst leer */
  const rowText = (tId: string): string => {
    const row = cells[tId] ?? [];
    return net.places.every((_, i) => (row[i] ?? '').trim()) ? `(${net.places.map((_, i) => row[i].trim()).join(', ')})` : '';
  };
  const setCell = (tId: string, i: number, v: string) => {
    setResult(null);
    setCells((x) => {
      const row = [...(x[tId] ?? net.places.map(() => ''))];
      row[i] = v;
      return { ...x, [tId]: row };
    });
  };

  const submit = () => {
    const targets = Object.fromEntries(enabled.map((tId) => [tId, rowText(tId)]));
    const answer = { enabled, targets };
    const r = checkStep(net, build, node, answer);
    if (r.ok) onApplied(applyStep(net, build, node, answer), r);
    else setResult(r);
  };

  const issueText = (i: StepIssue): string => {
    switch (i.kind) {
      case 'missing-enabled':
        return i.count === 1 ? 'Es fehlt eine aktivierte Transition.' : `Es fehlen ${i.count} aktivierte Transitionen.`;
      case 'not-enabled':
        return [
          `${tName(i.tId)} ist in dieser Markierung nicht aktiviert.`,
          ...i.shortage.map(
            (x) => `In ${net.places[x.place].name} ${x.has === 1 ? 'liegt 1 Marke' : `liegen ${x.has} Marken`}, ${tName(i.tId)} braucht ${x.needs}.`,
          ),
        ].join(' ');
      case 'empty':
        return `Bei ${tName(i.tId)} sind noch nicht alle Stellen ausgefüllt.`;
      case 'parse':
        return `Bei ${tName(i.tId)}: ${i.error}`;
      case 'wrong-target':
        return `Bei ${tName(i.tId)} stimmt die Folgemarkierung nicht, prüfe ${pNames(i.places)}.`;
      case 'omega-missing':
        return `Bei ${tName(i.tId)} fehlt ω bei ${pNames(i.places)}.`;
      case 'omega-wrong':
        return build.kind === 'reachability'
          ? `Bei ${tName(i.tId)}: ω gibt es nur im Überdeckungsgraphen.`
          : `Bei ${tName(i.tId)} steht ω bei ${pNames(i.places)} zu Unrecht.`;
    }
  };

  return (
    <div className="calc-card build-step">
      <h3>
        {mName(node)} = <span className="math">{multiset(net, m)}</span>
      </h3>

      <div className="question">
        <p className="q">1. Welche Transitionen sind aktiviert?</p>
        <div className="chips">
          {net.transitions.map((t) => (
            <button
              key={t.id}
              className={`chip ${enabled.includes(t.id) ? 'chip-on' : ''}`}
              aria-pressed={enabled.includes(t.id)}
              onClick={() => {
                setResult(null);
                setEnabled((e) => (e.includes(t.id) ? e.filter((x) => x !== t.id) : [...e, t.id]));
              }}
            >
              <span className="math">{t.name}</span>
            </button>
          ))}
        </div>
        {enabled.length === 0 && <p className="muted small">Keine angekreuzt heißt: In dieser Markierung ist keine Transition aktiviert.</p>}
      </div>

      <div className="question">
        <p className="q">2. Folgemarkierungen</p>
        <div className="table-wrap">
          <table className="calc-table build-table">
            <thead>
              <tr>
                <th />
                {net.places.map((p) => (
                  <th key={p.id} className="math">
                    {p.name}
                  </th>
                ))}
                <th />
              </tr>
            </thead>
            <tbody>
              <tr className="build-row-current">
                <th>{mName(node)}</th>
                {m.map((v, i) => (
                  <td key={i} className="vec">
                    {v === null ? <span className="omega">ω</span> : v}
                  </td>
                ))}
                <td className="muted small">untersucht</td>
              </tr>
              {chosen.map((t) => {
                const text = rowText(t.id);
                const parsed = text ? parseOmegaMarking(net, text) : null;
                const existing = parsed?.ok ? findNode(build, parsed.marking) : -1;
                return (
                  <tr key={t.id}>
                    <th className="math">{t.name} →</th>
                    {net.places.map((p, i) => (
                      <td key={p.id}>
                        <input
                          className="mono cell-input"
                          value={cells[t.id]?.[i] ?? ''}
                          aria-label={`${t.name} → ${p.name}`}
                          placeholder="·"
                          spellCheck={false}
                          onChange={(e) => setCell(t.id, i, e.target.value)}
                          onKeyDown={(e) => e.key === 'Enter' && submit()}
                        />
                      </td>
                    ))}
                    <td className={`small build-target-note ${parsed && !parsed.ok ? 'bad' : 'muted'}`}>
                      {!parsed ? '' : !parsed.ok ? 'nicht lesbar' : existing >= 0 ? `= ${mName(existing)}` : 'neu'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {chosen.length === 0 ? (
          <p className="muted small">Kreuze oben die aktivierten Transitionen an, dann erscheint je eine Zeile für ihre Folgemarkierung.</p>
        ) : (
          <p className="muted small">
            Eine Zahl je Stelle{build.kind === 'coverability' ? ', ω als ω oder w' : ''}. „= m₀“ heißt: Diese Markierung gibt es schon im Graphen.
          </p>
        )}
      </div>

      <div className="build-actions">
        <button className="btn btn-primary btn-small" onClick={submit}>
          Übernehmen
        </button>
      </div>
      {result && !result.ok && (
        <ul className="answer-feedback wrong build-issues" role="status">
          {result.issues.map((i, k) => (
            <li key={k}>{issueText(i)}</li>
          ))}
        </ul>
      )}
      {result?.issues.some((i) => i.kind === 'omega-missing' || i.kind === 'omega-wrong') && build.kind === 'coverability' && (
        <p className="muted small">
          ω gehört an jede Stelle, an der schon die untersuchte Markierung ω hat, und an jede Stelle, an der die neue Markierung eine echt
          kleinere Markierung auf dem Weg von m₀ hierher übertrifft.
        </p>
      )}
    </div>
  );
}
