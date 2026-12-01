import type { SimulationNodeDatum } from 'd3-force';

export interface CollideNode extends SimulationNodeDatum {
  kind: 'place' | 'transition';
  /** halbe Breite / Höhe (bei Stellen: Radius) */
  hw: number;
  hh: number;
}

/**
 * Kollisionskraft für unterschiedlich große Knoten. d3s `forceCollide` kennt nur
 * Kreise – bei breiten Transitionskästen gäbe das entweder Überlappungen oder
 * riesige Abstände. Hier gilt:
 *  - Stelle ↔ Stelle: Kreis gegen Kreis
 *  - sonst: achsenparallele Rechtecke, Trennung entlang der kleineren Überlappung
 * Fixierte bzw. gezogene Knoten (fx gesetzt) bleiben stehen; der andere weicht ganz aus.
 */
export function forceRectCollide<N extends CollideNode>(padding = 18, strength = 0.7, iterations = 2) {
  let nodes: N[] = [];

  function force() {
    for (let k = 0; k < iterations; k++) {
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          const aFixed = a.fx != null;
          const bFixed = b.fx != null;
          if (aFixed && bFixed) continue;
          const wa = aFixed ? 0 : bFixed ? 1 : 0.5;
          const wb = bFixed ? 0 : aFixed ? 1 : 0.5;
          let dx = (b.x ?? 0) + (b.vx ?? 0) - ((a.x ?? 0) + (a.vx ?? 0));
          let dy = (b.y ?? 0) + (b.vy ?? 0) - ((a.y ?? 0) + (a.vy ?? 0));
          if (dx === 0 && dy === 0) {
            dx = (Math.random() - 0.5) * 1e-3;
            dy = (Math.random() - 0.5) * 1e-3;
          }

          if (a.kind === 'place' && b.kind === 'place') {
            const min = a.hw + b.hw + padding;
            const dist = Math.hypot(dx, dy);
            if (dist >= min) continue;
            const push = ((min - dist) / dist) * strength;
            a.vx = (a.vx ?? 0) - dx * push * wa;
            a.vy = (a.vy ?? 0) - dy * push * wa;
            b.vx = (b.vx ?? 0) + dx * push * wb;
            b.vy = (b.vy ?? 0) + dy * push * wb;
            continue;
          }

          const ox = a.hw + b.hw + padding - Math.abs(dx);
          if (ox <= 0) continue;
          const oy = a.hh + b.hh + padding - Math.abs(dy);
          if (oy <= 0) continue;
          if (ox < oy) {
            const s = ox * strength * Math.sign(dx);
            a.vx = (a.vx ?? 0) - s * wa;
            b.vx = (b.vx ?? 0) + s * wb;
          } else {
            const s = oy * strength * Math.sign(dy);
            a.vy = (a.vy ?? 0) - s * wa;
            b.vy = (b.vy ?? 0) + s * wb;
          }
        }
      }
    }
  }

  force.initialize = (n: N[]) => {
    nodes = n;
  };
  return force;
}
