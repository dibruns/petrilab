import type { PropertyResult } from './analysis';
import { presetMultiset } from './semantics';
import type { PetriNet } from './types';

/**
 * Strukturelle Eigenschaften des (unmarkierten) Petrinetzes (P, T, W),
 * betrachtet als Graph über Stellen und Transitionen (Kante x → y, wenn W(x, y) ≥ 1):
 *
 *  - zusammenhängend:       je zwei Knoten sind verbunden, wenn man die Pfeilrichtung ignoriert
 *  - stark zusammenhängend: je zwei Knoten sind in Pfeilrichtung gegenseitig erreichbar
 *  - free-choice:           Transitionen mit gemeinsamer Eingangsstelle haben denselben Vorbereich
 */

export interface StructureResult {
  connected: PropertyResult;
  stronglyConnected: PropertyResult;
  freeChoice: PropertyResult;
}

function reachable(start: string, edges: [string, string][]): Set<string> {
  const adj = new Map<string, string[]>();
  for (const [a, b] of edges) adj.set(a, [...(adj.get(a) ?? []), b]);
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const v = queue.shift()!;
    for (const w of adj.get(v) ?? []) {
      if (!seen.has(w)) {
        seen.add(w);
        queue.push(w);
      }
    }
  }
  return seen;
}

export function analyzeStructure(net: PetriNet): StructureResult {
  const nodes = [...net.places.map((p) => ({ id: p.id, name: p.name })), ...net.transitions.map((t) => ({ id: t.id, name: t.name }))];
  const name = new Map(nodes.map((n) => [n.id, n.name]));
  const A: [string, string][] = net.arcs.filter((a) => a.weight >= 1).map((a) => [a.source, a.target]);
  const B: [string, string][] = [...A, ...A.map(([a, b]) => [b, a] as [string, string])];

  // Zusammenhang
  let connected: PropertyResult;
  let stronglyConnected: PropertyResult;
  if (nodes.length <= 1) {
    const trivial = nodes.length === 0 ? 'Das Netz hat keine Knoten.' : 'Das Netz hat nur einen Knoten.';
    connected = { status: 'yes', summary: `Trivial erfüllt: ${trivial}` };
    stronglyConnected = { status: 'yes', summary: `Trivial erfüllt: ${trivial}` };
  } else {
    const k0 = nodes[0].id;
    const undirected = reachable(k0, B);
    const missing = nodes.find((n) => !undirected.has(n.id));
    if (missing) {
      // Komponenten zählen
      const seen = new Set<string>();
      let components = 0;
      for (const n of nodes) {
        if (seen.has(n.id)) continue;
        components++;
        reachable(n.id, B).forEach((id) => seen.add(id));
      }
      connected = {
        status: 'no',
        summary: `Nicht zusammenhängend: Das Netz zerfällt in ${components} Teile. Zwischen ${name.get(k0)} und ${missing.name} gibt es keinen Weg, auch nicht entgegen der Kantenrichtung.`,
      };
    } else {
      connected = { status: 'yes', summary: 'Zusammenhängend: Zwischen je zwei Knoten gibt es einen Weg, wenn man die Kantenrichtung ignoriert.' };
    }

    const forward = reachable(k0, A);
    const backward = reachable(
      k0,
      A.map(([a, b]) => [b, a]),
    );
    const noPathTo = nodes.find((n) => !forward.has(n.id));
    const noPathFrom = nodes.find((n) => !backward.has(n.id));
    if (noPathTo) {
      stronglyConnected = { status: 'no', summary: `Nicht stark zusammenhängend: Es gibt keinen gerichteten Weg von ${name.get(k0)} nach ${noPathTo.name}.` };
    } else if (noPathFrom) {
      stronglyConnected = { status: 'no', summary: `Nicht stark zusammenhängend: Es gibt keinen gerichteten Weg von ${noPathFrom.name} nach ${name.get(k0)}.` };
    } else {
      stronglyConnected = { status: 'yes', summary: 'Stark zusammenhängend: Von jedem Knoten führt ein gerichteter Weg zu jedem anderen.' };
    }
  }

  // Free-Choice
  let freeChoice: PropertyResult = {
    status: 'yes',
    summary: 'Free-choice: Transitionen, deren Vorbereiche eine Stelle gemeinsam haben, haben denselben Vorbereich.',
  };
  const ts = net.transitions;
  outer: for (let i = 0; i < ts.length; i++) {
    for (let j = i + 1; j < ts.length; j++) {
      const pre = (tid: string) => new Map(net.arcs.filter((a) => a.target === tid).map((a) => [a.source, a.weight]));
      const a = pre(ts[i].id);
      const b = pre(ts[j].id);
      const shared = [...a.keys()].filter((p) => b.has(p));
      if (!shared.length) continue;
      const equal = a.size === b.size && [...a].every(([p, w]) => b.get(p) === w);
      if (!equal) {
        freeChoice = {
          status: 'no',
          summary: `Nicht free-choice: •${ts[i].name} = ${presetMultiset(net, ts[i].id)} und •${ts[j].name} = ${presetMultiset(net, ts[j].id)} haben ${shared
            .map((p) => name.get(p))
            .join(', ')} gemeinsam, sind aber verschieden.`,
        };
        break outer;
      }
    }
  }

  return { connected, stronglyConnected, freeChoice };
}
