import { describe, expect, it } from 'vitest';
import { applyParsed, createEmptyNet } from '../model/netOps';
import { parseNotation } from '../model/parser';
import { breakParts, MAX_LINE_WIDTH, MAX_LINES, transitionTexts, wrapLabel, type Measure } from './labels';

/** Deterministische Messung für Tests: 8 px je Zeichen. */
const m: Measure = (s) => [...s].length * 8;

describe('Beschriftung der Transitionen', () => {
  it('lässt kurze Namen einzeilig', () => {
    expect(wrapLabel('A', m)).toEqual({ lines: ['A'], truncated: false });
    expect(wrapLabel('nimmL1', m).lines).toEqual(['nimmL1']);
  });

  it('findet natürliche Trennstellen', () => {
    expect(breakParts('bonitaet_pruefen')).toEqual(['bonitaet_', 'pruefen']);
    expect(breakParts('kundeAnlegenSchritt12')).toEqual(['kunde', 'Anlegen', 'Schritt', '12']);
  });

  it('bricht nach Unterstrich um, statt Wörter zu zerreißen', () => {
    expect(wrapLabel('bonitaet_pruefen', m).lines).toEqual(['bonitaet_', 'pruefen']);
  });

  it('trennt überlange Stücke zeichenweise und hält die Zeilenbreite ein', () => {
    const { lines } = wrapLabel('Donaudampfschifffahrt', m);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join('')).toBe('Donaudampfschifffahrt');
    lines.forEach((l) => expect(m(l)).toBeLessThanOrEqual(MAX_LINE_WIDTH));
  });

  it('kürzt sehr lange Namen auf höchstens drei Zeilen mit „…“', () => {
    const r = wrapLabel('a_very_long_transition_name_that_keeps_going_and_going', m);
    expect(r.truncated).toBe(true);
    expect(r.lines).toHaveLength(MAX_LINES);
    expect(r.lines[MAX_LINES - 1].endsWith('…')).toBe(true);
  });
});

describe('Konvention: was steht im Kasten?', () => {
  const build = (text: string) => {
    const r = parseNotation(text);
    if (!r.ok) throw new Error(r.error.message);
    return applyParsed(createEmptyNet(), r.net);
  };

  it('Petrinetz und unbeschriftetes Workflownetz: Bezeichner im Kasten', () => {
    const net = build('({i, o}, {t1}, (i, t1) + (t1, o), i, o)');
    expect(transitionTexts(net, net.transitions[0])).toEqual({ inside: 't1', below: null });
  });

  it('beschriftetes Workflownetz: λ(t) im Kasten, Bezeichner darunter (τ für stille Transitionen)', () => {
    const net = build('({i, c, o}, {t1, t2}, (i, t1) + (t1, c) + (c, t2) + (t2, o), i, o, {zahlen}, {t1 → zahlen, t2 → τ})');
    expect(transitionTexts(net, net.transitions[0])).toEqual({ inside: 'zahlen', below: 't1' });
    expect(transitionTexts(net, net.transitions[1])).toEqual({ inside: 'τ', below: 't2' });
  });
});
