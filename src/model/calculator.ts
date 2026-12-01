import { tokenize } from './parser';
import type { Marking, PetriNet } from './types';

/**
 * Rechnen mit Markierungen, Schritten und Schrittfolgen.
 *
 *  Schritt S (Multimenge von Transitionen):  •S = Σ S(t)·•t,  S• = Σ S(t)·t•
 *  S ist in m aktiviert  ⇔  m ≥ •S;   m [S⟩ m′ mit m′ = m − •S + S•
 *  Eine Schaltfolge t₁ … tₙ ist die Schrittfolge (t₁)(t₂)…(tₙ).
 *
 *  Kleinste aktivierende Markierung einer Schrittfolge S₁ … Sₙ:
 *    Bedarf vor Schritt k:  d_k = Σ_{i≤k} •S_i − Σ_{i<k} S_i•
 *    m_min = komponentenweises Maximum von 0, d₁, …, dₙ
 */

/** Ein Schritt als Liste (Transition, Vielfachheit) in Eingabereihenfolge. */
export type Step = { tId: string; n: number }[];

export type StepKind = 'sequence' | 'step' | 'steps';

export type ParseStepsResult = { ok: true; kind: StepKind; steps: Step[] } | { ok: false; error: string };
export type ParseMarkingResult = { ok: true; marking: Marking } | { ok: false; error: string };

const KIND_LABEL: Record<StepKind, string> = { sequence: 'Schaltfolge', step: 'Schritt', steps: 'Schrittfolge' };
export const stepKindLabel = (k: StepKind) => KIND_LABEL[k];

class CalcError extends Error {}

/* ------------------------------------------------------------------ */
/* Eingabe                                                              */
/* ------------------------------------------------------------------ */

/**
 * Erkennt die Eingabeform automatisch:
 *  - mit Klammern            → Schrittfolge  „(A + B)(2·A)“
 *  - mit „+“ oder Koeffizient → ein Schritt   „3·A + B“
 *  - sonst                   → Schaltfolge   „A B A B C D“ (Leerzeichen oder Kommas)
 */
export function parseStepInput(net: PetriNet, text: string): ParseStepsResult {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, error: 'Bitte eine Schaltfolge, einen Schritt oder eine Schrittfolge eingeben.' };
  try {
    const toks = tokenize(trimmed);
    let pos = 0;
    const peek = () => toks[pos];
    const next = () => toks[pos++];
    const trans = new Map(net.transitions.map((t) => [t.name, t.id]));
    const places = new Set(net.places.map((p) => p.name));

    const resolve = (name: string): string => {
      const id = trans.get(name);
      if (id) return id;
      if (places.has(name)) throw new CalcError(`„${name}“ ist eine Stelle, keine Transition.`);
      const hint = [...name].length > 1 && [...name].every((ch) => trans.has(ch)) ? ' Mehrere Transitionen bitte mit Leerzeichen trennen.' : '';
      throw new CalcError(`„${name}“ ist keine Transition des Netzes.${hint}`);
    };

    /** Multimenge „2·A + B“ bis zu einem der Stopp-Tokens */
    const parseMultiset = (stop: string[]): Step => {
      const step: Step = [];
      for (;;) {
        let n = 1;
        if (peek().type === 'num') {
          n = next().value ?? 1;
          if (peek().type === 'mul') next();
        }
        const id = peek();
        if (id.type !== 'ident') throw new CalcError(`Erwartet eine Transition, gefunden „${id.text || 'Ende'}“.`);
        next();
        const tId = resolve(id.text);
        const existing = step.find((s) => s.tId === tId);
        if (existing) existing.n += n;
        else step.push({ tId, n });
        if (peek().type === 'plus') {
          next();
          continue;
        }
        if (stop.includes(peek().type)) return step.filter((s) => s.n > 0);
        throw new CalcError(`Erwartet „+“${stop.includes('rparen') ? ' oder „)“' : ''}, gefunden „${peek().text || 'Ende'}“.`);
      }
    };

    if (toks.some((t) => t.type === 'lparen')) {
      const steps: Step[] = [];
      while (peek().type !== 'eof') {
        if (peek().type === 'comma') {
          next();
          continue;
        }
        if (peek().type !== 'lparen') throw new CalcError(`In einer Schrittfolge steht jeder Schritt in Klammern, z. B. (A + B)(A). Gefunden „${peek().text}“.`);
        next();
        steps.push(parseMultiset(['rparen']));
        next(); // ')'
      }
      if (!steps.length) throw new CalcError('Die Schrittfolge ist leer.');
      return { ok: true, kind: 'steps', steps };
    }

    if (toks.some((t) => t.type === 'plus' || t.type === 'num' || t.type === 'mul')) {
      const step = parseMultiset(['eof']);
      return { ok: true, kind: 'step', steps: [step] };
    }

    const steps: Step[] = [];
    while (peek().type !== 'eof') {
      const t = next();
      if (t.type === 'comma') continue;
      if (t.type !== 'ident') throw new CalcError(`Unerwartetes Zeichen „${t.text}“ in der Schaltfolge.`);
      steps.push([{ tId: resolve(t.text), n: 1 }]);
    }
    return { ok: true, kind: 'sequence', steps };
  } catch (e) {
    if (e instanceof CalcError) return { ok: false, error: e.message };
    if (e instanceof Error) return { ok: false, error: e.message };
    throw e;
  }
}

/** Markierung als Multimenge („p1 + 2·p3“, „0“, „∅“) oder Vektor „(1, 0, 2)“ in der Reihenfolge von P. */
export function parseMarkingInput(net: PetriNet, text: string): ParseMarkingResult {
  const trimmed = text.trim();
  const marking: Marking = Object.fromEntries(net.places.map((p) => [p.id, 0]));
  if (!trimmed || trimmed === '0' || trimmed === '∅') return { ok: true, marking };
  try {
    const toks = tokenize(trimmed);
    let pos = 0;
    const peek = () => toks[pos];
    const next = () => toks[pos++];
    const byName = new Map(net.places.map((p) => [p.name, p.id]));
    if (peek().type === 'lparen') {
      next();
      const values: number[] = [];
      while (peek().type !== 'rparen') {
        const t = next();
        if (t.type === 'comma') continue;
        if (t.type !== 'num') throw new CalcError(`Im Vektor stehen nur Zahlen, gefunden „${t.text || 'Ende'}“.`);
        values.push(t.value ?? 0);
      }
      next();
      if (peek().type !== 'eof') throw new CalcError('Nach dem Vektor darf nichts mehr folgen.');
      if (values.length !== net.places.length) throw new CalcError(`Der Vektor hat ${values.length} Einträge, das Netz aber ${net.places.length} Stellen.`);
      net.places.forEach((p, i) => (marking[p.id] = values[i]));
      return { ok: true, marking };
    }
    for (;;) {
      let n = 1;
      if (peek().type === 'num') {
        n = next().value ?? 1;
        if (peek().type === 'mul') next();
      }
      const id = next();
      if (id.type !== 'ident') throw new CalcError(`Erwartet eine Stelle, gefunden „${id.text || 'Ende'}“.`);
      const pid = byName.get(id.text);
      if (!pid) throw new CalcError(`„${id.text}“ ist keine Stelle des Netzes.`);
      marking[pid] += n;
      if (peek().type === 'plus') {
        next();
        continue;
      }
      if (peek().type === 'eof') return { ok: true, marking };
      throw new CalcError(`Erwartet „+“, gefunden „${peek().text}“.`);
    }
  } catch (e) {
    if (e instanceof Error) return { ok: false, error: e.message };
    throw e;
  }
}

/* ------------------------------------------------------------------ */
/* Rechnen                                                              */
/* ------------------------------------------------------------------ */

const zero = (net: PetriNet): Marking => Object.fromEntries(net.places.map((p) => [p.id, 0]));

/** •S */
export function stepPreset(net: PetriNet, step: Step): Marking {
  const m = zero(net);
  for (const { tId, n } of step) for (const a of net.arcs) if (a.target === tId && a.source in m) m[a.source] += n * a.weight;
  return m;
}

/** S• */
export function stepPostset(net: PetriNet, step: Step): Marking {
  const m = zero(net);
  for (const { tId, n } of step) for (const a of net.arcs) if (a.source === tId && a.target in m) m[a.target] += n * a.weight;
  return m;
}

export interface StepRow {
  step: Step;
  before: Marking;
  pre: Marking;
  post: Marking;
  enabled: boolean;
  shortage: { placeId: string; has: number; needs: number }[];
  after: Marking | null;
}

export interface Evaluation {
  rows: StepRow[];
  enabled: boolean;
  reached: Marking | null;
  /** Index des ersten nicht aktivierten Schritts */
  failedAt: number | null;
}

/** Schaltet die Schritte nacheinander ab m und protokolliert jede Zwischenmarkierung. */
export function evaluateSteps(net: PetriNet, m: Marking, steps: Step[]): Evaluation {
  const rows: StepRow[] = [];
  let cur: Marking = { ...zero(net), ...m };
  for (let k = 0; k < steps.length; k++) {
    const pre = stepPreset(net, steps[k]);
    const post = stepPostset(net, steps[k]);
    const shortage = net.places
      .filter((p) => (cur[p.id] ?? 0) < pre[p.id])
      .map((p) => ({ placeId: p.id, has: cur[p.id] ?? 0, needs: pre[p.id] }));
    if (shortage.length) {
      rows.push({ step: steps[k], before: cur, pre, post, enabled: false, shortage, after: null });
      return { rows, enabled: false, reached: null, failedAt: k };
    }
    const after = Object.fromEntries(net.places.map((p) => [p.id, cur[p.id] - pre[p.id] + post[p.id]]));
    rows.push({ step: steps[k], before: cur, pre, post, enabled: true, shortage: [], after });
    cur = after;
  }
  return { rows, enabled: true, reached: cur, failedAt: null };
}

export interface MinimalRow {
  step: Step;
  pre: Marking;
  post: Marking;
  /** d_k = Σ_{i≤k} •S_i − Σ_{i<k} S_i• (kann negative Einträge haben) */
  demand: Marking;
}

/** Kleinste Markierung, in der die Schrittfolge aktiviert ist – mit Rechenweg. */
export function minimalMarking(net: PetriNet, steps: Step[]): { rows: MinimalRow[]; minimal: Marking } {
  const rows: MinimalRow[] = [];
  const cumPre = zero(net);
  const cumPostBefore = zero(net);
  const minimal = zero(net);
  for (const step of steps) {
    const pre = stepPreset(net, step);
    const post = stepPostset(net, step);
    for (const p of net.places) cumPre[p.id] += pre[p.id];
    const demand = Object.fromEntries(net.places.map((p) => [p.id, cumPre[p.id] - cumPostBefore[p.id]]));
    for (const p of net.places) minimal[p.id] = Math.max(minimal[p.id], demand[p.id]);
    for (const p of net.places) cumPostBefore[p.id] += post[p.id];
    rows.push({ step, pre, post, demand });
  }
  return { rows, minimal };
}

/**
 * Kleinste Markierung, in der mehrere Transitionen aktiviert sind – in beiden Lesarten:
 *  - einzeln:      jede für sich (komponentenweises Maximum der Vorbereiche)
 *  - gleichzeitig: als Schritt t₁ + t₂ + … (Summe der Vorbereiche)
 */
export function minimalForTransitions(net: PetriNet, tIds: string[]): { individually: Marking; together: Marking } {
  const individually = zero(net);
  for (const t of tIds) {
    const pre = stepPreset(net, [{ tId: t, n: 1 }]);
    for (const p of net.places) individually[p.id] = Math.max(individually[p.id], pre[p.id]);
  }
  const together = stepPreset(
    net,
    tIds.map((tId) => ({ tId, n: 1 })),
  );
  return { individually, together };
}

/* ------------------------------------------------------------------ */
/* Darstellung und Prüfung                                              */
/* ------------------------------------------------------------------ */

export function formatStep(net: PetriNet, step: Step): string {
  const name = (id: string) => net.transitions.find((t) => t.id === id)?.name ?? '?';
  return step.map(({ tId, n }) => (n === 1 ? name(tId) : `${n}·${name(tId)}`)).join(' + ') || '∅';
}

export function formatSteps(net: PetriNet, kind: StepKind, steps: Step[]): string {
  if (kind === 'sequence') return steps.map((s) => formatStep(net, s)).join(' ');
  if (kind === 'step') return formatStep(net, steps[0]);
  return steps.map((s) => `(${formatStep(net, s)})`).join('');
}

/** Vektor mit Vorzeichen, z. B. für den Bedarf d_k: „(0, 1, −1, 0)“ */
export function formatVector(net: PetriNet, m: Marking): string {
  return `(${net.places.map((p) => (m[p.id] < 0 ? `−${-m[p.id]}` : String(m[p.id] ?? 0))).join(', ')})`;
}

export function sameMarking(net: PetriNet, a: Marking, b: Marking): boolean {
  return net.places.every((p) => (a[p.id] ?? 0) === (b[p.id] ?? 0));
}

/** Prüft eine eingegebene Markierung gegen die erwartete; nennt nur, *wo* sie abweicht. */
export function checkMarkingAnswer(
  net: PetriNet,
  text: string,
  expected: Marking,
): { status: 'empty' } | { status: 'invalid'; error: string } | { status: 'correct' } | { status: 'wrong'; places: string[] } {
  if (!text.trim()) return { status: 'empty' };
  const r = parseMarkingInput(net, text);
  if (!r.ok) return { status: 'invalid', error: r.error };
  const wrong = net.places.filter((p) => (r.marking[p.id] ?? 0) !== (expected[p.id] ?? 0)).map((p) => p.name);
  return wrong.length ? { status: 'wrong', places: wrong } : { status: 'correct' };
}

/**
 * Lässt sich ein Schritt, der *nicht* aktiviert ist, wenigstens nacheinander
 * (als Schaltfolge) schalten? Liefert dann eine solche Reihenfolge, sonst null.
 * Didaktisch wichtig: Bei einem Schritt brauchen alle Transitionen ihre Marken
 * gleichzeitig (m ≥ •S); nacheinander können zurückgelegte Marken wiederverwendet werden.
 */
export function sequentialOrdering(net: PetriNet, m: Marking, step: Step): string[] | null {
  const ids = step.map((s) => s.tId);
  const pres = ids.map((tId) => stepPreset(net, [{ tId, n: 1 }]));
  const posts = ids.map((tId) => stepPostset(net, [{ tId, n: 1 }]));
  const failed = new Set<string>();
  const search = (cur: Marking, rest: number[], seq: string[]): string[] | null => {
    if (rest.every((n) => n === 0)) return seq;
    const key = rest.join(',');
    if (failed.has(key)) return null; // Markierung ist durch die Restmenge eindeutig bestimmt
    for (let i = 0; i < ids.length; i++) {
      if (rest[i] === 0) continue;
      if (!net.places.every((p) => (cur[p.id] ?? 0) >= pres[i][p.id])) continue;
      const next = Object.fromEntries(net.places.map((p) => [p.id, (cur[p.id] ?? 0) - pres[i][p.id] + posts[i][p.id]]));
      const r = search(next, rest.map((n, j) => (j === i ? n - 1 : n)), [...seq, ids[i]]);
      if (r) return r;
    }
    failed.add(key);
    return null;
  };
  return search(m, step.map((s) => s.n), []);
}
