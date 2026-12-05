import type { StateGraph } from './analysis';
import type { PetriNet } from './types';

/**
 * Erreichbarkeits- bzw. Überdeckungsgraph selbst aufbauen.
 *
 * Der Aufbau folgt dem Vorgehen auf Papier: Eine offene Markierung wählen,
 * die aktivierten Transitionen bestimmen, für jede die Folgemarkierung
 * angeben. Geprüft wird jeder Schritt gegen den *eigenen* bisherigen Aufbau –
 * beim Überdeckungsgraphen hängt das Ergebnis von der Reihenfolge ab (ω wird
 * gesetzt, wenn auf dem Weg von m₀ zur untersuchten Markierung eine echt
 * kleinere Markierung liegt). Jede korrekte Reihenfolge wird akzeptiert.
 *
 * Markierungen sind Vektoren in der Reihenfolge von P; null steht für ω.
 */

export type OmegaVec = (number | null)[];
export type BuildKind = 'reachability' | 'coverability';

export interface BuildNode {
  marking: OmegaVec;
  /** Knoten, von dem aus diese Markierung zuerst gefunden wurde (-1 für m₀) */
  parent: number;
  /** Transition auf der Kante parent → dieser Knoten */
  via: string | null;
  /** schon untersucht? */
  expanded: boolean;
}

export interface BuildEdge {
  from: number;
  to: number;
  tId: string;
}

export interface BuildState {
  netId: string;
  /** Struktur des Netzes beim Start – ändert sich das Netz, passt der Aufbau nicht mehr */
  netKey: string;
  kind: BuildKind;
  nodes: BuildNode[];
  edges: BuildEdge[];
  /** Markierung, die gerade untersucht wird */
  current: number | null;
}

export const MAX_BUILD_NODES = 150;

export function netKeyOf(net: PetriNet): string {
  return JSON.stringify([
    net.places.map((p) => [p.id, p.tokens]),
    net.transitions.map((t) => t.id),
    net.arcs.map((a) => [a.source, a.target, a.weight]),
  ]);
}

export const keyOf = (m: OmegaVec): string => m.map((v) => (v === null ? 'ω' : v)).join(',');

export const formatOmega = (m: OmegaVec): string => `(${m.map((v) => (v === null ? 'ω' : v)).join(', ')})`;

export function startBuild(net: PetriNet, kind: BuildKind): BuildState {
  return {
    netId: net.id,
    netKey: netKeyOf(net),
    kind,
    nodes: [{ marking: net.places.map((p) => p.tokens), parent: -1, via: null, expanded: false }],
    edges: [],
    current: 0,
  };
}

/* ------------------------------------------------------------------ */
/* Schaltregel mit ω                                                    */
/* ------------------------------------------------------------------ */

interface Compiled {
  pre: Record<string, number[]>;
  post: Record<string, number[]>;
}

function compile(net: PetriNet): Compiled {
  const pIndex = new Map(net.places.map((p, i) => [p.id, i]));
  const tIds = new Set(net.transitions.map((t) => t.id));
  const pre: Record<string, number[]> = {};
  const post: Record<string, number[]> = {};
  for (const t of net.transitions) {
    pre[t.id] = net.places.map(() => 0);
    post[t.id] = net.places.map(() => 0);
  }
  for (const a of net.arcs) {
    if (pIndex.has(a.source) && tIds.has(a.target)) pre[a.target][pIndex.get(a.source)!] += a.weight;
    else if (tIds.has(a.source) && pIndex.has(a.target)) post[a.source][pIndex.get(a.target)!] += a.weight;
  }
  return { pre, post };
}

/** Transitionen, die in m aktiviert sind (ω deckt jeden Bedarf). */
export function enabledAt(net: PetriNet, m: OmegaVec): string[] {
  const c = compile(net);
  return net.transitions.filter((t) => c.pre[t.id].every((need, p) => m[p] === null || (m[p] as number) >= need)).map((t) => t.id);
}

/** m − •t + t•, ω bleibt ω. */
export function fireOmega(net: PetriNet, m: OmegaVec, tId: string): OmegaVec {
  const c = compile(net);
  return m.map((v, p) => (v === null ? null : v - c.pre[tId][p] + c.post[tId][p]));
}

/** Liegt a echt unter b (überall ≤, irgendwo <)? ω ist größer als jede Zahl. */
function strictlyBelow(a: OmegaVec, b: OmegaVec): boolean {
  let strict = false;
  for (let p = 0; p < a.length; p++) {
    const x = a[p];
    const y = b[p];
    if (x === null && y !== null) return false;
    if (x !== null && y !== null && x > y) return false;
    if ((x !== null && y === null) || (x !== null && y !== null && x < y)) strict = true;
  }
  return strict;
}

/** Vorfahren eines Knotens auf seinem Weg von m₀, beginnend mit ihm selbst. */
function pathFrom(state: BuildState, node: number): number[] {
  const out: number[] = [];
  for (let n = node; n !== -1; n = state.nodes[n].parent) out.push(n);
  return out;
}

export interface Acceleration {
  marking: OmegaVec;
  /** Vorfahre, der echt kleiner ist (der erste gefundene), sonst null */
  ancestor: number | null;
  /** Stellen, die auf ω gesetzt wurden */
  places: number[];
}

/**
 * ω-Regel: Liegt auf dem Weg von m₀ zur untersuchten Markierung eine echt
 * kleinere Markierung m'' < m', werden alle Stellen mit m''(p) < m'(p) zu ω.
 * Wiederholt, bis sich nichts mehr ändert.
 */
export function accelerate(state: BuildState, from: number, raw: OmegaVec): Acceleration {
  let next = [...raw];
  let ancestor: number | null = null;
  const places: number[] = [];
  const chain = pathFrom(state, from);
  let changed = true;
  while (changed) {
    changed = false;
    for (const a of chain) {
      const anc = state.nodes[a].marking;
      if (!strictlyBelow(anc, next)) continue;
      const grown = next.map((v, p) => (v !== null && anc[p] !== null && (anc[p] as number) < v ? p : -1)).filter((p) => p >= 0);
      if (grown.length) {
        if (ancestor === null) ancestor = a;
        places.push(...grown);
        next = next.map((v, p) => (grown.includes(p) ? null : v));
        changed = true;
      }
    }
  }
  return { marking: next, ancestor, places };
}

export function expectedSuccessor(net: PetriNet, state: BuildState, from: number, tId: string): OmegaVec {
  const raw = fireOmega(net, state.nodes[from].marking, tId);
  return state.kind === 'coverability' ? accelerate(state, from, raw).marking : raw;
}

export function findNode(state: BuildState, m: OmegaVec): number {
  const k = keyOf(m);
  return state.nodes.findIndex((n) => keyOf(n.marking) === k);
}

export const openNodes = (state: BuildState): number[] => state.nodes.map((n, i) => (n.expanded ? -1 : i)).filter((i) => i >= 0);

export const isComplete = (state: BuildState): boolean => state.nodes.every((n) => n.expanded);

/* ------------------------------------------------------------------ */
/* Eingabe einer Markierung (mit ω)                                     */
/* ------------------------------------------------------------------ */

export type ParseOmega = { ok: true; marking: OmegaVec } | { ok: false; error: string };

const isOmega = (s: string) => s === 'ω' || s === 'w' || s === 'W' || s === 'omega';

/**
 * Liest „(1, ω, 0)“ bzw. „(1, w, 0)“ oder eine Multimenge „p1 + ω·p2 + 2·p3“
 * („*“ und „⋅“ gehen auch). Leer bzw. „0“/„∅“ ist die leere Markierung.
 */
export function parseOmegaMarking(net: PetriNet, text: string): ParseOmega {
  const t = text.normalize('NFKC').trim();
  const P = net.places.length;
  if (!t || t === '0' || t === '∅') return { ok: true, marking: net.places.map(() => 0) };
  if (t.startsWith('(')) {
    if (!t.endsWith(')')) return { ok: false, error: 'Der Vektor endet nicht mit „)“.' };
    const parts = t
      .slice(1, -1)
      .split(/[,;]/)
      .map((s) => s.trim());
    if (parts.length !== P) return { ok: false, error: `Der Vektor hat ${parts.length} Einträge, das Netz aber ${P} Stellen.` };
    const m: OmegaVec = [];
    for (const s of parts) {
      if (isOmega(s)) m.push(null);
      else if (/^\d+$/.test(s)) m.push(Number(s));
      else return { ok: false, error: `„${s}“ ist weder eine Zahl noch ω.` };
    }
    return { ok: true, marking: m };
  }
  const byName = new Map(net.places.map((p, i) => [p.name, i]));
  const m: OmegaVec = net.places.map(() => 0);
  for (const raw of t.split('+').map((s) => s.trim())) {
    const match = /^(?:(\d+|ω|w|W|omega)\s*[·⋅*]?\s*)?([^\s·⋅*]+)$/.exec(raw);
    if (!match) return { ok: false, error: `„${raw || '+'}“ ist kein Summand wie „2·p1“ oder „ω·p2“.` };
    const [, coef, name] = match;
    const p = byName.get(name);
    if (p === undefined) return { ok: false, error: `„${name}“ ist keine Stelle des Netzes.` };
    if (coef !== undefined && isOmega(coef)) m[p] = null;
    else if (m[p] !== null) m[p] = (m[p] as number) + (coef === undefined ? 1 : Number(coef));
  }
  return { ok: true, marking: m };
}

/* ------------------------------------------------------------------ */
/* Schritt prüfen und übernehmen                                        */
/* ------------------------------------------------------------------ */

export interface StepAnswer {
  /** als aktiviert angekreuzte Transitionen */
  enabled: string[];
  /** eingegebene Folgemarkierung je angekreuzter Transition (Text) */
  targets: Record<string, string>;
}

export type StepIssue =
  | { kind: 'missing-enabled'; count: number }
  /** shortage: Stellen mit zu wenigen Marken, damit die Begründung im Aufbau stehen kann */
  | { kind: 'not-enabled'; tId: string; shortage: { place: number; has: number; needs: number }[] }
  | { kind: 'empty'; tId: string }
  | { kind: 'parse'; tId: string; error: string }
  | { kind: 'wrong-target'; tId: string; places: number[] }
  | { kind: 'omega-missing'; tId: string; places: number[] }
  | { kind: 'omega-wrong'; tId: string; places: number[] };

export interface StepResult {
  ok: boolean;
  issues: StepIssue[];
  /** Nur Erreichbarkeitsgraph: eine neue Markierung ist echt größer als ein Vorfahre – das Netz ist unbeschränkt */
  unbounded: { tId: string; ancestor: number } | null;
}

export function checkStep(net: PetriNet, state: BuildState, node: number, answer: StepAnswer): StepResult {
  const issues: StepIssue[] = [];
  const m = state.nodes[node].marking;
  const truly = new Set(enabledAt(net, m));
  const chosen = net.transitions.map((t) => t.id).filter((id) => answer.enabled.includes(id));
  const missing = [...truly].filter((id) => !chosen.includes(id)).length;
  if (missing) issues.push({ kind: 'missing-enabled', count: missing });
  const pre = compile(net).pre;
  for (const tId of chosen) {
    if (truly.has(tId)) continue;
    const shortage = pre[tId]
      .map((needs, place) => ({ place, has: m[place] as number, needs }))
      .filter(({ place, needs }) => m[place] !== null && (m[place] as number) < needs);
    issues.push({ kind: 'not-enabled', tId, shortage });
  }

  let unbounded: StepResult['unbounded'] = null;
  for (const tId of chosen) {
    if (!truly.has(tId)) continue;
    const text = answer.targets[tId] ?? '';
    if (!text.trim()) {
      issues.push({ kind: 'empty', tId });
      continue;
    }
    const parsed = parseOmegaMarking(net, text);
    if (!parsed.ok) {
      issues.push({ kind: 'parse', tId, error: parsed.error });
      continue;
    }
    const u = parsed.marking;
    const e = expectedSuccessor(net, state, node, tId);
    const wrong = e.map((v, p) => (v !== null && u[p] !== null && u[p] !== v ? p : -1)).filter((p) => p >= 0);
    const omegaMissing = e.map((v, p) => (v === null && u[p] !== null ? p : -1)).filter((p) => p >= 0);
    const omegaWrong = e.map((v, p) => (v !== null && u[p] === null ? p : -1)).filter((p) => p >= 0);
    if (wrong.length) issues.push({ kind: 'wrong-target', tId, places: wrong });
    else if (omegaMissing.length) issues.push({ kind: 'omega-missing', tId, places: omegaMissing });
    else if (omegaWrong.length) issues.push({ kind: 'omega-wrong', tId, places: omegaWrong });
    else if (state.kind === 'reachability' && !unbounded) {
      const acc = accelerate(state, node, e);
      if (acc.ancestor !== null) unbounded = { tId, ancestor: acc.ancestor };
    }
  }
  return { ok: issues.length === 0, issues, unbounded };
}

/** Übernimmt einen (geprüften, korrekten) Schritt: neue Knoten, Kanten, nächste offene Markierung. */
export function applyStep(net: PetriNet, state: BuildState, node: number, answer: StepAnswer): BuildState {
  const nodes = state.nodes.map((n) => ({ ...n }));
  const edges = [...state.edges];
  const working: BuildState = { ...state, nodes, edges };
  const truly = new Set(enabledAt(net, state.nodes[node].marking));
  for (const t of net.transitions) {
    if (!answer.enabled.includes(t.id) || !truly.has(t.id)) continue;
    const target = expectedSuccessor(net, working, node, t.id);
    let idx = findNode(working, target);
    if (idx < 0) {
      idx = nodes.length;
      nodes.push({ marking: target, parent: node, via: t.id, expanded: false });
    }
    edges.push({ from: node, to: idx, tId: t.id });
  }
  nodes[node].expanded = true;
  const open = nodes.map((n, i) => (n.expanded ? -1 : i)).filter((i) => i >= 0);
  // Nächste offene Markierung: bevorzugt die erste, die von hier aus neu entstanden ist
  const next = open.find((i) => nodes[i].parent === node) ?? open[0] ?? null;
  return { ...working, current: next };
}

/* ------------------------------------------------------------------ */
/* Für die Zeichnung                                                    */
/* ------------------------------------------------------------------ */

/** Wandelt den Aufbau in die Form, die die Graph-Zeichnung erwartet. */
export function toStateGraph(net: PetriNet, state: BuildState): StateGraph {
  const depth = state.nodes.map(() => 0);
  for (let i = 1; i < state.nodes.length; i++) depth[i] = depth[state.nodes[i].parent] + 1;
  const path = (i: number): string[] => {
    const seq: string[] = [];
    for (let n = i; state.nodes[n].parent !== -1; n = state.nodes[n].parent) seq.push(state.nodes[n].via!);
    return seq.reverse();
  };
  const merged = new Map<string, { from: number; to: number; transitions: string[] }>();
  for (const e of state.edges) {
    const k = `${e.from}->${e.to}`;
    const x = merged.get(k);
    if (x) x.transitions.push(e.tId);
    else merged.set(k, { from: e.from, to: e.to, transitions: [e.tId] });
  }
  const hasOmega = state.nodes.some((n) => n.marking.some((v) => v === null));
  return {
    kind: hasOmega ? 'coverability' : 'reachability',
    placeIds: net.places.map((p) => p.id),
    nodes: state.nodes.map((n, i) => ({
      marking: n.marking,
      depth: depth[i],
      path: n.marking.some((v) => v === null) ? null : path(i),
      deadlock: n.expanded && !state.edges.some((e) => e.from === i),
      parent: n.parent,
      via: n.via,
    })),
    edges: [...merged.values()],
    transitionCount: state.edges.length,
  };
}
