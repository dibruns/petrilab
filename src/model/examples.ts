import { createEmptyNet, applyParsed, updatePositions } from './netOps';
import { parseNotation } from './parser';
import type { PetriNet } from './types';

export interface Example {
  key: string;
  name: string;
  description: string;
  notation: string;
  /** Handgesetzte Startpositionen (Weltkoordinaten); fehlende setzt das Layout. */
  layout?: Record<string, [number, number]>;
}

export const EXAMPLES: Example[] = [
  {
    key: 'fahrradverleih',
    name: 'Fahrradverleih',
    description: 'Zwei Leihräder pendeln zwischen Station, Ausleihe und Werkstatt. Stark zusammenhängend und free-choice; beschränkt (6 Markierungen), lebendig, verklemmungsfrei und reversibel, aber nicht terminiert.',
    notation:
      '({station, unterwegs, werkstatt}, {ausleihen, zurueckgeben, defekt_melden, reparieren}, (station, ausleihen) + (ausleihen, unterwegs) + (unterwegs, zurueckgeben) + (zurueckgeben, station) + (unterwegs, defekt_melden) + (defekt_melden, werkstatt) + (werkstatt, reparieren) + (reparieren, station), 2·station)',
    layout: {
      station: [-220, 0], ausleihen: [-80, -100], unterwegs: [60, 0], zurueckgeben: [-80, 0],
      defekt_melden: [160, 110], werkstatt: [20, 190], reparieren: [-160, 130],
    },
  },
  {
    key: 'erzeuger',
    name: 'Erzeuger / Verbraucher',
    description: 'Puffer mit Kapazität 2, modelliert über die Komplementstelle „frei“. Beschränkt, lebendig, reversibel.',
    notation:
      '({e_bereit, e_fertig, puffer, frei, v_bereit, v_fertig}, {produzieren, ablegen, entnehmen, verbrauchen}, (e_bereit, produzieren) + (produzieren, e_fertig) + (e_fertig, ablegen) + (frei, ablegen) + (ablegen, e_bereit) + (ablegen, puffer) + (puffer, entnehmen) + (v_bereit, entnehmen) + (entnehmen, frei) + (entnehmen, v_fertig) + (v_fertig, verbrauchen) + (verbrauchen, v_bereit), e_bereit + 2·frei + v_bereit)',
    layout: {
      e_bereit: [-300, -60], produzieren: [-380, 40], e_fertig: [-300, 140], ablegen: [-150, 40],
      puffer: [0, 100], frei: [0, -20], entnehmen: [150, 40],
      v_bereit: [300, -60], v_fertig: [300, 140], verbrauchen: [380, 40],
    },
  },
  {
    key: 'mutex',
    name: 'Wechselseitiger Ausschluss',
    description: 'Zwei Prozesse teilen sich einen kritischen Abschnitt über die Stelle „mutex“. Sicher und lebendig.',
    notation:
      '({leerlauf1, kritisch1, mutex, leerlauf2, kritisch2}, {betreten1, verlassen1, betreten2, verlassen2}, (leerlauf1, betreten1) + (mutex, betreten1) + (betreten1, kritisch1) + (kritisch1, verlassen1) + (verlassen1, leerlauf1) + (verlassen1, mutex) + (leerlauf2, betreten2) + (mutex, betreten2) + (betreten2, kritisch2) + (kritisch2, verlassen2) + (verlassen2, leerlauf2) + (verlassen2, mutex), leerlauf1 + mutex + leerlauf2)',
    layout: {
      leerlauf1: [-260, 0], betreten1: [-150, -90], kritisch1: [-60, 0], verlassen1: [-150, 90],
      mutex: [0, 0],
      leerlauf2: [260, 0], betreten2: [150, -90], kritisch2: [60, 0], verlassen2: [150, 90],
    },
  },
  {
    key: 'bestellung',
    name: 'Bestellprozess (Workflownetz)',
    description: 'Ein klassisches Workflownetz aus dem Process Mining mit AND-Split, AND-Join und XOR-Entscheidung. Sound.',
    notation:
      '({i, c1, c2, c3, c4, c5, c6, o}, {registrieren, lager_pruefen, bonitaet_pruefen, entscheiden, versenden, ablehnen, abrechnen}, (i, registrieren) + (registrieren, c1) + (registrieren, c2) + (c1, lager_pruefen) + (lager_pruefen, c3) + (c2, bonitaet_pruefen) + (bonitaet_pruefen, c4) + (c3, entscheiden) + (c4, entscheiden) + (entscheiden, c5) + (c5, versenden) + (versenden, c6) + (c6, abrechnen) + (abrechnen, o) + (c5, ablehnen) + (ablehnen, o), i, o)',
    layout: {
      i: [-480, 0], registrieren: [-390, 0], c1: [-300, -70], c2: [-300, 70],
      lager_pruefen: [-200, -70], bonitaet_pruefen: [-200, 70], c3: [-100, -70], c4: [-100, 70],
      entscheiden: [-10, 0], c5: [80, 0], versenden: [170, -70], ablehnen: [230, 70],
      c6: [260, -70], abrechnen: [350, -70], o: [440, 0],
    },
  },
];

/** Baut ein vollständiges Netz aus einem Beispiel. */
export function buildExample(ex: Example): PetriNet {
  const parsed = parseNotation(ex.notation);
  if (!parsed.ok) throw new Error(`Beispiel ${ex.key} ist fehlerhaft: ${parsed.error.message}`);
  const base = createEmptyNet(ex.name);
  let net = applyParsed({ ...base, description: ex.description }, parsed.net);
  if (ex.layout) {
    const pos = new Map<string, { x: number; y: number }>();
    for (const n of [...net.places, ...net.transitions]) {
      const p = ex.layout[n.name];
      if (p) pos.set(n.id, { x: p[0], y: p[1] });
    }
    net = updatePositions(net, pos);
  }
  return net;
}

export const exampleByKey = (key: string): Example => {
  const ex = EXAMPLES.find((e) => e.key === key);
  if (!ex) throw new Error(`Unbekanntes Beispiel: ${key}`);
  return ex;
};
