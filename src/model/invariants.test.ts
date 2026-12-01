import { describe, expect, it } from 'vitest';
import { buildExample, exampleByKey } from './examples';
import {
  binaryInvariant,
  boundsFromInvariant,
  checkInvariant,
  formatWeights,
  incidenceMatrix,
  invariantReport,
  minimalInvariants,
  smallestContaining,
  weightedSum,
  type Weights,
} from './invariants';
import { applyParsed, createEmptyNet } from './netOps';
import { parseNotation } from './parser';
import { initialMarking } from './semantics';
import type { PetriNet } from './types';

function netFrom(text: string): PetriNet {
  const r = parseNotation(text);
  if (!r.ok) throw new Error(r.error.message);
  return applyParsed(createEmptyNet(), r.net);
}
const pid = (net: PetriNet, name: string) => net.places.find((p) => p.name === name)!.id;
const tname = (net: PetriNet, id: string) => net.transitions.find((t) => t.id === id)!.name;
const weights = (net: PetriNet, text: string): Weights => {
  const s: Weights = Object.fromEntries(net.places.map((p) => [p.id, 0]));
  for (const part of text.split('+').map((x) => x.trim())) {
    const m = /^(?:(\d+)·)?(\w+)$/.exec(part)!;
    s[pid(net, m[2])] += Number(m[1] ?? 1);
  }
  return s;
};
const all = (net: PetriNet, list: Weights[]) => list.map((s) => formatWeights(net, s));

describe('Inzidenzmatrix', () => {
  it('C(t, p) = W(t, p) − W(p, t), Zeilen Transitionen, Spalten Stellen', () => {
    const net = netFrom('({p, q}, {A, B}, 2·(p, A) + (A, q) + (q, B) + (B, p) + (p, B))');
    expect(incidenceMatrix(net).C).toEqual([
      [-2, 1], // A: nimmt 2 von p, legt 1 auf q
      [0, -1], // B: p hin und zurück, nimmt 1 von q
    ]);
  });
});

describe('Kandidat prüfen', () => {
  const net = buildExample(exampleByKey('mutex'));

  it('erkennt eine Stelleninvariante', () => {
    const r = checkInvariant(net, weights(net, 'kritisch1 + mutex + kritisch2'));
    expect(r.isInvariant).toBe(true);
    expect(r.violating).toEqual([]);
  });

  it('nennt die Transitionen, die die gewichtete Summe verändern, mit den Summanden', () => {
    const r = checkInvariant(net, weights(net, 'leerlauf1 + mutex'));
    expect(r.isInvariant).toBe(false);
    expect(r.violating.map((id) => tname(net, id)).sort()).toEqual(['betreten1', 'betreten2', 'verlassen1', 'verlassen2']);
    const row = r.rows.find((x) => tname(net, x.tId) === 'betreten1')!;
    expect(row.sum).toBe(-2);
    expect(row.terms).toHaveLength(2);
  });

  it('die Nullgewichtung zählt nicht', () => {
    const r = checkInvariant(net, weights(net, '0·mutex'));
    expect(r.isZero).toBe(true);
    expect(r.isInvariant).toBe(false);
  });
});

describe('Erzeuger / Verbraucher', () => {
  const net = buildExample(exampleByKey('erzeuger'));
  const rep = invariantReport(net);

  it('hat genau drei minimale Stelleninvarianten', () => {
    expect(rep.status).toBe('ok');
    expect(all(net, rep.invariants).sort()).toEqual(['e_bereit + e_fertig', 'puffer + frei', 'v_bereit + v_fertig'].sort());
  });

  it('wird von der Gewichtung „alle 1“ überdeckt; konstante Summe 4 bei m₀', () => {
    expect(rep.exists).toBe(true);
    expect(rep.uncovered).toEqual([]);
    expect(rep.binaryCovering).toBe(true);
    expect(formatWeights(net, rep.covering!)).toBe('e_bereit + e_fertig + puffer + frei + v_bereit + v_fertig');
    expect(weightedSum(net, rep.covering!, initialMarking(net))).toBe(4);
  });

  it('möglichst kleine Stelleninvariante mit puffer', () => {
    expect(formatWeights(net, smallestContaining(rep, pid(net, 'puffer'))!)).toBe('puffer + frei');
  });
});

describe('Wechselseitiger Ausschluss', () => {
  const net = buildExample(exampleByKey('mutex'));
  const rep = invariantReport(net);

  it('minimale Stelleninvarianten', () => {
    expect(all(net, rep.invariants)).toEqual(['leerlauf1 + kritisch1', 'leerlauf2 + kritisch2', 'kritisch1 + mutex + kritisch2']);
  });

  it('überdecken alle Stellen nur mit Gewichten > 1', () => {
    expect(rep.binaryCovering).toBe(false);
    expect(formatWeights(net, rep.covering!)).toBe('leerlauf1 + 2·kritisch1 + mutex + leerlauf2 + 2·kritisch2');
    expect(checkInvariant(net, rep.covering!).isInvariant).toBe(true);
    expect(weightedSum(net, rep.covering!, initialMarking(net))).toBe(3);
  });

  it('die überdeckende Invariante liefert Schranken (kritischer Abschnitt höchstens einmal belegt)', () => {
    const b = boundsFromInvariant(net, rep.covering!, initialMarking(net));
    expect(b[pid(net, 'kritisch1')]).toBe(1);
    expect(b[pid(net, 'mutex')]).toBe(3);
  });

  it('möglichst kleine mit mutex; eine 0/1-Invariante gibt es', () => {
    expect(formatWeights(net, smallestContaining(rep, pid(net, 'mutex'))!)).toBe('kritisch1 + mutex + kritisch2');
    const b = binaryInvariant(net, rep, pid(net, 'mutex'));
    expect(b.status).toBe('found');
  });
});

describe('Sonderfälle', () => {
  it('Netz ganz ohne Stelleninvariante', () => {
    const net = netFrom('({p, q}, {A, B}, (A, p) + (p, B) + 2·(B, q))');
    const rep = invariantReport(net);
    expect(rep.exists).toBe(false);
    expect(rep.invariants).toEqual([]);
    expect(rep.uncovered.length).toBe(2);
    expect(rep.covering).toBeNull();
    expect(binaryInvariant(net, rep).status).toBe('none');
  });

  it('Gewichte größer als 1 nötig', () => {
    const net = netFrom('({p, q}, {A}, (p, A) + 2·(A, q), 3·p)');
    const rep = invariantReport(net);
    expect(all(net, rep.invariants)).toEqual(['2·p + q']);
    expect(binaryInvariant(net, rep).status).toBe('none');
    expect(weightedSum(net, rep.invariants[0], initialMarking(net))).toBe(6);
  });

  it('eine Stelle ohne Invariante verhindert die Überdeckung', () => {
    const net = netFrom('({p, q, r}, {A, B}, (p, A) + (A, q) + (B, r))');
    const rep = invariantReport(net);
    expect(all(net, rep.invariants)).toEqual(['p + q']);
    expect(rep.uncovered).toEqual([pid(net, 'r')]);
    expect(rep.covering).toBeNull();
    expect(smallestContaining(rep, pid(net, 'r'))).toBeNull();
  });

  it('0/1-Invariante, obwohl keine minimale Invariante nur 0/1 hat', () => {
    // C = (1, −2, 1): minimal sind 2·p + q und q + 2·r, aber auch p + q + r ist eine Invariante
    const net = netFrom('({p, q, r}, {t}, 2·(q, t) + (t, p) + (t, r))');
    const rep = invariantReport(net);
    expect(all(net, rep.invariants)).toEqual(['2·p + q', 'q + 2·r']);
    const b = binaryInvariant(net, rep);
    expect(b.status === 'found' && formatWeights(net, b.invariant)).toBe('p + q + r');
    expect(rep.binaryCovering).toBe(true);
  });

  it('Netz ohne Transitionen: jede Stelle ist für sich eine Invariante', () => {
    const net = netFrom('({p, q}, {}, 0)');
    expect(all(net, minimalInvariants(net).invariants)).toEqual(['p', 'q']);
  });
});

/* ------------------------------------------------------------------ */
/* Abgleich mit Brute Force auf zufälligen kleinen Netzen               */
/* ------------------------------------------------------------------ */

function rng(seed: number) {
  return () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
}

describe('Farkas-Algorithmus gegen Brute Force', () => {
  it('liefert genau die Invarianten mit minimalem Träger (200 Zufallsnetze)', () => {
    const rand = rng(42);
    const MAX = 4;
    for (let k = 0; k < 200; k++) {
      const P = 2 + Math.floor(rand() * 3);
      const T = 1 + Math.floor(rand() * 3);
      const places = Array.from({ length: P }, (_, i) => `p${i}`);
      const trans = Array.from({ length: T }, (_, i) => `t${i}`);
      const arcs: string[] = [];
      for (const p of places)
        for (const t of trans) {
          const w1 = Math.floor(rand() * 3);
          const w2 = Math.floor(rand() * 3);
          if (rand() < 0.5 && w1) arcs.push(`${w1}·(${p}, ${t})`);
          if (rand() < 0.5 && w2) arcs.push(`${w2}·(${t}, ${p})`);
        }
      const net = netFrom(`({${places.join(', ')}}, {${trans.join(', ')}}, ${arcs.length ? arcs.join(' + ') : '0'})`);
      const ids = net.places.map((p) => p.id);
      const farkas = minimalInvariants(net).invariants;
      const supp = (s: Weights) => ids.filter((id) => s[id] > 0);
      const subset = (a: string[], b: string[]) => a.every((x) => b.includes(x));

      // (a) jede gefundene ist eine Invariante, normiert, Träger paarweise unvergleichbar
      for (const s of farkas) {
        expect(checkInvariant(net, s).isInvariant).toBe(true);
        const g = ids.reduce((a, id) => { let x = a, y = s[id]; while (y) [x, y] = [y, x % y]; return x; }, 0);
        expect(g).toBe(1);
      }
      for (const a of farkas) for (const b of farkas) if (a !== b) expect(subset(supp(a), supp(b))).toBe(false);

      // (b) alle Invarianten mit Einträgen 0..MAX aufzählen
      const brute: Weights[] = [];
      const cur = ids.map(() => 0);
      const rec = (i: number) => {
        if (i === ids.length) {
          const s = Object.fromEntries(ids.map((id, j) => [id, cur[j]]));
          if (checkInvariant(net, s).isInvariant) brute.push(s);
          return;
        }
        for (let v = 0; v <= MAX; v++) {
          cur[i] = v;
          rec(i + 1);
        }
      };
      rec(0);
      // jede Invariante hat einen Träger, der einen minimalen enthält
      for (const s of brute) expect(farkas.some((f) => subset(supp(f), supp(s)))).toBe(true);
      // jede Brute-Force-Invariante mit minimalem Träger (normiert) wurde gefunden
      const key = (s: Weights) => ids.map((id) => s[id]).join(',');
      const found = new Set(farkas.map(key));
      for (const s of brute) {
        const minimal = !brute.some((b) => subset(supp(b), supp(s)) && supp(b).length < supp(s).length);
        const g = ids.reduce((a, id) => { let x = a, y = s[id]; while (y) [x, y] = [y, x % y]; return x; }, 0);
        if (minimal && g === 1) expect(found.has(key(s))).toBe(true);
      }
    }
  });
});
