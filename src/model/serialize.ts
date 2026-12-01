import { workflowDesignation } from './netOps';
import type { PetriNet } from './types';

/**
 * - `plain`:   Bezeichner wie eingegeben, „·“ als Multiplikation, ∅ für leer (Editor-Ansicht)
 * - `unicode`: mathematisch kursive Bezeichner (𝑝1, 𝐴), „⋅“ – wie in mathematischen Texten
 * - `ascii`:   reines ASCII (p1, 2*(p3, C), {} und 0) – für Code, Foren, E-Mails
 */
export type NotationStyle = 'plain' | 'unicode' | 'ascii';

const ITALIC_UPPER = 0x1d434;
const ITALIC_LOWER = 0x1d44e;

/** Wandelt ASCII-Buchstaben in mathematisch kursive Unicode-Zeichen um (h → ℎ). */
export function toMathItalic(name: string): string {
  let out = '';
  for (const ch of name) {
    const c = ch.charCodeAt(0);
    if (ch.length === 1 && c >= 65 && c <= 90) out += String.fromCodePoint(ITALIC_UPPER + c - 65);
    else if (ch === 'h') out += 'ℎ';
    else if (ch.length === 1 && c >= 97 && c <= 122) out += String.fromCodePoint(ITALIC_LOWER + c - 97);
    else out += ch;
  }
  return out;
}

interface StyleTokens {
  id: (n: string) => string;
  mul: string;
  emptySet: string;
  emptyW: string;
  emptyM: string;
  arrow: string;
  tau: string;
}

function tokensFor(style: NotationStyle): StyleTokens {
  switch (style) {
    case 'unicode':
      return { id: toMathItalic, mul: ' ⋅ ', emptySet: '∅', emptyW: '∅', emptyM: '0', arrow: ' → ', tau: 'τ' };
    case 'ascii':
      return { id: (n) => n, mul: '*', emptySet: '{}', emptyW: '0', emptyM: '0', arrow: ' -> ', tau: 'tau' };
    default:
      return { id: (n) => n, mul: '·', emptySet: '∅', emptyW: '∅', emptyM: '0', arrow: ' → ', tau: 'τ' };
  }
}

export interface NotationParts {
  P: string;
  T: string;
  W: string;
  m0: string;
  /** nur bei Workflownetzen */
  i?: string;
  o?: string;
  /** nur bei beschrifteten Workflownetzen */
  Sigma?: string;
  lambda?: string;
}

export function notationParts(net: PetriNet, style: NotationStyle = 'plain'): NotationParts {
  const s = tokensFor(style);
  const name = new Map<string, string>();
  for (const p of net.places) name.set(p.id, p.name);
  for (const t of net.transitions) name.set(t.id, t.name);

  const set = (names: string[]) => (names.length ? `{${names.map(s.id).join(', ')}}` : s.emptySet);
  const coef = (n: number) => (n === 1 ? '' : `${n}${s.mul}`);

  const arcs = net.arcs
    .filter((a) => a.weight > 0 && name.has(a.source) && name.has(a.target))
    .map((a) => `${coef(a.weight)}(${s.id(name.get(a.source)!)}, ${s.id(name.get(a.target)!)})`);

  const marked = net.places.filter((p) => p.tokens > 0).map((p) => `${coef(p.tokens)}${s.id(p.name)}`);

  const parts: NotationParts = {
    P: set(net.places.map((p) => p.name)),
    T: set(net.transitions.map((t) => t.name)),
    W: arcs.length ? arcs.join(' + ') : s.emptyW,
    m0: marked.length ? marked.join(' + ') : s.emptyM,
  };
  const wf = workflowDesignation(net);
  if (wf) {
    parts.i = s.id(name.get(wf.sourceId)!);
    parts.o = s.id(name.get(wf.sinkId)!);
    if (isLabelled(net)) {
      parts.Sigma = set(net.activities ?? []);
      const pairs = net.transitions.map((t) => {
        const l = t.label && t.label !== 'τ' ? s.id(t.label) : s.tau;
        return `${s.id(t.name)}${s.arrow}${l}`;
      });
      parts.lambda = pairs.length ? `{${pairs.join(', ')}}` : s.emptySet;
    }
  }
  return parts;
}

/** Beschriftet, sobald Σ nicht leer ist oder eine Transition eine Beschriftung trägt. */
export function isLabelled(net: PetriNet): boolean {
  return (net.activities?.length ?? 0) > 0 || net.transitions.some((t) => !!t.label);
}

/** Serialisiert ein markiertes Netz als (P, T, W, m0). */
export function serializeNet(net: PetriNet, style: NotationStyle = 'plain'): string {
  const { P, T, W, m0, i, o, Sigma, lambda } = notationParts(net, style);
  if (i && o) return Sigma !== undefined ? `(${P}, ${T}, ${W}, ${i}, ${o}, ${Sigma}, ${lambda})` : `(${P}, ${T}, ${W}, ${i}, ${o})`;
  return `(${P}, ${T}, ${W}, ${m0})`;
}
