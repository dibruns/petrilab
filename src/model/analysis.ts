import { workflowDesignation } from './netOps';
import { checkSiphons, commonerLive, siphonsProveDeadlockFree } from './siphons';
import { analyzeStructure } from './structure';
import type { PetriNet } from './types';

/**
 * Verhaltensanalyse des markierten Petrinetzes:
 *  - beschränkt:        endlich viele erreichbare Markierungen
 *  - terminiert:        endlich viele Schaltfolgen in der Sprache
 *  - verklemmungsfrei:  jede erreichbare Markierung aktiviert eine Transition
 *  - lebendig:          von jeder erreichbaren Markierung aus gibt es eine
 *                       Schaltfolge, die jede Transition mindestens einmal enthält
 *
 * Grundlage ist der Erreichbarkeitsgraph; ist er unendlich, wird das mit
 * zwei Markierungen belegt (m erreichbar, m' von m aus erreichbar, m < m'),
 * gefunden über einen Überdeckungsgraphen mit ω.
 *
 * Alle Aussagen sind entweder bewiesen ('yes' / 'no' mit Zeuge) oder
 * ausdrücklich 'unknown' – die App rät nie.
 */

export const OMEGA = Number.POSITIVE_INFINITY;
export const DEFAULT_STATE_LIMIT = 5000;

export type Tri = 'yes' | 'no' | 'unknown';

/** Ein Zeuge ist eine Schaltfolge ab m0 (Transition-IDs), optional mit wiederholbarer Schleife. */
export interface Witness {
  sequence: string[];
  loop?: string[];
  /** Markierung am Ende der Folge, über Place-IDs; `null` steht für ω. */
  marking?: Record<string, number | null>;
  /** Beleg für einen unendlichen Erreichbarkeitsgraphen: m0 [sequence⟩ m [loop⟩ m' mit m < m'. */
  pair?: { m: Record<string, number>; mPrime: Record<string, number> };
  /** Transitionen, die ab der Zeugen-Markierung nie mehr schalten können. */
  missing?: string[];
}

export interface PropertyResult {
  status: Tri;
  summary: string;
  witness?: Witness;
}

export type TransitionLevel = 'dead' | 'quasi' | 'live' | 'fires' | 'unknown';

export interface TransitionInfo {
  id: string;
  level: TransitionLevel;
  witness?: Witness;
}

export interface WorkflowResult {
  sourceId: string;
  sinkId: string;
  initialIsSource: boolean;
  sound: PropertyResult;
  /** Option zu terminieren */
  optionToComplete: PropertyResult;
  /** richtig terminieren */
  properCompletion: PropertyResult;
  /** keine überflüssigen Transitionen */
  noDeadTransitions: PropertyResult;
  /**
   * Rückkopplung: sound ⇔ (P, T ∪ {t′}, W + (o, t′) + (t′, i), i) ist lebendig und beschränkt.
   * Zeugen dieser Prüfung können t′ enthalten (Transition-ID `FEEDBACK_ID`).
   */
  feedback: { live: PropertyResult; bounded: PropertyResult; sound: Tri; tName: string } | null;
}

/** Interne ID der Rückkopplungs-Transition t′ im rückgekoppelten Netz. */
export const FEEDBACK_ID = '__t_prime__';

export interface AnalysisResult {
  graphKind: 'reachability' | 'coverability' | 'partial';
  nodeCount: number;
  edgeCount: number;
  limit: number;
  limitReached: boolean;
  bounded: PropertyResult & { k: number | null; placeBounds: Record<string, number | null> };
  /** terminiert; `languageSize` = Anzahl der Schaltfolgen inkl. ε (null, wenn unendlich/unbekannt; Infinity bei > 10^15) */
  terminating: PropertyResult & { languageSize: number | null };
  safe: PropertyResult;
  deadlockFree: PropertyResult;
  live: PropertyResult;
  reversible: PropertyResult;
  transitions: TransitionInfo[];
  workflow: WorkflowResult | null;
  /** Warum das Netz kein Workflownetz ist (nur gesetzt, wenn `workflow` null ist). */
  workflowReason: string | null;
}

/* ------------------------------------------------------------------ */
/* Kompilierte Darstellung                                              */
/* ------------------------------------------------------------------ */

interface Compiled {
  placeIds: string[];
  transIds: string[];
  pre: number[][]; // pre[t][p] = W(p, t)
  post: number[][]; // post[t][p] = W(t, p)
}

function compile(net: PetriNet): Compiled {
  const placeIds = net.places.map((p) => p.id);
  const transIds = net.transitions.map((t) => t.id);
  const pIndex = new Map(placeIds.map((id, i) => [id, i]));
  const tIndex = new Map(transIds.map((id, i) => [id, i]));
  const pre = transIds.map(() => placeIds.map(() => 0));
  const post = transIds.map(() => placeIds.map(() => 0));
  for (const a of net.arcs) {
    if (pIndex.has(a.source) && tIndex.has(a.target)) pre[tIndex.get(a.target)!][pIndex.get(a.source)!] += a.weight;
    else if (tIndex.has(a.source) && pIndex.has(a.target)) post[tIndex.get(a.source)!][pIndex.get(a.target)!] += a.weight;
  }
  return { placeIds, transIds, pre, post };
}

type Vec = number[];

const keyOf = (m: Vec) => m.map((v) => (v === OMEGA ? 'w' : v)).join(',');

function enabled(c: Compiled, m: Vec, t: number): boolean {
  const pre = c.pre[t];
  for (let p = 0; p < m.length; p++) if (m[p] < pre[p]) return false;
  return true;
}

function fireVec(c: Compiled, m: Vec, t: number): Vec {
  const pre = c.pre[t];
  const post = c.post[t];
  return m.map((v, p) => (v === OMEGA ? OMEGA : v - pre[p] + post[p]));
}

/* ------------------------------------------------------------------ */
/* Graphaufbau                                                          */
/* ------------------------------------------------------------------ */

interface Acceleration {
  node: number;
  ancestor: number;
  from: number;
  via: number;
  places: number[];
}

interface Graph {
  nodes: Vec[];
  parent: number[];
  via: number[];
  /** succ[i] = Liste von [Transition, Zielknoten] */
  succ: [number, number][][];
  edgeCount: number;
  limitReached: boolean;
  accelerations: Acceleration[];
  hasOmega: boolean;
}

/**
 * Breitensuche ab m0. Mit `accelerate` entsteht ein Überdeckungsgraph
 * (Karp–Miller): Ist ein Vorfahre m'' ≤ m' mit m'' ≠ m', so werden alle
 * strikt gewachsenen Stellen auf ω gesetzt.
 */
function buildGraph(c: Compiled, m0: Vec, limit: number, accelerate: boolean): Graph {
  const g: Graph = {
    nodes: [m0],
    parent: [-1],
    via: [-1],
    succ: [[]],
    edgeCount: 0,
    limitReached: false,
    accelerations: [],
    hasOmega: false,
  };
  const index = new Map<string, number>([[keyOf(m0), 0]]);
  const T = c.transIds.length;
  for (let head = 0; head < g.nodes.length; head++) {
    const m = g.nodes[head];
    for (let t = 0; t < T; t++) {
      if (!enabled(c, m, t)) continue;
      let next = fireVec(c, m, t);
      let acc: Omit<Acceleration, 'node'> | null = null;
      if (accelerate) {
        let changed = true;
        while (changed) {
          changed = false;
          for (let a = head; a !== -1; a = g.parent[a]) {
            const anc = g.nodes[a];
            let leq = true;
            let strict = false;
            for (let p = 0; p < next.length; p++) {
              if (anc[p] > next[p]) {
                leq = false;
                break;
              }
              if (anc[p] < next[p]) strict = true;
            }
            if (!leq || !strict) continue;
            const grown: number[] = [];
            for (let p = 0; p < next.length; p++) {
              if (anc[p] < next[p] && next[p] !== OMEGA) grown.push(p);
            }
            if (grown.length) {
              next = next.map((v, p) => (grown.includes(p) ? OMEGA : v));
              if (!acc) acc = { ancestor: a, from: head, via: t, places: grown };
              else acc.places.push(...grown);
              changed = true;
            }
          }
        }
      }
      const key = keyOf(next);
      let target = index.get(key);
      if (target === undefined) {
        if (g.nodes.length >= limit) {
          g.limitReached = true;
          continue;
        }
        target = g.nodes.length;
        index.set(key, target);
        g.nodes.push(next);
        g.parent.push(head);
        g.via.push(t);
        g.succ.push([]);
        if (next.some((v) => v === OMEGA)) g.hasOmega = true;
      }
      if (acc) g.accelerations.push({ ...acc, node: target });
      g.succ[head].push([t, target]);
      g.edgeCount++;
    }
  }
  return g;
}

function pathTo(g: Graph, node: number): number[] {
  const seq: number[] = [];
  for (let n = node; g.parent[n] !== -1; n = g.parent[n]) seq.push(g.via[n]);
  return seq.reverse();
}

/** Iterativer Tarjan-Algorithmus; liefert die SCC-Nummer je Knoten. */
function sccs(g: Graph): { comp: Int32Array; count: number } {
  const n = g.nodes.length;
  const index = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const onStack = new Uint8Array(n);
  const comp = new Int32Array(n).fill(-1);
  const stack: number[] = [];
  let idx = 0;
  let count = 0;
  for (let s = 0; s < n; s++) {
    if (index[s] !== -1) continue;
    const call: [number, number][] = [[s, 0]];
    index[s] = low[s] = idx++;
    stack.push(s);
    onStack[s] = 1;
    while (call.length) {
      const frame = call[call.length - 1];
      const v = frame[0];
      if (frame[1] < g.succ[v].length) {
        const w = g.succ[v][frame[1]++][1];
        if (index[w] === -1) {
          index[w] = low[w] = idx++;
          stack.push(w);
          onStack[w] = 1;
          call.push([w, 0]);
        } else if (onStack[w]) {
          low[v] = Math.min(low[v], index[w]);
        }
      } else {
        call.pop();
        if (call.length) {
          const u = call[call.length - 1][0];
          low[u] = Math.min(low[u], low[v]);
        }
        if (low[v] === index[v]) {
          let w: number;
          do {
            w = stack.pop()!;
            onStack[w] = 0;
            comp[w] = count;
          } while (w !== v);
          count++;
        }
      }
    }
  }
  return { comp, count };
}

/* ------------------------------------------------------------------ */
/* Hilfsfunktionen für Zeugen                                           */
/* ------------------------------------------------------------------ */

function witness(c: Compiled, g: Graph, node: number, loop?: number[]): Witness {
  const marking: Record<string, number | null> = {};
  g.nodes[node].forEach((v, p) => (marking[c.placeIds[p]] = v === OMEGA ? null : v));
  return {
    sequence: pathTo(g, node).map((t) => c.transIds[t]),
    loop: loop?.map((t) => c.transIds[t]),
    marking,
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** „A“, „A und B“, „A, B und C“ */
const listNames = (xs: string[]) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} und ${xs[xs.length - 1]}`);

const markingRecord = (c: Compiled, m: Vec): Record<string, number> => Object.fromEntries(c.placeIds.map((id, p) => [id, m[p]]));

/**
 * Sucht einen Zyklus im (Teil-)Graphen: einen Knoten v auf einem Kreis und
 * eine nicht-leere Schaltfolge von v zurück nach v. Liefert null bei Azyklizität.
 */
function findCycle(g: Graph, comp: Int32Array, count: number): { node: number; loop: number[] } | null {
  const size = new Int32Array(count);
  for (let v = 0; v < g.nodes.length; v++) size[comp[v]]++;
  for (let v = 0; v < g.nodes.length; v++) {
    const selfLoop = g.succ[v].find(([, w]) => w === v);
    if (selfLoop) return { node: v, loop: [selfLoop[0]] };
    if (size[comp[v]] < 2) continue;
    // Breitensuche innerhalb der Komponente von v zurück nach v
    const prev = new Map<number, [number, number]>(); // Knoten -> [Vorgänger, Transition]
    const queue = [v];
    while (queue.length) {
      const u = queue.shift()!;
      for (const [t, w] of g.succ[u]) {
        if (comp[w] !== comp[v]) continue;
        if (w === v) {
          const loop = [t];
          for (let x = u; x !== v; x = prev.get(x)![0]) loop.unshift(prev.get(x)![1]);
          return { node: v, loop };
        }
        if (!prev.has(w)) {
          prev.set(w, [u, t]);
          queue.push(w);
        }
      }
    }
  }
  return null;
}

/**
 * Anzahl der Schaltfolgen der Sprache (inkl. der leeren Folge ε) eines
 * azyklischen Erreichbarkeitsgraphen. Tarjan nummeriert Komponenten in
 * umgekehrter topologischer Reihenfolge – Senken zuerst.
 */
function languageSize(g: Graph, comp: Int32Array): number {
  const order = [...g.nodes.keys()].sort((a, b) => comp[a] - comp[b]);
  const count = new Float64Array(g.nodes.length);
  for (const v of order) {
    let n = 1;
    for (const [, w] of g.succ[v]) n += count[w];
    count[v] = n > 1e15 ? Infinity : n;
  }
  return count[0];
}

/* ------------------------------------------------------------------ */
/* Workflownetze                                                       */
/* ------------------------------------------------------------------ */

export function detectWorkflowNet(net: PetriNet): { sourceId: string; sinkId: string } | null {
  const r = explainWorkflowNet(net);
  return r.ok ? { sourceId: r.sourceId, sinkId: r.sinkId } : null;
}

/**
 * Workflownetz (P, T, W, i, o): W(t, i) = W(o, t) = 0 für alle t, und
 * (P, T ∪ {t′}, W + (o, t′) + (t′, i)) ist stark zusammenhängend.
 * Liefert bei Misserfolg eine verständliche Begründung.
 */
export function explainWorkflowNet(net: PetriNet): { ok: true; sourceId: string; sinkId: string } | { ok: false; reason: string } {
  if (net.transitions.length === 0) return { ok: false, reason: 'Das Netz hat keine Transitionen.' };
  const hasIn = new Set(net.arcs.map((a) => a.target));
  const hasOut = new Set(net.arcs.map((a) => a.source));
  const pName = (id: string) => net.places.find((p) => p.id === id)?.name ?? '?';
  const tName = (id: string) => net.transitions.find((t) => t.id === id)?.name ?? '?';

  // Ausdrücklich angegebenes Workflownetz (P, T, W, i, o): Bedingungen der Definition prüfen
  if (net.workflow && (net.workflow.sourceId || net.workflow.sinkId)) {
    const w = workflowDesignation(net);
    if (!w) return { ok: false, reason: net.workflow.sourceId ? 'Die Anfangsstelle i ist festgelegt, die Endstelle o noch nicht.' : 'Die Endstelle o ist festgelegt, die Anfangsstelle i noch nicht.' };
    const into = net.arcs.find((a) => a.target === w.sourceId);
    if (into) return { ok: false, reason: `W(${tName(into.source)}, ${pName(w.sourceId)}) ≠ 0 – in die Anfangsstelle i darf keine Kante führen.` };
    const outOf = net.arcs.find((a) => a.source === w.sinkId);
    if (outOf) return { ok: false, reason: `W(${pName(w.sinkId)}, ${tName(outOf.target)}) ≠ 0 – aus der Endstelle o darf keine Kante führen.` };
    return checkFeedbackConnected(net, w.sourceId, w.sinkId);
  }

  const sources = net.places.filter((p) => !hasIn.has(p.id));
  const sinks = net.places.filter((p) => !hasOut.has(p.id));
  const names = (ps: { name: string }[]) => ps.map((p) => p.name).join(', ');
  if (sources.length === 0) return { ok: false, reason: 'Keine Stelle kommt als i infrage: Jede Stelle hat eine eingehende Kante, gefordert ist W(t, i) = 0 für alle t.' };
  if (sinks.length === 0) return { ok: false, reason: 'Keine Stelle kommt als o infrage: Jede Stelle hat eine ausgehende Kante, gefordert ist W(o, t) = 0 für alle t.' };
  if (sources.length > 1) {
    return { ok: false, reason: `Mehrere Stellen ohne eingehende Kante (${names(sources)}): Nur eine davon kann i sein, die anderen wären im rückgekoppelten Netz nicht erreichbar.` };
  }
  if (sinks.length > 1) {
    return { ok: false, reason: `Mehrere Stellen ohne ausgehende Kante (${names(sinks)}): Nur eine davon kann o sein, von den anderen führte im rückgekoppelten Netz kein Weg weiter.` };
  }
  const i = sources[0].id;
  const o = sinks[0].id;
  if (i === o) return { ok: false, reason: `${sources[0].name} ist isoliert und wäre zugleich i und o.` };
  return checkFeedbackConnected(net, i, o);
}

/** Mit t′ von o nach i muss das Netz stark zusammenhängend sein: alles von i erreichbar, von allem o erreichbar. */
function checkFeedbackConnected(net: PetriNet, i: string, o: string): { ok: true; sourceId: string; sinkId: string } | { ok: false; reason: string } {
  const all = [...net.places.map((p) => ({ id: p.id, name: p.name })), ...net.transitions.map((t) => ({ id: t.id, name: t.name }))];
  const reach = (start: string, forward: boolean) => {
    const seen = new Set([start]);
    const queue = [start];
    while (queue.length) {
      const v = queue.shift()!;
      for (const a of net.arcs) {
        const [from, to] = forward ? [a.source, a.target] : [a.target, a.source];
        if (from === v && !seen.has(to)) {
          seen.add(to);
          queue.push(to);
        }
      }
    }
    return seen;
  };
  const fwd = reach(i, true);
  const bwd = reach(o, false);
  const iName = net.places.find((p) => p.id === i)?.name;
  const oName = net.places.find((p) => p.id === o)?.name;
  const notFromI = all.find((n) => !fwd.has(n.id));
  if (notFromI) {
    return { ok: false, reason: `${notFromI.name} ist von i = ${iName} aus nicht erreichbar – mit t′ von o nach i wäre das Netz nicht stark zusammenhängend.` };
  }
  const notToO = all.find((n) => !bwd.has(n.id));
  if (notToO) {
    return { ok: false, reason: `Von ${notToO.name} führt kein Weg nach o = ${oName} – mit t′ von o nach i wäre das Netz nicht stark zusammenhängend.` };
  }
  return { ok: true, sourceId: i, sinkId: o };
}

/** (P, T ∪ {t′}, W + (o, t′) + (t′, i), i): das rückgekoppelte Netz. */
export function feedbackNet(net: PetriNet, sourceId: string, sinkId: string): { net: PetriNet; tName: string } {
  const used = new Set([...net.places.map((p) => p.name), ...net.transitions.map((t) => t.name)]);
  let tName = "t'";
  while (used.has(tName)) tName += "'";
  const iNode = net.places.find((p) => p.id === sourceId)!;
  const oNode = net.places.find((p) => p.id === sinkId)!;
  return {
    tName,
    net: {
      ...net,
      places: net.places.map((p) => ({ ...p, tokens: p.id === sourceId ? 1 : 0 })),
      transitions: [...net.transitions, { id: FEEDBACK_ID, name: tName, x: (iNode.x + oNode.x) / 2, y: Math.max(iNode.y, oNode.y) + 140 }],
      arcs: [
        ...net.arcs,
        { id: `${sinkId}->${FEEDBACK_ID}`, source: sinkId, target: FEEDBACK_ID, weight: 1 },
        { id: `${FEEDBACK_ID}->${sourceId}`, source: FEEDBACK_ID, target: sourceId, weight: 1 },
      ],
    },
  };
}

function analyzeWorkflow(c: Compiled, net: PetriNet, limit: number, mainGraph: Graph, m0: Vec): WorkflowResult | null {
  const wf = detectWorkflowNet(net);
  if (!wf) return null;
  const iIdx = c.placeIds.indexOf(wf.sourceId);
  const oIdx = c.placeIds.indexOf(wf.sinkId);
  const start = c.placeIds.map((_, p) => (p === iIdx ? 1 : 0));
  const initialIsSource = keyOf(start) === keyOf(m0);
  const g = initialIsSource ? mainGraph : buildGraph(c, start, limit, true);
  const unknown = (summary: string): PropertyResult => ({ status: 'unknown', summary });

  // Zweiter Weg: rückgekoppeltes Netz auf lebendig und beschränkt prüfen
  const sc = feedbackNet(net, wf.sourceId, wf.sinkId);
  const scr = analyze(sc.net, limit);
  const scSound: Tri =
    scr.live.status === 'yes' && scr.bounded.status === 'yes' ? 'yes' : scr.live.status === 'no' || scr.bounded.status === 'no' ? 'no' : 'unknown';
  const feedback = { live: scr.live, bounded: scr.bounded, sound: scSound, tName: sc.tName };

  const fired = new Set<number>();
  g.succ.forEach((list) => list.forEach(([t]) => fired.add(t)));
  const deadIds = c.transIds.filter((_, t) => !fired.has(t));
  const deadNames = deadIds.map((id) => net.transitions.find((t) => t.id === id)?.name ?? id);

  if (g.hasOmega) {
    const acc = g.accelerations[0];
    return {
      ...wf,
      initialIsSource,
      sound: {
        status: 'no',
        summary: 'Nicht sound: Ab [i] ist das Netz nicht beschränkt. Dann wäre auch das rückgekoppelte Netz nicht beschränkt.',
        witness: acc ? witness(c, g, acc.ancestor, [...pathTo(g, acc.from).slice(pathTo(g, acc.ancestor).length), acc.via]) : undefined,
      },
      optionToComplete: unknown('Nicht einzeln entschieden – bei unendlich vielen erreichbaren Markierungen ist o oder richtiges Terminieren verletzt.'),
      properCompletion: unknown('Nicht einzeln entschieden (siehe oben).'),
      noDeadTransitions: deadIds.length
        ? { status: 'no', summary: `Überflüssige Transitionen: ${deadNames.join(', ')} – sie werden in keiner erreichbaren Markierung aktiviert.` }
        : { status: 'yes', summary: 'Jede Transition wird in einer von i aus erreichbaren Markierung aktiviert.' },
      feedback,
    };
  }
  if (g.limitReached) {
    const u = unknown(`Abbruch nach ${g.nodes.length} Markierungen – Zustandsraum zu groß.`);
    return { ...wf, initialIsSource, sound: u, optionToComplete: u, properCompletion: u, noDeadTransitions: u, feedback };
  }

  const final = keyOf(c.placeIds.map((_, p) => (p === oIdx ? 1 : 0)));
  const finalNode = g.nodes.findIndex((m) => keyOf(m) === final);

  // Option to complete: von jeder erreichbaren Markierung ist [o] erreichbar
  const canFinish = new Uint8Array(g.nodes.length);
  if (finalNode >= 0) {
    const pred: number[][] = g.nodes.map(() => []);
    g.succ.forEach((list, from) => list.forEach(([, to]) => pred[to].push(from)));
    const queue = [finalNode];
    canFinish[finalNode] = 1;
    while (queue.length) {
      const v = queue.shift()!;
      for (const u of pred[v]) if (!canFinish[u]) {
        canFinish[u] = 1;
        queue.push(u);
      }
    }
  }
  const stuck = canFinish.findIndex((v) => v === 0);
  const optionToComplete: PropertyResult =
    stuck === -1
      ? { status: 'yes', summary: 'Von jeder von i aus erreichbaren Markierung ist die Markierung o erreichbar.' }
      : {
          status: 'no',
          summary:
            finalNode === -1
              ? 'Die Markierung o ist von i aus gar nicht erreichbar.'
              : 'Es gibt eine erreichbare Markierung m, von der aus die Markierung o nicht mehr erreichbar ist.',
          witness: witness(c, g, stuck),
        };

  const improper = g.nodes.findIndex((m) => m[oIdx] >= 1 && keyOf(m) !== final);
  const properCompletion: PropertyResult =
    improper === -1
      ? { status: 'yes', summary: 'Jede erreichbare Markierung mit einer Marke in o hat sonst keine Marken.' }
      : { status: 'no', summary: 'Es wird eine Markierung mit Marke in o erreicht, in der noch weitere Marken liegen.', witness: witness(c, g, improper) };

  const noDeadTransitions: PropertyResult = deadIds.length
    ? { status: 'no', summary: `Überflüssige Transitionen: ${deadNames.join(', ')} – sie werden in keiner erreichbaren Markierung aktiviert.` }
    : { status: 'yes', summary: 'Jede Transition wird in einer von i aus erreichbaren Markierung aktiviert.' };

  const allYes = [optionToComplete, properCompletion, noDeadTransitions].every((r) => r.status === 'yes');
  const sound: PropertyResult = allYes
    ? { status: 'yes', summary: 'Sound: Alle drei Eigenschaften sind erfüllt.' }
    : { status: 'no', summary: 'Nicht sound: Mindestens eine der drei Eigenschaften ist verletzt.' };
  return { ...wf, initialIsSource, sound, optionToComplete, properCompletion, noDeadTransitions, feedback };
}

/* ------------------------------------------------------------------ */
/* Hauptanalyse                                                         */
/* ------------------------------------------------------------------ */

const SIPHON_TRAP_HINT =
  '(Siphon: Stellenmenge, die leer bleibt, sobald sie einmal leer ist. Trap: Stellenmenge, die markiert bleibt, sobald sie einmal markiert ist.)';

/**
 * Aussagen über Siphons und Traps, wenn der Zustandsraum nicht vollständig
 * untersucht werden kann (unbeschränkt oder zu groß):
 *  - Siphon-Trap-Eigenschaft ⇒ verklemmungsfrei (Kantengewichte 1)
 *  - free-choice: lebendig ⇔ Siphon-Trap-Eigenschaft (Satz von Commoner)
 * `explored` ist ein Graph mit echten Markierungen (für den Beleg „Siphon geleert“).
 */
function siphonResults(net: PetriNet, c: Compiled, explored: Graph) {
  const s = checkSiphons(net);
  const freeChoice = analyzeStructure(net).freeChoice.status === 'yes';
  const verdict = commonerLive(net, s, freeChoice);
  const pName = (id: string) => net.places.find((p) => p.id === id)?.name ?? '?';
  const tName = (t: number) => net.transitions[t]?.name ?? '?';
  const out: { deadlockFree?: PropertyResult; live?: PropertyResult; allLive?: boolean; deadFrom?: { node: number; transitions: number[] } } = {};
  if (siphonsProveDeadlockFree(net, s)) {
    out.deadlockFree = {
      status: 'yes',
      summary: `Verklemmungsfrei: Jeder Siphon enthält eine Trap, die in m₀ markiert ist. In einer Verklemmung wären die unmarkierten Stellen zusammen ein leerer Siphon – das geht nicht, weil seine markierte Trap nie ganz leer wird. ${SIPHON_TRAP_HINT}`,
    };
  }
  if (verdict === true) {
    out.live = {
      status: 'yes',
      summary: `Lebendig (Satz von Commoner): Das Netz ist free-choice, und jeder Siphon enthält eine Trap, die in m₀ markiert ist. Für free-choice-Netze ist das gleichbedeutend mit Lebendigkeit. ${SIPHON_TRAP_HINT}`,
    };
    out.allLive = true;
  } else if (verdict === false && s.bad) {
    const idx = s.bad.siphon.map((id) => c.placeIds.indexOf(id));
    const node = explored.nodes.findIndex((m) => idx.every((p) => m[p] === 0));
    const consumers = c.transIds.map((_, t) => t).filter((t) => idx.some((p) => c.pre[t][p] > 0));
    const set = `{${s.bad.siphon.map(pName).join(', ')}}`;
    const ts = consumers.map(tName);
    out.live = {
      status: 'no',
      summary:
        `Nicht lebendig (Satz von Commoner): Das Netz ist free-choice, aber der Siphon ${set} enthält keine in m₀ markierte Trap.` +
        (node >= 0
          ? ` Nach der Schaltfolge unten ist ${set} leer und bleibt es, also ${ts.length === 1 ? 'kann' : 'können'} ${ts.join(', ')} nie wieder schalten.`
          : '') +
        ` ${SIPHON_TRAP_HINT}`,
      witness: node >= 0 ? { ...witness(c, explored, node), missing: consumers.map((t) => c.transIds[t]) } : undefined,
    };
    if (node >= 0) out.deadFrom = { node, transitions: consumers };
  }
  return out;
}

/**
 * Sucht bei unbeschränkten Netzen echte Gegenbelege für Lebendigkeit und
 * Reversibilität. Geprüft werden erreichbare Markierungen m (kürzeste Wege zuerst):
 *
 *  - Ob t ab m jemals wieder schalten kann, ist eine Überdeckbarkeitsfrage (•t
 *    überdeckbar ab m). Die beantwortet ein Überdeckungsgraph ab m exakt: t schaltet
 *    dort genau dann irgendwo, wenn •t ab m überdeckbar ist. Schaltet t dort nie,
 *    ist t ab m tot – das Netz ist nicht lebendig.
 *  - Lässt sich m₀ ab m nicht einmal überdecken, ist m₀ von dort auch nicht
 *    erreichbar – das Netz ist nicht reversibel.
 *  - Nimmt keine Transition Marken von einer Stelle p weg und liegen in m mehr
 *    Marken auf p als in m₀, ist m₀ von m aus ebenfalls nie erreichbar.
 *
 * Monotonie spart Arbeit: Kann t ab m schalten bzw. ist m₀ ab m überdeckbar, gilt das
 * auch ab jeder größeren Markierung m′ ≥ m. Solche m′ werden übersprungen (m₀ selbst
 * zählt schon als geprüft). Die Suche ist durch ein Arbeitsbudget begrenzt; was sie
 * nicht findet, bleibt offen.
 */
function probeUnbounded(c: Compiled, rg: Graph, m0: Vec, fired: Set<number>) {
  const P = c.placeIds.length;
  const T = c.transIds.length;
  const PROBE_NODES = 300;
  const PROBE_LIMIT = 1000;
  let budget = 20000;
  const probed: Vec[] = [m0];
  const geq = (a: Vec, b: Vec) => a.every((v, p) => v >= b[p]);
  const deadFrom = new Map<number, number>();
  let irreversible: { node: number; kind: 'place'; place: number } | { node: number; kind: 'cover' } | null = null;
  // Stellen, deren Markenzahl keine Transition je verringert
  const neverDecrease = [...Array(P).keys()].filter((p) => c.transIds.every((_, t) => c.post[t][p] - c.pre[t][p] >= 0));

  for (let i = 1; i < Math.min(rg.nodes.length, PROBE_NODES); i++) {
    const m = rg.nodes[i];
    if (!irreversible) {
      const p = neverDecrease.find((q) => m[q] > m0[q]);
      if (p !== undefined) irreversible = { node: i, kind: 'place', place: p };
    }
    const open = [...Array(T).keys()].some((t) => fired.has(t) && !deadFrom.has(t));
    if (!open && irreversible) break;
    if (budget <= 0) break;
    if (probed.some((q) => geq(m, q))) continue;
    probed.push(m);
    const g2 = buildGraph(c, m, PROBE_LIMIT, true);
    budget -= g2.nodes.length;
    if (g2.limitReached) continue;
    const can = new Set<number>();
    g2.succ.forEach((list) => list.forEach(([t]) => can.add(t)));
    for (let t = 0; t < T; t++) if (fired.has(t) && !can.has(t) && !deadFrom.has(t)) deadFrom.set(t, i);
    if (!irreversible && !g2.nodes.some((n) => n.every((v, p) => v >= m0[p]))) irreversible = { node: i, kind: 'cover' };
  }
  return { deadFrom, irreversible };
}

export function analyze(net: PetriNet, limit = DEFAULT_STATE_LIMIT): AnalysisResult {
  const c = compile(net);
  const m0 = net.places.map((p) => p.tokens);
  const g = buildGraph(c, m0, limit, true);
  const P = c.placeIds.length;
  const names = new Map(net.transitions.map((t) => [t.id, t.name]));
  const pNames = new Map(net.places.map((p) => [p.id, p.name]));
  const T = c.transIds.length;

  // Stellenschranken (Karp–Miller liefert für beschränkte Stellen exakte Schranken)
  const placeBounds: Record<string, number | null> = {};
  let k = 0;
  for (let p = 0; p < P; p++) {
    let max = 0;
    for (const m of g.nodes) max = Math.max(max, m[p]);
    placeBounds[c.placeIds[p]] = max === OMEGA ? null : max;
    if (max !== OMEGA) k = Math.max(k, max);
  }

  const fired = new Set<number>();
  g.succ.forEach((list) => list.forEach(([t]) => fired.add(t)));

  const deadlockNodes = (graph: Graph) => graph.nodes.map((_, i) => i).filter((i) => graph.succ[i].length === 0 && !hasEnabled(c, graph.nodes[i]));

  /* ---------- Fall 1: unendlicher Erreichbarkeitsgraph (ω im Überdeckungsgraphen) ---------- */
  if (g.hasOmega) {
    // Die erste ω-Einführung geschieht, bevor es ω-Knoten gibt: m (Vorfahre) und
    // der Weg m → m' sind daher echte Markierungen bzw. echte Schaltfolgen.
    const acc = g.accelerations[0];
    const loop = acc ? [...pathTo(g, acc.from).slice(pathTo(g, acc.ancestor).length), acc.via] : undefined;
    const unboundedPlaces = c.placeIds.filter((id) => placeBounds[id] === null).map((id) => pNames.get(id));
    let pairWitness: Witness | undefined;
    if (acc && loop) {
      const m = g.nodes[acc.ancestor];
      const mPrime = loop.reduce((cur, t) => fireVec(c, cur, t), m);
      pairWitness = {
        ...witness(c, g, acc.ancestor),
        loop: loop.map((t) => c.transIds[t]),
        pair: { m: markingRecord(c, m), mPrime: markingRecord(c, mPrime) },
      };
    }
    const bounded = {
      status: 'no' as Tri,
      summary: `Nicht beschränkt: Der Erreichbarkeitsgraph ist unendlich. ${unboundedPlaces.join(', ')} ${
        unboundedPlaces.length === 1 ? 'wächst' : 'wachsen'
      } unbegrenzt.`,
      witness: pairWitness,
      k: null,
      placeBounds,
    };
    const terminating = {
      status: 'no' as Tri,
      summary: 'Nicht terminiert: Die Schaltfolge von m nach m′ lässt sich wegen m < m′ beliebig oft wiederholen – die Sprache ist unendlich.',
      witness: pairWitness,
      languageSize: null,
    };

    // Verklemmungen: explizite (begrenzte) Suche im Erreichbarkeitsgraphen
    const rg = buildGraph(c, m0, limit, false);
    const dl = deadlockNodes(rg);
    const sr = siphonResults(net, c, rg);
    const deadlockFree: PropertyResult = dl.length
      ? { status: 'no', summary: 'Es gibt eine erreichbare Verklemmung.', witness: witness(c, rg, dl[0]) }
      : sr.deadlockFree ?? {
          status: 'unknown',
          summary: `Unter den ersten ${rg.nodes.length} erreichbaren Markierungen gibt es keine Verklemmung. Der Erreichbarkeitsgraph ist aber unendlich, und der Überdeckungsgraph reicht für diese Frage nicht aus – PetriLab entscheidet sie hier deshalb nicht.`,
        };

    const probe = probeUnbounded(c, rg, m0, fired);
    const transitions: TransitionInfo[] = c.transIds.map((id, t) => {
      if (!fired.has(t)) return { id, level: 'dead' };
      const at = probe.deadFrom.get(t);
      if (at !== undefined) return { id, level: 'quasi', witness: { ...witness(c, rg, at), missing: [id] } };
      if (sr.deadFrom?.transitions.includes(t)) return { id, level: 'quasi', witness: { ...witness(c, rg, sr.deadFrom.node), missing: [id] } };
      if (sr.allLive) return { id, level: 'live' };
      return { id, level: 'fires' };
    });
    const dead = transitions.filter((t) => t.level === 'dead');
    let live: PropertyResult;
    if (dead.length) {
      live = {
        status: 'no',
        summary: `Nicht lebendig: Schon ab m₀ enthält keine Schaltfolge ${dead.map((t) => names.get(t.id)).join(', ')}.`,
        witness: { sequence: [], missing: dead.map((t) => t.id) },
      };
    } else if (dl.length && T > 0) {
      live = {
        status: 'no',
        summary: 'Nicht lebendig: Ab einer erreichbaren Verklemmung gibt es nur noch die leere Schaltfolge.',
        witness: { ...witness(c, rg, dl[0]), missing: [...c.transIds] },
      };
    } else if (probe.deadFrom.size) {
      const at = Math.min(...probe.deadFrom.values());
      const missing = c.transIds.filter((_, t) => probe.deadFrom.get(t) === at);
      live = {
        status: 'no',
        summary: `Nicht lebendig: Ab einer erreichbaren Markierung ${missing.length === 1 ? 'kann' : 'können'} ${listNames(missing.map((id) => names.get(id) ?? '?'))} nie wieder schalten. Das zeigt der Überdeckungsgraph ab dieser Markierung: Dort ist ${missing.length === 1 ? 'sie' : 'keine davon'} irgendwo aktiviert.`,
        witness: { ...witness(c, rg, at), missing },
      };
    } else if (sr.live) {
      live = sr.live;
    } else {
      live = {
        status: 'unknown',
        summary: `Der Erreichbarkeitsgraph ist unendlich. Für die ersten erreichbaren Markierungen hat PetriLab geprüft, ob eine Transition dauerhaft tot wird, und keine gefunden. Am Überdeckungsgraphen lässt sich Lebendigkeit nicht ablesen, weil ω viele Markierungen zusammenfasst – PetriLab entscheidet sie hier deshalb nicht.`,
      };
    }
    const nonInitialDeadlock = dl.find((i) => i !== 0);
    const irr = probe.irreversible;
    const reversible: PropertyResult =
      nonInitialDeadlock !== undefined
        ? { status: 'no', summary: 'Nicht reversibel: Aus der Verklemmung führt kein Weg zurück zu m0.', witness: witness(c, rg, nonInitialDeadlock) }
        : irr?.kind === 'place'
          ? {
              status: 'no',
              summary: `Nicht reversibel: Keine Transition nimmt Marken von ${pNames.get(c.placeIds[irr.place])} weg. Nach dieser Schaltfolge liegen dort mehr Marken als in m₀, zurück zu m₀ geht es also nie.`,
              witness: witness(c, rg, irr.node),
            }
          : irr?.kind === 'cover'
            ? {
                status: 'no',
                summary: 'Nicht reversibel: Von der erreichbaren Markierung aus lässt sich m₀ nicht einmal überdecken (Überdeckungsgraph ab dort) – also auch nicht erreichen.',
                witness: witness(c, rg, irr.node),
              }
            : {
                status: 'unknown',
                summary: 'Der Erreichbarkeitsgraph ist unendlich. Für die ersten erreichbaren Markierungen hat PetriLab keinen Gegenbeleg gefunden. Am Überdeckungsgraphen lässt sich Reversibilität nicht ablesen, weil ω viele Markierungen zusammenfasst – PetriLab entscheidet sie hier deshalb nicht.',
              };

    return {
      graphKind: 'coverability',
      nodeCount: g.nodes.length,
      edgeCount: g.edgeCount,
      limit,
      limitReached: g.limitReached,
      bounded,
      terminating,
      safe: { status: 'no', summary: 'Nicht sicher, da unbeschränkt.' },
      deadlockFree,
      live,
      reversible,
      transitions,
      workflow: analyzeWorkflow(c, net, limit, g, m0),
      workflowReason: workflowReason(net),
    };
  }

  /* ---------- Fall 2: Zustandsraum zu groß ---------- */
  if (g.limitReached) {
    const dl = deadlockNodes(g);
    const sr = siphonResults(net, c, g);
    const transitions: TransitionInfo[] = c.transIds.map((id, t) => {
      if (sr.allLive) return { id, level: 'live' };
      if (sr.deadFrom?.transitions.includes(t)) return { id, level: 'quasi', witness: { ...witness(c, g, sr.deadFrom.node), missing: [id] } };
      return { id, level: fired.has(t) ? 'fires' : 'unknown' };
    });
    const nonInitialDeadlock = dl.find((i) => i !== 0);
    const tooBig = `Abbruch nach ${g.nodes.length} Markierungen – der Zustandsraum ist zu groß für eine vollständige Analyse.`;
    // Ein Kreis im bereits erkundeten Teil ist ein echter Beleg gegen Terminiertheit
    const partialScc = sccs(g);
    const cycle = findCycle(g, partialScc.comp, partialScc.count);
    return {
      graphKind: 'partial',
      nodeCount: g.nodes.length,
      edgeCount: g.edgeCount,
      limit,
      limitReached: true,
      bounded: { status: 'unknown', summary: tooBig, k: null, placeBounds },
      terminating: cycle
        ? {
            status: 'no',
            summary: 'Nicht terminiert: Es gibt eine erreichbare Markierung, von der aus eine Schaltfolge zu ihr selbst zurückführt.',
            witness: witness(c, g, cycle.node, cycle.loop),
            languageSize: null,
          }
        : { status: 'unknown', summary: tooBig, languageSize: null },
      safe: k > 1 ? { status: 'no', summary: `Nicht sicher: eine Stelle trägt bis zu ${k} Marken.` } : { status: 'unknown', summary: tooBig },
      deadlockFree: dl.length
        ? { status: 'no', summary: 'Es gibt eine erreichbare Verklemmung.', witness: witness(c, g, dl[0]) }
        : sr.deadlockFree ?? { status: 'unknown', summary: tooBig },
      live:
        dl.length && T > 0
          ? {
              status: 'no',
              summary: 'Nicht lebendig: Ab einer erreichbaren Verklemmung gibt es nur noch die leere Schaltfolge.',
              witness: { ...witness(c, g, dl[0]), missing: [...c.transIds] },
            }
          : sr.live ?? { status: 'unknown', summary: tooBig },
      reversible:
        nonInitialDeadlock !== undefined
          ? { status: 'no', summary: 'Nicht reversibel: Aus der Verklemmung führt kein Weg zurück zu m0.', witness: witness(c, g, nonInitialDeadlock) }
          : { status: 'unknown', summary: tooBig },
      transitions,
      workflow: analyzeWorkflow(c, net, limit, g, m0),
      workflowReason: workflowReason(net),
    };
  }

  /* ---------- Fall 3: beschränkt – vollständiger Erreichbarkeitsgraph ---------- */
  const N = g.nodes.length;
  const bounded = {
    status: 'yes' as Tri,
    summary: `Beschränkt: Es gibt endlich viele erreichbare Markierungen, nämlich ${N}.`,
    k,
    placeBounds,
  };
  const safe: PropertyResult =
    k <= 1
      ? { status: 'yes', summary: 'Sicher: In jeder erreichbaren Markierung trägt jede Stelle höchstens 1 Marke.' }
      : (() => {
          const p = c.placeIds.findIndex((id) => placeBounds[id] === k);
          const node = g.nodes.findIndex((m) => m[p] === k);
          return {
            status: 'no' as Tri,
            summary: `Nicht sicher: ${pNames.get(c.placeIds[p])} erreicht ${k} Marken.`,
            witness: witness(c, g, node),
          };
        })();

  const dl = deadlockNodes(g);
  const deadlockFree: PropertyResult = dl.length
    ? {
        status: 'no',
        summary: `${plural(dl.length, 'erreichbare Verklemmung', 'erreichbare Verklemmungen')} – dort ist keine Transition aktiviert.`,
        witness: witness(c, g, dl[0]),
      }
    : { status: 'yes', summary: 'Verklemmungsfrei: In jeder erreichbaren Markierung ist mindestens eine Transition aktiviert.' };

  const { comp, count } = sccs(g);
  // Endkomponenten (bottom SCCs): keine Kante verlässt die Komponente
  const isBottom = new Uint8Array(count).fill(1);
  const compTransitions: Set<number>[] = Array.from({ length: count }, () => new Set());
  const firstNodeOfComp = new Int32Array(count).fill(-1);
  for (let v = 0; v < N; v++) {
    if (firstNodeOfComp[comp[v]] === -1) firstNodeOfComp[comp[v]] = v;
    for (const [t, w] of g.succ[v]) {
      if (comp[w] !== comp[v]) isBottom[comp[v]] = 0;
      else compTransitions[comp[v]].add(t);
    }
  }
  const bottoms = [...Array(count).keys()].filter((i) => isBottom[i]);

  const transitions: TransitionInfo[] = c.transIds.map((id, t) => {
    if (!fired.has(t)) return { id, level: 'dead' };
    const lacking = bottoms.filter((b) => !compTransitions[b].has(t));
    if (lacking.length === 0) return { id, level: 'live' };
    // Zeuge: kürzester Weg in eine Endkomponente, in der t nie mehr schalten kann
    const node = Math.min(...lacking.map((b) => firstNodeOfComp[b]));
    return { id, level: 'quasi', witness: witness(c, g, node) };
  });
  // Lebendig: von jeder erreichbaren Markierung aus gibt es eine Schaltfolge,
  // die jede Transition enthält ⇔ jede Endkomponente enthält Kanten aller Transitionen.
  const lackingBottoms = bottoms.filter((b) => c.transIds.some((_, t) => !compTransitions[b].has(t)));
  let live: PropertyResult;
  if (lackingBottoms.length === 0) {
    live = {
      status: 'yes',
      summary: 'Lebendig: Von jeder erreichbaren Markierung aus gibt es eine Schaltfolge, die jede Transition mindestens einmal enthält.',
    };
  } else {
    const b = lackingBottoms.reduce((best, x) => (firstNodeOfComp[x] < firstNodeOfComp[best] ? x : best));
    const missing = c.transIds.filter((_, t) => !compTransitions[b].has(t));
    live = {
      status: 'no',
      summary: `Nicht lebendig: Ab einer erreichbaren Markierung enthält keine Schaltfolge mehr ${missing.map((id) => names.get(id)).join(', ')}.`,
      witness: { ...witness(c, g, firstNodeOfComp[b]), missing },
    };
  }

  // Terminiert: endlich viele Schaltfolgen ⇔ Erreichbarkeitsgraph ohne Kreis
  const cycle = findCycle(g, comp, count);
  let terminating: PropertyResult & { languageSize: number | null };
  if (cycle) {
    terminating = {
      status: 'no',
      summary: 'Nicht terminiert: Von einer erreichbaren Markierung führt eine Schaltfolge zu ihr selbst zurück; sie lässt sich beliebig oft wiederholen.',
      witness: witness(c, g, cycle.node, cycle.loop),
      languageSize: null,
    };
  } else {
    const size = languageSize(g, comp);
    terminating = {
      status: 'yes',
      summary:
        size === Infinity
          ? 'Terminiert: Die Sprache ist endlich (mehr als 10¹⁵ Schaltfolgen).'
          : `Terminiert: Die Sprache enthält ${plural(size, 'Schaltfolge', 'Schaltfolgen')} (einschließlich der leeren Folge ε).`,
      languageSize: size,
    };
  }

  const rootComp = comp[0];
  const outside = [...Array(N).keys()].find((v) => comp[v] !== rootComp);
  const reversible: PropertyResult =
    outside === undefined
      ? { status: 'yes', summary: 'Reversibel: Von jeder erreichbaren Markierung aus ist m0 wieder erreichbar.' }
      : { status: 'no', summary: 'Nicht reversibel: Es gibt eine Markierung, von der aus m0 nicht mehr erreichbar ist.', witness: witness(c, g, outside) };

  return {
    graphKind: 'reachability',
    nodeCount: N,
    edgeCount: g.edgeCount,
    limit,
    limitReached: false,
    bounded,
    terminating,
    safe,
    deadlockFree,
    live,
    reversible,
    transitions,
    workflow: analyzeWorkflow(c, net, limit, g, m0),
    workflowReason: workflowReason(net),
  };
}

function hasEnabled(c: Compiled, m: Vec): boolean {
  for (let t = 0; t < c.transIds.length; t++) if (enabled(c, m, t)) return true;
  return false;
}

function workflowReason(net: PetriNet): string | null {
  const r = explainWorkflowNet(net);
  return r.ok ? null : r.reason;
}

/* ------------------------------------------------------------------ */
/* Zustandsgraph zum Zeichnen                                           */
/* ------------------------------------------------------------------ */

export interface StateGraphNode {
  /** Markierung je Stelle in der Reihenfolge von P; `null` steht für ω */
  marking: (number | null)[];
  /** Abstand zum Startzustand (Breitensuche) */
  depth: number;
  /** Schaltfolge ab m₀ (Transition-IDs) – nur bei echten Markierungen ohne ω */
  path: string[] | null;
  /** keine Transition aktiviert */
  deadlock: boolean;
  /** Vorgänger im Breitensuchbaum (-1 beim Startzustand) und die Transition dorthin */
  parent: number;
  via: string | null;
}

export interface StateGraphEdge {
  from: number;
  to: number;
  /** Transition-IDs; parallele Schaltvorgänge werden zu einer Kante „A, B“ zusammengefasst */
  transitions: string[];
}

export interface StateGraph {
  /** reachability: Erreichbarkeitsgraph; coverability: Überdeckungsgraph (ω); partial: abgebrochen */
  kind: 'reachability' | 'coverability' | 'partial';
  placeIds: string[];
  nodes: StateGraphNode[];
  edges: StateGraphEdge[];
  /** Anzahl der Schaltvorgänge vor dem Zusammenfassen */
  transitionCount: number;
}

/**
 * Erreichbarkeitsgraph (M, E, m₀) bzw. – ist er unendlich – Überdeckungsgraph,
 * aufbereitet zum Zeichnen. Knoten 0 ist der Startzustand.
 */
export function stateGraph(net: PetriNet, limit = 400): StateGraph {
  const c = compile(net);
  const m0 = net.places.map((p) => p.tokens);
  const g = buildGraph(c, m0, limit, true);
  const depth: number[] = g.nodes.map(() => 0);
  for (let i = 1; i < g.nodes.length; i++) depth[i] = depth[g.parent[i]] + 1;
  const nodes: StateGraphNode[] = g.nodes.map((m, i) => {
    const hasOmega = m.some((v) => v === OMEGA);
    return {
      marking: m.map((v) => (v === OMEGA ? null : v)),
      depth: depth[i],
      path: hasOmega ? null : pathTo(g, i).map((t) => c.transIds[t]),
      deadlock: g.succ[i].length === 0 && !hasEnabled(c, m),
      parent: g.parent[i],
      via: g.via[i] >= 0 ? c.transIds[g.via[i]] : null,
    };
  });
  const merged = new Map<string, StateGraphEdge>();
  g.succ.forEach((list, from) =>
    list.forEach(([t, to]) => {
      const key = `${from}->${to}`;
      const e = merged.get(key);
      if (e) e.transitions.push(c.transIds[t]);
      else merged.set(key, { from, to, transitions: [c.transIds[t]] });
    }),
  );
  return {
    kind: g.hasOmega ? 'coverability' : g.limitReached ? 'partial' : 'reachability',
    placeIds: c.placeIds,
    nodes,
    edges: [...merged.values()],
    transitionCount: g.edgeCount,
  };
}
