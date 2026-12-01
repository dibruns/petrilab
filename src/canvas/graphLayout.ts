import type { StateGraph } from '../model/analysis';

/**
 * Ebenen-Layout für Erreichbarkeits- und Überdeckungsgraphen, wie man sie
 * von Hand zeichnet: von links nach rechts nach Abstand zum Startzustand,
 * innerhalb einer Ebene nach dem Mittel der Vorgänger sortiert (weniger
 * Kreuzungen).
 */

export interface GraphNodeBox {
  x: number;
  y: number;
  /** halbe Breite / Höhe */
  hw: number;
  hh: number;
}

export const GRAPH_NODE_H = 30;
const GAP_X = 116;
const GAP_Y = 70;

export function layoutStateGraph(graph: StateGraph, widthOf: (i: number) => number): GraphNodeBox[] {
  const n = graph.nodes.length;
  const boxes: GraphNodeBox[] = graph.nodes.map((_, i) => ({ x: 0, y: 0, hw: widthOf(i) / 2, hh: GRAPH_NODE_H / 2 }));
  if (n === 0) return boxes;

  const layers: number[][] = [];
  graph.nodes.forEach((node, i) => (layers[node.depth] ??= []).push(i));
  const preds: number[][] = graph.nodes.map(() => []);
  for (const e of graph.edges) if (e.from !== e.to) preds[e.to].push(e.from);

  // Reihenfolge: Ebene für Ebene nach dem Schwerpunkt der bereits platzierten Vorgänger
  const rank = new Map<number, number>();
  let x = 0;
  layers.forEach((layer, d) => {
    if (!layer) return;
    const placedPreds = (i: number) => preds[i].filter((p) => rank.has(p) && graph.nodes[p].depth < d);
    const sorted = [...layer].sort((a, b) => {
      const pa = placedPreds(a);
      const pb = placedPreds(b);
      const ca = pa.length ? pa.reduce((s, p) => s + rank.get(p)!, 0) / pa.length : a;
      const cb = pb.length ? pb.reduce((s, p) => s + rank.get(p)!, 0) / pb.length : b;
      return ca - cb || a - b;
    });
    const maxW = Math.max(...sorted.map((i) => boxes[i].hw));
    const prevMax = d > 0 && layers[d - 1] ? Math.max(...layers[d - 1].map((i) => boxes[i].hw)) : 0;
    x += d === 0 ? 0 : prevMax + GAP_X + maxW;
    sorted.forEach((i, k) => {
      boxes[i].x = x;
      boxes[i].y = (k - (sorted.length - 1) / 2) * GAP_Y;
      rank.set(i, boxes[i].y);
    });
  });
  return boxes;
}

/* ------------------------------------------------------------------ */
/* Raster-Layout: jede Transition hat eine feste Richtung               */
/* ------------------------------------------------------------------ */

export type Dir = [number, number];
const RIGHT: Dir = [1, 0];
const DOWN: Dir = [0, 1];

export interface GridResult {
  /** Rasterzelle je Zustand */
  cells: Dir[];
  /** Richtung je Transition (nur für Transitionen, die im Raster eine haben) */
  dirs: Record<string, Dir>;
  /** Anteil der Kanten, die genau in ihrer Richtung verlaufen */
  quality: number;
}

/**
 * Sucht für jede Transition eine Richtung (rechts oder unten; die Umkehrung
 * einer Transition – etwa zurueckgeben zu ausleihen – zeigt entgegengesetzt), sodass
 * die Zustände überschneidungsfrei auf einem Raster liegen. So zeichnet man
 * Erreichbarkeitsgraphen auch von Hand: nebenläufige Transitionen bilden Quadrate.
 *
 * Bewertet wird, wie viele Kanten genau in ihrer Richtung verlaufen; bei
 * Gleichstand gewinnt die schmalere Anordnung (die Werkbank ist hoch, nicht breit).
 */
export function gridLayout(graph: StateGraph, deltas: Record<string, number[]>, transitionOrder: string[]): GridResult | null {
  const n = graph.nodes.length;
  if (n === 0) return null;
  const used = new Set(graph.edges.filter((e) => e.from !== e.to).flatMap((e) => e.transitions));
  const order = transitionOrder.filter((t) => used.has(t));

  // Umkehrungen erkennen: Δ(t′) = −Δ(t)
  const key = (v: number[]) => v.join(',');
  const inverseOf = new Map<string, string>();
  const bases: string[] = [];
  for (const t of order) {
    const d = deltas[t];
    const isZero = d.every((x) => x === 0);
    const base = isZero ? undefined : bases.find((b) => key(deltas[b]) === key(d.map((x) => -x)));
    if (base) inverseOf.set(t, base);
    else bases.push(t);
  }
  // Nur Transitionen auf Baumkanten bestimmen die Lage
  const treeTs = new Set(graph.nodes.map((nd) => nd.via).filter((v): v is string => !!v));
  const free = bases.filter((b) => treeTs.has(b) || [...inverseOf].some(([t, base]) => base === b && treeTs.has(t)));
  if (free.length > 10) return null;

  const nonLoop = graph.edges.filter((e) => e.from !== e.to);
  let best: (GridResult & { cols: number; rows: number; score: number }) | null = null;

  for (let mask = 0; mask < 1 << free.length; mask++) {
    const dirs: Record<string, Dir> = {};
    free.forEach((b, i) => (dirs[b] = mask & (1 << i) ? DOWN : RIGHT));
    for (const [t, base] of inverseOf) if (dirs[base]) dirs[t] = [-dirs[base][0], -dirs[base][1]];

    const cells: Dir[] = [[0, 0]];
    const seen = new Set(['0,0']);
    let ok = true;
    for (let i = 1; i < n && ok; i++) {
      const node = graph.nodes[i];
      const d = node.via ? dirs[node.via] : undefined;
      if (!d) {
        ok = false;
        break;
      }
      const p = cells[node.parent];
      const c: Dir = [p[0] + d[0], p[1] + d[1]];
      const k = `${c[0]},${c[1]}`;
      if (seen.has(k)) ok = false;
      seen.add(k);
      cells.push(c);
    }
    if (!ok) continue;

    let score = 0;
    for (const e of nonLoop) {
      const a = cells[e.from];
      const b = cells[e.to];
      if (e.transitions.some((t) => dirs[t] && b[0] - a[0] === dirs[t][0] && b[1] - a[1] === dirs[t][1])) score++;
    }
    const xs = cells.map((c) => c[0]);
    const ys = cells.map((c) => c[1]);
    const cols = Math.max(...xs) - Math.min(...xs) + 1;
    const rows = Math.max(...ys) - Math.min(...ys) + 1;
    const better =
      !best ||
      score > best.score ||
      (score === best.score && cols < best.cols) ||
      (score === best.score && cols === best.cols && rows < best.rows);
    if (better) best = { cells, dirs, quality: nonLoop.length ? score / nonLoop.length : 1, cols, rows, score };
  }
  if (!best) return null;
  return { cells: best.cells, dirs: best.dirs, quality: best.quality };
}

/** Rasterzellen in Koordinaten umrechnen; Spaltenbreite nach dem breitesten Zustand. */
export function placeGrid(cells: Dir[], widthOf: (i: number) => number): GraphNodeBox[] {
  const widths = cells.map((_, i) => widthOf(i));
  const colW = Math.max(...widths) + 70;
  const rowH = 86;
  return cells.map((c, i) => ({ x: c[0] * colW, y: c[1] * rowH, hw: widths[i] / 2, hh: GRAPH_NODE_H / 2 }));
}
