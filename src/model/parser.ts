/**
 * Parser für die Tupel-Notation markierter Petrinetze.
 *
 *   (P, T, W)            z. B. ({p1, p2}, {A}, (p1, A) + 2·(A, p2))
 *   (P, T, W, m₀)        z. B. ({p1, p2}, {A}, (p1, A) + (A, p2), 2·p1)
 *
 * Toleranzen:
 *  - Mathematische Unicode-Zeichen (𝑝1, 𝐴, p₁) werden per NFKC normalisiert.
 *  - Multiplikation: *, ·, ⋅, ×, ∙ oder einfach "2 (p, t)" bzw. "2p1".
 *  - Leere Mengen/Multimengen: {}, ∅ oder 0.
 *  - W darf auch als Menge {(p1, A), (A, p2)} angegeben werden.
 *  - m0 darf auch als Vektor (1, 0, 2) in der Reihenfolge von P angegeben werden.
 *  - Optionales Präfix "N =".
 */

export interface SourceSpan {
  from: number;
  to: number;
}

export interface Diagnostic extends SourceSpan {
  message: string;
}

export interface ParsedArc {
  source: string;
  target: string;
  weight: number;
}

export interface ParsedNet {
  places: string[];
  transitions: string[];
  /** Kanten in Reihenfolge des ersten Auftretens, Vielfachheiten aufsummiert. */
  arcs: ParsedArc[];
  /** m0 über Stellennamen; fehlende Stellen haben 0 Marken. */
  marking: Record<string, number>;
  hasMarking: boolean;
  /** Workflownetz (P, T, W, i, o): Namen von i und o */
  workflow?: { source: string; sink: string };
  /** Aktivitäten Σ (beschriftetes Workflownetz) */
  activities?: string[];
  /** λ: Transitionsname → Aktivität oder τ */
  labels?: Record<string, string>;
}

export type ParseResult =
  | { ok: true; net: ParsedNet; warnings: Diagnostic[] }
  | { ok: false; error: Diagnostic; warnings: Diagnostic[] };

/* ------------------------------------------------------------------ */
/* Lexer                                                               */
/* ------------------------------------------------------------------ */

type TokType =
  | 'lparen'
  | 'rparen'
  | 'lbrace'
  | 'rbrace'
  | 'comma'
  | 'plus'
  | 'mul'
  | 'eq'
  | 'empty'
  | 'num'
  | 'ident'
  | 'arrow'
  | 'eof';

interface Tok extends SourceSpan {
  type: TokType;
  text: string;
  value?: number;
}

const MUL_CHARS = new Set(['*', '·', '⋅', '×', '∙', '•']);
const EMPTY_CHARS = new Set(['∅', '⌀']);
const IDENT_START = /^[\p{L}_]$/u;
const IDENT_PART = /^[\p{L}\p{N}_']$/u;

class ParseFailure extends Error {
  constructor(
    message: string,
    public span: SourceSpan,
  ) {
    super(message);
  }
}

interface NormChar {
  ch: string;
  from: number;
  to: number;
}

/** Zerlegt in normalisierte Einzelzeichen, behält aber die Original-Offsets. */
function normalizeChars(input: string): NormChar[] {
  const out: NormChar[] = [];
  let i = 0;
  for (const cp of input) {
    const norm = cp.normalize('NFKC');
    for (const ch of norm) out.push({ ch, from: i, to: i + cp.length });
    i += cp.length;
  }
  return out;
}

export function tokenize(input: string): Tok[] {
  const chars = normalizeChars(input);
  const toks: Tok[] = [];
  let i = 0;
  const single: Record<string, TokType> = {
    '(': 'lparen',
    ')': 'rparen',
    '{': 'lbrace',
    '}': 'rbrace',
    ',': 'comma',
    '+': 'plus',
    '=': 'eq',
  };
  while (i < chars.length) {
    const { ch, from, to } = chars[i];
    if (/\s/u.test(ch)) {
      i++;
      continue;
    }
    if (single[ch]) {
      toks.push({ type: single[ch], text: ch, from, to });
      i++;
      continue;
    }
    if (ch === '→' || ch === '↦' || ch === '⟶') {
      toks.push({ type: 'arrow', text: ch, from, to });
      i++;
      continue;
    }
    if (ch === '-' && chars[i + 1]?.ch === '>') {
      toks.push({ type: 'arrow', text: '->', from, to: chars[i + 1].to });
      i += 2;
      continue;
    }
    if (MUL_CHARS.has(ch)) {
      toks.push({ type: 'mul', text: ch, from, to });
      i++;
      continue;
    }
    if (EMPTY_CHARS.has(ch)) {
      toks.push({ type: 'empty', text: ch, from, to });
      i++;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let text = '';
      let end = to;
      while (i < chars.length && /[0-9]/.test(chars[i].ch)) {
        text += chars[i].ch;
        end = chars[i].to;
        i++;
      }
      toks.push({ type: 'num', text, value: Number(text), from, to: end });
      continue;
    }
    if (IDENT_START.test(ch)) {
      let text = '';
      let end = to;
      while (i < chars.length && IDENT_PART.test(chars[i].ch)) {
        text += chars[i].ch;
        end = chars[i].to;
        i++;
      }
      toks.push({ type: 'ident', text, from, to: end });
      continue;
    }
    throw new ParseFailure(`Unerwartetes Zeichen „${ch}“.`, { from, to });
  }
  const end = input.length;
  toks.push({ type: 'eof', text: '', from: end, to: end });
  return toks;
}

/* ------------------------------------------------------------------ */
/* Parser                                                              */
/* ------------------------------------------------------------------ */

interface RawArc {
  coef: number;
  source: string;
  target: string;
  sourceSpan: SourceSpan;
  targetSpan: SourceSpan;
  span: SourceSpan;
}

interface RawMarkingTerm {
  coef: number;
  name: string;
  span: SourceSpan;
}

interface RawName {
  name: string;
  span: SourceSpan;
}

interface RawLabel {
  transition: RawName;
  activity: RawName;
}

type RawMarking =
  | { kind: 'terms'; terms: RawMarkingTerm[] }
  | { kind: 'vector'; values: number[]; span: SourceSpan };

const TUPLE_FORMS = '(P, T, W), (P, T, W, m₀), (P, T, W, i, o) oder (P, T, W, i, o, Σ, λ)';

const DESCRIBE: Record<TokType, string> = {
  lparen: '„(“',
  rparen: '„)“',
  lbrace: '„{“',
  rbrace: '„}“',
  comma: '„,“',
  plus: '„+“',
  mul: '„·“',
  eq: '„=“',
  empty: '„∅“',
  num: 'eine Zahl',
  ident: 'ein Bezeichner',
  arrow: '„→“',
  eof: 'das Ende der Eingabe',
};

function describe(t: Tok): string {
  if (t.type === 'eof') return DESCRIBE.eof;
  if (t.type === 'ident' || t.type === 'num') return `„${t.text}“`;
  return DESCRIBE[t.type];
}

class Parser {
  private pos = 0;
  constructor(private toks: Tok[]) {}

  private peek(offset = 0): Tok {
    return this.toks[Math.min(this.pos + offset, this.toks.length - 1)];
  }
  private next(): Tok {
    const t = this.toks[this.pos];
    if (this.pos < this.toks.length - 1) this.pos++;
    return t;
  }
  private expect(type: TokType, context: string): Tok {
    const t = this.peek();
    if (t.type !== type) {
      throw new ParseFailure(`${context}: erwartet ${DESCRIBE[type]}, gefunden ${describe(t)}.`, t);
    }
    return this.next();
  }

  parseNet() {
    // Optionales "N =" Präfix
    if (this.peek().type === 'ident' && this.peek(1).type === 'eq') {
      this.next();
      this.next();
    }
    const open = this.peek();
    if (open.type === 'eof') throw new ParseFailure(`Die Eingabe ist leer. Erwartet wird ${TUPLE_FORMS}.`, open);
    this.expect('lparen', 'Am Anfang des Tupels');
    const places = this.parseSet('P (Menge der Stellen)');
    this.expect('comma', 'Nach P');
    const transitions = this.parseSet('T (Menge der Transitionen)');
    this.expect('comma', 'Nach T');
    const arcs = this.parseArcs();
    let marking: RawMarking | null = null;
    let workflow: { source: RawName; sink: RawName } | null = null;
    let activities: RawName[] | null = null;
    let labels: RawLabel[] | null = null;
    if (this.peek().type === 'comma') {
      this.next();
      const fourthStart = this.peek();
      marking = this.parseMarking();
      // Ein fünftes Element macht daraus ein Workflownetz (P, T, W, i, o): das vierte ist dann i
      if (this.peek().type === 'comma') {
        const single = marking.kind === 'terms' && marking.terms.length === 1 && marking.terms[0].coef === 1 ? marking.terms[0] : null;
        if (!single) {
          throw new ParseFailure('Für ein Workflownetz (P, T, W, i, o) steht an vierter Stelle genau eine Stelle i.', fourthStart);
        }
        this.next();
        const o = this.peek();
        if (o.type !== 'ident') throw new ParseFailure(`Workflownetz: erwartet die Endstelle o, gefunden ${describe(o)}.`, o);
        this.next();
        workflow = { source: { name: single.name, span: single.span }, sink: { name: o.text, span: o } };
        marking = null;
        if (this.peek().type === 'comma') {
          this.next();
          activities = this.parseSet('Σ (Menge der Aktivitäten)');
          this.expect('comma', 'Nach Σ fehlt λ – beschriftetes Workflownetz (P, T, W, i, o, Σ, λ)');
          labels = this.parseLabels();
        }
      }
    }
    const close = this.peek();
    if (close.type === 'comma') {
      throw new ParseFailure(`Zu viele Tupel-Elemente: erwartet ${TUPLE_FORMS}.`, close);
    }
    if (close.type !== 'rparen') {
      const context = labels ? 'Nach λ' : workflow ? 'Nach o' : marking ? 'Nach m₀' : 'Nach W';
      throw new ParseFailure(`${context}: erwartet „)“${labels || workflow ? '' : ' oder „+“'}, gefunden ${describe(close)}.`, close);
    }
    this.next();
    const end = this.peek();
    if (end.type !== 'eof') {
      throw new ParseFailure(`Unerwarteter Text nach dem Tupel: ${describe(end)}.`, end);
    }
    return { places, transitions, arcs, marking, workflow, activities, labels };
  }

  /** λ als Menge von Zuordnungen: {A → check, B → τ}, leer als {} oder ∅ */
  private parseLabels(): RawLabel[] {
    if (this.peek().type === 'empty') {
      this.next();
      return [];
    }
    this.expect('lbrace', 'λ (Beschriftung der Transitionen)');
    const out: RawLabel[] = [];
    if (this.peek().type === 'rbrace') {
      this.next();
      return out;
    }
    for (;;) {
      const t = this.peek();
      if (t.type !== 'ident') throw new ParseFailure(`In λ: erwartet eine Transition, gefunden ${describe(t)}.`, t);
      this.next();
      this.expect('arrow', `In λ nach „${t.text}“`);
      const a = this.peek();
      if (a.type !== 'ident') throw new ParseFailure(`In λ: erwartet eine Aktivität oder τ, gefunden ${describe(a)}.`, a);
      this.next();
      out.push({ transition: { name: t.text, span: t }, activity: { name: a.text, span: a } });
      const sep = this.peek();
      if (sep.type === 'comma') {
        this.next();
        continue;
      }
      if (sep.type === 'rbrace') {
        this.next();
        return out;
      }
      throw new ParseFailure(`In λ: erwartet „,“ oder „}“, gefunden ${describe(sep)}.`, sep);
    }
  }

  private parseSet(what: string): { name: string; span: SourceSpan }[] {
    const t = this.peek();
    if (t.type === 'empty') {
      this.next();
      return [];
    }
    this.expect('lbrace', what);
    const items: { name: string; span: SourceSpan }[] = [];
    if (this.peek().type === 'rbrace') {
      this.next();
      return items;
    }
    for (;;) {
      const id = this.peek();
      if (id.type !== 'ident') {
        throw new ParseFailure(`In ${what}: erwartet ein Bezeichner, gefunden ${describe(id)}.`, id);
      }
      this.next();
      items.push({ name: id.text, span: id });
      const sep = this.peek();
      if (sep.type === 'comma') {
        this.next();
        continue;
      }
      if (sep.type === 'rbrace') {
        this.next();
        return items;
      }
      throw new ParseFailure(`In ${what}: erwartet „,“ oder „}“, gefunden ${describe(sep)}.`, sep);
    }
  }

  /** Optionaler Koeffizient: "2", "2·", "2 *". Gibt 1 zurück, wenn keiner da ist. */
  private parseCoefficient(): number {
    const t = this.peek();
    if (t.type !== 'num') return 1;
    this.next();
    if (this.peek().type === 'mul') this.next();
    return t.value ?? 1;
  }

  private parseArcTerm(): RawArc {
    const start = this.peek();
    const coef = this.parseCoefficient();
    this.expect('lparen', 'Kante in W');
    const a = this.peek();
    if (a.type !== 'ident') throw new ParseFailure(`Kante in W: erwartet ein Bezeichner, gefunden ${describe(a)}.`, a);
    this.next();
    this.expect('comma', 'Kante in W');
    const b = this.peek();
    if (b.type !== 'ident') throw new ParseFailure(`Kante in W: erwartet ein Bezeichner, gefunden ${describe(b)}.`, b);
    this.next();
    const close = this.expect('rparen', 'Kante in W');
    return {
      coef,
      source: a.text,
      target: b.text,
      sourceSpan: a,
      targetSpan: b,
      span: { from: start.from, to: close.to },
    };
  }

  private parseArcs(): RawArc[] {
    const t = this.peek();
    if (t.type === 'empty') {
      this.next();
      return [];
    }
    if (t.type === 'num' && t.value === 0 && this.peek(1).type !== 'mul' && this.peek(1).type !== 'lparen') {
      this.next();
      return [];
    }
    // Alternative Schreibweise als Menge: {(p, t), 2·(t, q)}
    if (t.type === 'lbrace') {
      this.next();
      const arcs: RawArc[] = [];
      if (this.peek().type === 'rbrace') {
        this.next();
        return arcs;
      }
      for (;;) {
        arcs.push(this.parseArcTerm());
        const sep = this.peek();
        if (sep.type === 'comma' || sep.type === 'plus') {
          this.next();
          continue;
        }
        if (sep.type === 'rbrace') {
          this.next();
          return arcs;
        }
        throw new ParseFailure(`In W: erwartet „,“ oder „}“, gefunden ${describe(sep)}.`, sep);
      }
    }
    const arcs: RawArc[] = [this.parseArcTerm()];
    while (this.peek().type === 'plus') {
      this.next();
      arcs.push(this.parseArcTerm());
    }
    return arcs;
  }

  private parseMarking(): RawMarking {
    const t = this.peek();
    if (t.type === 'empty') {
      this.next();
      return { kind: 'terms', terms: [] };
    }
    if (t.type === 'lparen') {
      // Vektor-Schreibweise (1, 0, 2)
      const open = this.next();
      const values: number[] = [];
      for (;;) {
        const n = this.peek();
        if (n.type !== 'num') throw new ParseFailure(`Im Markierungsvektor: erwartet eine Zahl, gefunden ${describe(n)}.`, n);
        this.next();
        values.push(n.value ?? 0);
        const sep = this.peek();
        if (sep.type === 'comma') {
          this.next();
          continue;
        }
        const close = this.expect('rparen', 'Im Markierungsvektor');
        return { kind: 'vector', values, span: { from: open.from, to: close.to } };
      }
    }
    if (t.type === 'num' && this.peek(1).type !== 'mul' && this.peek(1).type !== 'ident') {
      if (t.value !== 0) {
        throw new ParseFailure(`m0: Eine einzelne Zahl ist nur als 0 (leere Markierung) erlaubt. Schreibe z. B. ${t.text}·p1.`, t);
      }
      this.next();
      return { kind: 'terms', terms: [] };
    }
    const terms: RawMarkingTerm[] = [];
    for (;;) {
      const start = this.peek();
      const coef = this.parseCoefficient();
      const id = this.peek();
      if (id.type !== 'ident') {
        throw new ParseFailure(`m0: erwartet eine Stelle, gefunden ${describe(id)}.`, id);
      }
      this.next();
      terms.push({ coef, name: id.text, span: { from: start.from, to: id.to } });
      if (this.peek().type === 'plus') {
        this.next();
        continue;
      }
      return { kind: 'terms', terms };
    }
  }
}

/* ------------------------------------------------------------------ */
/* Semantische Prüfung                                                 */
/* ------------------------------------------------------------------ */

export function parseNotation(input: string): ParseResult {
  const warnings: Diagnostic[] = [];
  try {
    const raw = new Parser(tokenize(input)).parseNet();

    const places: string[] = [];
    const placeSet = new Set<string>();
    for (const p of raw.places) {
      if (placeSet.has(p.name)) {
        warnings.push({ ...p.span, message: `Stelle „${p.name}“ ist doppelt in P aufgeführt (Mengen enthalten jedes Element nur einmal).` });
        continue;
      }
      placeSet.add(p.name);
      places.push(p.name);
    }

    const transitions: string[] = [];
    const transSet = new Set<string>();
    for (const t of raw.transitions) {
      if (placeSet.has(t.name)) {
        throw new ParseFailure(`„${t.name}“ ist sowohl Stelle als auch Transition. P und T müssen disjunkt sein.`, t.span);
      }
      if (transSet.has(t.name)) {
        warnings.push({ ...t.span, message: `Transition „${t.name}“ ist doppelt in T aufgeführt.` });
        continue;
      }
      transSet.add(t.name);
      transitions.push(t.name);
    }

    const kindOf = (name: string, span: SourceSpan): 'P' | 'T' => {
      if (placeSet.has(name)) return 'P';
      if (transSet.has(name)) return 'T';
      throw new ParseFailure(`„${name}“ kommt weder in P noch in T vor.`, span);
    };

    const arcIndex = new Map<string, ParsedArc>();
    const arcs: ParsedArc[] = [];
    for (const a of raw.arcs) {
      const ks = kindOf(a.source, a.sourceSpan);
      const kt = kindOf(a.target, a.targetSpan);
      if (ks === kt) {
        const both = ks === 'P' ? 'zwei Stellen' : 'zwei Transitionen';
        throw new ParseFailure(
          `Die Kante (${a.source}, ${a.target}) verbindet ${both}. W ist nur auf (P × T) ∪ (T × P) definiert.`,
          a.span,
        );
      }
      if (a.coef === 0) {
        warnings.push({ ...a.span, message: `Die Kante (${a.source}, ${a.target}) hat Vielfachheit 0 und wird ignoriert.` });
        continue;
      }
      const key = `${a.source}\u0000${a.target}`;
      const existing = arcIndex.get(key);
      if (existing) {
        existing.weight += a.coef;
        warnings.push({
          ...a.span,
          message: `(${a.source}, ${a.target}) kommt mehrfach vor – die Vielfachheiten werden addiert (W(${a.source}, ${a.target}) = ${existing.weight}).`,
        });
      } else {
        const arc = { source: a.source, target: a.target, weight: a.coef };
        arcIndex.set(key, arc);
        arcs.push(arc);
      }
    }

    const marking: Record<string, number> = {};
    let hasMarking = false;
    if (raw.marking) {
      hasMarking = true;
      if (raw.marking.kind === 'vector') {
        if (raw.marking.values.length !== places.length) {
          throw new ParseFailure(
            `Der Markierungsvektor hat ${raw.marking.values.length} Einträge, P aber ${places.length} Stellen.`,
            raw.marking.span,
          );
        }
        raw.marking.values.forEach((v, i) => {
          if (v > 0) marking[places[i]] = v;
        });
      } else {
        for (const term of raw.marking.terms) {
          if (transSet.has(term.name)) {
            throw new ParseFailure(`m0 ordnet nur Stellen Marken zu – „${term.name}“ ist eine Transition.`, term.span);
          }
          if (!placeSet.has(term.name)) {
            throw new ParseFailure(`m0: „${term.name}“ ist keine Stelle aus P.`, term.span);
          }
          marking[term.name] = (marking[term.name] ?? 0) + term.coef;
          if (marking[term.name] === 0) delete marking[term.name];
        }
      }
    }

    // Workflownetz: i und o müssen verschiedene Stellen sein; Anfangsmarkierung ist i
    let workflow: ParsedNet['workflow'];
    if (raw.workflow) {
      for (const [role, r] of [
        ['i', raw.workflow.source],
        ['o', raw.workflow.sink],
      ] as const) {
        if (transSet.has(r.name)) throw new ParseFailure(`${role} muss eine Stelle sein – „${r.name}“ ist eine Transition.`, r.span);
        if (!placeSet.has(r.name)) throw new ParseFailure(`${role}: „${r.name}“ ist keine Stelle aus P.`, r.span);
      }
      if (raw.workflow.source.name === raw.workflow.sink.name) {
        throw new ParseFailure('i und o müssen verschiedene Stellen sein.', raw.workflow.sink.span);
      }
      workflow = { source: raw.workflow.source.name, sink: raw.workflow.sink.name };
      for (const k of Object.keys(marking)) delete marking[k];
      marking[workflow.source] = 1;
      hasMarking = true;
    }

    // Beschriftetes Workflownetz: λ : T → Σ ∪ {τ}
    let activities: string[] | undefined;
    let labels: Record<string, string> | undefined;
    if (raw.activities && raw.labels) {
      activities = [];
      for (const a of raw.activities) {
        if (a.name === 'τ' || a.name === 'tau') throw new ParseFailure('τ gehört nicht zu Σ – es steht für „keine Aktivität“.', a.span);
        if (activities.includes(a.name)) warnings.push({ ...a.span, message: `Aktivität „${a.name}“ ist doppelt in Σ aufgeführt.` });
        else activities.push(a.name);
      }
      labels = {};
      for (const l of raw.labels) {
        if (placeSet.has(l.transition.name)) throw new ParseFailure(`λ beschriftet Transitionen – „${l.transition.name}“ ist eine Stelle.`, l.transition.span);
        if (!transSet.has(l.transition.name)) throw new ParseFailure(`λ: „${l.transition.name}“ ist keine Transition aus T.`, l.transition.span);
        if (l.transition.name in labels) throw new ParseFailure(`λ ordnet „${l.transition.name}“ mehr als einen Wert zu.`, l.transition.span);
        const act = l.activity.name === 'tau' ? 'τ' : l.activity.name;
        if (act !== 'τ' && !activities.includes(act)) {
          throw new ParseFailure(`λ(${l.transition.name}) = ${act}, aber „${act}“ ist nicht in Σ.`, l.activity.span);
        }
        labels[l.transition.name] = act;
      }
      const lastSpan = raw.labels.length ? raw.labels[raw.labels.length - 1].activity.span : { from: 0, to: 0 };
      for (const t of transitions) {
        if (!(t in labels)) {
          labels[t] = 'τ';
          warnings.push({ ...lastSpan, message: `λ(${t}) fehlt – wird als τ angenommen.` });
        }
      }
    }

    return { ok: true, net: { places, transitions, arcs, marking, hasMarking, workflow, activities, labels }, warnings };

  } catch (e) {
    if (e instanceof ParseFailure) {
      return { ok: false, error: { message: e.message, from: e.span.from, to: e.span.to }, warnings };
    }
    throw e;
  }
}

/** Zeile/Spalte (1-basiert) zu einem Offset, für Fehlermeldungen. */
export function lineColumn(input: string, offset: number): { line: number; column: number } {
  let line = 1;
  let column = 1;
  for (let i = 0; i < offset && i < input.length; i++) {
    if (input[i] === '\n') {
      line++;
      column = 1;
    } else {
      column++;
    }
  }
  return { line, column };
}

/** Prüft, ob ein Name als Bezeichner in der Notation zulässig ist. */
export function isValidIdentifier(name: string): boolean {
  const chars = [...name];
  if (chars.length === 0) return false;
  if (!IDENT_START.test(chars[0])) return false;
  return chars.every((c) => IDENT_PART.test(c));
}
