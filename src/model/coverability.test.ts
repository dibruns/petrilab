import { describe, expect, it } from 'vitest';
import { analyze } from './analysis';
import { applyParsed, createEmptyNet } from './netOps';
import { parseNotation } from './parser';

/**
 * Kleines unbeschränktes Netz, dessen Überdeckungsgraph sich von Hand nachrechnen lässt
 * (Stellenreihenfolge p, q, r; Transitionen in der Reihenfolge X, Y, Z):
 *
 *   (1,0,0) –X→ (1,ω,0)          X erzeugt Marken in q, q wächst → ω
 *   (1,ω,0) –X→ (1,ω,0)          Schleife
 *   (1,ω,0) –Y→ (1,ω,ω)          Y schiebt nach r, r wächst → ω
 *   (1,ω,ω) –X, Y→ (1,ω,ω)       zwei Schleifen
 *   (1,ω,ω) –Z→ (0,ω,ω)
 *   (0,ω,ω) –Y→ (0,ω,ω)          Schleife
 *
 * Also 4 Knoten und 7 Schaltvorgänge (Schleifen mitgezählt).
 */
const OMEGA_NET = '({p, q, r}, {X, Y, Z}, (p, X) + (X, p) + (X, q) + (q, Y) + (Y, r) + (p, Z) + (r, Z), p)';

describe('Überdeckungsgraph', () => {
  it('erzeugt 4 Knoten und 7 Kanten (von Hand nachgerechnet)', () => {
    const r = parseNotation(OMEGA_NET);
    if (!r.ok) throw new Error(r.error.message);
    const a = analyze(applyParsed(createEmptyNet(), r.net));
    expect(a.graphKind).toBe('coverability');
    expect(a.nodeCount).toBe(4);
    expect(a.edgeCount).toBe(7);
  });
});
