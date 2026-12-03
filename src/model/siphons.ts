import type { PetriNet } from './types';

/**
 * Siphons und Traps.
 *
 *  - Siphon: nichtleere Stellenmenge S, bei der jede Transition, die Marken in S
 *    legt, auch Marken aus S nimmt (•S ⊆ S•). Ist S einmal leer, bleibt S leer.
 *  - Trap: nichtleere Stellenmenge Q, bei der jede Transition, die Marken aus Q
 *    nimmt, auch Marken in Q legt (Q• ⊆ •Q). Ist Q einmal markiert, bleibt Q markiert.
 *
 * Genutzt werden zwei bekannte Sätze (für Netze mit Kantengewichten 1):
 *  - Enthält jeder Siphon eine in m₀ markierte Trap, ist das Netz verklemmungsfrei.
 *    (In einer Verklemmung bilden die unmarkierten Stellen einen Siphon, und eine
 *    markierte Trap kann nicht leer werden.)
 *  - Satz von Commoner: Ein free-choice-Netz ist genau dann lebendig, wenn jeder
 *    Siphon eine in m₀ markierte Trap enthält.
 *
 * Es genügt, die minimalen Siphons zu prüfen: Jeder Siphon enthält einen minimalen.
 * Isolierte Stellen (ohne jede Kante) bleiben außen vor: Sie beeinflussen kein
 * Schalten, wären aber formal Siphons (beide Sätze setzen Netze ohne sie voraus).
 * Gesucht wird per Aufzählung der Stellenmengen, daher die Grenze MAX_SIPHON_PLACES.
 */

export const MAX_SIPHON_PLACES = 20;

export interface SiphonCheck {
  /** Alle Kantengewichte sind 1 (Voraussetzung beider Sätze) */
  ordinary: boolean;
  /** Jede Transition hat mindestens eine Eingangsstelle */
  noSourceTransitions: boolean;
  /** minimale Siphons (Place-IDs), null: Netz zu groß für die Aufzählung */
  minimal: string[][] | null;
  /** erster minimaler Siphon ohne in m₀ markierte Trap (mit seiner größten Trap, evtl. leer) */
  bad: { siphon: string[]; trap: string[] } | null;
  /** Enthält jeder Siphon eine in m₀ markierte Trap? null: nicht berechnet */
  property: boolean | null;
}

const popcount = (x: number) => {
  let n = 0;
  for (; x; x &= x - 1) n++;
  return n;
};

export function checkSiphons(net: PetriNet): SiphonCheck {
  // Nur Stellen mit mindestens einer Kante; Bit i steht für places[i]
  const places = net.places.filter((p) => net.arcs.some((a) => a.source === p.id || a.target === p.id));
  const P = places.length;
  const pIndex = new Map(places.map((p, i) => [p.id, i]));
  const tIndex = new Map(net.transitions.map((t, i) => [t.id, i]));
  const inMask = net.transitions.map(() => 0);
  const outMask = net.transitions.map(() => 0);
  let ordinary = true;
  for (const a of net.arcs) {
    if (a.weight !== 1) ordinary = false;
    if (pIndex.has(a.source) && tIndex.has(a.target)) inMask[tIndex.get(a.target)!] |= 1 << pIndex.get(a.source)!;
    else if (tIndex.has(a.source) && pIndex.has(a.target)) outMask[tIndex.get(a.source)!] |= 1 << pIndex.get(a.target)!;
  }
  const noSourceTransitions = inMask.every((m) => m !== 0);
  if (P > MAX_SIPHON_PLACES) return { ordinary, noSourceTransitions, minimal: null, bad: null, property: null };
  if (P === 0) return { ordinary, noSourceTransitions, minimal: [], bad: null, property: true };

  const T = net.transitions.length;
  const isSiphon = (s: number) => {
    for (let t = 0; t < T; t++) if (outMask[t] & s && !(inMask[t] & s)) return false;
    return true;
  };
  /** größte Trap in S: Stellen entfernen, aus denen eine Transition nimmt, ohne in die Menge zurückzulegen */
  const maxTrap = (s: number) => {
    let q = s;
    for (let changed = true; changed; ) {
      changed = false;
      for (let t = 0; t < T; t++) {
        if (inMask[t] & q && !(outMask[t] & q)) {
          q &= ~inMask[t];
          changed = true;
        }
      }
    }
    return q;
  };
  let marked = 0;
  places.forEach((p, i) => {
    if (p.tokens > 0) marked |= 1 << i;
  });

  // Minimale Siphons: Mengen nach Größe aufsteigend (Gosper), Obermengen gefundener überspringen
  const minimal: number[] = [];
  const full = P === 31 ? 0x7fffffff : (1 << P) - 1;
  for (let k = 1; k <= P; k++) {
    let s = (1 << k) - 1;
    while (s <= full && s > 0) {
      if (!minimal.some((m) => (m & s) === m) && isSiphon(s)) minimal.push(s);
      const c = s & -s;
      const r = s + c;
      if (r > full || r <= 0) break;
      s = (((r ^ s) >>> 2) / c) | r;
    }
  }
  const toIds = (s: number) => places.filter((_, i) => s & (1 << i)).map((p) => p.id);
  let bad: SiphonCheck['bad'] = null;
  for (const s of minimal.sort((a, b) => popcount(a) - popcount(b) || a - b)) {
    const q = maxTrap(s);
    if (!(q & marked)) {
      bad = { siphon: toIds(s), trap: toIds(q) };
      break;
    }
  }
  return { ordinary, noSourceTransitions, minimal: minimal.map(toIds), bad, property: bad === null };
}

/** Verklemmungsfreiheit ist bewiesen (Siphon-Trap-Eigenschaft, Kantengewichte 1, mindestens eine Transition). */
export function siphonsProveDeadlockFree(net: PetriNet, s: SiphonCheck): boolean {
  return net.transitions.length > 0 && s.ordinary && s.property === true;
}

/**
 * Satz von Commoner: Für free-choice-Netze mit Kantengewichten 1 (und ohne
 * Transitionen ohne Eingangsstelle) ist Lebendigkeit genau die Siphon-Trap-Eigenschaft.
 * Liefert null, wenn der Satz nicht anwendbar ist.
 */
export function commonerLive(net: PetriNet, s: SiphonCheck, freeChoice: boolean): boolean | null {
  if (!freeChoice || !s.ordinary || !s.noSourceTransitions || net.transitions.length === 0 || s.property === null) return null;
  return s.property;
}
