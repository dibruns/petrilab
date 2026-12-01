import {
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { NodeKind, PetriNet } from '../model/types';
import { PLACE_R, type Shape } from './geometry';
import { transitionBox, transitionTexts } from './labels';
import { forceRectCollide } from './rectCollide';

export interface SimNode extends SimulationNodeDatum {
  id: string;
  kind: NodeKind;
  x: number;
  y: number;
  hw: number;
  hh: number;
}

type SimLink = SimulationLinkDatum<SimNode>;

const COLLIDE_PADDING = 22;
/** Federlänge wächst mit der Größe der verbundenen Knoten. */
const extent = (n: SimNode) => Math.max(n.hw, n.hh);

export interface ForceLayout {
  /** Aktuelle Position eines Knotens (live aus der Simulation). */
  pos: (id: string) => { x: number; y: number } | undefined;
  /** Form eines Knotens (Stelle: Kreis, Transition: an den Namen angepasster Kasten). */
  shape: (id: string) => Shape | undefined;
  positions: () => Map<string, { x: number; y: number }>;
  dragStart: (id: string) => void;
  dragMove: (id: string, x: number, y: number) => void;
  dragEnd: (id: string) => void;
  reheat: (alpha?: number) => void;
}

/**
 * Feder-Layout: Kanten wirken als Federn, Knoten stoßen sich ab, und eine
 * Kollisionskraft verhindert Überlappungen. Ist das Auto-Layout aus, bleibt
 * nur die Kollisionskraft aktiv – handgesetzte Positionen bleiben erhalten,
 * Knoten liegen aber trotzdem nie aufeinander.
 */
export function useForceLayout(
  net: PetriNet,
  autoLayout: boolean,
  onSettle: (netId: string, pos: Map<string, { x: number; y: number }>) => void,
): ForceLayout {
  const simRef = useRef<Simulation<SimNode, SimLink> | null>(null);
  const nodesRef = useRef(new Map<string, SimNode>());
  const netIdRef = useRef<string | null>(null);
  const linkKeyRef = useRef('');
  const draggingRef = useRef<string | null>(null);
  const onSettleRef = useRef(onSettle);
  onSettleRef.current = onSettle;
  const [, setTick] = useState(0);

  const positions = useCallback(() => {
    const out = new Map<string, { x: number; y: number }>();
    nodesRef.current.forEach((n, id) => out.set(id, { x: n.x, y: n.y }));
    return out;
  }, []);

  // Simulation einmalig anlegen
  if (!simRef.current) {
    simRef.current = forceSimulation<SimNode, SimLink>([])
      .force('collide', forceRectCollide<SimNode>(COLLIDE_PADDING, 0.7, 2))
      .force('link', forceLink<SimNode, SimLink>([]).id((n) => n.id))
      .force('charge', forceManyBody<SimNode>())
      .force('x', forceX<SimNode>(0))
      .force('y', forceY<SimNode>(0))
      .velocityDecay(0.45)
      .stop();
  }

  useEffect(() => {
    const sim = simRef.current!;
    sim.on('tick', () => setTick((t) => (t + 1) % 1_000_000));
    sim.on('end', () => {
      if (netIdRef.current) onSettleRef.current(netIdRef.current, positions());
    });
    return () => {
      sim.on('tick', null).on('end', null).stop();
    };
  }, [positions]);

  // Kräfte je nach Modus
  useEffect(() => {
    const sim = simRef.current!;
    const link = sim.force('link') as ReturnType<typeof forceLink<SimNode, SimLink>>;
    link.distance((l) => 50 + extent(l.source as SimNode) + extent(l.target as SimNode)).strength(autoLayout ? 0.55 : 0);
    (sim.force('charge') as ReturnType<typeof forceManyBody<SimNode>>).strength(autoLayout ? -420 : 0).distanceMax(420);
    (sim.force('x') as ReturnType<typeof forceX<SimNode>>).strength(autoLayout ? 0.035 : 0);
    (sim.force('y') as ReturnType<typeof forceY<SimNode>>).strength(autoLayout ? 0.035 : 0);
    sim.alpha(Math.max(sim.alpha(), 0.3)).restart();
  }, [autoLayout]);

  // Struktur des Netzes mit der Simulation abgleichen
  useEffect(() => {
    const sim = simRef.current!;
    const switched = netIdRef.current !== net.id;
    const prevNetId = netIdRef.current;
    if (switched && prevNetId) {
      // Positionen des alten Netzes sichern, bevor wir wechseln
      onSettleRef.current(prevNetId, positions());
    }
    netIdRef.current = net.id;
    const old = switched ? new Map<string, SimNode>() : nodesRef.current;
    const next = new Map<string, SimNode>();
    let added = 0;
    let resized = 0;
    for (const n of [...net.places.map((p) => ({ ...p, kind: 'place' as const })), ...net.transitions.map((t) => ({ ...t, kind: 'transition' as const }))]) {
      let sn = old.get(n.id);
      const size = n.kind === 'place' ? { hw: PLACE_R, hh: PLACE_R } : transitionBox(transitionTexts(net, n).inside);
      if (!sn || sn.kind !== n.kind) {
        sn = { id: n.id, kind: n.kind, x: n.x, y: n.y, hw: size.hw, hh: size.hh };
        added++;
      } else if (sn.hw !== size.hw || sn.hh !== size.hh) {
        sn.hw = size.hw;
        sn.hh = size.hh;
        resized++;
      }
      if (n.pinned) {
        sn.fx = sn.fx ?? sn.x;
        sn.fy = sn.fy ?? sn.y;
      } else if (draggingRef.current !== n.id) {
        sn.fx = null;
        sn.fy = null;
      }
      next.set(n.id, sn);
    }
    const removed = [...old.keys()].some((id) => !next.has(id));
    nodesRef.current = next;
    sim.nodes([...next.values()]);

    const linkKey = net.arcs.map((a) => a.id).join('|');
    const linksChanged = linkKey !== linkKeyRef.current;
    linkKeyRef.current = linkKey;
    (sim.force('link') as ReturnType<typeof forceLink<SimNode, SimLink>>).links(
      net.arcs.filter((a) => next.has(a.source) && next.has(a.target)).map((a) => ({ source: a.source, target: a.target })),
    );

    // Beim Öffnen gespeicherte Layouts respektieren: nur leichte Korrektur (Überlappungen)
    if (switched) sim.alpha(0.04).restart();
    // Viele neue Knoten auf einmal (z. B. Netz aus der Notation): volles Layout
    else if (added >= 3 && added > next.size / 2) sim.alpha(1).restart();
    else if (added || removed || linksChanged) sim.alpha(Math.max(sim.alpha(), 0.35)).restart();
    else if (resized) sim.alpha(Math.max(sim.alpha(), 0.2)).restart();
    else setTick((t) => t + 1);
  }, [net.id, net.places, net.transitions, net.arcs, net.workflow, net.activities, positions]);

  // Beim Verlassen Positionen sichern
  useEffect(
    () => () => {
      if (netIdRef.current) onSettleRef.current(netIdRef.current, positions());
    },
    [positions],
  );

  return {
    pos: (id) => nodesRef.current.get(id),
    shape: (id) => {
      const n = nodesRef.current.get(id);
      return n ? { kind: n.kind, hw: n.hw, hh: n.hh } : undefined;
    },
    positions,
    dragStart: (id) => {
      const n = nodesRef.current.get(id);
      if (!n) return;
      draggingRef.current = id;
      n.fx = n.x;
      n.fy = n.y;
      simRef.current!.alphaTarget(0.25).restart();
    },
    dragMove: (id, x, y) => {
      const n = nodesRef.current.get(id);
      if (!n) return;
      n.fx = x;
      n.fy = y;
      n.x = x;
      n.y = y;
      setTick((t) => t + 1);
    },
    dragEnd: (id) => {
      const n = nodesRef.current.get(id);
      draggingRef.current = null;
      if (n) {
        const pinned = net.places.find((p) => p.id === id)?.pinned ?? net.transitions.find((t) => t.id === id)?.pinned;
        if (!pinned) {
          n.fx = null;
          n.fy = null;
        } else {
          n.fx = n.x;
          n.fy = n.y;
        }
      }
      simRef.current!.alphaTarget(0);
      onSettleRef.current(net.id, positions());
    },
    reheat: (alpha = 0.5) => simRef.current!.alpha(alpha).restart(),
  };
}
