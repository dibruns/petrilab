import { describe, expect, it } from 'vitest';
import { analyze, stateGraph } from './analysis';
import { evaluateSteps } from './calculator';
import { EXAMPLES, buildExample } from './examples';
import { enabledAt, fireOmega } from './graphBuilder';
import { applyParsed, createEmptyNet } from './netOps';
import { parseNotation } from './parser';
import { enabledTransitions, fire, initialMarking } from './semantics';
import type { Marking, PetriNet } from './types';

/**
 * Kantengewichte auf Eingangs- UND Ausgangskanten.
 *
 * Die Sollwerte im ersten Block sind unabhängig vom Code hergeleitet (Herleitung unten), nicht aus seiner Ausgabe übernommen.
 * Der zweite Block vergleicht die vier getrennten Umsetzungen der Schaltregel
 * (Simulator, Analyse, Graph-Aufbau, Rechner) miteinander.
 */

function netFrom(text: string): PetriNet {
  const r = parseNotation(text);
  if (!r.ok) throw new Error(r.error.message);
  return applyParsed(createEmptyNet(), r.net);
}
const id = (net: PetriNet, name: string) => [...net.places, ...net.transitions].find((n) => n.name === name)!.id;
const vec = (net: PetriNet, m: Marking) => net.places.map((p) => m[p.id] ?? 0);

/*
 * Herleitung der Sollwerte, Vektoren (p1, p2, p3):
 *   (3,0,0) -a-> (1,1,0)   (3,0,0) -b-> (2,0,1)
 *   (1,1,0) -b-> (0,1,1)   (2,0,1) -a-> (0,1,1)   (2,0,1) -b-> (1,0,2)
 *   (0,1,1) -c-> (2,0,0)   (1,0,2) -b-> (0,0,3)
 *   (2,0,0) -a-> (0,1,0)   (2,0,0) -b-> (1,0,1)   (1,0,1) -b-> (0,0,2)
 * 10 Markierungen, 10 Schaltvorgänge, Verklemmungen (0,0,3), (0,1,0), (0,0,2).
 * Schaltfolgen ab jeder Markierung, rückwärts gezählt (inkl. ε):
 *   Verklemmungen 1; (1,0,1) 2; (2,0,0) 4; (0,1,1) 5; (1,0,2) 2; (1,1,0) 6; (2,0,1) 8; (3,0,0) 1+6+8 = 15.
 */
const WEIGHTED =
  '({p1, p2, p3}, {a, b, c}, 2·(p1, a) + (a, p2) + (p1, b) + (b, p3) + (p2, c) + (p3, c) + 2·(c, p1), 3·p1)';

describe('Kantengewichte: Referenznetz mit hergeleiteten Sollwerten', () => {
  const net = netFrom(WEIGHTED);

  it('Simulator: c legt zwei Marken nach p1', () => {
    const m: Marking = { [id(net, 'p1')]: 0, [id(net, 'p2')]: 1, [id(net, 'p3')]: 1 };
    expect(vec(net, fire(net, m, id(net, 'c')))).toEqual([2, 0, 0]);
  });

  it('Analyse: Markierungen, Schranken, Verklemmungen, Sprache', () => {
    const r = analyze(net);
    expect(r.graphKind).toBe('reachability');
    expect(r.nodeCount).toBe(10);
    expect(r.bounded).toMatchObject({ status: 'yes', k: 3 });
    expect(net.places.map((p) => r.bounded.placeBounds[p.id])).toEqual([3, 1, 3]);
    expect(r.terminating).toMatchObject({ status: 'yes', languageSize: 15 });
    expect(r.deadlockFree.status).toBe('no');
    expect(r.live.status).toBe('no');
    expect(r.reversible.status).toBe('no');
  });

  it('Zustandsgraph: 10 Schaltvorgänge, genau drei Verklemmungen', () => {
    const g = stateGraph(net);
    expect(g.transitionCount).toBe(10);
    expect(g.nodes.filter((n) => n.deadlock).map((n) => n.marking.join(',')).sort()).toEqual(['0,0,2', '0,0,3', '0,1,0']);
  });

  it('Rechner: Schaltfolge a b c erreicht 2·p1', () => {
    const steps = ['a', 'b', 'c'].map((t) => [{ tId: id(net, t), n: 1 }]);
    const ev = evaluateSteps(net, initialMarking(net), steps);
    expect(ev.enabled).toBe(true);
    expect(vec(net, ev.reached!)).toEqual([2, 0, 0]);
  });

  it('Ausgangsgewicht größer als Eingangsgewicht macht das Netz unbeschränkt', () => {
    // A nimmt eine Marke aus p und legt zwei zurück
    const r = analyze(netFrom('({p}, {A}, (p, A) + 2·(A, p), p)'));
    expect(r.bounded.status).toBe('no');
    expect(r.graphKind).toBe('coverability');
  });
});

/** Referenz: Breitensuche nur mit der Schaltregel des Simulators. */
function reachableBySimulator(net: PetriNet, limit = 400) {
  const key = (m: Marking) => vec(net, m).join(',');
  const m0 = initialMarking(net);
  const seen = new Map([[key(m0), m0]]);
  const queue = [m0];
  let edges = 0;
  while (queue.length && seen.size <= limit) {
    const m = queue.shift()!;
    for (const t of enabledTransitions(net, m)) {
      edges++;
      const next = fire(net, m, t);
      if (!seen.has(key(next))) {
        seen.set(key(next), next);
        queue.push(next);
      }
    }
  }
  return { markings: [...seen.keys()].sort(), edges, complete: queue.length === 0 };
}

/** Beschränkte Netze mit Gewichten auf beiden Kantenseiten sowie alle Beispielnetze. */
const CROSS_CHECK_NETS: [string, PetriNet][] = [
  ['Referenznetz', netFrom(WEIGHTED)],
  ['Gewichte 2 und 3 im Kreis', netFrom('({p, q}, {A, B}, 2·(p, A) + 3·(A, q) + 3·(q, B) + 2·(B, p), 4·p)')],
  ['Ausgang schwerer als Eingang, durch Komplementstelle begrenzt', netFrom('({p, frei}, {A, B}, (frei, A) + 2·(A, p) + 2·(p, B) + (B, frei), 3·frei)')],
  ['Schlinge mit Gewicht', netFrom('({p, r, q}, {A}, 2·(p, A) + 2·(A, p) + (r, A) + (A, q), 2·p + 2·r)')],
  ...EXAMPLES.map((e) => [e.name, buildExample(e)] as [string, PetriNet]),
];

describe('Vier Umsetzungen der Schaltregel stimmen überein', () => {
  for (const [name, net] of CROSS_CHECK_NETS) {
    it(name, () => {
      const ref = reachableBySimulator(net);
      expect(ref.complete).toBe(true);

      // Analyse
      const g = stateGraph(net);
      expect(g.kind).toBe('reachability');
      expect(g.nodes.map((n) => n.marking.join(',')).sort()).toEqual(ref.markings);
      expect(g.transitionCount).toBe(ref.edges);

      // Graph-Aufbau und Rechner: jede erreichbare Markierung, jede Transition
      for (const key of ref.markings) {
        const values = key.split(',').map(Number);
        const m: Marking = Object.fromEntries(net.places.map((p, i) => [p.id, values[i]]));
        expect(enabledAt(net, values).sort()).toEqual(enabledTransitions(net, m).sort());
        for (const t of net.transitions) {
          const ev = evaluateSteps(net, m, [[{ tId: t.id, n: 1 }]]);
          expect(ev.enabled).toBe(enabledTransitions(net, m).includes(t.id));
          if (!ev.enabled) continue;
          const expected = vec(net, fire(net, m, t.id));
          expect(fireOmega(net, values, t.id)).toEqual(expected);
          expect(vec(net, ev.reached!)).toEqual(expected);
        }
      }
    });
  }
});
