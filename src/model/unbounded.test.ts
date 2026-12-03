import { describe, expect, it } from 'vitest';
import { analyze } from './analysis';
import { applyParsed, createEmptyNet } from './netOps';
import { parseNotation } from './parser';
import { fireSequence, initialMarking } from './semantics';
import type { PetriNet } from './types';

function netFrom(text: string): PetriNet {
  const r = parseNotation(text);
  if (!r.ok) throw new Error(r.error.message);
  return applyParsed(createEmptyNet(), r.net);
}
const names = (net: PetriNet, ids: string[] = []) => ids.map((id) => net.transitions.find((t) => t.id === id)!.name);

/** Spielt die Schaltfolge eines Belegs ab und liefert die erreichte Markierung (Belege sind echte Schaltfolgen). */
function reached(net: PetriNet, seq: string[]) {
  const r = fireSequence(net, initialMarking(net), seq);
  expect(r.firedCount).toBe(seq.length);
  return r.markings[r.markings.length - 1];
}

describe('Unbeschränkte Netze: Gegenbelege für Lebendigkeit und Reversibilität', () => {
  it('Transition wird nach einer Weiche dauerhaft tot – nicht lebendig, mit Beleg', () => {
    // A erzeugt Marken in q, B legt um nach r, danach kann A nie wieder schalten; C hält das Netz am Laufen (keine Verklemmung)
    const net = netFrom('({p, q, r}, {A, B, C}, (p, A) + (A, p) + (A, q) + (p, B) + (B, r) + (r, C) + (C, r), p)');
    const r = analyze(net);
    expect(r.graphKind).toBe('coverability');
    expect(r.deadlockFree.status).toBe('unknown');
    expect(r.live.status).toBe('no');
    expect(names(net, r.live.witness?.missing)).toContain('A');
    const m = reached(net, r.live.witness!.sequence);
    expect(m[net.places[0].id]).toBe(0); // p leer: A ist tot
    const a = r.transitions.find((t) => names(net, [t.id])[0] === 'A')!;
    expect(a.level).toBe('quasi');
    expect(r.transitions.find((t) => names(net, [t.id])[0] === 'C')!.level).toBe('fires');
  });

  it('Stelle, von der nie Marken weggenommen werden, wächst – nicht reversibel', () => {
    const net = netFrom('({p, q, r}, {A, B, C}, (p, A) + (A, p) + (A, q) + (p, B) + (B, r) + (r, C) + (C, r), p)');
    const r = analyze(net);
    expect(r.reversible.status).toBe('no');
    expect(r.reversible.summary).toMatch(/Keine Transition nimmt Marken von/);
    expect(r.reversible.witness?.sequence.length).toBeGreaterThan(0);
  });

  it('m₀ lässt sich nicht einmal überdecken – nicht reversibel', () => {
    // p wird verbraucht und nie wieder erzeugt. Jede Stelle kann auch abgebaut werden (keine Stelle wächst nur),
    // und die Marke im Kreis q → D → s → E → q verhindert eine Verklemmung. B erzeugt beliebig viele Marken in r.
    const net = netFrom('({p, q, r, s}, {A, B, C, D, E}, (p, A) + (A, q) + (q, B) + (B, q) + (B, r) + (r, C) + (q, D) + (D, s) + (s, E) + (E, q), p)');
    const r = analyze(net);
    expect(r.graphKind).toBe('coverability');
    expect(r.deadlockFree.status).toBe('unknown');
    expect(r.reversible.status).toBe('no');
    expect(r.reversible.summary).toMatch(/nicht einmal überdecken/);
    expect(names(net, r.reversible.witness?.sequence)).toEqual(['A']);
    expect(r.live.status).toBe('no'); // A ist nach dem ersten Schalten tot
  });

  it('bleibt schnell genug für die Analyse bei jeder Änderung', () => {
    const net = netFrom('({p, q}, {X, Y}, (p, X) + (X, p) + (X, q) + (q, Y), p)');
    const t0 = performance.now();
    analyze(net);
    expect(performance.now() - t0).toBeLessThan(400);
  });

  it('kein falsches „nein“: free-choice-Netz ist lebendig (Commoner), Reversibilität bleibt offen', () => {
    // X erzeugt beliebig viele Marken in q, Y baut sie wieder ab – m₀ bleibt immer erreichbar, beide bleiben schaltbar
    const net = netFrom('({p, q}, {X, Y}, (p, X) + (X, p) + (X, q) + (q, Y), p)');
    const r = analyze(net);
    expect(r.graphKind).toBe('coverability');
    expect(r.live.status).toBe('yes');
    expect(r.live.summary).toMatch(/Commoner/);
    expect(r.deadlockFree.status).toBe('yes');
    expect(r.reversible.status).toBe('unknown');
    expect(r.transitions.every((t) => t.level === 'live')).toBe(true);
  });

  it('Parkplatz: verklemmungsfrei über Siphons und Traps (Commoner nicht anwendbar wegen Quelle)', () => {
    const net = netFrom(
      '({frei, belegt, warteschlange}, {ankommen, einparken, ausparken}, (ankommen, warteschlange) + (warteschlange, einparken) + (frei, einparken) + (einparken, belegt) + (belegt, ausparken) + (ausparken, frei), frei)',
    );
    const r = analyze(net);
    expect(r.deadlockFree.status).toBe('yes');
    expect(r.live.status).toBe('unknown');
  });

  it('nicht free-choice: Lebendigkeit bleibt offen, Siphon-Trap-Beleg für Verklemmungsfreiheit trotzdem', () => {
    // p und q teilen sich A, aber B nimmt nur aus q: nicht free-choice
    const net = netFrom('({p, q, r}, {A, B, C}, (p, A) + (q, A) + (A, p) + (A, q) + (A, r) + (q, B) + (B, q) + (r, C), p + q)');
    const r = analyze(net);
    expect(r.graphKind).toBe('coverability');
    expect(r.live.summary).not.toMatch(/Commoner/);
    expect(r.deadlockFree.status).toBe('yes');
  });
});
