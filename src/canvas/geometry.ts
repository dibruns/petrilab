import type { NodeKind } from '../model/types';

export const PLACE_R = 24;
export const ARROW_LEN = 10;
export const ARROW_W = 7;

export interface Pt {
  x: number;
  y: number;
}

/** Form eines Knotens: Kreis (Stelle) oder Rechteck mit halber Breite/Höhe (Transition). */
export interface Shape {
  kind: NodeKind;
  hw: number;
  hh: number;
}

export const PLACE_SHAPE: Shape = { kind: 'place', hw: PLACE_R, hh: PLACE_R };

/** Schnittpunkt des Strahls vom Knotenmittelpunkt in Richtung (dx, dy) mit dem Rand. */
export function boundaryOffset(shape: Shape, dx: number, dy: number): Pt {
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  if (shape.kind === 'place') return { x: ux * PLACE_R, y: uy * PLACE_R };
  const sx = ux === 0 ? Infinity : shape.hw / Math.abs(ux);
  const sy = uy === 0 ? Infinity : shape.hh / Math.abs(uy);
  const s = Math.min(sx, sy);
  return { x: ux * s, y: uy * s };
}

export interface ArcGeometry {
  /** Pfad ohne Pfeilspitze */
  d: string;
  /** Pfeilspitze als Polygon */
  arrow: string;
  label: Pt;
  /** Mögliche Stelle für das Gewicht bei Anteil t des sichtbaren Kantenstücks, leicht seitlich */
  labelAt: (t: number) => Pt;
  /** Punkt auf der Kante (für Animationen) */
  pointAt: (t: number) => Pt;
}

/**
 * Kante von a nach b. Bei `bend ≠ 0` wird eine quadratische Bézierkurve
 * gezeichnet (für Gegenkanten p→t und t→p zwischen denselben Knoten).
 */
export function arcGeometry(a: Pt, aShape: Shape, b: Pt, bShape: Shape, bend: number): ArcGeometry {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const ctrl = { x: (a.x + b.x) / 2 + nx * bend, y: (a.y + b.y) / 2 + ny * bend };

  const so = boundaryOffset(aShape, ctrl.x - a.x, ctrl.y - a.y);
  const eo = boundaryOffset(bShape, ctrl.x - b.x, ctrl.y - b.y);
  const start = { x: a.x + so.x, y: a.y + so.y };
  const tip = { x: b.x + eo.x, y: b.y + eo.y };

  // Richtung der Pfeilspitze: Tangente am Ende
  let tx = tip.x - (bend ? ctrl.x : start.x);
  let ty = tip.y - (bend ? ctrl.y : start.y);
  const tl = Math.hypot(tx, ty) || 1;
  tx /= tl;
  ty /= tl;
  const base = { x: tip.x - tx * ARROW_LEN, y: tip.y - ty * ARROW_LEN };
  const arrow = [
    `${tip.x},${tip.y}`,
    `${base.x + ty * (ARROW_W / 2)},${base.y - tx * (ARROW_W / 2)}`,
    `${base.x - ty * (ARROW_W / 2)},${base.y + tx * (ARROW_W / 2)}`,
  ].join(' ');

  const d = bend
    ? `M${start.x},${start.y} Q${ctrl.x},${ctrl.y} ${base.x},${base.y}`
    : `M${start.x},${start.y} L${base.x},${base.y}`;

  const pointAt = (t: number): Pt => {
    if (!bend) return { x: a.x + dx * t, y: a.y + dy * t };
    const u = 1 - t;
    return { x: u * u * a.x + 2 * u * t * ctrl.x + t * t * b.x, y: u * u * a.y + 2 * u * t * ctrl.y + t * t * b.y };
  };
  // Gewicht auf dem sichtbaren Kantenstück, leicht seitlich (Standard: Mitte)
  const side = bend ? Math.sign(bend) : 1;
  const labelAt = (t: number): Pt => {
    const p = bend ? pointAt(t) : { x: start.x + (tip.x - start.x) * t, y: start.y + (tip.y - start.y) * t };
    return { x: p.x + nx * 11 * side, y: p.y + ny * 11 * side };
  };
  return { d, arrow, label: labelAt(0.5), labelAt, pointAt };
}

/** Abstand des Punkts p von der Strecke a–b. */
export function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Anteile entlang der Kante, die für das Gewicht der Reihe nach probiert werden. */
const LABEL_TS = [0.5, 0.35, 0.65, 0.25, 0.75];
const LABEL_CLEARANCE = 10;

/**
 * Wählt für jedes Kantengewicht eine Stelle, die nicht auf einer fremden Kante,
 * einem Knoten oder einem anderen Gewicht liegt. Findet sich keine, bleibt es
 * bei der Mitte. `others` sind die Kanten als Strecken zwischen den Knotenmitten.
 */
export function placeWeightLabels(
  items: { id: string; geo: ArcGeometry }[],
  others: { id: string; a: Pt; b: Pt }[],
  nodes: { c: Pt; shape: Shape }[],
): Map<string, Pt> {
  const placed: Pt[] = [];
  const out = new Map<string, Pt>();
  for (const { id, geo } of items) {
    const free = (p: Pt) =>
      others.every((o) => o.id === id || distToSegment(p, o.a, o.b) >= LABEL_CLEARANCE) &&
      placed.every((q) => Math.hypot(p.x - q.x, p.y - q.y) >= 2 * LABEL_CLEARANCE) &&
      nodes.every((n) => !hitNode(n.shape, n.c, p, LABEL_CLEARANCE / 2));
    const p = LABEL_TS.map((t) => geo.labelAt(t)).find(free) ?? geo.label;
    placed.push(p);
    out.set(id, p);
  }
  return out;
}

/** Liegt der Weltpunkt p auf dem Knoten (mit Toleranz)? */
export function hitNode(shape: Shape, c: Pt, p: Pt, tolerance = 6): boolean {
  if (shape.kind === 'place') return Math.hypot(p.x - c.x, p.y - c.y) <= PLACE_R + tolerance;
  return Math.abs(p.x - c.x) <= shape.hw + tolerance && Math.abs(p.y - c.y) <= shape.hh + tolerance;
}

export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
