/**
 * Pixel-Erlenmeyerkolben (PetriLab): grüne Flüssigkeit mit einer roten Marke
 * als Redstone-Block – Pixel-Stil als dezente Minecraft-Anspielung.
 */

type Px = [number, number];

const span = (y: number, x0: number, x1: number): Px[] => Array.from({ length: x1 - x0 + 1 }, (_, i) => [x0 + i, y] as Px);

/** Glas-Umriss */
const FLASK_GLASS: Px[] = [
  [6, 2], [9, 2], [6, 3], [9, 3], [6, 4], [9, 4],
  [5, 5], [10, 5], [5, 6], [10, 6],
  [4, 7], [11, 7], [4, 8], [11, 8],
  [3, 9], [12, 9], [3, 10], [12, 10],
  [2, 11], [13, 11], [2, 12], [13, 12],
  ...span(13, 2, 13),
];
/** Korken */
const FLASK_CORK: Px[] = span(1, 6, 9);
/** Flüssigkeitsoberfläche (heller) */
const FLASK_SURFACE: Px[] = span(8, 5, 10);
/** Flüssigkeit */
const FLASK_LIQUID: Px[] = [...span(9, 4, 11), ...span(10, 4, 11), ...span(11, 3, 12), ...span(12, 3, 12)];
/** Marke (Redstone) und eine Luftblase */
const FLASK_TOKEN: Px[] = [[6, 10], [7, 10], [6, 11], [7, 11]];
const FLASK_BUBBLE: Px[] = [[10, 10]];

export function Logo({ size = 28 }: { size?: number }) {
  const layer = (px: Px[], fill: string, key: string) =>
    px.map(([x, y], i) => <rect key={`${key}${i}`} x={x} y={y} width={1} height={1} fill={fill} />);
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true">
      {layer(FLASK_LIQUID, 'var(--accent)', 'l')}
      {layer(FLASK_SURFACE, 'var(--c-enabled-glow)', 's')}
      {layer(FLASK_TOKEN, 'var(--token)', 't')}
      {layer(FLASK_BUBBLE, 'var(--panel)', 'b')}
      {layer(FLASK_GLASS, 'var(--muted)', 'g')}
      {layer(FLASK_CORK, 'var(--wood)', 'c')}
    </svg>
  );
}
