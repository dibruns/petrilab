import { arcId, uid } from './ids';
import { isValidIdentifier, type ParsedNet } from './parser';
import type { Arc, NodeKind, PetriNet, Place, Transition } from './types';

/* Reine Funktionen auf Petrinetzen. Jede Operation liefert ein neues Objekt. */

export function createEmptyNet(name = 'Neues Netz'): PetriNet {
  const now = Date.now();
  return { id: uid('net'), name, places: [], transitions: [], arcs: [], createdAt: now, updatedAt: now };
}

export function cloneNet(net: PetriNet, overrides: Partial<PetriNet> = {}): PetriNet {
  return {
    ...net,
    places: net.places.map((p) => ({ ...p })),
    transitions: net.transitions.map((t) => ({ ...t })),
    arcs: net.arcs.map((a) => ({ ...a })),
    ...overrides,
  };
}

export function kindOf(net: PetriNet, id: string): NodeKind | null {
  if (net.places.some((p) => p.id === id)) return 'place';
  if (net.transitions.some((t) => t.id === id)) return 'transition';
  return null;
}

export function findNode(net: PetriNet, id: string): Place | Transition | undefined {
  return net.places.find((p) => p.id === id) ?? net.transitions.find((t) => t.id === id);
}

export function nodeName(net: PetriNet, id: string): string {
  return findNode(net, id)?.name ?? '?';
}

function usedNames(net: PetriNet): Set<string> {
  return new Set([...net.places.map((p) => p.name), ...net.transitions.map((t) => t.name)]);
}

export function nextPlaceName(net: PetriNet): string {
  const used = usedNames(net);
  for (let i = 1; ; i++) if (!used.has(`p${i}`)) return `p${i}`;
}

export function nextTransitionName(net: PetriNet): string {
  const used = usedNames(net);
  for (let c = 65; c <= 90; c++) {
    const n = String.fromCharCode(c);
    if (!used.has(n)) return n;
  }
  for (let i = 1; ; i++) if (!used.has(`t${i}`)) return `t${i}`;
}

export function addPlace(net: PetriNet, x: number, y: number): { net: PetriNet; id: string } {
  const id = uid('p');
  const place: Place = { id, name: nextPlaceName(net), tokens: 0, x, y };
  return { net: { ...net, places: [...net.places, place] }, id };
}

export function addTransition(net: PetriNet, x: number, y: number): { net: PetriNet; id: string } {
  const id = uid('t');
  const t: Transition = { id, name: nextTransitionName(net), x, y };
  return { net: { ...net, transitions: [...net.transitions, t] }, id };
}

export type ArcResult = { ok: true; net: PetriNet; id: string } | { ok: false; error: string };

/** Fügt eine Kante hinzu oder erhöht deren Vielfachheit um 1. */
export function addArc(net: PetriNet, source: string, target: string): ArcResult {
  const ks = kindOf(net, source);
  const kt = kindOf(net, target);
  if (!ks || !kt) return { ok: false, error: 'Unbekannter Knoten.' };
  if (ks === kt) {
    return {
      ok: false,
      error: ks === 'place' ? 'Kanten verbinden nie zwei Stellen direkt.' : 'Kanten verbinden nie zwei Transitionen direkt.',
    };
  }
  const id = arcId(source, target);
  const existing = net.arcs.find((a) => a.id === id);
  if (existing) {
    return { ok: true, id, net: { ...net, arcs: net.arcs.map((a) => (a.id === id ? { ...a, weight: a.weight + 1 } : a)) } };
  }
  const arc: Arc = { id, source, target, weight: 1 };
  return { ok: true, id, net: { ...net, arcs: [...net.arcs, arc] } };
}

export function setArcWeight(net: PetriNet, id: string, weight: number): PetriNet {
  const w = Math.max(0, Math.floor(weight));
  if (w === 0) return { ...net, arcs: net.arcs.filter((a) => a.id !== id) };
  return { ...net, arcs: net.arcs.map((a) => (a.id === id ? { ...a, weight: w } : a)) };
}

export function setTokens(net: PetriNet, placeId: string, tokens: number): PetriNet {
  const n = Math.max(0, Math.floor(tokens));
  return { ...net, places: net.places.map((p) => (p.id === placeId ? { ...p, tokens: n } : p)) };
}

export function setMarking(net: PetriNet, marking: Record<string, number>): PetriNet {
  return { ...net, places: net.places.map((p) => ({ ...p, tokens: Math.max(0, marking[p.id] ?? 0) })) };
}

export type RenameResult = { ok: true; net: PetriNet } | { ok: false; error: string };

export function renameNode(net: PetriNet, id: string, rawName: string): RenameResult {
  const name = rawName.trim();
  const node = findNode(net, id);
  if (!node) return { ok: false, error: 'Unbekannter Knoten.' };
  if (name === node.name) return { ok: true, net };
  if (!isValidIdentifier(name)) {
    return { ok: false, error: 'Namen beginnen mit einem Buchstaben oder _ und enthalten nur Buchstaben, Ziffern, _ und \'.' };
  }
  if (usedNames(net).has(name)) return { ok: false, error: `„${name}“ ist bereits vergeben (P und T sind disjunkt).` };
  return {
    ok: true,
    net: {
      ...net,
      places: net.places.map((p) => (p.id === id ? { ...p, name } : p)),
      transitions: net.transitions.map((t) => (t.id === id ? { ...t, name } : t)),
    },
  };
}

export function deleteNode(net: PetriNet, id: string): PetriNet {
  const workflow = net.workflow && (net.workflow.sourceId === id || net.workflow.sinkId === id) ? undefined : net.workflow;
  return {
    ...net,
    workflow,
    places: net.places.filter((p) => p.id !== id),
    transitions: net.transitions.filter((t) => t.id !== id),
    arcs: net.arcs.filter((a) => a.source !== id && a.target !== id),
  };
}

export function deleteArc(net: PetriNet, id: string): PetriNet {
  return { ...net, arcs: net.arcs.filter((a) => a.id !== id) };
}

export function setPinned(net: PetriNet, id: string, pinned: boolean): PetriNet {
  return {
    ...net,
    places: net.places.map((p) => (p.id === id ? { ...p, pinned } : p)),
    transitions: net.transitions.map((t) => (t.id === id ? { ...t, pinned } : t)),
  };
}

export function updatePositions(net: PetriNet, pos: Map<string, { x: number; y: number }>): PetriNet {
  const move = <N extends Place | Transition>(n: N): N => {
    const q = pos.get(n.id);
    return q ? { ...n, x: Math.round(q.x * 10) / 10, y: Math.round(q.y * 10) / 10 } : n;
  };
  return { ...net, places: net.places.map(move), transitions: net.transitions.map(move) };
}

/**
 * Übernimmt eine geparste Notation in ein bestehendes Netz. Knoten gleichen
 * Namens und gleicher Art behalten ID und Position; neue Knoten werden in der
 * Nähe ihrer Nachbarn platziert (das Feder-Layout räumt danach auf).
 */
export function applyParsed(net: PetriNet, parsed: ParsedNet): PetriNet {
  const oldPlaces = new Map(net.places.map((p) => [p.name, p]));
  const oldTrans = new Map(net.transitions.map((t) => [t.name, t]));
  const fresh = new Set<string>();

  const places: Place[] = parsed.places.map((name) => {
    const old = oldPlaces.get(name);
    const tokens = parsed.marking[name] ?? 0;
    if (old) return { ...old, tokens };
    const id = uid('p');
    fresh.add(id);
    return { id, name, tokens, x: 0, y: 0 };
  });
  const transitions: Transition[] = parsed.transitions.map((name) => {
    const old = oldTrans.get(name);
    const label = parsed.labels?.[name];
    if (old) return { ...old, label };
    const id = uid('t');
    fresh.add(id);
    return { id, name, x: 0, y: 0, label };
  });

  const idByName = new Map<string, string>();
  places.forEach((p) => idByName.set(p.name, p.id));
  transitions.forEach((t) => idByName.set(t.name, t.id));

  const workflow = parsed.workflow ? { sourceId: idByName.get(parsed.workflow.source)!, sinkId: idByName.get(parsed.workflow.sink)! } : undefined;
  const activities = parsed.activities;

  const arcs: Arc[] = parsed.arcs.map((a) => {
    const source = idByName.get(a.source)!;
    const target = idByName.get(a.target)!;
    return { id: arcId(source, target), source, target, weight: a.weight };
  });

  // Platzierung neuer Knoten
  const nodes = new Map<string, Place | Transition>();
  places.forEach((p) => nodes.set(p.id, p));
  transitions.forEach((t) => nodes.set(t.id, t));
  const placed = [...nodes.values()].filter((n) => !fresh.has(n.id));
  const cx = placed.length ? placed.reduce((s, n) => s + n.x, 0) / placed.length : 0;
  const cy = placed.length ? placed.reduce((s, n) => s + n.y, 0) / placed.length : 0;
  const neighbours = new Map<string, string[]>();
  for (const a of arcs) {
    neighbours.set(a.source, [...(neighbours.get(a.source) ?? []), a.target]);
    neighbours.set(a.target, [...(neighbours.get(a.target) ?? []), a.source]);
  }
  const positioned = new Set(placed.map((n) => n.id));

  // Ganz neues Netz: in Schichten von links nach rechts anordnen, wie Petrinetze
  // meist gezeichnet werden. Das ist ein Start mit wenigen Kreuzungen
  // für das Feder-Layout.
  if (placed.length === 0 && fresh.size > 0) {
    const pos = layeredPositions(
      [...places.map((p) => ({ id: p.id, start: p.tokens > 0 })), ...transitions.map((t) => ({ id: t.id, start: false }))],
      arcs,
      workflow?.sourceId,
    );
    for (const [id, q] of pos) {
      const node = nodes.get(id)!;
      node.x = q.x;
      node.y = q.y;
    }
    return { ...net, places, transitions, arcs, workflow, activities };
  }

  let spiral = 0;
  // Mehrere Durchläufe, damit Ketten neuer Knoten bei ihren Nachbarn landen
  for (let pass = 0; pass < 3; pass++) {
    for (const id of fresh) {
      if (positioned.has(id)) continue;
      const ns = (neighbours.get(id) ?? []).filter((n) => positioned.has(n)).map((n) => nodes.get(n)!);
      if (ns.length === 0 && pass < 2) continue;
      const node = nodes.get(id)!;
      if (ns.length) {
        const ax = ns.reduce((s, n) => s + n.x, 0) / ns.length;
        const ay = ns.reduce((s, n) => s + n.y, 0) / ns.length;
        const angle = Math.random() * Math.PI * 2;
        node.x = ax + Math.cos(angle) * 90;
        node.y = ay + Math.sin(angle) * 90;
      } else {
        const angle = spiral * 2.4;
        const r = 60 + 22 * spiral;
        node.x = cx + Math.cos(angle) * r;
        node.y = cy + Math.sin(angle) * r;
        spiral++;
      }
      positioned.add(id);
    }
  }

  return { ...net, places, transitions, arcs, workflow, activities };
}

export const LAYER_DX = 120;
export const LAYER_DY = 100;

/**
 * Schicht-Anordnung für ein ganz neues Netz.
 *
 * Schicht = Abstand (Breitensuche entlang der Pfeile) von einem Startknoten: der
 * Anfangsstelle i, sonst markierten Stellen, sonst Knoten ohne eingehende Kante.
 * Was davon nicht erreichbar ist, bekommt einen eigenen Start. Innerhalb einer
 * Schicht sortiert der Mittelwert der Vorgänger-Positionen (Baryzentermethode),
 * damit sich möglichst wenige Kanten kreuzen.
 */
export function layeredPositions(
  nodes: { id: string; start: boolean }[],
  arcs: { source: string; target: string }[],
  sourceId?: string,
): Map<string, { x: number; y: number }> {
  const succ = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  const pred = new Map<string, string[]>(nodes.map((n) => [n.id, []]));
  for (const a of arcs) {
    succ.get(a.source)?.push(a.target);
    pred.get(a.target)?.push(a.source);
  }
  const layer = new Map<string, number>();
  const bfs = (starts: string[], base: number) => {
    const queue = starts.filter((s) => !layer.has(s));
    queue.forEach((s) => layer.set(s, base));
    while (queue.length) {
      const v = queue.shift()!;
      for (const w of succ.get(v) ?? []) {
        if (layer.has(w)) continue;
        layer.set(w, layer.get(v)! + 1);
        queue.push(w);
      }
    }
  };
  const firstStarts = sourceId
    ? [sourceId]
    : nodes.filter((n) => n.start).map((n) => n.id).concat(nodes.filter((n) => pred.get(n.id)!.length === 0).map((n) => n.id));
  bfs(firstStarts, 0);
  // Rest (z. B. unmarkierte Kreise): jeweils beim ersten noch freien Knoten weiter
  for (const n of nodes) {
    if (layer.has(n.id)) continue;
    const linked = (pred.get(n.id) ?? []).concat(succ.get(n.id) ?? []).filter((m) => layer.has(m));
    bfs([n.id], linked.length ? Math.min(...linked.map((m) => layer.get(m)!)) : 0);
  }

  const layers: string[][] = [];
  for (const n of nodes) (layers[layer.get(n.id)!] ??= []).push(n.id);
  const y = new Map<string, number>();
  layers.forEach((ids, l) => {
    if (l > 0) {
      const bary = (id: string) => {
        const ys = (pred.get(id) ?? []).filter((p) => y.has(p)).map((p) => y.get(p)!);
        return ys.length ? ys.reduce((s, v) => s + v, 0) / ys.length : 0;
      };
      ids.sort((a, b) => bary(a) - bary(b));
    }
    ids.forEach((id, i) => y.set(id, (i - (ids.length - 1) / 2) * LAYER_DY));
  });

  const width = (layers.length - 1) * LAYER_DX;
  const out = new Map<string, { x: number; y: number }>();
  for (const n of nodes) out.set(n.id, { x: Math.round(layer.get(n.id)! * LAYER_DX - width / 2), y: Math.round(y.get(n.id)!) });
  return out;
}

/** Prüft die strukturelle Konsistenz eines (z. B. importierten) Netzes. */
export function sanitizeNet(net: PetriNet): PetriNet {
  const ids = new Set([...net.places.map((p) => p.id), ...net.transitions.map((t) => t.id)]);
  const placeIds = new Set(net.places.map((p) => p.id));
  const seen = new Set<string>();
  const arcs = net.arcs.filter((a) => {
    if (!ids.has(a.source) || !ids.has(a.target)) return false;
    if (placeIds.has(a.source) === placeIds.has(a.target)) return false;
    if (a.weight < 1 || seen.has(a.id)) return false;
    seen.add(a.id);
    return true;
  });
  // Rollen i/o: nur Verweise auf existierende Stellen behalten (eine Rolle darf noch leer sein)
  const keep = (id: string | undefined) => (id && placeIds.has(id) ? id : '');
  const sourceId = keep(net.workflow?.sourceId);
  const sinkId = keep(net.workflow?.sinkId);
  const workflow = (sourceId || sinkId) && sourceId !== sinkId ? { sourceId, sinkId } : undefined;
  return { ...net, arcs, workflow };
}

/**
 * Legt eine Stelle als Anfangsstelle i bzw. Endstelle o fest (oder hebt das auf).
 * Ein Workflownetz entsteht erst, wenn beide Rollen vergeben sind; bis dahin
 * merken wir uns die eine Rolle mit leerer Gegenrolle.
 */
export function setWorkflowRole(net: PetriNet, placeId: string, role: 'i' | 'o' | null): PetriNet {
  let sourceId = net.workflow?.sourceId ?? '';
  let sinkId = net.workflow?.sinkId ?? '';
  if (sourceId === placeId) sourceId = '';
  if (sinkId === placeId) sinkId = '';
  if (role === 'i') sourceId = placeId;
  if (role === 'o') sinkId = placeId;
  const workflow = sourceId || sinkId ? { sourceId, sinkId } : undefined;
  // Ein Workflownetz startet in der Markierung i
  const places = role === 'i' ? net.places.map((p) => ({ ...p, tokens: p.id === placeId ? 1 : 0 })) : net.places;
  return { ...net, places, workflow };
}

/** Beschriftung λ(t) setzen; leere Eingabe entfernt sie. Neue Aktivitäten kommen in Σ. */
export function setTransitionLabel(net: PetriNet, transitionId: string, raw: string): PetriNet {
  const label = raw.trim() === 'tau' ? 'τ' : raw.trim();
  const transitions = net.transitions.map((t) => (t.id === transitionId ? { ...t, label: label || undefined } : t));
  const used = new Set(transitions.map((t) => t.label).filter((l): l is string => !!l && l !== 'τ'));
  const activities = [...(net.activities ?? []).filter((a) => used.has(a)), ...[...used].filter((a) => !(net.activities ?? []).includes(a))];
  return { ...net, transitions, activities: activities.length ? activities : undefined };
}

/** Ist das Workflownetz vollständig festgelegt (i und o vergeben)? */
export function workflowDesignation(net: PetriNet): { sourceId: string; sinkId: string } | null {
  const w = net.workflow;
  if (!w || !w.sourceId || !w.sinkId) return null;
  if (!net.places.some((p) => p.id === w.sourceId) || !net.places.some((p) => p.id === w.sinkId)) return null;
  return w;
}
