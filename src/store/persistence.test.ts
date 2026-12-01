import { describe, expect, it } from 'vitest';
import { EXAMPLES, buildExample, exampleByKey } from '../model/examples';
import { serializeNet } from '../model/serialize';
import { exportPayload, normalizeNet, parseImport } from './persistence';

describe('Import/Export', () => {
  it('exportiert und importiert verlustfrei', () => {
    const nets = EXAMPLES.map(buildExample);
    const { nets: back, skipped } = parseImport(exportPayload(nets));
    expect(skipped).toBe(0);
    expect(back.map((n) => serializeNet(n))).toEqual(nets.map((n) => serializeNet(n)));
    expect(back[0].places[0].x).toBe(nets[0].places[0].x);
  });

  it('akzeptiert ein einzelnes Netz-Objekt', () => {
    const net = buildExample(exampleByKey('erzeuger'));
    expect(parseImport(JSON.stringify(net)).nets).toHaveLength(1);
  });

  it('repariert doppelte/ungültige Namen und verwirft kaputte Kanten', () => {
    const net = normalizeNet({
      name: 'x',
      places: [
        { id: 'a', name: 'p', tokens: -3 },
        { id: 'b', name: 'p', tokens: 2 },
        { id: 'c', name: '1bad' },
      ],
      transitions: [{ id: 't', name: 'T' }],
      arcs: [
        { source: 'a', target: 't', weight: 2 },
        { source: 'a', target: 'b', weight: 1 }, // Stelle → Stelle
        { source: 'zz', target: 't', weight: 1 }, // unbekannt
        { source: 't', target: 'b', weight: 0 }, // Gewicht 0
      ],
    })!;
    expect(net.places.map((p) => p.name)).toEqual(['p', 'p_2', 'p3']);
    expect(net.places[0].tokens).toBe(0);
    expect(net.arcs).toHaveLength(1);
  });

  it('lehnt Nicht-JSON und leere Dateien verständlich ab', () => {
    expect(() => parseImport('kein json')).toThrow(/JSON/);
    expect(() => parseImport('{"foo": 1}')).toThrow(/kein Petrinetz/);
  });
});
