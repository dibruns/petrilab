import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { stateGraph, type StateGraph } from '../model/analysis';
import { stepPostset, stepPreset } from '../model/calculator';
import { arcGeometry, type Pt, type Shape } from '../canvas/geometry';
import { GRAPH_NODE_H, gridLayout, layoutStateGraph, placeGrid, type GraphNodeBox, type GridResult } from '../canvas/graphLayout';
import { LIGHT_EXPORT_VARS, resolveVars } from '../canvas/canvasStyle';
import { measureText } from '../canvas/labels';
import { downloadText, slugify } from '../lib/files';
import type { PetriNet } from '../model/types';
import { useActiveNet, useStore } from '../store/store';
import { Icon } from './Icons';
import { BuildPanel } from './GraphBuilder';
import { Modal } from './Modal';

/**
 * Erreichbarkeitsgraph (M, E, m₀) – oder, wenn er unendlich ist, der
 * Überdeckungsgraph mit ω. Gezeichnet wie von Hand üblich: Zustände als
 * Markierung ohne Rahmen, Startpfeil schräg von oben links, Kanten mit den
 * Transitionen beschriftet, Schleifen als Bögen über dem Zustand.
 *
 * Anordnung „Raster“: jede Transition hat eine feste Richtung (rechts bzw.
 * unten; ihre Umkehrung entgegengesetzt) – kompakt und so, wie man den
 * Graphen von Hand zeichnet. „Ebenen“: nach Abstand vom Startzustand.
 */

const MAX_DRAWN = 300;

/** Seiten für Schleifen; bei Gleichstand gewinnt die erste (oben). */
type LoopSide = { ang: number; v: [number, number] };
const LOOP_SIDES: LoopSide[] = [
  { ang: 0, v: [0, -1] },
  { ang: 90, v: [1, 0] },
  { ang: 270, v: [-1, 0] },
  { ang: 180, v: [0, 1] },
];
const MIN_K = 0.15;
const MAX_K = 2.5;

const GRAPH_CSS = `
.sg text { font-family: "Inter Variable", "Inter", system-ui, "Segoe UI", sans-serif; font-variant-numeric: tabular-nums; }
.sg .sg-node rect { fill: transparent; stroke: none; }
.sg .sg-node text { font-size: 13px; fill: var(--c-label); text-anchor: middle; dominant-baseline: central; }
.sg .sg-node.ms text { font-family: "Cambria Math", "STIX Two Math", "Times New Roman", serif; font-style: italic; font-size: 14px; }
.sg .sg-node.dead rect { stroke: var(--c-arc); stroke-width: 1px; stroke-dasharray: 3 3; }
.sg .sg-node.open rect { stroke: var(--c-arc); stroke-width: 1px; stroke-dasharray: 6 3; opacity: 0.7; }
.sg .sg-node.open text { opacity: 0.75; }
.sg .sg-edge path { fill: none; stroke: var(--c-arc); stroke-width: 1.4px; }
.sg .sg-edge polygon, .sg .sg-start-head { fill: var(--c-arc); }
.sg .sg-edge text { font-family: "Cambria Math", "STIX Two Math", "Times New Roman", serif; font-style: italic; font-size: 14px; fill: var(--c-label); dominant-baseline: central; paint-order: stroke; stroke: var(--c-halo); stroke-width: 4px; stroke-linejoin: round; }
.sg .sg-start { stroke: var(--c-arc); stroke-width: 1.4px; }
`;

export type Format = 'vector' | 'multiset';
export type Arrangement = 'grid' | 'layers';

function formatMarking(net: PetriNet, marking: (number | null)[], format: Format): string {
  if (format === 'vector') return `(${marking.map((v) => (v === null ? 'ω' : v)).join(',')})`;
  const parts = net.places
    .map((p, i) => ({ name: p.name, v: marking[i] }))
    .filter(({ v }) => v === null || v > 0)
    .map(({ name, v }) => (v === null ? `ω·${name}` : v === 1 ? name : `${v}·${name}`));
  return parts.length ? parts.join(' + ') : '∅';
}

/** Δ(t) = t• − •t je Transition, in der Reihenfolge von P */
export function deltasOf(net: PetriNet): Record<string, number[]> {
  return Object.fromEntries(
    net.transitions.map((t) => {
      const pre = stepPreset(net, [{ tId: t.id, n: 1 }]);
      const post = stepPostset(net, [{ tId: t.id, n: 1 }]);
      return [t.id, net.places.map((p) => post[p.id] - pre[p.id])];
    }),
  );
}

export function StateGraphPanel({ active }: { active: boolean }) {
  const net = useActiveNet();
  const mode = useStore((s) => s.mode);
  const sim = useStore((s) => s.sim);
  const playSequence = useStore((s) => s.playSequence);
  const toast = useStore((s) => s.toast);
  const [format, setFormat] = useState<Format>('vector');
  const [arrangement, setArrangement] = useState<Arrangement | null>(null);
  const [big, setBig] = useState(false);
  const graphView = useStore((s) => s.graphView);
  const setGraphView = useStore((s) => s.setGraphView);

  // Nur rechnen, wenn die Ansicht sichtbar ist
  const structureKey = useMemo(() => JSON.stringify([net.places.map((p) => [p.id, p.tokens]), net.transitions.map((t) => t.id), net.arcs]), [net]);
  const graph = useMemo(() => (active && graphView === 'solution' ? stateGraph(net) : null), [active, graphView, structureKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const grid = useMemo(
    () => (graph && graph.nodes.length <= MAX_DRAWN ? gridLayout(graph, deltasOf(net), net.transitions.map((t) => t.id)) : null),
    [graph], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Automatisch: Raster, wenn es gut passt; sonst Ebenen
  const gridGood = !!grid && grid.quality >= 0.6;
  const effective: Arrangement = arrangement === 'grid' && grid ? 'grid' : arrangement === 'layers' ? 'layers' : gridGood ? 'grid' : 'layers';

  if (!active) return null;
  const viewSwitch = (
    <div className="segmented graph-view-switch" role="radiogroup" aria-label="Graph ansehen oder selbst aufbauen">
      <button role="radio" aria-checked={graphView === 'build'} className={graphView === 'build' ? 'active' : ''} onClick={() => setGraphView('build')}>
        <Icon name="edit" size={13} /> Selbst aufbauen
      </button>
      <button role="radio" aria-checked={graphView === 'solution'} className={graphView === 'solution' ? 'active' : ''} onClick={() => setGraphView('solution')}>
        <Icon name="eye" size={13} /> Lösung ansehen
      </button>
    </div>
  );
  if (graphView === 'build') {
    return (
      <div className="panel sg-panel">
        {viewSwitch}
        <BuildPanel />
      </div>
    );
  }
  if (!graph || net.places.length === 0) {
    return (
      <div className="panel sg-panel">
        <p className="muted">Zeichne ein Netz, dann erscheint hier sein Erreichbarkeitsgraph.</p>
      </div>
    );
  }

  const tName = (id: string) => net.transitions.find((t) => t.id === id)?.name ?? '?';
  const current = mode === 'simulate' ? net.places.map((p) => sim.marking[p.id] ?? 0) : net.places.map((p) => p.tokens);
  const currentIndex = graph.nodes.findIndex((n) => n.marking.every((v, i) => v === current[i]));
  const onPick = (i: number) => {
    const node = graph.nodes[i];
    if (!node.path) {
      toast('Zustände mit ω sind keine echten Markierungen – sie lassen sich nicht im Simulator einstellen.', 'error');
      return;
    }
    playSequence(node.path);
    toast(`Simulator steht in ${formatMarking(net, node.marking, 'multiset')}${node.path.length ? ` (m₀ [${node.path.map(tName).join(' ')}⟩)` : ''}.`);
  };

  const canvasProps = { net, graph, format, currentIndex, tName, onPick, grid: effective === 'grid' ? grid : null };
  const options = (
    <GraphOptions net={net} format={format} setFormat={setFormat} arrangement={effective} setArrangement={setArrangement} gridAvailable={!!grid} />
  );

  return (
    <div className="panel sg-panel">
      {viewSwitch}
      <div className="sg-head">
        <h3>
          {graph.kind === 'coverability' ? 'Überdeckungsgraph' : 'Erreichbarkeitsgraph'}
          {graph.kind === 'partial' && ' (Ausschnitt)'}
        </h3>
        <button className="btn btn-small" onClick={() => setBig(true)} title="Graph über die ganze Fläche anzeigen" disabled={graph.nodes.length > MAX_DRAWN}>
          <Icon name="fit" size={14} /> Großansicht
        </button>
      </div>
      <p className="muted small">
        {graph.kind === 'reachability' && (
          <>
            {graph.nodes.length} {graph.nodes.length === 1 ? 'Zustand' : 'Zustände'}, {graph.transitionCount}{' '}
            {graph.transitionCount === 1 ? 'Schaltvorgang' : 'Schaltvorgänge'}.
          </>
        )}
        {graph.kind === 'coverability' && (
          <>
            Der Erreichbarkeitsgraph ist unendlich. Überdeckungsgraph: {graph.nodes.length} Zustände – ω steht für „beliebig viele“. Nicht jeder Weg
            hier ist eine Schaltfolge.
          </>
        )}
        {graph.kind === 'partial' && <>Der Zustandsraum ist sehr groß; gezeigt werden die ersten {graph.nodes.length} Zustände.</>}
      </p>
      {options}
      {graph.nodes.length > MAX_DRAWN ? (
        <p className="banner banner-warn">Mit {graph.nodes.length} Zuständen ist der Graph zu groß zum Zeichnen.</p>
      ) : (
        <GraphCanvas {...canvasProps} />
      )}
      <p className="muted small">
        Klick auf einen Zustand stellt den Simulator auf diese Markierung; der aktuelle Zustand ist hervorgehoben. Gestrichelt umrandet: keine
        Transition aktiviert.
      </p>
      {big && graph.nodes.length <= MAX_DRAWN && (
        <Modal title={graph.kind === 'coverability' ? 'Überdeckungsgraph' : 'Erreichbarkeitsgraph'} onClose={() => setBig(false)} full>
          {options}
          <GraphCanvas {...canvasProps} tall />
        </Modal>
      )}
    </div>
  );
}

export function GraphOptions({
  net,
  format,
  setFormat,
  arrangement,
  setArrangement,
  gridAvailable,
}: {
  net: PetriNet;
  format: Format;
  setFormat: (f: Format) => void;
  arrangement: Arrangement;
  setArrangement: (a: Arrangement) => void;
  gridAvailable: boolean;
}) {
  return (
    <div className="sg-controls">
      <div className="segmented segmented-small" role="radiogroup" aria-label="Darstellung der Markierungen">
        <button role="radio" aria-checked={format === 'vector'} className={format === 'vector' ? 'active' : ''} onClick={() => setFormat('vector')}>
          Vektor
        </button>
        <button role="radio" aria-checked={format === 'multiset'} className={format === 'multiset' ? 'active' : ''} onClick={() => setFormat('multiset')}>
          Multimenge
        </button>
      </div>
      <div className="segmented segmented-small" role="radiogroup" aria-label="Anordnung">
        <button
          role="radio"
          aria-checked={arrangement === 'grid'}
          className={arrangement === 'grid' ? 'active' : ''}
          disabled={!gridAvailable}
          title={gridAvailable ? 'Jede Transition hat eine feste Richtung' : 'Für dieses Netz gibt es keine überschneidungsfreie Raster-Anordnung'}
          onClick={() => setArrangement('grid')}
        >
          Raster
        </button>
        <button role="radio" aria-checked={arrangement === 'layers'} className={arrangement === 'layers' ? 'active' : ''} onClick={() => setArrangement('layers')}>
          Ebenen
        </button>
      </div>
      {format === 'vector' && <span className="muted small">({net.places.map((p) => p.name).join(', ')})</span>}
      {!gridAvailable && (
        <span className="muted small" title="Bei einer Raster-Anordnung kämen hier zwei Zustände auf dasselbe Feld.">
          Kein Raster möglich, deshalb Ebenen.
        </span>
      )}
    </div>
  );
}

interface CanvasProps {
  net: PetriNet;
  graph: StateGraph;
  format: Format;
  currentIndex: number;
  tName: (id: string) => string;
  onPick: (i: number) => void;
  grid: GridResult | null;
  tall?: boolean;
  /** zusätzliche CSS-Klasse je Zustand (z. B. „open“ beim Selbstaufbau) */
  nodeClass?: (i: number) => string;
}

export function GraphCanvas({ net, graph, format, currentIndex, tName, onPick, grid, tall, nodeClass }: CanvasProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const contentRef = useRef<SVGGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ x: 40, y: 150, k: 1 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const drag = useRef<{ x: number; y: number; vx: number; vy: number } | null>(null);

  const labels = useMemo(() => graph.nodes.map((n) => formatMarking(net, n.marking, format)), [graph, net, format]);
  const widthOf = useCallback(
    (i: number) => {
      const text = labels[i];
      const w = format === 'vector' ? [...text].length * 7.6 : measureText(text);
      return Math.max(30, w + 10);
    },
    [labels, format],
  );
  const boxes = useMemo(() => (grid ? placeGrid(grid.cells, widthOf) : layoutStateGraph(graph, widthOf)), [grid, graph, widthOf]);

  useLayoutEffect(() => {
    const el = wrapRef.current!;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fit = useCallback(() => {
    if (!size.w || !boxes.length) return;
    const minX = Math.min(...boxes.map((b) => b.x - b.hw)) - 70;
    const maxX = Math.max(...boxes.map((b) => b.x + b.hw)) + 70;
    const minY = Math.min(...boxes.map((b) => b.y - b.hh)) - 80;
    const maxY = Math.max(...boxes.map((b) => b.y + b.hh)) + 70;
    const k = Math.min(1.4, Math.max(MIN_K, Math.min(size.w / (maxX - minX), size.h / (maxY - minY))));
    setView({ k, x: size.w / 2 - ((minX + maxX) / 2) * k, y: size.h / 2 - ((minY + maxY) / 2) * k });
  }, [boxes, size.w, size.h]);

  useEffect(() => fit(), [fit]);

  useEffect(() => {
    const el = svgRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      setView((v) => {
        const k = Math.min(MAX_K, Math.max(MIN_K, v.k * Math.exp(-e.deltaY * 0.0015)));
        return { k, x: sx - ((sx - v.x) / v.k) * k, y: sy - ((sy - v.y) / v.k) * k };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const shape = (b: GraphNodeBox): Shape => ({ kind: 'transition', hw: b.hw + 3, hh: b.hh - 4 });
  const center = {
    x: boxes.reduce((s, b) => s + b.x, 0) / boxes.length,
    y: boxes.reduce((s, b) => s + b.y, 0) / boxes.length,
  };

  /** Verläuft die Kante genau in der Raster-Richtung einer ihrer Transitionen? */
  const straightInGrid = (from: number, to: number, ts: string[]) => {
    if (!grid) return false;
    const a = grid.cells[from];
    const b = grid.cells[to];
    return ts.some((t) => grid.dirs[t] && b[0] - a[0] === grid.dirs[t][0] && b[1] - a[1] === grid.dirs[t][1]);
  };
  const edgeSet = new Map(graph.edges.map((e) => [`${e.from}->${e.to}`, e]));
  // Gerade bzw. als Paar gezeichnete Kanten: Hindernisse für gebogene Kanten
  const segments: [Pt, Pt][] = graph.edges
    .filter((e) => {
      if (e.from === e.to) return false;
      const straight = grid ? straightInGrid(e.from, e.to, e.transitions) : graph.nodes[e.to].depth === graph.nodes[e.from].depth + 1;
      const rev = edgeSet.get(`${e.to}->${e.from}`);
      return straight || (!!rev && grid !== null && straightInGrid(rev.from, rev.to, rev.transitions));
    })
    .map((e) => [boxes[e.from], boxes[e.to]]);

  // Belegte Flächen (Zustände, schon gesetzte Beschriftungen) – Beschriftungen weichen aus
  type Rect = { x: number; y: number; hw: number; hh: number };
  const taken: Rect[] = boxes.map((b) => ({ x: b.x, y: b.y, hw: b.hw, hh: b.hh - 2 }));
  const overlaps = (r: Rect) => taken.some((o) => Math.abs(o.x - r.x) < o.hw + r.hw && Math.abs(o.y - r.y) < o.hh + r.hh);
  const labelRect = (x: number, y: number, text: string, anchor: 'middle' | 'end' | 'start'): Rect => {
    const w = measureText(text) + 6;
    return { x: anchor === 'end' ? x - w / 2 : anchor === 'start' ? x + w / 2 : x, y, hw: w / 2, hh: 9 };
  };

  // Schleifen auf die freieste Seite des Zustands legen: möglichst weit weg von
  // ankommenden/abgehenden Kanten (und vom Startpfeil) und nicht in einen Nachbarn hinein.
  const loopSide = new Map<number, LoopSide>();
  for (const e of graph.edges) {
    if (e.from !== e.to || loopSide.has(e.from)) continue;
    const a = boxes[e.from];
    const dirs = graph.edges
      .filter((x) => x.from !== x.to && (x.from === e.from || x.to === e.from))
      .map((x) => {
        const o = boxes[x.from === e.from ? x.to : x.from];
        const l = Math.hypot(o.x - a.x, o.y - a.y) || 1;
        return [(o.x - a.x) / l, (o.y - a.y) / l];
      });
    if (e.from === 0) dirs.push([-Math.SQRT1_2, -Math.SQRT1_2]);
    let best = LOOP_SIDES[0];
    let bestScore = -Infinity;
    for (const side of LOOP_SIDES) {
      const reach = (side.v[0] !== 0 ? a.hw : a.hh) + 30;
      let score = dirs.length ? Math.min(...dirs.map(([dx, dy]) => Math.acos(Math.max(-1, Math.min(1, dx * side.v[0] + dy * side.v[1]))))) : Math.PI;
      const cx = a.x + side.v[0] * reach;
      const cy = a.y + side.v[1] * reach;
      if (boxes.some((o, k) => k !== e.from && Math.abs(o.x - cx) < o.hw + 30 && Math.abs(o.y - cy) < o.hh + 30)) score -= Math.PI / 2;
      if (score > bestScore + 1e-6) {
        best = side;
        bestScore = score;
      }
    }
    loopSide.set(e.from, best);
    const base = best.v[0] !== 0 ? a.hw - 2 : a.hh - 4;
    taken.push({ x: a.x + best.v[0] * (base + 22), y: a.y + best.v[1] * (base + 22), hw: 24, hh: 24 });
  }

  const edges = graph.edges.map((e, i) => {
    const a = boxes[e.from];
    const b = boxes[e.to];
    const label = e.transitions.map(tName).join(', ');

    if (e.from === e.to) {
      // Schleife als Bogen auf der freiesten Seite (oben gezeichnet, dann gedreht)
      const side = loopSide.get(e.from) ?? LOOP_SIDES[0];
      const base = side.v[0] !== 0 ? a.hw - 2 : a.hh - 4;
      const d = `M-9,${-base} C-30,${-base - 44} 30,${-base - 44} 11,${-base - 2}`;
      const arrow = `9,${-base} 10,${-base - 9} 16,${-base - 5}`;
      const anchor: 'middle' | 'start' | 'end' = side.v[0] > 0 ? 'start' : side.v[0] < 0 ? 'end' : 'middle';
      const dist = side.v[0] !== 0 ? base + 44 : base + 40;
      const lx = a.x + side.v[0] * dist;
      const ly = a.y + side.v[1] * dist;
      taken.push(labelRect(lx, ly, label, anchor));
      return (
        <g key={i} className="sg-edge">
          <g transform={`translate(${a.x},${a.y}) rotate(${side.ang})`}>
            <path d={d} />
            <polygon points={arrow} />
          </g>
          <text x={lx} y={ly} textAnchor={anchor}>
            {label}
          </text>
        </g>
      );
    }

    const reverse = edgeSet.get(`${e.to}->${e.from}`);
    const straight = grid ? straightInGrid(e.from, e.to, e.transitions) : graph.nodes[e.to].depth === graph.nodes[e.from].depth + 1;
    const reverseStraight = !!reverse && (grid ? straightInGrid(reverse.from, reverse.to, reverse.transitions) : true);
    let bend = 0;
    if (reverse && (straight || reverseStraight)) {
      bend = 13; // Paar wie ausleihen/zurueckgeben: zwei leicht gebogene Kanten nebeneinander
    } else if (!straight) {
      // Bogen so wählen, dass er möglichst keinen Zustand überdeckt; bei Gleichstand nach außen und flach
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const nx = -(b.y - a.y) / len;
      const ny = (b.x - a.x) / len;
      const mx = (a.x + b.x) / 2 - center.x;
      const my = (a.y + b.y) / 2 - center.y;
      const outward = mx * nx + my * ny >= 0 ? 1 : -1;
      const hits = (bd: number) => {
        const geo = arcGeometry(a as Pt, shape(a), b as Pt, shape(b), bd);
        let count = 0;
        for (let t = 0.1; t < 0.95; t += 0.05) {
          const p = geo.pointAt(t);
          const nearNode = boxes.some((o, k) => k !== e.from && k !== e.to && Math.abs(o.x - p.x) < o.hw + 16 && Math.abs(o.y - p.y) < o.hh + 14);
          const nearEdge = segments.some(([s, q]) => distToSegment(p, s, q) < 14);
          if (nearNode || nearEdge) count++;
        }
        return count;
      };
      let best = { bend: outward * (40 + len * 0.22), hits: Infinity };
      for (const mag of [40 + len * 0.22, len * 0.6, len * 1.0, len * 1.4]) {
        for (const s of [outward, -outward]) {
          const h = hits(s * mag);
          if (h < best.hits) best = { bend: s * mag, hits: h };
        }
        if (best.hits === 0) break;
      }
      bend = best.bend;
    }
    const g = arcGeometry(a as Pt, shape(a), b as Pt, shape(b), bend);

    // Beschriftung: gerade waagerechte Kanten darüber, senkrechte links daneben, sonst seitlich – und ausweichen
    const horizontal = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const candidates: { p: Pt; anchor: 'middle' | 'end' | 'start' }[] = [0.5, 0.36, 0.64, 0.26, 0.74].map((t) => {
      const p = g.pointAt(t);
      if (bend === 0) return horizontal ? { p: { x: p.x, y: p.y - 11 }, anchor: 'middle' } : { p: { x: p.x - 8, y: p.y }, anchor: 'end' };
      // Gebogene Kante: Beschriftung auf die Außenseite des Bogens. Zeigt diese Seite
      // eher nach links/rechts, beginnt bzw. endet der Text dort – sonst ragt er bei
      // kurzen Kantenpaaren über die Gegenkante.
      const s = Math.sign(bend);
      const nx = (-(b.y - a.y) / len) * s;
      const ny = ((b.x - a.x) / len) * s;
      if (Math.abs(nx) >= Math.abs(ny)) return { p: { x: p.x + nx * 8, y: p.y + ny * 8 }, anchor: nx > 0 ? 'start' : 'end' };
      return { p: { x: p.x + nx * 11, y: p.y + ny * 13 }, anchor: 'middle' };
    });
    const chosen = candidates.find((c) => !overlaps(labelRect(c.p.x, c.p.y, label, c.anchor))) ?? candidates[0];
    taken.push(labelRect(chosen.p.x, chosen.p.y, label, chosen.anchor));

    return (
      <g key={i} className="sg-edge">
        <path d={g.d} />
        <polygon points={g.arrow} />
        <text x={chosen.p.x} y={chosen.p.y} textAnchor={chosen.anchor}>
          {label}
        </text>
      </g>
    );
  });

  // Startpfeil schräg von oben links
  const start = boxes[0];
  const startArrow = (() => {
    if (!start) return null;
    const tip = { x: start.x - start.hw + 4, y: start.y - start.hh + 4 };
    const from = { x: tip.x - 30, y: tip.y - 30 };
    const l = Math.hypot(tip.x - from.x, tip.y - from.y);
    const ux = (tip.x - from.x) / l;
    const uy = (tip.y - from.y) / l;
    const base = { x: tip.x - ux * 9, y: tip.y - uy * 9 };
    const head = `${tip.x},${tip.y} ${base.x - uy * 4},${base.y + ux * 4} ${base.x + uy * 4},${base.y - ux * 4}`;
    return (
      <>
        <line className="sg-start" x1={from.x} y1={from.y} x2={base.x} y2={base.y} />
        <polygon className="sg-start-head" points={head} />
      </>
    );
  })();

  const exportSvg = () => {
    const content = contentRef.current;
    if (!content) return;
    const bb = content.getBBox();
    const pad = 16;
    const clone = content.cloneNode(true) as SVGGElement;
    clone.removeAttribute('transform');
    clone.querySelectorAll('.current').forEach((el) => el.classList.remove('current'));
    const css = resolveVars(GRAPH_CSS, LIGHT_EXPORT_VARS);
    const w = Math.ceil(bb.width + pad * 2);
    const h = Math.ceil(bb.height + pad * 2);
    const svg =
      `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" class="sg" viewBox="${bb.x - pad} ${bb.y - pad} ${w} ${h}" width="${w}" height="${h}">` +
      `<style>${css}</style><rect x="${bb.x - pad}" y="${bb.y - pad}" width="${w}" height="${h}" fill="#ffffff"/>` +
      new XMLSerializer().serializeToString(clone).replace(/ xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, '') +
      `</svg>`;
    downloadText(svg, `${slugify(net.name)}-${graph.kind === 'coverability' ? 'ueberdeckungsgraph' : 'erreichbarkeitsgraph'}.svg`, 'image/svg+xml');
  };

  return (
    <div className={`sg-wrap ${tall ? 'sg-tall' : ''}`} ref={wrapRef}>
      <svg
        ref={svgRef}
        className="sg"
        onPointerDown={(e) => {
          if ((e.target as Element).closest('.sg-node')) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          setView((v) => ({ ...v, x: d.vx + e.clientX - d.x, y: d.vy + e.clientY - d.y }));
        }}
        onPointerUp={() => (drag.current = null)}
        role="img"
        aria-label="Zustandsgraph"
      >
        <style>{GRAPH_CSS}</style>
        <g ref={contentRef} transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
          {startArrow}
          {edges}
          {graph.nodes.map((n, i) => {
            const b = boxes[i];
            const cls = ['sg-node', format === 'multiset' ? 'ms' : '', n.deadlock ? 'dead' : '', i === currentIndex ? 'current' : '', nodeClass?.(i) ?? ''].join(' ');
            return (
              <g key={i} className={cls} transform={`translate(${b.x},${b.y})`} onClick={() => onPick(i)}>
                <title>
                  {formatMarking(net, n.marking, 'multiset')}
                  {n.path ? ` – m₀ [${n.path.map(tName).join(' ') || 'ε'}⟩` : ' (mit ω)'}
                </title>
                <rect x={-b.hw} y={-GRAPH_NODE_H / 2 + 3} width={b.hw * 2} height={GRAPH_NODE_H - 6} rx={5} />
                <text>{labels[i]}</text>
              </g>
            );
          })}
        </g>
      </svg>
      <div className="sg-tools">
        <button className="icon-btn" onClick={fit} title="Einpassen" aria-label="Graph einpassen">
          <Icon name="fit" size={15} />
        </button>
        <button className="icon-btn" onClick={exportSvg} title="Als SVG speichern" aria-label="Graph als SVG speichern">
          <Icon name="download" size={15} />
        </button>
      </div>
    </div>
  );
}

/** Abstand eines Punktes zu einer Strecke */
function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
