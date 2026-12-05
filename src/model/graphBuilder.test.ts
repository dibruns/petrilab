import { describe, expect, it } from 'vitest';
import { stateGraph } from './analysis';
import { buildExample, exampleByKey } from './examples';
import {
  applyStep,
  checkStep,
  enabledAt,
  expectedSuccessor,
  formatOmega,
  isComplete,
  openNodes,
  parseOmegaMarking,
  startBuild,
  toStateGraph,
  type BuildKind,
  type BuildState,
  type StepAnswer,
} from './graphBuilder';
import { applyParsed, createEmptyNet } from './netOps';
import { parseNotation } from './parser';
import type { PetriNet } from './types';

function netFrom(text: string): PetriNet {
  const r = parseNotation(text);
  if (!r.ok) throw new Error(r.error.message);
  return applyParsed(createEmptyNet(), r.net);
}
const tid = (net: PetriNet, name: string) => net.transitions.find((t) => t.name === name)!.id;

/** Richtige Antwort für einen Knoten, so wie eine Lernende sie eingeben würde. */
function correctAnswer(net: PetriNet, s: BuildState, node: number): StepAnswer {
  const enabled = enabledAt(net, s.nodes[node].marking);
  return { enabled, targets: Object.fromEntries(enabled.map((t) => [t, formatOmega(expectedSuccessor(net, s, node, t))])) };
}

/** Baut den ganzen Graphen; `pick` wählt die nächste offene Markierung. */
function buildAll(net: PetriNet, kind: BuildKind, pick: (open: number[]) => number = (o) => o[0]): BuildState {
  let s = startBuild(net, kind);
  for (let guard = 0; !isComplete(s); guard++) {
    if (guard > 500) throw new Error('Aufbau endet nicht');
    const node = pick(openNodes(s));
    const a = correctAnswer(net, s, node);
    const r = checkStep(net, s, node, a);
    expect(r.issues).toEqual([]);
    s = applyStep(net, s, node, a);
  }
  return s;
}

const OMEGA_NET = '({p, q, r}, {X, Y, Z}, (p, X) + (X, p) + (X, q) + (q, Y) + (Y, r) + (p, Z) + (r, Z), p)';

describe('Erreichbarkeitsgraph selbst aufbauen', () => {
  const net = buildExample(exampleByKey('fahrradverleih'));

  it('vollständiger Aufbau ergibt denselben Graphen wie die Lösung', () => {
    const s = buildAll(net, 'reachability');
    const g = toStateGraph(net, s);
    const solution = stateGraph(net);
    expect(g.nodes.length).toBe(solution.nodes.length);
    expect(g.transitionCount).toBe(solution.transitionCount);
    expect(new Set(g.nodes.map((n) => n.marking.join()))).toEqual(new Set(solution.nodes.map((n) => n.marking.join())));
  });

  it('auch in anderer Reihenfolge (immer die zuletzt gefundene Markierung zuerst)', () => {
    const s = buildAll(net, 'reachability', (o) => o[o.length - 1]);
    expect(s.nodes).toHaveLength(6);
    expect(s.edges).toHaveLength(12);
  });

  it('meldet fehlende aktivierte Transitionen, ohne sie zu nennen', () => {
    const s = startBuild(net, 'reachability');
    const r = checkStep(net, s, 0, { enabled: [], targets: {} });
    expect(r.ok).toBe(false);
    expect(r.issues).toEqual([{ kind: 'missing-enabled', count: 1 }]);
  });

  it('nennt angekreuzte, aber nicht aktivierte Transitionen', () => {
    const s = startBuild(net, 'reachability');
    const a = tid(net, 'ausleihen');
    const r = checkStep(net, s, 0, { enabled: [a, tid(net, 'reparieren')], targets: { [a]: '(1, 1, 0)' } });
    // reparieren braucht eine Marke in werkstatt (dritte Stelle), dort liegt keine
    expect(r.issues).toEqual([{ kind: 'not-enabled', tId: tid(net, 'reparieren'), shortage: [{ place: 2, has: 0, needs: 1 }] }]);
  });

  it('nennt die Stellen, an denen die Folgemarkierung nicht stimmt', () => {
    const s = startBuild(net, 'reachability');
    const a = tid(net, 'ausleihen');
    expect(checkStep(net, s, 0, { enabled: [a], targets: { [a]: '(1, 0, 1)' } }).issues).toEqual([{ kind: 'wrong-target', tId: a, places: [1, 2] }]);
    expect(checkStep(net, s, 0, { enabled: [a], targets: { [a]: '' } }).issues).toEqual([{ kind: 'empty', tId: a }]);
    expect(checkStep(net, s, 0, { enabled: [a], targets: { [a]: '(1, 1)' } }).issues[0].kind).toBe('parse');
    // Multimenge geht auch
    expect(checkStep(net, s, 0, { enabled: [a], targets: { [a]: 'station + unterwegs' } }).ok).toBe(true);
  });

  it('eine schon vorhandene Markierung wird zur Kante, nicht zu einem neuen Knoten', () => {
    let s = startBuild(net, 'reachability');
    s = applyStep(net, s, 0, correctAnswer(net, s, 0)); // (2,0,0) → (1,1,0)
    expect(s.current).toBe(1);
    s = applyStep(net, s, 1, correctAnswer(net, s, 1)); // zurueckgeben führt zurück zu (2,0,0)
    expect(s.nodes).toHaveLength(4);
    expect(s.edges.find((e) => e.from === 1 && e.tId === tid(net, 'zurueckgeben'))?.to).toBe(0);
  });

  it('erkennt beim Erreichbarkeitsgraphen ein unbeschränktes Netz', () => {
    const n = netFrom(OMEGA_NET);
    const s = startBuild(n, 'reachability');
    const x = tid(n, 'X');
    const r = checkStep(n, s, 0, { enabled: [x], targets: { [x]: '(1, 1, 0)' } });
    expect(r.ok).toBe(true);
    expect(r.unbounded).toEqual({ tId: x, ancestor: 0 });
  });
});

describe('Überdeckungsgraph selbst aufbauen', () => {
  const net = netFrom(OMEGA_NET);
  const x = tid(net, 'X');

  it('ω fehlt bzw. steht an der falschen Stelle', () => {
    const s = startBuild(net, 'coverability');
    expect(checkStep(net, s, 0, { enabled: [x], targets: { [x]: '(1, 1, 0)' } }).issues).toEqual([{ kind: 'omega-missing', tId: x, places: [1] }]);
    expect(checkStep(net, s, 0, { enabled: [x], targets: { [x]: '(1, ω, ω)' } }).issues).toEqual([{ kind: 'omega-wrong', tId: x, places: [2] }]);
    expect(checkStep(net, s, 0, { enabled: [x], targets: { [x]: '(1, w, 0)' } }).ok).toBe(true);
    expect(checkStep(net, s, 0, { enabled: [x], targets: { [x]: 'p + ω·q' } }).ok).toBe(true);
  });

  it('in Breitensuche-Reihenfolge wie die Lösung: 4 Knoten, 7 Kanten', () => {
    const s = buildAll(net, 'coverability');
    const g = toStateGraph(net, s);
    expect(g.kind).toBe('coverability');
    expect(g.nodes).toHaveLength(4);
    expect(g.transitionCount).toBe(7);
  });

  it('jede Reihenfolge führt zu einem vollständigen Graphen', () => {
    const sample = netFrom('({s1, s2, s3, s4}, {E, F, G, H}, (s1, E) + (E, s2) + (E, s3) + (s2, F) + (F, s1) + 2·(s3, G) + (G, s4) + (s4, H), s1)');
    for (const pick of [(o: number[]) => o[0], (o: number[]) => o[o.length - 1]]) {
      const s = buildAll(sample, 'coverability', pick);
      expect(isComplete(s)).toBe(true);
      expect(s.nodes.some((n) => n.marking.includes(null))).toBe(true);
    }
  });
});

describe('Eingabe von Markierungen mit ω', () => {
  const net = netFrom(OMEGA_NET);
  it('Vektor und Multimenge', () => {
    expect(parseOmegaMarking(net, '(1, ω, 0)')).toEqual({ ok: true, marking: [1, null, 0] });
    expect(parseOmegaMarking(net, '(1,w,0)')).toEqual({ ok: true, marking: [1, null, 0] });
    expect(parseOmegaMarking(net, '2·p + ω·r')).toEqual({ ok: true, marking: [2, 0, null] });
    expect(parseOmegaMarking(net, 'p + p')).toEqual({ ok: true, marking: [2, 0, 0] });
    expect(parseOmegaMarking(net, '∅')).toEqual({ ok: true, marking: [0, 0, 0] });
  });
  it('verständliche Fehler', () => {
    expect(parseOmegaMarking(net, '(1, 2)').ok).toBe(false);
    expect(parseOmegaMarking(net, '(1, x, 0)').ok).toBe(false);
    expect(parseOmegaMarking(net, 'p + s')).toMatchObject({ ok: false });
  });
});
