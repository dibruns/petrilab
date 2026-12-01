import { describe, expect, it } from 'vitest';
import {
  checkMarkingAnswer,
  evaluateSteps,
  formatSteps,
  minimalForTransitions,
  minimalMarking,
  parseMarkingInput,
  parseStepInput,
  sequentialOrdering,
  stepPostset,
  stepPreset,
} from './calculator';
import { applyParsed, createEmptyNet } from './netOps';
import { parseNotation } from './parser';
import { initialMarking, markingMultiset } from './semantics';
import type { PetriNet } from './types';

/**
 * Eigenes Testnetz: E und F bilden einen Kreis über s1/s2, E legt dabei je eine
 * Marke nach s3; G braucht zwei davon, H verbraucht das Ergebnis.
 */
const SAMPLE =
  '({s1, s2, s3, s4}, {E, F, G, H}, (s1, E) + (E, s2) + (E, s3) + (s2, F) + (F, s1) + 2·(s3, G) + (G, s4) + (s4, H), s1)';

function netFrom(text: string): PetriNet {
  const r = parseNotation(text);
  if (!r.ok) throw new Error(r.error.message);
  return applyParsed(createEmptyNet(), r.net);
}
const net = netFrom(SAMPLE);
const steps = (text: string) => {
  const r = parseStepInput(net, text);
  if (!r.ok) throw new Error(r.error);
  return r;
};
const tId = (name: string) => net.transitions.find((t) => t.name === name)!.id;

describe('Eingabe von Schaltfolgen, Schritten und Schrittfolgen', () => {
  it('erkennt die drei Formen', () => {
    expect(steps('E F E F G H').kind).toBe('sequence');
    expect(steps('E, F').kind).toBe('sequence');
    expect(steps('3·E + F').kind).toBe('step');
    expect(steps('3*E+F').steps[0]).toHaveLength(2);
    expect(steps('(E+F)(E+F)').kind).toBe('steps');
    expect(steps('(𝐸 + 𝐹) (𝐸 + 𝐹)').steps).toHaveLength(2);
  });

  it('formatiert wie eingegeben', () => {
    const r = steps('(E+F)(2*E)');
    expect(formatSteps(net, r.kind, r.steps)).toBe('(E + F)(2·E)');
  });

  it('meldet verständliche Fehler', () => {
    expect(parseStepInput(net, 'EF')).toMatchObject({ ok: false });
    const r = parseStepInput(net, 'EF');
    if (!r.ok) expect(r.error).toMatch(/Leerzeichen/);
    const s = parseStepInput(net, 's1');
    if (!s.ok) expect(s.error).toMatch(/Stelle/);
    expect(parseStepInput(net, '')).toMatchObject({ ok: false });
  });

  it('liest Markierungen als Multimenge oder Vektor', () => {
    const a = parseMarkingInput(net, 's1 + 2·s3');
    const b = parseMarkingInput(net, '(1, 0, 2, 0)');
    expect(a.ok && b.ok && markingMultiset(net, a.marking) === markingMultiset(net, b.marking)).toBe(true);
    expect(parseMarkingInput(net, '(1, 2)').ok).toBe(false);
  });
});

describe('Rechnen', () => {
  it('Schritt 3·E + F: •S und S•', () => {
    const s = steps('3·E + F').steps[0];
    expect(markingMultiset(net, stepPreset(net, s))).toBe('3·s1 + s2');
    expect(markingMultiset(net, stepPostset(net, s))).toBe('s1 + 3·s2 + 3·s3');
  });

  it('kleinste Anfangsmarkierung für E F E F G H ist s1', () => {
    const { minimal, rows } = minimalMarking(net, steps('E F E F G H').steps);
    expect(markingMultiset(net, minimal)).toBe('s1');
    expect(rows).toHaveLength(6);
    // Gegenprobe: in der kleinsten Markierung ist die Folge aktiviert
    expect(evaluateSteps(net, minimal, steps('E F E F G H').steps).enabled).toBe(true);
  });

  it('kleinste Anfangsmarkierung für G H E ist s1 + 2·s3', () => {
    const { minimal } = minimalMarking(net, steps('G H E').steps);
    expect(markingMultiset(net, minimal)).toBe('s1 + 2·s3');
  });

  it('protokolliert Zwischenmarkierungen und bricht am ersten nicht aktivierten Schritt ab', () => {
    const ev = evaluateSteps(net, initialMarking(net), steps('E F G').steps);
    expect(ev.enabled).toBe(false);
    expect(ev.failedAt).toBe(2); // G braucht 2·s3, es liegt erst eine Marke dort
    expect(ev.rows[2].shortage[0]).toMatchObject({ has: 1, needs: 2 });
    const ok = evaluateSteps(net, initialMarking(net), steps('E F').steps);
    expect(markingMultiset(net, ok.reached!)).toBe('s1 + s3');
  });

  it('Schrittfolge (E+F)(E+F): kleinste Markierung ist größer als für die Schaltfolge', () => {
    const asSteps = minimalMarking(net, steps('(E+F)(E+F)').steps).minimal;
    const asSequence = minimalMarking(net, steps('E F E F').steps).minimal;
    expect(markingMultiset(net, asSteps)).toBe('s1 + s2');
    expect(markingMultiset(net, asSequence)).toBe('s1');
  });

  it('„E und G aktiviert“ bzw. „F zweimal aktiviert“ in beiden Lesarten', () => {
    const r = minimalForTransitions(net, [tId('E'), tId('G')]);
    expect(markingMultiset(net, r.individually)).toBe('s1 + 2·s3');
    expect(markingMultiset(net, r.together)).toBe('s1 + 2·s3');
    const s = minimalForTransitions(net, [tId('F'), tId('F')]);
    expect(markingMultiset(net, s.individually)).toBe('s2');
    expect(markingMultiset(net, s.together)).toBe('2·s2');
  });

  it('prüft eine eingegebene Antwort, ohne die Lösung zu verraten', () => {
    const expected = minimalMarking(net, steps('G H E').steps).minimal;
    expect(checkMarkingAnswer(net, '2·s3 + s1', expected).status).toBe('correct');
    expect(checkMarkingAnswer(net, '(1, 0, 2, 0)', expected).status).toBe('correct');
    expect(checkMarkingAnswer(net, 's1', expected)).toEqual({ status: 'wrong', places: ['s3'] });
    expect(checkMarkingAnswer(net, 'x', expected).status).toBe('invalid');
  });
});

describe('Schritt vs. Schaltfolge', () => {
  // X gibt die Marke aus r sofort zurück – nacheinander beliebig oft schaltbar, gleichzeitig nur einmal
  const loop = netFrom('({r, s, u}, {X, Y}, (r, X) + (X, r) + 2·(X, s) + 2·(u, Y) + (Y, r), r + 4·u)');
  const parse = (t: string) => {
    const r = parseStepInput(loop, t);
    if (!r.ok) throw new Error(r.error);
    return r.steps;
  };

  it('Schritt 2·X + Y ist nicht aktiviert (m ≥ •S verletzt), die Schaltfolge X X Y schon', () => {
    const m = initialMarking(loop);
    expect(evaluateSteps(loop, m, parse('2·X + Y')).enabled).toBe(false);
    expect(evaluateSteps(loop, m, parse('X X Y')).enabled).toBe(true);
    const order = sequentialOrdering(loop, m, parse('2·X + Y')[0]);
    expect(order?.map((id) => loop.transitions.find((t) => t.id === id)!.name).sort()).toEqual(['X', 'X', 'Y']);
  });

  it('liefert null, wenn auch nacheinander keine Reihenfolge geht', () => {
    const m = { ...initialMarking(loop) };
    m[loop.places[2].id] = 1; // nur 1 Marke in u, Y braucht 2
    expect(sequentialOrdering(loop, m, parse('2·X + Y')[0])).toBeNull();
  });
});
