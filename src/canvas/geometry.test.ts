import { describe, expect, it } from 'vitest';
import { arcGeometry, distToSegment, PLACE_SHAPE, placeWeightLabels } from './geometry';

describe('Platzierung der Kantengewichte', () => {
  it('weicht einer fremden Kante aus, die durch die Mitte läuft', () => {
    // Gewichtete Kante waagerecht, fremde Kante senkrecht genau durch die Mitte
    const geo = arcGeometry({ x: 0, y: 0 }, PLACE_SHAPE, { x: 200, y: 0 }, PLACE_SHAPE, 0);
    const other = { id: 'other', a: { x: 100, y: -100 }, b: { x: 100, y: 100 } };
    const pos = placeWeightLabels([{ id: 'w', geo }], [other], []).get('w')!;
    expect(distToSegment(pos, other.a, other.b)).toBeGreaterThanOrEqual(10);
  });

  it('zwei Gewichte landen nicht auf derselben Stelle', () => {
    const g1 = arcGeometry({ x: 0, y: 0 }, PLACE_SHAPE, { x: 200, y: 0 }, PLACE_SHAPE, 0);
    const g2 = arcGeometry({ x: 0, y: 2 }, PLACE_SHAPE, { x: 200, y: 2 }, PLACE_SHAPE, 0);
    const pos = placeWeightLabels([{ id: 'a', geo: g1 }, { id: 'b', geo: g2 }], [], []);
    const [p, q] = [pos.get('a')!, pos.get('b')!];
    expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThanOrEqual(20);
  });

  it('ohne Hindernis bleibt das Gewicht in der Mitte', () => {
    const geo = arcGeometry({ x: 0, y: 0 }, PLACE_SHAPE, { x: 200, y: 0 }, PLACE_SHAPE, 0);
    expect(placeWeightLabels([{ id: 'w', geo }], [], []).get('w')).toEqual(geo.label);
  });
});
