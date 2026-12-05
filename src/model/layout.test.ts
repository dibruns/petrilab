import { describe, expect, it } from 'vitest';
import { applyParsed, createEmptyNet, LAYER_DX, layeredPositions } from './netOps';
import { parseNotation } from './parser';
import type { PetriNet } from './types';

function netFrom(text: string): PetriNet {
  const r = parseNotation(text);
  if (!r.ok) throw new Error(r.error.message);
  return applyParsed(createEmptyNet(), r.net);
}
const node = (net: PetriNet, name: string) => [...net.places, ...net.transitions].find((n) => n.name === name)!;

describe('Schicht-Anordnung neuer Netze', () => {
  it('Kette läuft von der markierten Stelle aus nach rechts', () => {
    const net = netFrom('({p1, p2, p3}, {a, b}, (p1, a) + (a, p2) + (p2, b) + (b, p3), p1)');
    const xs = ['p1', 'a', 'p2', 'b', 'p3'].map((n) => node(net, n).x);
    expect(xs).toEqual([...xs].sort((u, v) => u - v));
    expect(xs[1] - xs[0]).toBe(LAYER_DX);
  });

  it('Rückkante im Kreis zwingt keinen Knoten zurück nach links', () => {
    const net = netFrom('({p, q}, {A, B}, (p, A) + (A, q) + (q, B) + (B, p), p)');
    expect(node(net, 'p').x).toBeLessThan(node(net, 'A').x);
    expect(node(net, 'A').x).toBeLessThan(node(net, 'q').x);
    expect(node(net, 'q').x).toBeLessThan(node(net, 'B').x);
  });

  it('Workflownetz beginnt bei i, auch ohne Marke', () => {
    const net = netFrom('({i, c, o}, {a, b}, (i, a) + (a, c) + (c, b) + (b, o), i, o)');
    expect(node(net, 'i').x).toBeLessThan(node(net, 'o').x);
  });

  it('Knoten derselben Schicht liegen untereinander, ohne sich zu überlagern', () => {
    const pos = layeredPositions(
      [{ id: 's', start: true }, { id: 'x', start: false }, { id: 'y', start: false }, { id: 'z', start: false }],
      [{ source: 's', target: 'x' }, { source: 's', target: 'y' }, { source: 's', target: 'z' }],
    );
    const ys = ['x', 'y', 'z'].map((id) => pos.get(id)!.y);
    expect(new Set(ys).size).toBe(3);
    expect(new Set(['x', 'y', 'z'].map((id) => pos.get(id)!.x)).size).toBe(1);
  });

  it('nicht erreichbare Teile bekommen trotzdem eine Position', () => {
    const net = netFrom('({p, q}, {A, B}, (p, A) + (q, B) + (B, q), p)');
    for (const n of [...net.places, ...net.transitions]) {
      expect(Number.isFinite(n.x)).toBe(true);
      expect(Number.isFinite(n.y)).toBe(true);
    }
  });
});
