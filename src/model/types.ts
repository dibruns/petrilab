/**
 * Datenmodell eines markierten Petrinetzes N = (P, T, W, m0).
 *
 * Intern hat jeder Knoten eine stabile `id`, damit Umbenennen keine Kanten
 * bricht. Der für Studierende sichtbare Bezeichner ist `name`; er ist über
 * P ∪ T eindeutig.
 */

export type NodeKind = 'place' | 'transition';

export interface Place {
  id: string;
  name: string;
  /** Anfangsmarkierung m0(p) */
  tokens: number;
  x: number;
  y: number;
  pinned?: boolean;
}

export interface Transition {
  id: string;
  name: string;
  /** Beschriftung λ(t) im beschrifteten Workflownetz: eine Aktivität aus Σ oder τ (stille Transition). */
  label?: string;
  x: number;
  y: number;
  pinned?: boolean;
}

/** Eine Kante mit Vielfachheit W(source, target) = weight ≥ 1. */
export interface Arc {
  id: string;
  source: string;
  target: string;
  weight: number;
}

export interface PetriNet {
  id: string;
  name: string;
  description?: string;
  places: Place[];
  transitions: Transition[];
  arcs: Arc[];
  /** Workflownetz (P, T, W, i, o): ausdrücklich festgelegte Anfangsstelle i und Endstelle o. */
  workflow?: { sourceId: string; sinkId: string };
  /** Aktivitäten Σ eines beschrifteten Workflownetzes (P, T, W, i, o, Σ, λ). */
  activities?: string[];
  createdAt: number;
  updatedAt: number;
}

/** Markierung m: P → ℕ0, indiziert über Place-IDs. */
export type Marking = Record<string, number>;

export type Selection =
  | { kind: 'place'; id: string }
  | { kind: 'transition'; id: string }
  | { kind: 'arc'; id: string };

export type Tool = 'select' | 'place' | 'transition' | 'arc';
export type Mode = 'edit' | 'simulate';

/** Die stille Beschriftung τ. */
export const TAU = 'τ';
