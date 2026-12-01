import { describe, expect, it } from 'vitest';
import { analyze, detectWorkflowNet } from './analysis';
import { EXAMPLES, buildExample, exampleByKey } from './examples';
import { addArc, addPlace, addTransition, applyParsed, createEmptyNet, renameNode } from './netOps';
import { parseNotation } from './parser';
import { enabledTransitions, fire, initialMarking, isEnabled, shortages } from './semantics';
import { serializeNet, toMathItalic } from './serialize';
import { analyzeStructure } from './structure';
import type { PetriNet } from './types';

/** Eigenes Testnetz: E und F bilden einen Kreis, der bei jedem Umlauf eine Marke nach s3 legt. */
const SAMPLE =
  '({𝑠1, 𝑠2, 𝑠3, 𝑠4}, {𝐸, 𝐹, 𝐺, 𝐻}, (𝑠1, 𝐸) + (𝐸, 𝑠2) + (𝐸, 𝑠3) + (𝑠2, 𝐹) +\n(𝐹, 𝑠1) + 2 ⋅ (𝑠3, 𝐺) + (𝐺, 𝑠4) + (𝑠4, 𝐻))';

function netFrom(text: string): PetriNet {
  const r = parseNotation(text);
  if (!r.ok) throw new Error(r.error.message);
  return applyParsed(createEmptyNet(), r.net);
}

const byName = (net: PetriNet, name: string) =>
  [...net.places, ...net.transitions].find((n) => n.name === name)!.id;

describe('Parser', () => {
  it('liest mathematische Unicode-Zeichen, ⋅ und Zeilenumbrüche', () => {
    const r = parseNotation(SAMPLE);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.net.places).toEqual(['s1', 's2', 's3', 's4']);
    expect(r.net.transitions).toEqual(['E', 'F', 'G', 'H']);
    expect(r.net.arcs).toHaveLength(8);
    expect(r.net.arcs.find((a) => a.source === 's3')).toEqual({ source: 's3', target: 'G', weight: 2 });
    expect(r.net.hasMarking).toBe(false);
  });

  it('akzeptiert ASCII, Mengen-Schreibweise für W, Präfix und Vektor-Markierung', () => {
    const r = parseNotation('N = ({p, q}, {t}, {(p, t), 3*(t, q)}, (2, 0))');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.net.arcs[1].weight).toBe(3);
    expect(r.net.marking).toEqual({ p: 2 });
  });

  it('liest m0 als Multimenge und addiert Wiederholungen', () => {
    const r = parseNotation('({p1, p2}, {A}, (p1, A) + (A, p2) + (p1, A), 2·p1 + p2 + p1)');
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.net.marking).toEqual({ p1: 3, p2: 1 });
    expect(r.net.arcs[0].weight).toBe(2);
    expect(r.warnings.length).toBe(1);
  });

  it('akzeptiert leere Mengen und ∅', () => {
    expect(parseNotation('(∅, ∅, ∅)').ok).toBe(true);
    expect(parseNotation('({}, {}, 0, 0)').ok).toBe(true);
    expect(parseNotation('({p}, {}, 0, 2p)').ok).toBe(true);
  });

  it('meldet Kanten zwischen gleichartigen Knoten mit Position', () => {
    const text = '({p1, p2}, {A}, (p1, p2))';
    const r = parseNotation(text);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.message).toMatch(/zwei Stellen/);
    expect(text.slice(r.error.from, r.error.to)).toBe('(p1, p2)');
  });

  it('meldet unbekannte Bezeichner, nicht-disjunkte Mengen und Transitionen in m0', () => {
    expect(parseNotation('({p1}, {A}, (p1, B))')).toMatchObject({ ok: false });
    expect(parseNotation('({p1}, {p1}, 0)')).toMatchObject({ ok: false });
    expect(parseNotation('({p1}, {A}, (p1, A), A)')).toMatchObject({ ok: false });
    expect(parseNotation('({p1}, {A}, (p1, A), (1, 2))')).toMatchObject({ ok: false });
    expect(parseNotation('({p1}, {A}, (p1, A), 0, 0)')).toMatchObject({ ok: false });
    expect(parseNotation('')).toMatchObject({ ok: false });
  });

  it('Round-Trip: serialisieren und wieder einlesen ergibt dieselbe Notation', () => {
    for (const ex of EXAMPLES) {
      const net = buildExample(ex);
      for (const style of ['plain', 'unicode', 'ascii'] as const) {
        const text = serializeNet(net, style);
        const again = netFrom(text);
        expect(serializeNet(again)).toBe(serializeNet(net));
      }
    }
  });

  it('erzeugt mathematisch kursive Bezeichner', () => {
    expect(toMathItalic('p1')).toBe('𝑝1');
    expect(toMathItalic('h')).toBe('ℎ');
    expect(toMathItalic('A')).toBe('𝐴');
  });
});

describe('Netz-Operationen', () => {
  it('erhält IDs und Positionen beim erneuten Einlesen', () => {
    const net = netFrom('({p1}, {A}, (p1, A))');
    const moved = { ...net, places: net.places.map((p) => ({ ...p, x: 123, y: 45 })) };
    const r = parseNotation('({p1, p2}, {A}, (p1, A) + (A, p2), p1)');
    if (!r.ok) throw new Error();
    const next = applyParsed(moved, r.net);
    expect(next.places[0].id).toBe(net.places[0].id);
    expect(next.places[0]).toMatchObject({ x: 123, y: 45, tokens: 1 });
  });

  it('verbietet Kanten zwischen Stellen und erhöht Vielfachheiten', () => {
    let net = createEmptyNet();
    const a = addPlace(net, 0, 0);
    const b = addPlace(a.net, 10, 0);
    const t = addTransition(b.net, 20, 0);
    net = t.net;
    expect(addArc(net, a.id, b.id).ok).toBe(false);
    const r1 = addArc(net, a.id, t.id);
    if (!r1.ok) throw new Error();
    const r2 = addArc(r1.net, a.id, t.id);
    if (!r2.ok) throw new Error();
    expect(r2.net.arcs[0].weight).toBe(2);
  });

  it('prüft Namen beim Umbenennen', () => {
    const net = netFrom('({p1, p2}, {A}, 0)');
    expect(renameNode(net, byName(net, 'p1'), 'p2').ok).toBe(false);
    expect(renameNode(net, byName(net, 'p1'), '1x').ok).toBe(false);
    expect(renameNode(net, byName(net, 'p1'), 'start').ok).toBe(true);
  });
});

describe('Schaltregel', () => {
  it('aktiviert und schaltet gemäß W', () => {
    const net = netFrom('({p1, p2}, {A}, 2·(p1, A) + (A, p2), p1)');
    const m0 = initialMarking(net);
    const A = byName(net, 'A');
    expect(isEnabled(net, m0, A)).toBe(false);
    expect(shortages(net, m0, A)).toEqual([{ placeId: byName(net, 'p1'), has: 1, needs: 2 }]);
    const m = { ...m0, [byName(net, 'p1')]: 2 };
    expect(enabledTransitions(net, m)).toEqual([A]);
    const m1 = fire(net, m, A);
    expect(m1[byName(net, 'p1')]).toBe(0);
    expect(m1[byName(net, 'p2')]).toBe(1);
  });
});

describe('Analyse', () => {
  it('erkennt ein unbeschränktes Netz mit Schleifen-Zeugen', () => {
    const net = netFrom(SAMPLE.replace(/\)$/, ', 𝑠1)'));
    const r = analyze(net);
    expect(r.graphKind).toBe('coverability');
    expect(r.bounded.status).toBe('no');
    expect(r.bounded.placeBounds[byName(net, 's3')]).toBeNull();
    expect(r.bounded.placeBounds[byName(net, 's4')]).toBeNull();
    expect(r.bounded.witness?.loop?.length).toBeGreaterThan(0);
    expect(r.transitions.every((t) => t.level === 'fires')).toBe(true);
  });

  it('Fahrradverleih: Eigenschaften wie in der Beschreibung', () => {
    const net = buildExample(exampleByKey('fahrradverleih'));
    const s = analyzeStructure(net);
    expect(s.stronglyConnected.status).toBe('yes');
    expect(s.freeChoice.status).toBe('yes');
    const r = analyze(net);
    expect(r.graphKind).toBe('reachability');
    expect(r.nodeCount).toBe(6);
    expect(r.bounded).toMatchObject({ status: 'yes', k: 2 });
    expect(r.live.status).toBe('yes');
    expect(r.deadlockFree.status).toBe('yes');
    expect(r.reversible.status).toBe('yes');
    expect(r.terminating.status).toBe('no');
  });

  it('Erzeuger/Verbraucher: beschränkt, lebendig, reversibel, verklemmungsfrei', () => {
    const r = analyze(buildExample(exampleByKey('erzeuger')));
    expect(r.graphKind).toBe('reachability');
    expect(r.bounded).toMatchObject({ status: 'yes', k: 2 });
    expect(r.safe.status).toBe('no');
    expect(r.live.status).toBe('yes');
    expect(r.reversible.status).toBe('yes');
    expect(r.deadlockFree.status).toBe('yes');
  });

  it('Zwei Philosophen: Verklemmung mit Zeugen L1 L2 (in irgendeiner Reihenfolge)', () => {
    const net = netFrom(
      '({g1, g2, d1, l1, e1, d2, l2, e2}, {L1, R1, F1, L2, R2, F2}, (d1, L1) + (g1, L1) + (L1, l1) + (l1, R1) + (g2, R1) + (R1, e1) + (e1, F1) + (F1, d1) + (F1, g1) + (F1, g2) + (d2, L2) + (g2, L2) + (L2, l2) + (l2, R2) + (g1, R2) + (R2, e2) + (e2, F2) + (F2, d2) + (F2, g1) + (F2, g2), g1 + g2 + d1 + d2)',
    );
    const r = analyze(net);
    expect(r.deadlockFree.status).toBe('no');
    const seq = r.deadlockFree.witness!.sequence.map((id) => net.transitions.find((t) => t.id === id)!.name).sort();
    expect(seq).toEqual(['L1', 'L2']);
    expect(r.live.status).toBe('no');
    expect(r.reversible.status).toBe('no');
    expect(r.safe.status).toBe('yes');
  });

  it('Bestellprozess ist ein sound Workflownetz', () => {
    const net = buildExample(exampleByKey('bestellung'));
    expect(detectWorkflowNet(net)).not.toBeNull();
    const r = analyze(net);
    expect(r.workflow?.sound.status).toBe('yes');
    expect(r.workflow?.initialIsSource).toBe(true);
  });

  it('erkennt fehlende ordnungsgemäße Terminierung', () => {
    // AND-Split ohne Join: o wird markiert, während eine Marke in c2 liegt
    const net = netFrom('({i, c1, c2, o}, {a, b, c}, (i, a) + (a, c1) + (a, c2) + (c1, b) + (b, o) + (c2, c) + (c, o), i)');
    const r = analyze(net);
    expect(r.workflow?.properCompletion.status).toBe('no');
    expect(r.workflow?.sound.status).toBe('no');
  });

  it('meldet tote Transitionen', () => {
    const net = netFrom('({p1, p2}, {A, B}, (p1, A) + (A, p2) + (p2, B) + 2·(p2, B), p1)');
    const r = analyze(net);
    expect(r.transitions.find((t) => t.id === byName(net, 'B'))?.level).toBe('dead');
    expect(r.live.status).toBe('no');
  });

  it('bricht bei zu großem Zustandsraum ehrlich ab', () => {
    const net = buildExample(exampleByKey('erzeuger'));
    const r = analyze(net, 3);
    expect(r.limitReached).toBe(true);
    expect(r.bounded.status).toBe('unknown');
  });
});
