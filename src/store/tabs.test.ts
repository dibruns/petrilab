import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyNet } from '../model/netOps';
import { STORAGE_KEY, type PersistedState } from './persistence';

/**
 * Zwei Tabs: Ein storage-Ereignis mit dem Stand eines anderen Tabs landet im Store
 * und löst selbst kein Speichern aus (keine Ping-Pong-Schleife).
 * Die Tests laufen ohne Browser, daher wird localStorage nachgebildet.
 */
const setItem = vi.fn();
const fakeStorage = { getItem: () => null, setItem, removeItem: () => {}, clear: () => {}, key: () => null, length: 0 };

let store: typeof import('./store');

beforeAll(async () => {
  vi.stubGlobal('localStorage', fakeStorage);
  vi.useFakeTimers();
  store = await import('./store');
});
afterAll(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  vi.advanceTimersByTime(1000); // ausstehendes Speichern aus dem vorigen Test abschließen
  setItem.mockClear();
});

function otherTab(names: string[], activeIndex = 0): { text: string; ids: string[] } {
  const nets = names.map((n) => createEmptyNet(n));
  const state: PersistedState = { version: 1, nets, activeId: nets[activeIndex].id, settings: store.useStore.getState().settings };
  return { text: JSON.stringify(state), ids: nets.map((n) => n.id) };
}

describe('Netze aus einem anderen Tab', () => {
  it('übernimmt den neuen Stand und speichert dabei nicht', () => {
    const { text, ids } = otherTab(['Alpha', 'Beta']);
    expect(store.applyExternalState(text)).toBe(true);
    const s = store.useStore.getState();
    expect(s.order).toEqual(ids);
    expect(s.order.map((id) => s.nets[id].name)).toEqual(['Alpha', 'Beta']);
    expect(s.activeId).toBe(ids[0]); // das bisher aktive Netz gibt es nicht mehr
    expect(s.toasts.some((t) => t.text === 'Netze wurden in einem anderen Tab geändert und übernommen.')).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('behält das aktive Netz, wenn es im neuen Stand noch existiert', () => {
    const first = otherTab(['Alpha', 'Beta']);
    store.applyExternalState(first.text);
    store.useStore.getState().openNet(first.ids[1]);
    vi.advanceTimersByTime(1000);
    // Der andere Tab legt ein Netz an, Beta bleibt unverändert
    const s0 = store.useStore.getState();
    const extra = createEmptyNet('Gamma');
    const text = JSON.stringify({ version: 1, nets: [s0.nets[first.ids[0]], s0.nets[first.ids[1]], extra], activeId: first.ids[0], settings: s0.settings });
    setItem.mockClear();
    store.applyExternalState(text);
    const s = store.useStore.getState();
    expect(s.activeId).toBe(first.ids[1]);
    expect(s.order).toHaveLength(3);
    vi.advanceTimersByTime(1000);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('setzt einen Graph-Aufbau für ein verschwundenes Netz zurück und verwirft ungültige Daten', () => {
    const { text, ids } = otherTab(['Alpha']);
    store.useStore.setState({ build: { netId: 'weg', netKey: '', kind: 'reachability', nodes: [], edges: [], current: null } });
    store.applyExternalState(text);
    expect(store.useStore.getState().build).toBeNull();
    expect(store.applyExternalState('kein JSON')).toBe(false);
    expect(store.applyExternalState(null)).toBe(false);
    expect(store.useStore.getState().order).toEqual(ids);
  });

  it('meldet bei schnell aufeinanderfolgenden Änderungen nur einmal', () => {
    vi.advanceTimersByTime(10000);
    const count = () => store.useStore.getState().toasts.filter((t) => t.text.includes('anderen Tab')).length;
    store.useStore.setState({ toasts: [] });
    for (let i = 0; i < 5; i++) {
      store.applyExternalState(otherTab(['Alpha']).text);
      vi.advanceTimersByTime(300);
    }
    expect(count()).toBe(1);
  });

  it('ein Speicherfehler bleibt sichtbar, bis wieder gespeichert werden kann', () => {
    setItem.mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    const s = store.useStore.getState();
    s.renameNet(s.activeId, 'Voll');
    vi.advanceTimersByTime(1000);
    expect(store.useStore.getState().saveFailed).toBe(true);
    // weitere Änderung, weiterhin voll: Hinweis bleibt
    store.useStore.getState().renameNet(s.activeId, 'Immer noch voll');
    vi.advanceTimersByTime(1000);
    expect(store.useStore.getState().saveFailed).toBe(true);
    // Speicher wieder frei: „Erneut versuchen“ hebt den Hinweis auf
    setItem.mockImplementation(() => {});
    expect(store.saveNow()).toBe(true);
    expect(store.useStore.getState().saveFailed).toBe(false);
    setItem.mockReset();
  });

  it('Gegenprobe: eine normale Änderung wird weiterhin gespeichert', () => {
    const s = store.useStore.getState();
    s.renameNet(s.activeId, 'Umbenannt');
    vi.advanceTimersByTime(1000);
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(setItem.mock.calls[0][0]).toBe(STORAGE_KEY);
  });
});
