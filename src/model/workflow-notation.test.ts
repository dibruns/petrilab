import { describe, expect, it } from 'vitest';
import { analyze } from './analysis';
import { applyParsed, createEmptyNet, setTransitionLabel, setWorkflowRole } from './netOps';
import { parseNotation } from './parser';
import { serializeNet } from './serialize';
import type { PetriNet } from './types';

function netFrom(text: string): PetriNet {
  const r = parseNotation(text);
  if (!r.ok) throw new Error(r.error.message);
  return applyParsed(createEmptyNet(), r.net);
}

const WF = '({i, c1, c2, o}, {a, b, c}, (i, a) + (a, c1) + (c1, b) + (b, c2) + (c2, c) + (c, o), i, o)';
const LABELLED =
  '({i, c1, o}, {t1, t2, t3}, (i, t1) + (t1, c1) + (c1, t2) + (t2, c1) + (c1, t3) + (t3, o), i, o, {zahlen, packen}, {t1 → zahlen, t2 → packen, t3 → τ})';

describe('Workflownetze in der Notation', () => {
  it('liest (P, T, W, i, o) und setzt die Anfangsmarkierung auf i', () => {
    const net = netFrom(WF);
    const i = net.places.find((p) => p.name === 'i')!;
    expect(net.workflow?.sourceId).toBe(i.id);
    expect(i.tokens).toBe(1);
    expect(net.places.filter((p) => p.tokens > 0)).toHaveLength(1);
  });

  it('Round-Trip in allen drei Schreibweisen', () => {
    for (const text of [WF, LABELLED]) {
      const net = netFrom(text);
      for (const style of ['plain', 'unicode', 'ascii'] as const) {
        expect(serializeNet(netFrom(serializeNet(net, style)))).toBe(serializeNet(net));
      }
    }
    expect(serializeNet(netFrom(WF))).toBe(WF);
  });

  it('liest (P, T, W, i, o, Σ, λ) mit →, -> und tau', () => {
    const net = netFrom(LABELLED);
    expect(net.activities).toEqual(['zahlen', 'packen']);
    expect(net.transitions.map((t) => t.label)).toEqual(['zahlen', 'packen', 'τ']);
    const ascii = netFrom('({i, o}, {t}, (i, t) + (t, o), i, o, {go}, {t -> go})');
    expect(ascii.transitions[0].label).toBe('go');
    expect(netFrom('({i, o}, {t}, (i, t) + (t, o), i, o, ∅, {t -> tau})').transitions[0].label).toBe('τ');
  });

  it('ergänzt fehlende λ-Werte als τ mit Hinweis', () => {
    const r = parseNotation('({i, o}, {t, u}, (i, t) + (t, o) + (i, u) + (u, o), i, o, {go}, {t → go})');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.net.labels).toEqual({ t: 'go', u: 'τ' });
      expect(r.warnings.some((w) => /λ\(u\) fehlt/.test(w.message))).toBe(true);
    }
  });

  it('meldet Fehler verständlich', () => {
    const err = (t: string) => {
      const r = parseNotation(t);
      return r.ok ? '' : r.error.message;
    };
    expect(err('({i, o}, {t}, (i, t) + (t, o), t, o)')).toMatch(/i muss eine Stelle sein/);
    expect(err('({i, o}, {t}, (i, t) + (t, o), i, i)')).toMatch(/verschiedene Stellen/);
    expect(err('({i, o}, {t}, (i, t) + (t, o), 2·i, o)')).toMatch(/genau eine Stelle i/);
    expect(err('({i, o}, {t}, (i, t) + (t, o), i, o, {go}, {t → stop})')).toMatch(/nicht in Σ/);
    expect(err('({i, o}, {t}, (i, t) + (t, o), i, o, {go})')).toMatch(/fehlt λ/);
    expect(err('({i, o}, {t}, (i, t) + (t, o), i, o, {go}, {t → go}, x)')).toMatch(/Zu viele/);
  });

  it('Analyse nutzt das angegebene i und o und begründet Verstöße', () => {
    expect(analyze(netFrom(WF)).workflow?.sound.status).toBe('yes');
    // Kante in i hinein: kein Workflownetz nach Definition
    const r = analyze(netFrom('({i, c, o}, {a, b}, (i, a) + (a, c) + (c, b) + (b, o) + (b, i), i, o)'));
    expect(r.workflow).toBeNull();
    expect(r.workflowReason).toMatch(/W\(b, i\) ≠ 0/);
  });

  it('Rollen und Beschriftungen lassen sich auch ohne Notation setzen', () => {
    let net = netFrom('({p, q}, {t}, (p, t) + (t, q), 0)');
    const [p, q] = net.places;
    net = setWorkflowRole(net, p.id, 'i');
    expect(analyze(net).workflowReason).toMatch(/o noch nicht/);
    net = setWorkflowRole(net, q.id, 'o');
    net = setTransitionLabel(net, net.transitions[0].id, 'check');
    expect(serializeNet(net)).toBe('({p, q}, {t}, (p, t) + (t, q), p, q, {check}, {t → check})');
    net = setTransitionLabel(net, net.transitions[0].id, '');
    expect(serializeNet(net)).toBe('({p, q}, {t}, (p, t) + (t, q), p, q)');
  });
});
