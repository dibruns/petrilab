import { describe, expect, it } from 'vitest';
import { analyze } from './analysis';
import { applyParsed, createEmptyNet } from './netOps';
import { parseNotation } from './parser';
import { checkSiphons, commonerLive, siphonsProveDeadlockFree } from './siphons';
import { analyzeStructure } from './structure';
import type { PetriNet } from './types';

function netFrom(text: string): PetriNet {
  const r = parseNotation(text);
  if (!r.ok) throw new Error(r.error.message);
  return applyParsed(createEmptyNet(), r.net);
}
const names = (net: PetriNet, ids: string[]) => ids.map((id) => net.places.find((p) => p.id === id)!.name).sort();

describe('Siphons und Traps', () => {
  it('findet die minimalen Siphons', () => {
    // Wechselseitiger Ausschluss: drei minimale Siphons, alle zugleich markierte Traps
    const net = netFrom(
      '({l1, k1, m, l2, k2}, {b1, v1, b2, v2}, (l1, b1) + (m, b1) + (b1, k1) + (k1, v1) + (v1, l1) + (v1, m) + (l2, b2) + (m, b2) + (b2, k2) + (k2, v2) + (v2, l2) + (v2, m), l1 + m + l2)',
    );
    const s = checkSiphons(net);
    expect(s.minimal!.map((x) => names(net, x).join(',')).sort()).toEqual(['k1,k2,m', 'k1,l1', 'k2,l2']);
    expect(s.property).toBe(true);
    expect(s.bad).toBeNull();
  });

  it('meldet einen Siphon ohne markierte Trap', () => {
    // B legt die Marke von p nach r um, danach bekommt p nie wieder eine Marke
    const net = netFrom('({p, q, r}, {A, B, C}, (p, A) + (A, p) + (A, q) + (p, B) + (B, r) + (r, C) + (C, r), p)');
    const s = checkSiphons(net);
    expect(s.property).toBe(false);
    expect(names(net, s.bad!.siphon)).toEqual(['p']);
    expect(s.bad!.trap).toEqual([]);
    expect(commonerLive(net, s, true)).toBe(false);
  });

  it('Voraussetzungen: Kantengewichte 1, keine Transition ohne Eingangsstelle', () => {
    expect(checkSiphons(netFrom('({p, q}, {A}, 2·(p, A) + (A, q), 2·p)')).ordinary).toBe(false);
    const src = checkSiphons(netFrom('({p}, {A, B}, (A, p) + (p, B), 0)'));
    expect(src.noSourceTransitions).toBe(false);
    expect(commonerLive(netFrom('({p}, {A, B}, (A, p) + (p, B), 0)'), src, true)).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Abgleich mit der exakten Analyse auf beschränkten Zufallsnetzen      */
/* ------------------------------------------------------------------ */

function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
}

function randomNet(rand: () => number, freeChoiceBias: boolean): string {
  const P = 2 + Math.floor(rand() * 4);
  const T = 1 + Math.floor(rand() * 4);
  const places = Array.from({ length: P }, (_, i) => `p${i}`);
  const trans = Array.from({ length: T }, (_, i) => `t${i}`);
  const arcs: string[] = [];
  trans.forEach((t, j) => {
    if (freeChoiceBias) {
      // jede Transition bekommt eine eigene Eingangsstelle oder teilt sich genau eine mit gleichem Vorbereich
      arcs.push(`(${places[j % P]}, ${t})`);
    } else {
      for (const p of places) if (rand() < 0.35) arcs.push(`(${p}, ${t})`);
    }
    for (const p of places) if (rand() < 0.4) arcs.push(`(${t}, ${p})`);
  });
  const m0 = places.filter(() => rand() < 0.5);
  return `({${places.join(', ')}}, {${trans.join(', ')}}, ${arcs.length ? arcs.join(' + ') : '0'}, ${m0.length ? m0.join(' + ') : '0'})`;
}

describe('Siphon-Trap-Sätze gegen die exakte Analyse', () => {
  it('Verklemmungsfreiheit: die hinreichende Bedingung irrt nie (beschränkte Netze)', () => {
    const rand = rng(7);
    let checked = 0;
    for (let k = 0; k < 900; k++) {
      const net = netFrom(randomNet(rand, k % 2 === 0));
      const a = analyze(net, 2000);
      if (a.graphKind !== 'reachability') continue;
      const s = checkSiphons(net);
      if (siphonsProveDeadlockFree(net, s)) {
        checked++;
        expect(a.deadlockFree.status).toBe('yes');
      }
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('Satz von Commoner stimmt mit der exakten Lebendigkeit überein (free-choice, beschränkt)', () => {
    const rand = rng(11);
    let yes = 0;
    let no = 0;
    for (let k = 0; k < 900; k++) {
      const net = netFrom(randomNet(rand, true));
      if (analyzeStructure(net).freeChoice.status !== 'yes') continue;
      const a = analyze(net, 2000);
      if (a.graphKind !== 'reachability') continue;
      const verdict = commonerLive(net, checkSiphons(net), true);
      if (verdict === null) continue;
      expect(verdict).toBe(a.live.status === 'yes');
      if (verdict) yes++;
      else no++;
    }
    expect(yes).toBeGreaterThan(5);
    expect(no).toBeGreaterThan(5);
  });
});
