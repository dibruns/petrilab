import { workflowDesignation } from '../model/netOps';
import { isLabelled } from '../model/serialize';
import { TAU, type PetriNet, type Transition } from '../model/types';

/**
 * Beschriftung von Transitionen im Inneren des Kastens.
 *
 * Die Textbreite wird mit derselben Schrift gemessen, in der das SVG zeichnet.
 * Lange Bezeichner werden an natürlichen Stellen umbrochen: nach „_“, an
 * camelCase-Grenzen (nimm|L1) und zwischen Buchstaben und Ziffernfolgen.
 * Nur wenn das nicht reicht, wird zeichenweise getrennt.
 */

export const LABEL_FONT_SIZE = 14;
export const LABEL_LINE_HEIGHT = 16;
export const LABEL_FONT = `italic ${LABEL_FONT_SIZE}px "Cambria Math", "STIX Two Math", "Latin Modern Math", "Times New Roman", serif`;

/** Maximale Zeilenbreite im Kasten (px) und maximale Zeilenzahl. */
export const MAX_LINE_WIDTH = 96;
export const MAX_LINES = 3;

const PAD_X = 7;
const PAD_Y = 6;
const MIN_SIDE = 36;

export type Measure = (text: string) => number;

let ctx: CanvasRenderingContext2D | null | undefined;
const cache = new Map<string, number>();

/** Misst Text im Browser per Canvas; ohne DOM (Tests) eine Schätzung. */
export const measureText: Measure = (text) => {
  const hit = cache.get(text);
  if (hit !== undefined) return hit;
  if (ctx === undefined) {
    ctx = typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
    if (ctx) ctx.font = LABEL_FONT;
  }
  const w = ctx ? ctx.measureText(text).width : text.length * 7.2;
  cache.set(text, w);
  return w;
};

/** Zerlegt einen Bezeichner in sinnvolle Trennstücke (Trennzeichen bleiben am Zeilenende). */
export function breakParts(name: string): string[] {
  return name
    .split(/(?<=_)/u) // nach Unterstrich
    .flatMap((p) => p.split(/(?<=\p{Ll})(?=\p{Lu})/u)) // camelCase: nimm|L1
    .flatMap((p) => p.split(/(?<=\p{L})(?=\p{N}{2,})/u)) // lange Ziffernfolgen: schritt|12
    .filter(Boolean);
}

function hardSplit(part: string, limit: number, measure: Measure): string[] {
  const out: string[] = [];
  let cur = '';
  for (const ch of part) {
    if (cur && measure(cur + ch) > limit) {
      out.push(cur);
      cur = ch;
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}

function ellipsize(line: string, limit: number, measure: Measure): string {
  let s = line;
  while (s.length > 1 && measure(s + '…') > limit) s = [...s].slice(0, -1).join('');
  return s + '…';
}

/** Zeilen für einen Transitionsnamen; `truncated` heißt: mit „…“ gekürzt. */
export function wrapLabel(name: string, measure: Measure = measureText): { lines: string[]; truncated: boolean } {
  if (measure(name) <= MAX_LINE_WIDTH) return { lines: [name], truncated: false };

  const parts = breakParts(name).flatMap((p) => (measure(p) > MAX_LINE_WIDTH ? hardSplit(p, MAX_LINE_WIDTH, measure) : [p]));
  // Ausgewogene Zeilen statt „voll, voll, Rest“
  const total = measure(name);
  const longest = Math.max(...parts.map(measure));
  const target = Math.min(MAX_LINE_WIDTH, Math.max(longest, total / Math.ceil(total / MAX_LINE_WIDTH)) + 4);

  const lines: string[] = [];
  let cur = '';
  for (const p of parts) {
    if (cur && measure(cur + p) > target) {
      lines.push(cur);
      cur = p;
    } else cur += p;
  }
  if (cur) lines.push(cur);

  if (lines.length <= MAX_LINES) return { lines, truncated: false };
  const kept = lines.slice(0, MAX_LINES);
  kept[MAX_LINES - 1] = ellipsize(kept[MAX_LINES - 1] + lines.slice(MAX_LINES).join(''), MAX_LINE_WIDTH, measure);
  return { lines: kept, truncated: true };
}

export interface TransitionBox {
  lines: string[];
  truncated: boolean;
  /** halbe Breite / Höhe */
  hw: number;
  hh: number;
}

const boxCache = new Map<string, TransitionBox>();

/** Größe des Transitionskastens: mindestens ein Quadrat, sonst passend zum Text. */
export function transitionBox(name: string): TransitionBox {
  const hit = boxCache.get(name);
  if (hit) return hit;
  const { lines, truncated } = wrapLabel(name);
  const textW = Math.max(...lines.map((l) => measureText(l)));
  const w = Math.max(MIN_SIDE, Math.ceil(textW + PAD_X * 2));
  const h = Math.max(MIN_SIDE, lines.length * LABEL_LINE_HEIGHT + PAD_Y * 2);
  const box = { lines, truncated, hw: w / 2, hh: h / 2 };
  boxCache.set(name, box);
  return box;
}

/**
 * Was steht im Kasten einer Transition und was darunter?
 *  - Petrinetz / unbeschriftetes Workflownetz: Bezeichner im Kasten, nichts darunter
 *  - beschriftetes Workflownetz: Aktivität λ(t) (oder τ) im Kasten, Bezeichner darunter
 *    – wie bei Stellen, deren Name unter dem Kreis steht.
 */
export function transitionTexts(net: PetriNet, t: Transition): { inside: string; below: string | null } {
  if (workflowDesignation(net) && isLabelled(net)) return { inside: t.label || TAU, below: t.name };
  return { inside: t.name, below: null };
}
