import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { kindOf, nodeName } from '../model/netOps';
import { consume, isEnabled, shortages } from '../model/semantics';
import type { Marking, NodeKind, Transition } from '../model/types';
import { useActiveNet, useStore, type FireEvent } from '../store/store';
import { CANVAS_CSS } from './canvasStyle';
import { arcGeometry, easeInOut, hitNode, placeWeightLabels, PLACE_R, type ArcGeometry, type Pt } from './geometry';
import { LABEL_LINE_HEIGHT, transitionBox, transitionTexts } from './labels';
import { FlyingBlock, Tokens } from './Tokens';
import { useForceLayout, type ForceLayout } from './useForceLayout';

interface View {
  x: number;
  y: number;
  k: number;
}

type Drag =
  | { kind: 'node'; id: string; nodeKind: NodeKind; pointerId: number; start: Pt; offset: Pt; moved: boolean }
  | { kind: 'pan'; pointerId: number; start: Pt; startView: View; moved: boolean }
  | { kind: 'arc'; from: string; pointerId: number };

/** Für den Bild-Export: Zugriff auf das Live-SVG. */
export const canvasRegistry: { world: SVGGElement | null } = { world: null };

function capture(el: Element, pointerId: number) {
  try {
    el.setPointerCapture(pointerId);
  } catch {
    /* z. B. synthetische Events ohne aktiven Zeiger */
  }
}

const MIN_K = 0.2;
const MAX_K = 3;
const FIRE_MS = 560;
const prefersReducedMotion = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * `frozen`: feste Markierung anzeigen, Netz nur ansehen (kein Bearbeiten, kein Schalten, nur Verschieben der Ansicht).
 * Wird beim Aufbau eines Zustandsgraphen genutzt; ω steht als Infinity in der Markierung.
 */
export function Canvas({ children, frozen }: { children?: React.ReactNode; frozen?: Marking }) {
  const net = useActiveNet();
  const mode = useStore((s) => s.mode);
  const tool = useStore((s) => s.tool);
  const selection = useStore((s) => s.selection);
  const sim = useStore((s) => s.sim);
  const autoLayout = useStore((s) => s.settings.autoLayout);
  const animations = useStore((s) => s.settings.animations);
  const fitNonce = useStore((s) => s.fitNonce);
  const syncPositions = useStore((s) => s.syncPositions);

  const layout = useForceLayout(net, autoLayout, syncPositions);

  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const worldRef = useRef<SVGGElement>(null);
  const [view, setView] = useState<View>({ x: 400, y: 300, k: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [size, setSize] = useState({ w: 0, h: 0 });
  const dragRef = useRef<Drag | null>(null);
  const [arcDraft, setArcDraft] = useState<{ from: string; to: Pt; target: string | null } | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [panning, setPanning] = useState(false);
  /** Knoten, der gerade direkt im Canvas umbenannt wird (Doppelklick im Bearbeiten-Modus). */
  const [renaming, setRenaming] = useState<string | null>(null);

  useEffect(() => {
    canvasRegistry.world = worldRef.current;
    return () => {
      canvasRegistry.world = null;
    };
  }, []);

  // Größe beobachten
  useLayoutEffect(() => {
    const el = containerRef.current!;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize((prev) => {
        if (prev.w === 0 && width > 0) setView((v) => ({ ...v, x: width / 2, y: height / 2 }));
        return { w: width, h: height };
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fit = useCallback(() => {
    const pos = layout.positions();
    if (!size.w || pos.size === 0) {
      setView({ x: size.w / 2, y: size.h / 2, k: 1 });
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    pos.forEach((p) => {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    });
    const pad = 80;
    const w = maxX - minX + pad * 2;
    const h = maxY - minY + pad * 2;
    const k = Math.min(1.4, Math.max(MIN_K, Math.min(size.w / w, size.h / h)));
    setView({ k, x: size.w / 2 - ((minX + maxX) / 2) * k, y: size.h / 2 - ((minY + maxY) / 2) * k });
  }, [layout, size.w, size.h]);

  // Einpassen beim Öffnen eines Netzes (kurz warten, bis das Layout steht)
  const fitRef = useRef(fit);
  fitRef.current = fit;
  // Solange niemand selbst gezoomt/verschoben hat, folgt die Ansicht der Canvas-Größe.
  const userViewRef = useRef(false);
  useEffect(() => {
    userViewRef.current = false;
    if (!size.w) return;
    fitRef.current();
    const t = setTimeout(() => !userViewRef.current && fitRef.current(), 450);
    return () => clearTimeout(t);
  }, [fitNonce, size.w > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (size.w && !userViewRef.current) fitRef.current();
  }, [size.w, size.h]);

  const toWorld = useCallback((clientX: number, clientY: number): Pt => {
    const rect = svgRef.current!.getBoundingClientRect();
    const v = viewRef.current;
    return { x: (clientX - rect.left - v.x) / v.k, y: (clientY - rect.top - v.y) / v.k };
  }, []);

  const zoomAt = useCallback((factor: number, sx?: number, sy?: number) => {
    userViewRef.current = true;
    setView((v) => {
      const k = Math.min(MAX_K, Math.max(MIN_K, v.k * factor));
      const cx = sx ?? (containerRef.current?.clientWidth ?? 0) / 2;
      const cy = sy ?? (containerRef.current?.clientHeight ?? 0) / 2;
      return { k, x: cx - ((cx - v.x) / v.k) * k, y: cy - ((cy - v.y) / v.k) * k };
    });
  }, []);

  // Mausrad-Zoom (nicht-passiver Listener, damit die Seite nicht scrollt)
  useEffect(() => {
    const el = svgRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomAt(Math.exp(-delta * 0.0015), e.clientX - rect.left, e.clientY - rect.top);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  /* ---------------- Animation des Schaltens ---------------- */
  const [anim, setAnim] = useState<{ event: FireEvent; start: number } | null>(null);
  const [, setFrame] = useState(0);
  const lastSeq = useRef(0);
  useEffect(() => {
    const ev = sim.lastFire;
    if (!ev) {
      setAnim(null);
      return;
    }
    if (ev.seq === lastSeq.current) return;
    lastSeq.current = ev.seq;
    if (!animations || prefersReducedMotion()) return setAnim(null);
    setAnim({ event: ev, start: performance.now() });
  }, [sim.lastFire, animations]);
  useEffect(() => {
    if (!anim) return;
    let raf = 0;
    const loop = () => {
      if (performance.now() - anim.start >= FIRE_MS) {
        setAnim(null);
        return;
      }
      setFrame((f) => f + 1);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [anim]);

  const displayMarking: Marking = useMemo(() => {
    if (frozen) return frozen;
    if (mode === 'edit') return Object.fromEntries(net.places.map((p) => [p.id, p.tokens]));
    if (anim) return consume(net, anim.event.before, anim.event.transitionId);
    return sim.marking;
  }, [frozen, mode, net, sim.marking, anim]);

  const enabledSet = useMemo(() => {
    if (frozen || mode !== 'simulate') return new Set<string>();
    return new Set(net.transitions.filter((t) => isEnabled(net, sim.marking, t.id)).map((t) => t.id));
  }, [frozen, mode, net, sim.marking]);

  /* ---------------- Zeiger-Interaktion ---------------- */
  const store = useStore.getState;

  const nodeAt = (p: Pt, kind?: NodeKind): string | null => {
    const candidates: [string, NodeKind][] = [
      ...net.transitions.map((t) => [t.id, 'transition'] as [string, NodeKind]),
      ...net.places.map((pl) => [pl.id, 'place'] as [string, NodeKind]),
    ];
    for (const [id, k] of candidates) {
      if (kind && k !== kind) continue;
      const c = layout.pos(id);
      const shape = layout.shape(id);
      if (c && shape && hitNode(shape, c, p)) return id;
    }
    return null;
  };

  const explainNotEnabled = (tId: string) => {
    const missing = shortages(net, sim.marking, tId)
      .map((s) => `${nodeName(net, s.placeId)} hat ${s.has}, braucht ${s.needs}`)
      .join('; ');
    store().toast(`${nodeName(net, tId)} ist nicht aktiviert: ${missing}.`, 'error');
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragRef.current) return;
    const isMiddle = e.button === 1;
    if (e.button !== 0 && !isMiddle) return;
    const target = e.target as Element;
    const nodeEl = isMiddle ? null : target.closest<SVGGElement>('[data-node-id]');
    const arcEl = isMiddle ? null : target.closest<SVGGElement>('[data-arc-id]');
    const world = toWorld(e.clientX, e.clientY);
    const start = { x: e.clientX, y: e.clientY };

    if (frozen) {
      capture(e.currentTarget, e.pointerId);
      dragRef.current = { kind: 'pan', pointerId: e.pointerId, start, startView: viewRef.current, moved: false };
      return;
    }
    if (nodeEl) {
      const id = nodeEl.dataset.nodeId!;
      const nodeKind = nodeEl.dataset.kind as NodeKind;
      capture(e.currentTarget, e.pointerId);
      if (mode === 'edit' && (tool === 'arc' || e.shiftKey || e.altKey)) {
        dragRef.current = { kind: 'arc', from: id, pointerId: e.pointerId };
        setArcDraft({ from: id, to: world, target: null });
        return;
      }
      const c = layout.pos(id) ?? world;
      dragRef.current = { kind: 'node', id, nodeKind, pointerId: e.pointerId, start, offset: { x: world.x - c.x, y: world.y - c.y }, moved: false };
      store().select({ kind: nodeKind, id });
      return;
    }
    if (arcEl) {
      store().select({ kind: 'arc', id: arcEl.dataset.arcId! });
      return;
    }
    if (mode === 'edit' && !isMiddle && tool === 'place') return store().addPlaceAt(world.x, world.y);
    if (mode === 'edit' && !isMiddle && tool === 'transition') return store().addTransitionAt(world.x, world.y);
    capture(e.currentTarget, e.pointerId);
    dragRef.current = { kind: 'pan', pointerId: e.pointerId, start, startView: viewRef.current, moved: false };
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const world = toWorld(e.clientX, e.clientY);
    if (d.kind === 'arc') {
      const fromKind = kindOf(net, d.from);
      const target = nodeAt(world, fromKind === 'place' ? 'transition' : 'place');
      setArcDraft({ from: d.from, to: world, target });
      return;
    }
    const moved = Math.hypot(e.clientX - d.start.x, e.clientY - d.start.y) > 3;
    if (d.kind === 'node') {
      if (!d.moved && moved) {
        d.moved = true;
        layout.dragStart(d.id);
      }
      if (d.moved) layout.dragMove(d.id, world.x - d.offset.x, world.y - d.offset.y);
      return;
    }
    if (!d.moved && moved) {
      d.moved = true;
      userViewRef.current = true;
      setPanning(true);
    }
    if (d.moved) setView({ ...d.startView, x: d.startView.x + e.clientX - d.start.x, y: d.startView.y + e.clientY - d.start.y });
  };

  const endPointer = (e: React.PointerEvent<SVGSVGElement>, cancelled = false) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    if (d.kind === 'arc') {
      // Ziel direkt an der Loslass-Position bestimmen (State kann bei schnellen Drags veraltet sein)
      const fromKind = kindOf(net, d.from);
      const world = toWorld(e.clientX, e.clientY);
      const target = nodeAt(world, fromKind === 'place' ? 'transition' : 'place');
      const sameKind = fromKind ? nodeAt(world, fromKind) : null;
      setArcDraft(null);
      if (cancelled) return;
      if (target) store().addArc(d.from, target);
      else if (sameKind && sameKind !== d.from) {
        store().toast(fromKind === 'place' ? 'Kanten verbinden nie zwei Stellen direkt.' : 'Kanten verbinden nie zwei Transitionen direkt.', 'error');
      }
      return;
    }
    if (d.kind === 'node') {
      if (d.moved) return layout.dragEnd(d.id);
      if (!cancelled && mode === 'simulate' && d.nodeKind === 'transition') {
        if (!store().fire(d.id)) explainNotEnabled(d.id);
      }
      return;
    }
    setPanning(false);
    if (!d.moved && !cancelled) store().select(null);
  };

  const onDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (frozen || mode !== 'edit') return;
    // Wegen der Zeigererfassung beim Ziehen meldet der Browser den Doppelklick
    // am <svg> statt am Knoten – daher den Knoten über die Position bestimmen.
    const id = nodeAt(toWorld(e.clientX, e.clientY));
    if (id) {
      store().select(kinds.get(id) === 'place' ? { kind: 'place', id } : { kind: 'transition', id });
      setRenaming(id);
      return;
    }
    const arcEl = (e.target as Element).closest<SVGGElement>('[data-arc-id]');
    if (arcEl) store().select({ kind: 'arc', id: arcEl.dataset.arcId! }, { focus: 'weight' });
  };

  /* ---------------- Rendering ---------------- */
  const arcIds = useMemo(() => new Set(net.arcs.map((a) => a.id)), [net.arcs]);
  const kinds = useMemo(() => {
    const m = new Map<string, NodeKind>();
    net.places.forEach((p) => m.set(p.id, 'place'));
    net.transitions.forEach((t) => m.set(t.id, 'transition'));
    return m;
  }, [net.places, net.transitions]);

  const hoverTransition = !frozen && mode === 'simulate' && hover && kinds.get(hover) === 'transition' ? hover : null;
  const selectedId = selection?.id;

  /*
   * Ebenen (von unten nach oben):
   *  1. Kantenlinien und Gewichte
   *  2. Knoten mit Marken und Namen (Gewichte verdecken so nie einen Knoten)
   *  3. Pfeilspitzen – liegen über den Namen, damit eine von unten kommende
   *     Kante nie vom Stellen-Namen verdeckt wird.
   */
  const arcLines: React.ReactNode[] = [];
  const arcTops: React.ReactNode[] = [];
  const geos: { a: (typeof net.arcs)[number]; g: ArcGeometry }[] = [];
  for (const a of net.arcs) {
    const s = layout.pos(a.source);
    const t = layout.pos(a.target);
    const ss = layout.shape(a.source);
    const ts = layout.shape(a.target);
    if (!s || !t || !ss || !ts) continue;
    const bend = arcIds.has(`${a.target}->${a.source}`) ? 22 : 0;
    geos.push({ a, g: arcGeometry(s, ss, t, ts, bend) });
  }
  // Gewichte nicht auf fremde Kanten, Knoten oder andere Gewichte legen
  const SAMPLES = [0, 0.25, 0.5, 0.75, 1];
  const weightPos = placeWeightLabels(
    geos.filter(({ a }) => a.weight > 1).map(({ a, g }) => ({ id: a.id, geo: g })),
    geos.flatMap(({ a, g }) => SAMPLES.slice(1).map((t, i) => ({ id: a.id, a: g.pointAt(SAMPLES[i]), b: g.pointAt(t) }))),
    [...net.places, ...net.transitions].flatMap((n) => {
      const c = layout.pos(n.id);
      const shape = layout.shape(n.id);
      return c && shape ? [{ c, shape }] : [];
    }),
  );
  for (const { a, g } of geos) {
    const label = weightPos.get(a.id) ?? g.label;
    const cls = ['arc'];
    if (selectedId === a.id) cls.push('selected');
    if (hoverTransition && a.target === hoverTransition) cls.push('arc-in');
    if (hoverTransition && a.source === hoverTransition) cls.push('arc-out');
    const className = cls.join(' ');
    arcLines.push(
      <g key={a.id} className={className} data-arc-id={a.id}>
        <path className="arc-hit no-export" d={g.d} />
        <path className="arc-line" d={g.d} />
        {a.weight > 1 && (
          <text className="arc-weight" x={label.x} y={label.y}>
            {a.weight}
          </text>
        )}
      </g>,
    );
    arcTops.push(
      <g key={a.id} className={className} data-arc-id={a.id}>
        <polygon className="arc-head" points={g.arrow} />
      </g>,
    );
  }

  const nodes = [
    ...net.places.map((p) => {
      const c = layout.pos(p.id) ?? p;
      const cls = ['node', 'place'];
      if (selectedId === p.id) cls.push('selected');
      if (hover === p.id) cls.push('hover');
      if (arcDraft?.target === p.id) cls.push('arc-target');
      return (
        <g
          key={p.id}
          className={cls.join(' ')}
          data-node-id={p.id}
          data-kind="place"
          transform={`translate(${c.x},${c.y})`}
          onPointerEnter={() => setHover(p.id)}
          onPointerLeave={() => setHover((h) => (h === p.id ? null : h))}
        >
          <circle className="shape" r={PLACE_R} />
          <Tokens n={displayMarking[p.id] ?? 0} />
          <text className="label" y={PLACE_R + 5}>
            {p.name}
          </text>
          {p.pinned && <rect className="pin" x={PLACE_R - 6} y={-PLACE_R} width={5} height={5} shapeRendering="crispEdges" />}
          {(net.workflow?.sourceId === p.id || net.workflow?.sinkId === p.id) && (
            <g className="role" transform={`translate(${-PLACE_R + 2},${-PLACE_R + 2})`}>
              <rect className="role-bg" x={-8} y={-8} width={16} height={16} rx={3} />
              <text className="role-text">{net.workflow?.sourceId === p.id ? 'i' : 'o'}</text>
            </g>
          )}
        </g>
      );
    }),
    ...net.transitions.map((t) => {
      const c = layout.pos(t.id) ?? t;
      // Beschriftetes Workflownetz: λ(t) im Kasten, Bezeichner darunter
      const texts = transitionTexts(net, t);
      const box = transitionBox(texts.inside);
      const firstLineY = (-(box.lines.length - 1) * LABEL_LINE_HEIGHT) / 2;
      const cls = ['node', 'transition'];
      if (selectedId === t.id) cls.push('selected');
      if (hover === t.id) cls.push('hover');
      if (enabledSet.has(t.id)) cls.push('enabled');
      if (anim?.event.transitionId === t.id) cls.push('firing');
      if (arcDraft?.target === t.id) cls.push('arc-target');
      return (
        <g
          key={t.id}
          className={cls.join(' ')}
          data-node-id={t.id}
          data-kind="transition"
          transform={`translate(${c.x},${c.y})`}
          onPointerEnter={() => setHover(t.id)}
          onPointerLeave={() => setHover((h) => (h === t.id ? null : h))}
        >
          {box.truncated && <title>{texts.inside}</title>}
          <rect className="shape" x={-box.hw} y={-box.hh} width={box.hw * 2} height={box.hh * 2} />
          <text className="t-label">
            {box.lines.map((line, i) => (
              <tspan key={i} x={0} y={firstLineY + i * LABEL_LINE_HEIGHT}>
                {line}
              </tspan>
            ))}
          </text>
          {texts.below && (
            <text className="label" y={box.hh + 5}>
              {texts.below}
            </text>
          )}
          {t.pinned && <rect className="pin" x={box.hw - 7} y={-box.hh + 2} width={5} height={5} shapeRendering="crispEdges" />}
        </g>
      );
    }),
  ];

  const draftLine = arcDraft
    ? (() => {
        const from = layout.pos(arcDraft.from);
        if (!from) return null;
        const to = arcDraft.target ? layout.pos(arcDraft.target) ?? arcDraft.to : arcDraft.to;
        return <line className="arc-draft no-export" x1={from.x} y1={from.y} x2={to.x} y2={to.y} />;
      })()
    : null;

  const flying = anim ? <FlyingTokens anim={anim} layout={layout} net={net} /> : null;

  const gridSize = 24 * view.k;
  const cursor = panning ? 'grabbing' : mode === 'edit' && (tool === 'place' || tool === 'transition') ? 'copy' : mode === 'edit' && tool === 'arc' ? 'crosshair' : 'default';

  return (
    <div
      ref={containerRef}
      className="canvas"
      onScroll={(e) => {
        // Die Zeichenfläche wird nie per Scrollen verschoben (nur per Ansicht/Pan)
        e.currentTarget.scrollLeft = 0;
        e.currentTarget.scrollTop = 0;
      }}
      data-mode={frozen ? 'frozen' : mode}
      style={{ backgroundSize: `${gridSize}px ${gridSize}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
    >
      <svg
        ref={svgRef}
        className="pm-net"
        style={{ cursor }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => endPointer(e)}
        onPointerCancel={(e) => endPointer(e, true)}
        onDoubleClick={onDoubleClick}
        onContextMenu={(e) => e.preventDefault()}
        role="application"
        aria-label={`Petrinetz ${net.name}: ${net.places.length} Stellen, ${net.transitions.length} Transitionen`}
      >
        <style>{CANVAS_CSS}</style>
        <g ref={worldRef} transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
          <g className="layer arcs">{arcLines}</g>
          <g className="layer nodes">{nodes}</g>
          <g className="layer arc-tops">{arcTops}</g>
          {draftLine}
          {flying}
        </g>
      </svg>
      {net.places.length + net.transitions.length === 0 && (
        <div className="canvas-empty">
          <p className="pixel-heading">Leeres Netz</p>
          <p>
            Wähle <kbd>P</kbd> für Stellen, <kbd>T</kbd> für Transitionen und <kbd>A</kbd> für Kanten – oder schreibe die
            Tupel-Notation rechts in das Textfeld.
          </p>
        </div>
      )}
      <div className="zoom-controls">
        <button className="icon-btn" onClick={() => zoomAt(1.2)} title="Vergrößern" aria-label="Vergrößern">
          +
        </button>
        <span className="zoom-level">{Math.round(view.k * 100)}%</span>
        <button className="icon-btn" onClick={() => zoomAt(1 / 1.2)} title="Verkleinern" aria-label="Verkleinern">
          −
        </button>
        <button
          className="icon-btn"
          onClick={() => {
            userViewRef.current = false;
            fit();
          }}
          title="Einpassen (0)"
          aria-label="Netz einpassen"
        >
          ⤢
        </button>
      </div>
      {renaming && mode === 'edit' && (
        <InlineRename
          key={renaming}
          id={renaming}
          net={net}
          layout={layout}
          view={view}
          onDone={() => setRenaming(null)}
        />
      )}
      {children}
    </div>
  );
}

function FlyingTokens({ anim, layout, net }: { anim: { event: FireEvent; start: number }; layout: ForceLayout; net: ReturnType<typeof useActiveNet> }) {
  const t = Math.min(1, (performance.now() - anim.start) / FIRE_MS);
  const tid = anim.event.transitionId;
  const tc = layout.pos(tid);
  if (!tc) return null;
  const blocks: Pt[] = [];
  const spread = (i: number, n: number) => (i - (n - 1) / 2) * 9;
  if (t < 0.5) {
    const u = easeInOut(t / 0.5);
    for (const a of net.arcs) {
      if (a.target !== tid) continue;
      const pc = layout.pos(a.source);
      if (!pc) continue;
      const n = Math.min(a.weight, 4);
      for (let i = 0; i < n; i++) blocks.push({ x: pc.x + (tc.x - pc.x) * u + spread(i, n), y: pc.y + (tc.y - pc.y) * u });
    }
  } else {
    const u = easeInOut((t - 0.5) / 0.5);
    for (const a of net.arcs) {
      if (a.source !== tid) continue;
      const pc = layout.pos(a.target);
      if (!pc) continue;
      const n = Math.min(a.weight, 4);
      for (let i = 0; i < n; i++) blocks.push({ x: tc.x + (pc.x - tc.x) * u + spread(i, n), y: tc.y + (pc.y - tc.y) * u });
    }
  }
  return (
    <g className="flying no-export" pointerEvents="none">
      {blocks.map((b, i) => (
        <FlyingBlock key={i} x={b.x} y={b.y} />
      ))}
    </g>
  );
}

/**
 * Eingabefeld direkt auf dem Canvas: bei Transitionen über dem Kasten,
 * bei Stellen an der Position der Beschriftung unter dem Kreis.
 * Enter übernimmt, Esc bricht ab, Klick daneben übernimmt ebenfalls.
 */
function InlineRename({
  id,
  net,
  layout,
  view,
  onDone,
}: {
  id: string;
  net: ReturnType<typeof useActiveNet>;
  layout: ForceLayout;
  view: View;
  onDone: () => void;
}) {
  const node = net.places.find((p) => p.id === id) ?? net.transitions.find((t) => t.id === id);
  const isPlace = net.places.some((p) => p.id === id);
  const [value, setValue] = useState(node?.name ?? '');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef(false);

  useEffect(() => {
    // preventScroll: sonst schiebt der Browser die Zeichenfläche zur Seite
    inputRef.current?.focus({ preventScroll: true });
    inputRef.current?.select();
  }, []);

  const c = layout.pos(id);
  const shape = layout.shape(id);
  if (!node || !c || !shape) return null;

  const finish = (commit: boolean, closeOnError = false) => {
    if (doneRef.current) return;
    if (commit && value.trim() !== node.name) {
      const err = useStore.getState().rename(id, value);
      if (err && !closeOnError) {
        setError(err);
        inputRef.current?.focus({ preventScroll: true });
        return;
      }
      if (err) useStore.getState().toast(`Name nicht geändert: ${err}`, 'error');
    }
    doneRef.current = true;
    onDone();
  };

  // Bezeichner steht unter dem Knoten: bei Stellen und bei Transitionen beschrifteter Workflownetze
  const nameBelow = isPlace || !!transitionTexts(net, node as Transition).below;
  const width = Math.max(110, (nameBelow ? 90 : shape.hw * 2 + 24) * view.k);
  const cx = c.x * view.k + view.x;
  const cy = (nameBelow ? c.y + shape.hh + 14 : c.y) * view.k + view.y;

  return (
    <div className="inline-rename" style={{ left: cx - width / 2, top: cy - 15, width }}>
      <input
        ref={inputRef}
        value={value}
        aria-label={isPlace ? 'Name der Stelle' : 'Name der Transition'}
        aria-invalid={!!error}
        spellCheck={false}
        onChange={(e) => {
          setValue(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') finish(true);
          if (e.key === 'Escape') finish(false);
        }}
        onBlur={() => finish(true, true)}
        onPointerDown={(e) => e.stopPropagation()}
      />
      {error && <div className="inline-rename-error">{error}</div>}
    </div>
  );
}
