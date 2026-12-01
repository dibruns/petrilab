import { markingMultiset } from './semantics';
import type { Marking, PetriNet } from './types';

/**
 * Stelleninvarianten.
 *
 * Eine Stelleninvariante ist eine Gewichtung s : P → ℕ₀, bei der die gewichtete
 * Markensumme Σ s(p)·m(p) durch kein Schalten verändert wird. Gleichwertig:
 * Für jede Transition t gilt Σ_p C(t, p)·s(p) = 0 mit der Inzidenzmatrix
 * C(t, p) = W(t, p) − W(p, t), kurz C · s = 0. Die Nullgewichtung zählt nicht.
 *
 * Gewichtungen werden wie Markierungen als Record<placeId, number> abgelegt,
 * damit Eingabe (Multimenge/Vektor) und Ausgabe wiederverwendet werden können.
 */
export type Weights = Marking;

export interface Incidence {
  placeIds: string[];
  transIds: string[];
  /** C[t][p] = W(t, p) − W(p, t), Zeilen Transitionen, Spalten Stellen */
  C: number[][];
}

/** Spalte von C je Stelle: wie sich die Marken auf p bei jeder Transition ändern. */
const placeColumns = (inc: Incidence): number[][] => inc.placeIds.map((_, p) => inc.transIds.map((_, t) => inc.C[t][p]));

export function incidenceMatrix(net: PetriNet): Incidence {
  const placeIds = net.places.map((p) => p.id);
  const transIds = net.transitions.map((t) => t.id);
  const pIndex = new Map(placeIds.map((id, i) => [id, i]));
  const tIndex = new Map(transIds.map((id, i) => [id, i]));
  const C = transIds.map(() => placeIds.map(() => 0));
  for (const a of net.arcs) {
    if (pIndex.has(a.source) && tIndex.has(a.target)) C[tIndex.get(a.target)!][pIndex.get(a.source)!] -= a.weight;
    else if (tIndex.has(a.source) && pIndex.has(a.target)) C[tIndex.get(a.source)!][pIndex.get(a.target)!] += a.weight;
  }
  return { placeIds, transIds, C };
}

/* ------------------------------------------------------------------ */
/* Kandidat prüfen                                                      */
/* ------------------------------------------------------------------ */

export interface TransitionCheck {
  tId: string;
  /** Summanden C(t, p)·s(p) mit s(p) ≠ 0 und C(t, p) ≠ 0 */
  terms: { placeId: string; s: number; c: number }[];
  sum: number;
}

export interface CandidateCheck {
  /** s ist die Nullgewichtung */
  isZero: boolean;
  /** s ≠ 0 und Σ C(t, p)·s(p) = 0 für alle t */
  isInvariant: boolean;
  rows: TransitionCheck[];
  /** Transitionen, deren Schalten die gewichtete Summe verändert */
  violating: string[];
}

export function checkInvariant(net: PetriNet, s: Weights): CandidateCheck {
  const inc = incidenceMatrix(net);
  const rows: TransitionCheck[] = inc.transIds.map((tId, t) => {
    const terms = inc.placeIds
      .map((placeId, p) => ({ placeId, s: s[placeId] ?? 0, c: inc.C[t][p] }))
      .filter((x) => x.s !== 0 && x.c !== 0);
    return { tId, terms, sum: terms.reduce((acc, x) => acc + x.s * x.c, 0) };
  });
  const isZero = inc.placeIds.every((id) => (s[id] ?? 0) === 0);
  const violating = rows.filter((r) => r.sum !== 0).map((r) => r.tId);
  return { isZero, isInvariant: !isZero && violating.length === 0, rows, violating };
}

/** Σ s(p)·m(p) – bei einer Stelleninvariante für alle erreichbaren m gleich. */
export function weightedSum(net: PetriNet, s: Weights, m: Marking): number {
  return net.places.reduce((acc, p) => acc + (s[p.id] ?? 0) * (m[p.id] ?? 0), 0);
}

export const support = (net: PetriNet, s: Weights): string[] => net.places.filter((p) => (s[p.id] ?? 0) > 0).map((p) => p.id);

export const isBinary = (net: PetriNet, s: Weights): boolean => net.places.every((p) => (s[p.id] ?? 0) <= 1);

/** Schreibweise als Multimenge „p1 + 2·p3“. */
export const formatWeights = (net: PetriNet, s: Weights): string => markingMultiset(net, s);

/* ------------------------------------------------------------------ */
/* Minimale Stelleninvarianten (Farkas-Algorithmus)                     */
/* ------------------------------------------------------------------ */

const gcd = (a: number, b: number): number => {
  a = Math.abs(a);
  b = Math.abs(b);
  while (b) [a, b] = [b, a % b];
  return a;
};

interface Row {
  /** aktueller Rest von C · s je Transition (nur die noch nicht bearbeiteten Transitionen zählen) */
  c: number[];
  /** Gewichtung s über den Stellen */
  y: number[];
}

function normalize(r: Row): Row {
  let g = 0;
  for (const v of r.y) g = gcd(g, v);
  for (const v of r.c) g = gcd(g, v);
  if (g <= 1) return r;
  return { c: r.c.map((v) => v / g), y: r.y.map((v) => v / g) };
}

const supportMask = (y: number[]): bigint => y.reduce((m, v, i) => (v > 0 ? m | (1n << BigInt(i)) : m), 0n);

/** Entfernt Zeilen, deren Träger einen anderen Träger echt enthält, sowie Dubletten. */
function pruneNonMinimal(rows: Row[]): Row[] {
  const keyed = rows.map((r) => ({ r, mask: supportMask(r.y), key: `${r.y.join(',')}|${r.c.join(',')}` }));
  const seen = new Set<string>();
  const out: Row[] = [];
  for (const a of keyed) {
    if (seen.has(a.key)) continue;
    const dominated = keyed.some((b) => b.mask !== a.mask && (b.mask & a.mask) === b.mask);
    if (dominated) continue;
    seen.add(a.key);
    out.push(a.r);
  }
  return out;
}

export interface MinimalInvariants {
  /** 'limit': Zwischenergebnis zu groß, Ergebnis unvollständig */
  status: 'ok' | 'limit';
  /** normiert (ggT 1), sortiert nach Trägergröße, dann Summe der Gewichte */
  invariants: Weights[];
}

/**
 * Alle Stelleninvarianten mit minimalem Träger (Farkas-Algorithmus mit
 * Träger-Minimierung nach jedem Schritt). Jede Stelleninvariante ist eine
 * nichtnegative rationale Kombination dieser Invarianten.
 */
export function minimalInvariants(net: PetriNet, rowLimit = 3000): MinimalInvariants {
  const inc = incidenceMatrix(net);
  const T = inc.transIds.length;
  let rows: Row[] = placeColumns(inc).map((c, p) => ({ c, y: inc.placeIds.map((_, q) => (q === p ? 1 : 0)) }));

  for (let t = 0; t < T; t++) {
    const zero = rows.filter((r) => r.c[t] === 0);
    const pos = rows.filter((r) => r.c[t] > 0);
    const neg = rows.filter((r) => r.c[t] < 0);
    const combined: Row[] = [];
    for (const a of pos) {
      for (const b of neg) {
        const fa = -b.c[t];
        const fb = a.c[t];
        combined.push(normalize({ c: a.c.map((v, j) => fa * v + fb * b.c[j]), y: a.y.map((v, j) => fa * v + fb * b.y[j]) }));
        if (zero.length + combined.length > rowLimit * 4) return { status: 'limit', invariants: [] };
      }
    }
    rows = pruneNonMinimal([...zero, ...combined]);
    if (rows.length > rowLimit) return { status: 'limit', invariants: [] };
  }

  const invariants = rows
    .filter((r) => r.y.some((v) => v > 0))
    .map((r) => Object.fromEntries(inc.placeIds.map((id, p) => [id, r.y[p]])) as Weights);
  const size = (s: Weights) => inc.placeIds.filter((id) => s[id] > 0).length;
  const total = (s: Weights) => inc.placeIds.reduce((a, id) => a + s[id], 0);
  const lex = (s: Weights) => inc.placeIds.map((id) => (s[id] > 0 ? '0' : '1')).join('');
  invariants.sort((a, b) => size(a) - size(b) || total(a) - total(b) || lex(a).localeCompare(lex(b)));
  return { status: 'ok', invariants };
}

/* ------------------------------------------------------------------ */
/* Antworten auf die typischen Fragen                                   */
/* ------------------------------------------------------------------ */

export interface InvariantReport extends MinimalInvariants {
  /** Gibt es überhaupt eine Stelleninvariante? (null: nicht entschieden) */
  exists: boolean | null;
  /** Stellen, die in mindestens einer Stelleninvariante vorkommen */
  covered: string[];
  /** Stellen, die in keiner Stelleninvariante vorkommen */
  uncovered: string[];
  /** Eine Stelleninvariante, die alle Stellen überdeckt (möglichst wenige Summanden), sonst null */
  covering: Weights | null;
  /** Überdeckt die Gewichtung „jede Stelle 1“ alle Stellen als Invariante? */
  binaryCovering: boolean;
}

export function invariantReport(net: PetriNet): InvariantReport {
  const base = minimalInvariants(net);
  const ids = net.places.map((p) => p.id);
  const ones: Weights = Object.fromEntries(ids.map((id) => [id, 1]));
  const binaryCovering = ids.length > 0 && checkInvariant(net, ones).isInvariant;
  if (base.status === 'limit') {
    return { ...base, exists: binaryCovering ? true : null, covered: binaryCovering ? ids : [], uncovered: [], covering: binaryCovering ? ones : null, binaryCovering };
  }
  const covered = ids.filter((id) => base.invariants.some((s) => s[id] > 0));
  const uncovered = ids.filter((id) => !covered.includes(id));
  let covering: Weights | null = null;
  if (ids.length > 0 && uncovered.length === 0) {
    if (binaryCovering) covering = ones;
    else {
      // Gierig: der Reihe nach Invarianten addieren, die neue Stellen überdecken
      const sum: Weights = Object.fromEntries(ids.map((id) => [id, 0]));
      for (const s of base.invariants) {
        if (ids.some((id) => s[id] > 0 && sum[id] === 0)) for (const id of ids) sum[id] += s[id];
        if (ids.every((id) => sum[id] > 0)) break;
      }
      let g = 0;
      for (const id of ids) g = gcd(g, sum[id]);
      covering = Object.fromEntries(ids.map((id) => [id, sum[id] / g]));
    }
  }
  return { ...base, exists: base.invariants.length > 0, covered, uncovered, covering, binaryCovering };
}

/**
 * Möglichst kleine Stelleninvariante, die p enthält: unter den minimalen
 * Stelleninvarianten mit s(p) > 0 die mit der kleinsten Gewichtssumme.
 */
export function smallestContaining(report: MinimalInvariants, placeId: string): Weights | null {
  const total = (s: Weights) => Object.values(s).reduce((a, v) => a + v, 0);
  const candidates = report.invariants.filter((s) => s[placeId] > 0);
  if (!candidates.length) return null;
  return candidates.reduce((best, s) => (total(s) < total(best) ? s : best));
}

export const MAX_BINARY_PLACES = 20;

export type BinarySearch = { status: 'found'; invariant: Weights } | { status: 'none' } | { status: 'unknown' };

/**
 * Gibt es eine Stelleninvariante nur mit Gewichten 0 und 1 (optional mit s(p) = 1)?
 * Bevorzugt eine minimale Stelleninvariante, die schon nur 0/1 enthält; sonst
 * werden alle Teilmengen der Stellen durchsucht (kleinster Träger gewinnt).
 * Bei mehr als MAX_BINARY_PLACES Stellen bleibt die Suche dann „unbekannt“.
 */
export function binaryInvariant(net: PetriNet, report: MinimalInvariants, mustContain?: string): BinarySearch {
  const inc = incidenceMatrix(net);
  const P = inc.placeIds.length;
  const T = inc.transIds.length;
  const fromMinimal = report.invariants.filter((s) => isBinary(net, s) && (!mustContain || s[mustContain] > 0));
  if (fromMinimal.length) return { status: 'found', invariant: fromMinimal[0] };
  if (P === 0) return { status: 'none' };
  if (P > MAX_BINARY_PLACES) return { status: 'unknown' };
  const need = mustContain ? inc.placeIds.indexOf(mustContain) : -1;
  const cols = placeColumns(inc);
  let best = -1;
  let bestSize = Infinity;
  // Gray-Code: je Schritt kommt genau eine Stelle hinzu oder fällt weg
  const sums = new Array<number>(T).fill(0);
  let mask = 0;
  for (let i = 1; i < 1 << P; i++) {
    const bit = 31 - Math.clz32(i & -i);
    const add = !(mask & (1 << bit));
    mask ^= 1 << bit;
    const row = cols[bit];
    for (let t = 0; t < T; t++) sums[t] += add ? row[t] : -row[t];
    if (need >= 0 && !(mask & (1 << need))) continue;
    if (sums.every((v) => v === 0)) {
      let size = 0;
      for (let m = mask; m; m &= m - 1) size++;
      if (size < bestSize) {
        bestSize = size;
        best = mask;
      }
    }
  }
  if (best < 0) return { status: 'none' };
  return { status: 'found', invariant: Object.fromEntries(inc.placeIds.map((id, p) => [id, (best >> p) & 1])) };
}

/**
 * Schranke je Stelle aus einer überdeckenden Stelleninvariante s:
 * m(p) ≤ ⌊Σ s(q)·m₀(q) / s(p)⌋ für jede erreichbare Markierung m.
 */
export function boundsFromInvariant(net: PetriNet, s: Weights, m0: Marking): Record<string, number> {
  const total = weightedSum(net, s, m0);
  return Object.fromEntries(net.places.map((p) => [p.id, Math.floor(total / s[p.id])]));
}
