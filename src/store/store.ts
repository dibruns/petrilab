import { create } from 'zustand';
import { EXAMPLES, buildExample } from '../model/examples';
import type { BuildState } from '../model/graphBuilder';
import { uid } from '../model/ids';
import * as ops from '../model/netOps';
import { isValidIdentifier, type ParsedNet } from '../model/parser';
import { fire as fireT, fireSequence, initialMarking, isEnabled } from '../model/semantics';
import type { Marking, Mode, PetriNet, Selection, Tool } from '../model/types';
import { DEFAULT_SETTINGS, loadState, parseState, saveState, STORAGE_KEY, type Settings } from './persistence';

const HISTORY_LIMIT = 100;

export interface FireEvent {
  seq: number;
  transitionId: string;
  before: Marking;
}

export interface SimState {
  marking: Marking;
  trace: string[];
  history: Marking[];
  lastFire: FireEvent | null;
}

export interface Toast {
  id: string;
  text: string;
  kind: 'info' | 'error';
}

export type InspectorTab = 'element' | 'analysis';

export type GraphView = 'solution' | 'build';

/** Hauptfläche geteilt: links das Netz, rechts der selbst aufgebaute Graph. */
export const selectSplit = (s: { sideView: SideView; graphView: GraphView }) => s.sideView === 'graph' && s.graphView === 'build';

/** Ansichten der rechten Spalte (Werkbank). */
export type SideView = 'netz' | 'rechnen' | 'graph' | 'invarianten';
export const SIDE_VIEWS: SideView[] = ['netz', 'rechnen', 'graph', 'invarianten'];

function viewFromHash(): SideView {
  if (typeof location === 'undefined') return 'netz';
  const h = location.hash.replace(/^#\/?/, '');
  return (SIDE_VIEWS as string[]).includes(h) ? (h as SideView) : 'netz';
}

interface StoreState {
  nets: Record<string, PetriNet>;
  order: string[];
  activeId: string;
  settings: Settings;
  past: PetriNet[];
  future: PetriNet[];
  mode: Mode;
  tool: Tool;
  selection: Selection | null;
  sim: SimState;
  focusRequest: { field: 'name' | 'weight' | 'tokens'; nonce: number } | null;
  inspectorTab: InspectorTab;
  sideView: SideView;
  /** Reiter „Graph“: Lösung ansehen oder selbst aufbauen (teilt dann die Hauptfläche) */
  graphView: GraphView;
  /** angefangener Aufbau eines Erreichbarkeits-/Überdeckungsgraphen */
  build: BuildState | null;
  /** Großansicht beim Selbstaufbau: Netz ausgeblendet, Graph über die ganze Hauptfläche */
  buildWide: boolean;
  fitNonce: number;
  toasts: Toast[];
  saveFailed: boolean;
  /** Der Notationstext ist fehlerhaft: Graph und Analyse zeigen den letzten gültigen Stand */
  notationError: boolean;
}

interface StoreActions {
  /* Bearbeiten (mit Undo) */
  commit: (fn: (net: PetriNet) => PetriNet) => void;
  undo: () => void;
  redo: () => void;
  addPlaceAt: (x: number, y: number) => void;
  addTransitionAt: (x: number, y: number) => void;
  addArc: (source: string, target: string) => void;
  setArcWeight: (id: string, w: number) => void;
  setTokens: (placeId: string, n: number) => void;
  rename: (id: string, name: string) => string | null;
  togglePin: (id: string) => void;
  setWorkflowRole: (placeId: string, role: 'i' | 'o' | null) => void;
  setTransitionLabel: (transitionId: string, label: string) => string | null;
  deleteSelection: () => void;
  applyNotation: (parsed: ParsedNet) => void;
  renameNet: (id: string, name: string) => void;
  setDescription: (text: string) => void;
  /* Ohne Undo */
  syncPositions: (netId: string, pos: Map<string, { x: number; y: number }>) => void;
  /* UI */
  setTool: (tool: Tool) => void;
  setMode: (mode: Mode) => void;
  select: (sel: Selection | null, opts?: { focus?: 'name' | 'weight' | 'tokens' }) => void;
  setInspectorTab: (tab: InspectorTab) => void;
  setNotationError: (notationError: boolean) => void;
  setSideView: (view: SideView) => void;
  setGraphView: (view: GraphView) => void;
  setBuild: (build: BuildState | null) => void;
  setBuildWide: (wide: boolean) => void;
  requestFit: () => void;
  updateSettings: (patch: Partial<Settings>) => void;
  toast: (text: string, kind?: Toast['kind']) => void;
  dismissToast: (id: string) => void;
  /* Simulation */
  fire: (transitionId: string) => boolean;
  stepBack: () => void;
  resetSim: () => void;
  playSequence: (sequence: string[]) => void;
  adoptMarking: () => void;
  /* Bibliothek */
  newNet: () => void;
  openNet: (id: string) => void;
  duplicateNet: (id: string) => void;
  deleteNet: (id: string) => void;
  /** Alle eigenen Netze löschen; übrig bleibt ein leeres neues Netz. */
  deleteAllNets: () => void;
  openExample: (key: string) => void;
  importNets: (nets: PetriNet[]) => void;
}

export type Store = StoreState & StoreActions;

const emptySim = (net: PetriNet): SimState => ({ marking: initialMarking(net), trace: [], history: [], lastFire: null });

function initialState(): Pick<StoreState, 'nets' | 'order' | 'activeId' | 'settings'> {
  const saved = loadState();
  if (saved) {
    return {
      nets: Object.fromEntries(saved.nets.map((n) => [n.id, n])),
      order: saved.nets.map((n) => n.id),
      activeId: saved.activeId,
      settings: saved.settings,
    };
  }
  // Erster Start: leeres Netz; Beispiele liegen in der Bibliothek bereit.
  const first = ops.createEmptyNet('Mein erstes Netz');
  return { nets: { [first.id]: first }, order: [first.id], activeId: first.id, settings: DEFAULT_SETTINGS };
}

/** Beim Rückgängig-Machen sollen Knoten nicht an alte Positionen springen. */
function keepPositions(restored: PetriNet, current: PetriNet): PetriNet {
  const pos = new Map<string, { x: number; y: number }>();
  for (const n of [...current.places, ...current.transitions]) pos.set(n.id, { x: n.x, y: n.y });
  return ops.updatePositions(restored, pos);
}

const init = initialState();

export const useStore = create<Store>()((set, get) => {
  const active = () => get().nets[get().activeId];
  const putActive = (net: PetriNet) => set((s) => ({ nets: { ...s.nets, [net.id]: net } }));
  const switchTo = (id: string) => {
    const net = get().nets[id];
    set({ activeId: id, past: [], future: [], selection: null, mode: 'edit', tool: 'select', sim: emptySim(net), fitNonce: get().fitNonce + 1 });
  };

  return {
    ...init,
    past: [],
    future: [],
    mode: 'edit',
    tool: 'select',
    selection: null,
    sim: emptySim(init.nets[init.activeId]),
    focusRequest: null,
    inspectorTab: 'element',
    sideView: viewFromHash(),
    graphView: 'build',
    build: null,
    buildWide: false,
    fitNonce: 0,
    toasts: [],
    saveFailed: false,
    notationError: false,

    commit: (fn) => {
      const cur = active();
      const next = fn(cur);
      if (next === cur) return;
      set((s) => ({
        nets: { ...s.nets, [cur.id]: { ...next, updatedAt: Date.now() } },
        past: [...s.past.slice(-HISTORY_LIMIT + 1), cur],
        future: [],
      }));
    },
    undo: () => {
      const { past, mode } = get();
      if (mode === 'simulate') return get().stepBack();
      if (!past.length) return;
      const cur = active();
      const prev = keepPositions(past[past.length - 1], cur);
      set((s) => ({ past: s.past.slice(0, -1), future: [cur, ...s.future], selection: null }));
      putActive(prev);
    },
    redo: () => {
      const { future, mode } = get();
      if (mode === 'simulate' || !future.length) return;
      const cur = active();
      const next = keepPositions(future[0], cur);
      set((s) => ({ future: s.future.slice(1), past: [...s.past, cur], selection: null }));
      putActive(next);
    },

    addPlaceAt: (x, y) => {
      let id = '';
      get().commit((n) => {
        const r = ops.addPlace(n, x, y);
        id = r.id;
        return r.net;
      });
      set({ selection: { kind: 'place', id }, inspectorTab: 'element' });
    },
    addTransitionAt: (x, y) => {
      let id = '';
      get().commit((n) => {
        const r = ops.addTransition(n, x, y);
        id = r.id;
        return r.net;
      });
      set({ selection: { kind: 'transition', id }, inspectorTab: 'element' });
    },
    addArc: (source, target) => {
      const r = ops.addArc(active(), source, target);
      if (!r.ok) return get().toast(r.error, 'error');
      get().commit(() => r.net);
      set({ selection: { kind: 'arc', id: r.id }, inspectorTab: 'element' });
    },
    setArcWeight: (id, w) => {
      get().commit((n) => ops.setArcWeight(n, id, w));
      if (w <= 0) set({ selection: null });
    },
    setTokens: (placeId, n) => get().commit((net) => ops.setTokens(net, placeId, n)),
    rename: (id, name) => {
      const r = ops.renameNode(active(), id, name);
      if (!r.ok) return r.error;
      get().commit(() => r.net);
      return null;
    },
    setWorkflowRole: (placeId, role) => get().commit((n) => ops.setWorkflowRole(n, placeId, role)),
    setTransitionLabel: (transitionId, label) => {
      const l = label.trim();
      if (l && l !== 'τ' && l !== 'tau' && !isValidIdentifier(l)) {
        return 'Aktivitäten sind Bezeichner: Buchstabe oder _ am Anfang, dann Buchstaben, Ziffern, _ oder \'. Für stille Transitionen τ eingeben.';
      }
      get().commit((n) => ops.setTransitionLabel(n, transitionId, l));
      return null;
    },
    togglePin: (id) => {
      const node = ops.findNode(active(), id);
      if (node) get().commit((n) => ops.setPinned(n, id, !node.pinned));
    },
    deleteSelection: () => {
      const sel = get().selection;
      if (!sel || get().mode !== 'edit') return;
      get().commit((n) => (sel.kind === 'arc' ? ops.deleteArc(n, sel.id) : ops.deleteNode(n, sel.id)));
      set({ selection: null });
    },
    applyNotation: (parsed) => {
      get().commit((n) => ops.applyParsed(n, parsed));
      const sel = get().selection;
      if (sel && sel.kind !== 'arc' && !ops.findNode(active(), sel.id)) set({ selection: null });
      if (sel && sel.kind === 'arc' && !active().arcs.some((a) => a.id === sel.id)) set({ selection: null });
      if (get().mode === 'simulate') set({ sim: emptySim(active()) });
    },
    renameNet: (id, name) => {
      const net = get().nets[id];
      const trimmed = name.trim().slice(0, 120);
      if (!net || !trimmed || trimmed === net.name) return;
      set((s) => ({ nets: { ...s.nets, [id]: { ...net, name: trimmed, updatedAt: Date.now() } } }));
    },
    setDescription: (text) => {
      const net = active();
      set((s) => ({ nets: { ...s.nets, [net.id]: { ...net, description: text || undefined, updatedAt: Date.now() } } }));
    },

    syncPositions: (netId, pos) => {
      const net = get().nets[netId];
      if (!net) return;
      putActive(ops.updatePositions(net, pos));
    },

    setTool: (tool) => set({ tool, mode: 'edit' }),
    setMode: (mode) => {
      if (mode === get().mode) return;
      set({ mode, tool: 'select', sim: emptySim(active()), selection: mode === 'simulate' ? null : get().selection });
    },
    select: (selection, opts) =>
      set((s) => ({
        selection,
        inspectorTab: selection ? 'element' : s.inspectorTab,
        focusRequest: opts?.focus ? { field: opts.focus, nonce: (s.focusRequest?.nonce ?? 0) + 1 } : s.focusRequest,
      })),
    setInspectorTab: (inspectorTab) => set({ inspectorTab }),
    setNotationError: (notationError) => set({ notationError }),
    setGraphView: (graphView) => set({ graphView }),
    setBuild: (build) => set({ build }),
    setBuildWide: (buildWide) => set({ buildWide }),
    setSideView: (sideView) => {
      set({ sideView });
      // Adresse mitführen (ohne neuen Verlaufseintrag), funktioniert auch über file://
      try {
        history.replaceState(null, '', sideView === 'netz' ? location.pathname + location.search : `#/${sideView}`);
      } catch {
        /* ignorieren */
      }
    },
    requestFit: () => set((s) => ({ fitNonce: s.fitNonce + 1 })),
    updateSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
    toast: (text, kind = 'info') => {
      const id = uid('toast');
      set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, kind }] }));
      setTimeout(() => get().dismissToast(id), kind === 'error' ? 5000 : 2600);
    },
    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

    fire: (transitionId) => {
      const net = active();
      const { sim } = get();
      if (!isEnabled(net, sim.marking, transitionId)) return false;
      const marking = fireT(net, sim.marking, transitionId);
      set({
        sim: {
          marking,
          trace: [...sim.trace, transitionId],
          history: [...sim.history, sim.marking],
          lastFire: { seq: (sim.lastFire?.seq ?? 0) + 1, transitionId, before: sim.marking },
        },
      });
      return true;
    },
    stepBack: () => {
      const { sim } = get();
      if (!sim.history.length) return;
      set({
        sim: {
          marking: sim.history[sim.history.length - 1],
          trace: sim.trace.slice(0, -1),
          history: sim.history.slice(0, -1),
          lastFire: null,
        },
      });
    },
    resetSim: () => set({ sim: emptySim(active()) }),
    playSequence: (sequence) => {
      const net = active();
      const m0 = initialMarking(net);
      const { markings, firedCount } = fireSequence(net, m0, sequence);
      set({
        mode: 'simulate',
        tool: 'select',
        selection: null,
        sim: { marking: markings[markings.length - 1], trace: sequence.slice(0, firedCount), history: markings.slice(0, -1), lastFire: null },
      });
      if (firedCount < sequence.length) get().toast('Die Schaltfolge ließ sich nicht vollständig abspielen.', 'error');
    },
    adoptMarking: () => {
      const { sim } = get();
      const cur = active();
      const next = ops.setMarking(cur, sim.marking);
      set((s) => ({
        nets: { ...s.nets, [cur.id]: { ...next, updatedAt: Date.now() } },
        past: [...s.past.slice(-HISTORY_LIMIT + 1), cur],
        future: [],
      }));
      set({ sim: emptySim(active()) });
      get().toast('Aktuelle Markierung als m₀ übernommen.');
    },

    newNet: () => {
      const net = ops.createEmptyNet(uniqueNetName(get(), 'Neues Netz'));
      set((s) => ({ nets: { ...s.nets, [net.id]: net }, order: [net.id, ...s.order] }));
      switchTo(net.id);
    },
    openNet: (id) => {
      if (get().nets[id] && id !== get().activeId) switchTo(id);
    },
    duplicateNet: (id) => {
      const src = get().nets[id];
      if (!src) return;
      const now = Date.now();
      const copy = ops.cloneNet(src, { id: uid('net'), name: uniqueNetName(get(), `${src.name} (Kopie)`), createdAt: now, updatedAt: now });
      set((s) => ({ nets: { ...s.nets, [copy.id]: copy }, order: insertAfter(s.order, id, copy.id) }));
      switchTo(copy.id);
    },
    deleteNet: (id) => {
      const { order, activeId } = get();
      const rest = order.filter((x) => x !== id);
      const nets = { ...get().nets };
      delete nets[id];
      if (rest.length === 0) {
        const fresh = ops.createEmptyNet();
        nets[fresh.id] = fresh;
        rest.push(fresh.id);
      }
      set({ nets, order: rest });
      if (activeId === id) switchTo(rest[0]);
    },
    deleteAllNets: () => {
      const fresh = ops.createEmptyNet('Neues Netz');
      set({ nets: { [fresh.id]: fresh }, order: [fresh.id], build: null });
      switchTo(fresh.id);
    },
    openExample: (key) => {
      const ex = EXAMPLES.find((e) => e.key === key);
      if (!ex) return;
      const net = buildExample(ex);
      net.name = uniqueNetName(get(), ex.name);
      set((s) => ({ nets: { ...s.nets, [net.id]: net }, order: [net.id, ...s.order] }));
      switchTo(net.id);
    },
    importNets: (nets) => {
      if (!nets.length) return;
      const added: PetriNet[] = nets.map((n) => ({
        ...n,
        id: get().nets[n.id] ? uid('net') : n.id,
        name: n.name,
      }));
      set((s) => ({
        nets: { ...s.nets, ...Object.fromEntries(added.map((n) => [n.id, n])) },
        order: [...added.map((n) => n.id), ...s.order],
      }));
      switchTo(added[0].id);
    },
  };
});

function uniqueNetName(s: StoreState, base: string): string {
  const names = new Set(Object.values(s.nets).map((n) => n.name));
  if (!names.has(base)) return base;
  for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`;
}

function insertAfter(list: string[], after: string, id: string): string[] {
  const i = list.indexOf(after);
  return i === -1 ? [id, ...list] : [...list.slice(0, i + 1), id, ...list.slice(i + 1)];
}

export const useActiveNet = () => useStore((s) => s.nets[s.activeId]);

/* Persistenz: entprellt speichern, sobald sich Netze oder Einstellungen ändern. */
let saveTimer: ReturnType<typeof setTimeout> | undefined;
/** Während ein Stand aus einem anderen Tab übernommen wird, nicht speichern (sonst Ping-Pong zwischen Tabs). */
let applyingExternal = false;
/** Zeitpunkt des letzten Hinweises „in einem anderen Tab geändert“ – bei laufender Arbeit im anderen Tab nicht bei jedem Speichern melden */
let lastExternalToast = -Infinity;
useStore.subscribe((state, prev) => {
  if (applyingExternal) return;
  if (state.nets === prev.nets && state.order === prev.order && state.activeId === prev.activeId && state.settings === prev.settings) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = undefined;
    saveNow();
  }, 300);
});

/**
 * Speichert sofort und merkt sich das Ergebnis in `saveFailed`. Solange das Speichern
 * fehlschlägt, zeigt die App einen dauerhaften Hinweis (SaveFailedBanner); jede weitere
 * Änderung versucht es erneut.
 */
export function saveNow(): boolean {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const s = useStore.getState();
  const ok = saveState({ version: 1, nets: s.order.map((id) => s.nets[id]).filter(Boolean), activeId: s.activeId, settings: s.settings });
  if (ok === s.saveFailed) useStore.setState({ saveFailed: !ok });
  return ok;
}

/**
 * Übernimmt einen Stand, den ein anderer Tab gespeichert hat (storage-Ereignis):
 * nets, order und settings werden ersetzt, das aktive Netz bleibt, falls es noch
 * existiert. Bezieht sich etwas nur auf den alten Stand des aktiven Netzes (Undo,
 * Simulation, Auswahl, Graph-Aufbau), wird es zurückgesetzt. Löst selbst kein
 * Speichern aus. Liefert false, wenn der Text kein gültiger Stand ist.
 */
export function applyExternalState(text: string | null): boolean {
  const loaded = parseState(text);
  if (!loaded) return false;
  const s = useStore.getState();
  const nets = Object.fromEntries(loaded.nets.map((n) => [n.id, n]));
  const kept = nets[s.activeId] ? s.activeId : loaded.nets[0].id;
  const activeNet = nets[kept];
  const oldActive = s.nets[kept];
  const activeChanged = kept !== s.activeId || !oldActive || JSON.stringify(oldActive) !== JSON.stringify(activeNet);
  // Ein noch nicht gespeicherter eigener Stand ist jetzt veraltet und darf den neuen nicht überschreiben
  clearTimeout(saveTimer);
  saveTimer = undefined;
  applyingExternal = true;
  try {
    useStore.setState({
      nets,
      order: loaded.nets.map((n) => n.id),
      settings: loaded.settings,
      activeId: kept,
      build: s.build && nets[s.build.netId] ? s.build : null,
      ...(activeChanged
        ? { past: [], future: [], selection: null, mode: 'edit' as const, tool: 'select' as const, sim: emptySim(activeNet), fitNonce: s.fitNonce + 1 }
        : {}),
    });
  } finally {
    applyingExternal = false;
  }
  const now = Date.now();
  if (now - lastExternalToast > 5000) useStore.getState().toast('Netze wurden in einem anderen Tab geändert und übernommen.');
  lastExternalToast = now;
  return true;
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) applyExternalState(e.newValue);
  });
  window.addEventListener('beforeunload', () => {
    if (saveTimer === undefined) return; // nichts ausstehend
    clearTimeout(saveTimer);
    const s = useStore.getState();
    saveState({ version: 1, nets: s.order.map((id) => s.nets[id]).filter(Boolean), activeId: s.activeId, settings: s.settings });
  });
}
