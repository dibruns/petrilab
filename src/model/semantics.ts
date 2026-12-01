import type { Marking, PetriNet } from './types';

/**
 * Schaltregel: t ist in m aktiviert ⇔ ∀p ∈ P: m(p) ≥ W(p, t).
 * Schalten: m'(p) = m(p) − W(p, t) + W(t, p).
 */

export function initialMarking(net: PetriNet): Marking {
  const m: Marking = {};
  for (const p of net.places) m[p.id] = p.tokens;
  return m;
}

export function preset(net: PetriNet, nodeId: string) {
  return net.arcs.filter((a) => a.target === nodeId);
}

export function postset(net: PetriNet, nodeId: string) {
  return net.arcs.filter((a) => a.source === nodeId);
}

export function isEnabled(net: PetriNet, m: Marking, transitionId: string): boolean {
  return net.arcs.every((a) => a.target !== transitionId || (m[a.source] ?? 0) >= a.weight);
}

export function enabledTransitions(net: PetriNet, m: Marking): string[] {
  return net.transitions.filter((t) => isEnabled(net, m, t.id)).map((t) => t.id);
}

export interface Shortage {
  placeId: string;
  has: number;
  needs: number;
}

/** Welche Stellen haben zu wenige Marken, damit t schalten kann? */
export function shortages(net: PetriNet, m: Marking, transitionId: string): Shortage[] {
  return net.arcs
    .filter((a) => a.target === transitionId && (m[a.source] ?? 0) < a.weight)
    .map((a) => ({ placeId: a.source, has: m[a.source] ?? 0, needs: a.weight }));
}

export function fire(net: PetriNet, m: Marking, transitionId: string): Marking {
  if (!isEnabled(net, m, transitionId)) throw new Error('Transition ist nicht aktiviert.');
  const next: Marking = { ...m };
  for (const a of net.arcs) {
    if (a.target === transitionId) next[a.source] = (next[a.source] ?? 0) - a.weight;
  }
  for (const a of net.arcs) {
    if (a.source === transitionId) next[a.target] = (next[a.target] ?? 0) + a.weight;
  }
  return next;
}

/** Nur den Vorbereich abziehen (Zwischenzustand für Animationen). */
export function consume(net: PetriNet, m: Marking, transitionId: string): Marking {
  const next: Marking = { ...m };
  for (const a of net.arcs) {
    if (a.target === transitionId) next[a.source] = Math.max(0, (next[a.source] ?? 0) - a.weight);
  }
  return next;
}

/** Schaltet eine Folge von Transitionen; bricht ab, wenn eine nicht aktiviert ist. */
export function fireSequence(
  net: PetriNet,
  m0: Marking,
  sequence: string[],
): { markings: Marking[]; firedCount: number } {
  const markings: Marking[] = [m0];
  let m = m0;
  for (const t of sequence) {
    if (!isEnabled(net, m, t)) break;
    m = fire(net, m, t);
    markings.push(m);
  }
  return { markings, firedCount: markings.length - 1 };
}

/** Schreibt eine Multimenge über Stellen in der üblichen Summenschreibweise: „p1 + 2·p3“, leer als „∅“. */
export function formatMultiset(net: PetriNet, entries: { placeId: string; n: number }[]): string {
  const name = new Map(net.places.map((p) => [p.id, p.name]));
  const parts = net.places
    .map((p) => ({ p, n: entries.filter((e) => e.placeId === p.id).reduce((s, e) => s + e.n, 0) }))
    .filter(({ n }) => n > 0)
    .map(({ p, n }) => (n === 1 ? name.get(p.id)! : `${n}·${name.get(p.id)}`));
  return parts.length ? parts.join(' + ') : '∅';
}

/** •t = Σ W(p, t)·p */
export function presetMultiset(net: PetriNet, transitionId: string): string {
  return formatMultiset(net, preset(net, transitionId).map((a) => ({ placeId: a.source, n: a.weight })));
}

/** t• = Σ W(t, p)·p */
export function postsetMultiset(net: PetriNet, transitionId: string): string {
  return formatMultiset(net, postset(net, transitionId).map((a) => ({ placeId: a.target, n: a.weight })));
}

/** Markierung als Multimenge, z. B. „p2 + p5“ (leer: „∅“). */
export function markingMultiset(net: PetriNet, m: Record<string, number | null>): string {
  return formatMultiset(
    net,
    net.places.map((p) => ({ placeId: p.id, n: m[p.id] ?? 0 })),
  );
}

export function markingVector(net: PetriNet, m: Marking): number[] {
  return net.places.map((p) => m[p.id] ?? 0);
}
