import { describe, expect, it } from 'vitest';
import { stateGraph } from './analysis';
import { buildExample, exampleByKey } from './examples';
import { applyParsed, createEmptyNet } from './netOps';
import { parseNotation } from './parser';

describe('Zustandsgraph zum Zeichnen', () => {
  it('Fahrradverleih: Erreichbarkeitsgraph mit 6 Zuständen und 12 Schaltvorgängen', () => {
    const net = buildExample(exampleByKey('fahrradverleih'));
    const g = stateGraph(net);
    expect(g.kind).toBe('reachability');
    expect(g.nodes).toHaveLength(6);
    expect(g.transitionCount).toBe(12);
    expect(g.nodes[0].depth).toBe(0);
    expect(g.nodes.every((n) => n.path !== null)).toBe(true);
  });

  it('Überdeckungsgraph: Schleifen „X, Y“ werden zu einer Kante zusammengefasst', () => {
    const r = parseNotation('({p, q, r}, {X, Y, Z}, (p, X) + (X, p) + (X, q) + (q, Y) + (Y, r) + (p, Z) + (r, Z), p)');
    if (!r.ok) throw new Error();
    const net = applyParsed(createEmptyNet(), r.net);
    const g = stateGraph(net);
    expect(g.kind).toBe('coverability');
    expect(g.nodes).toHaveLength(4);
    expect(g.transitionCount).toBe(7);
    const names = (ids: string[]) => ids.map((id) => net.transitions.find((t) => t.id === id)!.name).sort().join(',');
    // Zustand (1, ω, ω) hat eine Schleife mit X und Y
    const idx = g.nodes.findIndex((n) => n.marking.join() === [1, null, null].join());
    const loop = g.edges.find((e) => e.from === idx && e.to === idx);
    expect(names(loop!.transitions)).toBe('X,Y');
    // ω-Zustände haben keinen echten Weg
    expect(g.nodes[idx].path).toBeNull();
  });
});

import { gridLayout } from '../canvas/graphLayout';
import { stepPostset, stepPreset } from './calculator';

describe('Raster-Layout', () => {
  const deltasOf = (net: ReturnType<typeof buildExample>) =>
    Object.fromEntries(
      net.transitions.map((t) => {
        const pre = stepPreset(net, [{ tId: t.id, n: 1 }]);
        const post = stepPostset(net, [{ tId: t.id, n: 1 }]);
        return [t.id, net.places.map((p) => post[p.id] - pre[p.id])];
      }),
    );

  it('Fahrradverleih: Dreiecksraster, zurueckgeben entgegen ausleihen, defekt_melden quer dazu', () => {
    const net = buildExample(exampleByKey('fahrradverleih'));
    const g = stateGraph(net);
    const r = gridLayout(g, deltasOf(net), net.transitions.map((t) => t.id))!;
    expect(r).not.toBeNull();
    const id = (n: string) => net.transitions.find((t) => t.name === n)!.id;
    expect(r.dirs[id('zurueckgeben')]).toEqual(r.dirs[id('ausleihen')].map((x) => -x));
    expect(r.dirs[id('defekt_melden')]).not.toEqual(r.dirs[id('ausleihen')]);
    // 6 Zustände auf einem 3 × 3-Raster (Dreieck); reparieren läuft diagonal und hat keine Rasterrichtung
    expect(new Set(r.cells.map((c) => c.join())).size).toBe(6);
    expect(new Set(r.cells.map((c) => c[0])).size).toBe(3);
    expect(new Set(r.cells.map((c) => c[1])).size).toBe(3);
    expect(r.dirs[id('reparieren')]).toBeUndefined();
    expect(r.quality).toBeCloseTo(9 / 12);
  });

  it('zwei unabhängige Transitionen ergeben ein vollständiges Gitter', () => {
    const r0 = parseNotation('({p, q}, {X, Y}, (p, X) + (q, Y), 3·p + 2·q)');
    if (!r0.ok) throw new Error();
    const net = applyParsed(createEmptyNet(), r0.net);
    const g = stateGraph(net);
    expect(g.nodes).toHaveLength(12);
    const r = gridLayout(g, deltasOf(net), net.transitions.map((t) => t.id))!;
    expect(r.quality).toBe(1);
    const cols = new Set(r.cells.map((c) => c[0])).size;
    const rows = new Set(r.cells.map((c) => c[1])).size;
    expect([cols, rows].sort()).toEqual([3, 4]);
  });
});
