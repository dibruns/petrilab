import { uid } from '../model/ids';
import { sanitizeNet } from '../model/netOps';
import { isValidIdentifier } from '../model/parser';
import type { Arc, PetriNet, Place, Transition } from '../model/types';

export const STORAGE_KEY = 'petrilab:v1';
/** Grenzen für die Breite der rechten Spalte (Werkbank) */
export const MIN_SIDEBAR = 320;
export const MAX_SIDEBAR = 760;
/** Frühere Speicherschlüssel; werden beim ersten Start gelesen, aber nie gelöscht. */
const LEGACY_KEYS = ['petrimine:v1'];
export const EXPORT_FORMAT = 'petrilab';
export const EXPORT_VERSION = 1;

export type ThemePref = 'system' | 'light' | 'dark';

export interface Settings {
  theme: ThemePref;
  autoLayout: boolean;
  animations: boolean;
  libraryOpen: boolean;
  /** Lösungen in den Rechnern sofort zeigen statt erst auf Knopfdruck */
  revealSolutions: boolean;
  /** Inzidenzmatrix mit Stellen als Zeilen (statt Transitionen); beide Konventionen sind verbreitet */
  matrixRowsPlaces: boolean;
  /** Breite der rechten Spalte (Werkbank) in px */
  sidebarWidth: number;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  autoLayout: true,
  animations: true,
  // Auf schmalen Bildschirmen startet die Bibliothek eingeklappt
  libraryOpen: typeof window === 'undefined' || window.innerWidth > 820,
  revealSolutions: false,
  matrixRowsPlaces: false,
  sidebarWidth: 384,
};

export interface PersistedState {
  version: 1;
  nets: PetriNet[];
  activeId: string;
  settings: Settings;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const str = (v: unknown, fallback = '') => (typeof v === 'string' ? v : fallback);

/**
 * Überführt beliebiges JSON in ein gültiges Netz oder liefert null.
 * Doppelte oder ungültige Namen werden repariert statt abgelehnt.
 */
export function normalizeNet(raw: unknown): PetriNet | null {
  if (!isObj(raw)) return null;
  if (!Array.isArray(raw.places) || !Array.isArray(raw.transitions) || !Array.isArray(raw.arcs)) return null;
  const used = new Set<string>();
  const ids = new Set<string>();
  const fixName = (name: string, fallback: string) => {
    let n = isValidIdentifier(name) ? name : fallback;
    let i = 2;
    const base = n;
    while (used.has(n)) n = `${base}_${i++}`;
    used.add(n);
    return n;
  };
  const fixId = (id: unknown, prefix: string) => {
    let s = str(id);
    if (!s || ids.has(s)) s = uid(prefix);
    ids.add(s);
    return s;
  };

  const places: Place[] = [];
  raw.places.forEach((p, i) => {
    if (!isObj(p)) return;
    places.push({
      id: fixId(p.id, 'p'),
      name: fixName(str(p.name), `p${i + 1}`),
      tokens: Math.max(0, Math.floor(num(p.tokens))),
      x: num(p.x, Math.cos(i) * 150),
      y: num(p.y, Math.sin(i) * 150),
      pinned: p.pinned === true || undefined,
    });
  });
  const transitions: Transition[] = [];
  raw.transitions.forEach((t, i) => {
    if (!isObj(t)) return;
    transitions.push({
      id: fixId(t.id, 't'),
      name: fixName(str(t.name), `t${i + 1}`),
      label: typeof t.label === 'string' && t.label ? t.label : undefined,
      x: num(t.x, Math.cos(i + 0.5) * 150),
      y: num(t.y, Math.sin(i + 0.5) * 150),
      pinned: t.pinned === true || undefined,
    });
  });
  const arcs: Arc[] = [];
  for (const a of raw.arcs) {
    if (!isObj(a)) continue;
    const source = str(a.source);
    const target = str(a.target);
    const weight = Math.floor(num(a.weight, 1));
    if (!source || !target || weight < 1) continue;
    arcs.push({ id: `${source}->${target}`, source, target, weight });
  }
  const now = Date.now();
  return sanitizeNet({
    id: str(raw.id) || uid('net'),
    name: str(raw.name, 'Importiertes Netz').slice(0, 120) || 'Importiertes Netz',
    description: typeof raw.description === 'string' ? raw.description : undefined,
    places,
    transitions,
    arcs,
    workflow:
      isObj(raw.workflow) && typeof raw.workflow.sourceId === 'string' && typeof raw.workflow.sinkId === 'string'
        ? { sourceId: raw.workflow.sourceId, sinkId: raw.workflow.sinkId }
        : undefined,
    activities: Array.isArray(raw.activities) ? raw.activities.filter((a): a is string => typeof a === 'string' && !!a) : undefined,
    createdAt: num(raw.createdAt, now),
    updatedAt: num(raw.updatedAt, now),
  });
}

/** Liest eine Import-Datei: einzelnes Netz oder PetriLab-Export mit mehreren Netzen. */
export function parseImport(text: string): { nets: PetriNet[]; skipped: number } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Die Datei enthält kein gültiges JSON.');
  }
  const list: unknown[] = isObj(data) && Array.isArray(data.nets) ? data.nets : Array.isArray(data) ? data : [data];
  const nets = list.map(normalizeNet).filter((n): n is PetriNet => n !== null);
  if (nets.length === 0) throw new Error('In der Datei wurde kein Petrinetz gefunden.');
  return { nets, skipped: list.length - nets.length };
}

export function exportPayload(nets: PetriNet[]) {
  return JSON.stringify({ format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: new Date().toISOString(), nets }, null, 2);
}

/** Liest einen gespeicherten Stand aus seinem JSON-Text; null bei leerem oder ungültigem Text. */
export function parseState(text: string | null): PersistedState | null {
  if (!text) return null;
  try {
    const data = JSON.parse(text);
    if (!isObj(data) || !Array.isArray(data.nets)) return null;
    const nets = data.nets.map(normalizeNet).filter((n): n is PetriNet => n !== null);
    if (nets.length === 0) return null;
    const settings = { ...DEFAULT_SETTINGS, ...(isObj(data.settings) ? data.settings : {}) } as Settings;
    const activeId = nets.some((n) => n.id === data.activeId) ? String(data.activeId) : nets[0].id;
    return { version: 1, nets, activeId, settings };
  } catch {
    return null;
  }
}

export function loadState(): PersistedState | null {
  let text: string | null = null;
  try {
    // Fallback: Daten aus der Zeit, als die App noch „PetriMine“ hieß, übernehmen
    text = localStorage.getItem(STORAGE_KEY) ?? LEGACY_KEYS.map((k) => localStorage.getItem(k)).find(Boolean) ?? null;
  } catch {
    return null;
  }
  if (!text) return null;
  const state = parseState(text);
  if (state) return state;
  try {
    // Gültiges Format, nur ohne brauchbare Netze: nichts zu sichern
    const data = JSON.parse(text);
    if (isObj(data) && Array.isArray(data.nets)) return null;
    throw new Error('Ungültiges Format');
  } catch {
    // Beschädigte Daten nicht stillschweigend verwerfen: Sicherung anlegen.
    try {
      localStorage.setItem(`${STORAGE_KEY}:backup-${Date.now()}`, text);
    } catch {
      /* ignorieren */
    }
    return null;
  }
}

export function saveState(state: PersistedState): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}
