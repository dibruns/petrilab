import { describe, expect, it } from 'vitest';
import { analyze } from './analysis';
import { buildExample, exampleByKey } from './examples';
import { applyParsed, createEmptyNet } from './netOps';
import { parseNotation } from './parser';
import { postsetMultiset, presetMultiset } from './semantics';
import { analyzeStructure } from './structure';
import type { PetriNet } from './types';

/** Fachbegriffe: Vor-/Nachbereich, Struktur- und Verhaltenseigenschaften, Workflownetze. */

function netFrom(text: string): PetriNet {
  const r = parseNotation(text);
  if (!r.ok) throw new Error(r.error.message);
  return applyParsed(createEmptyNet(), r.net);
}
const id = (net: PetriNet, name: string) => [...net.places, ...net.transitions].find((n) => n.name === name)!.id;

/** Eigenes Testnetz: Kreis E/F erzeugt Marken in s3, G braucht zwei davon und legt eine Marke nach s4. */
const SAMPLE =
  '({s1, s2, s3, s4}, {E, F, G, H}, (s1, E) + (E, s2) + (E, s3) + (s2, F) + (F, s1) + 2·(s3, G) + (s4, G) + (G, s4) + (s4, H), s1 + s4)';

describe('Vor- und Nachbereich als Multimenge', () => {
  it('schreibt •t = Σ W(p, t)·p', () => {
    const net = netFrom(SAMPLE);
    expect(presetMultiset(net, id(net, 'G'))).toBe('2·s3 + s4');
    expect(postsetMultiset(net, id(net, 'E'))).toBe('s2 + s3');
    expect(presetMultiset(netFrom('({p}, {A}, 0)'), id(netFrom('({p}, {A}, 0)'), 'A'))).toBe('∅');
  });
});

describe('Struktur', () => {
  it('Testnetz: zusammenhängend, nicht stark zusammenhängend, nicht free-choice', () => {
    const s = analyzeStructure(netFrom(SAMPLE));
    expect(s.connected.status).toBe('yes');
    expect(s.stronglyConnected.status).toBe('no');
    // s4 ist Eingangsstelle von G und H, aber •G = 2·s3 + s4 ≠ s4 = •H
    expect(s.freeChoice.status).toBe('no');
  });

  it('erkennt fehlenden Zusammenhang', () => {
    expect(analyzeStructure(netFrom('({p1, p2}, {A}, (p1, A))')).connected.status).toBe('no');
  });

  it('erkennt starken Zusammenhang', () => {
    expect(analyzeStructure(netFrom('({p, q}, {A, B}, (p, A) + (A, q) + (q, B) + (B, p))')).stronglyConnected.status).toBe('yes');
  });

  it('free-choice vergleicht Vorbereiche als Multimengen', () => {
    expect(analyzeStructure(netFrom('({p1, p2}, {A, B}, (p1, A) + (p2, A) + (p2, B))')).freeChoice.status).toBe('no');
    expect(analyzeStructure(netFrom('({p}, {A, B}, (p, A) + 2·(p, B))')).freeChoice.status).toBe('no');
    expect(analyzeStructure(netFrom('({p}, {A, B}, (p, A) + (p, B))')).freeChoice.status).toBe('yes');
  });
});

describe('Verhalten', () => {
  it('beschränkt = endlich viele erreichbare Markierungen; Beleg mit m < m′', () => {
    const net = netFrom(SAMPLE);
    const r = analyze(net);
    expect(r.bounded.status).toBe('no');
    const th = r.bounded.witness!.pair!;
    const ps = net.places.map((p) => p.id);
    // m < m′: überall ≤ und mindestens einmal <
    expect(ps.every((p) => th.m[p] <= th.mPrime[p])).toBe(true);
    expect(ps.some((p) => th.m[p] < th.mPrime[p])).toBe(true);
    expect(r.terminating.status).toBe('no');
  });

  it('terminiert: zählt die Sprache inklusive ε', () => {
    expect(analyze(netFrom('({p1, p2}, {A, B}, (p1, A) + (A, p2) + (p1, B), p1)')).terminating).toMatchObject({ status: 'yes', languageSize: 3 });
    expect(analyze(netFrom('({p}, {A}, (p, A), 2·p)')).terminating.languageSize).toBe(3); // ε, A, AA
    expect(analyze(netFrom('({p, q}, {A, B}, (p, A) + (q, B), p + q)')).terminating.languageSize).toBe(5); // ε, A, B, AB, BA
  });

  it('nicht terminiert bei Kreis im Erreichbarkeitsgraphen – mit wiederholbarer Schleife', () => {
    const r = analyze(buildExample(exampleByKey('erzeuger')));
    expect(r.terminating.status).toBe('no');
    expect(r.terminating.witness?.loop?.length).toBeGreaterThan(0);
  });

  it('lebendig: von jeder erreichbaren Markierung eine Folge mit allen Transitionen', () => {
    expect(analyze(buildExample(exampleByKey('mutex'))).live.status).toBe('yes');
    const net = netFrom('({p1, p2}, {A, B}, (p1, A) + (A, p2) + (p1, B), p1)');
    const r = analyze(net);
    expect(r.live.status).toBe('no');
    expect(r.live.witness?.missing?.length).toBeGreaterThan(0);
  });

  it('verklemmungsfrei: jede erreichbare Markierung aktiviert eine Transition', () => {
    expect(analyze(buildExample(exampleByKey('mutex'))).deadlockFree.status).toBe('yes');
    expect(analyze(netFrom('({p}, {A}, (p, A), p)')).deadlockFree.status).toBe('no');
  });
});

describe('Workflownetze und Soundness', () => {
  it('Bestellprozess: sound auf beiden Wegen (drei Eigenschaften und Rückkopplung)', () => {
    const r = analyze(buildExample(exampleByKey('bestellung')));
    expect(r.workflow?.sound.status).toBe('yes');
    expect(r.workflow?.feedback?.sound).toBe('yes');
    expect(r.workflow?.feedback?.live.status).toBe('yes');
    expect(r.workflow?.feedback?.bounded.status).toBe('yes');
  });

  it('AND-Split ohne Join: nicht richtig terminierend, und die Rückkopplung stimmt überein', () => {
    const r = analyze(netFrom('({i, c1, c2, o}, {a, b, c}, (i, a) + (a, c1) + (a, c2) + (c1, b) + (b, o) + (c2, c) + (c, o), i)'));
    expect(r.workflow?.sound.status).toBe('no');
    expect(r.workflow?.feedback?.sound).toBe('no');
  });

  it('Verklemmung vor o: keine Option zu terminieren; die Rückkopplung liefert ebenfalls „nicht sound“', () => {
    // XOR-Split, aber der Join erwartet beide Zweige
    const r = analyze(netFrom('({i, c1, c2, o}, {a, b, j}, (i, a) + (a, c1) + (i, b) + (b, c2) + (c1, j) + (c2, j) + (j, o), i)'));
    expect(r.workflow?.optionToComplete.status).toBe('no');
    expect(r.workflow?.noDeadTransitions.status).toBe('no');
    expect(r.workflow?.feedback?.sound).toBe('no');
  });

  it('erklärt, warum ein Netz kein Workflownetz ist', () => {
    expect(analyze(netFrom('({i, i2, o}, {a}, (i, a) + (i2, a) + (a, o), i)')).workflowReason).toMatch(/Mehrere Stellen ohne eingehende Kante/);
    expect(analyze(netFrom('({p, q}, {A}, (p, A) + (A, q) + (q, A), p)')).workflowReason).toMatch(/Keine Stelle kommt als o infrage|kein Weg|Mehrere/);
    expect(analyze(buildExample(exampleByKey('mutex'))).workflowReason).not.toBeNull();
  });
});
