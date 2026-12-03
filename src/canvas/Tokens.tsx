import { memo } from 'react';

const S = 8; // Blockgröße in px

const LAYOUTS: Record<number, [number, number][]> = {
  1: [[0, 0]],
  2: [[-6, 0], [6, 0]],
  3: [[0, -6], [-6, 5], [6, 5]],
  4: [[-6, -6], [6, -6], [-6, 6], [6, 6]],
  5: [[-8, -8], [8, -8], [0, 0], [-8, 8], [8, 8]],
  6: [[-10, -6], [0, -6], [10, -6], [-10, 6], [0, 6], [10, 6]],
};

/** Ein Marken-Block im Pixel-Look (Redstone): Grundfarbe, Licht oben links, Schatten unten rechts. */
function Block({ x, y }: { x: number; y: number }) {
  const x0 = x - S / 2;
  const y0 = y - S / 2;
  return (
    <g shapeRendering="crispEdges">
      <rect className="token" x={x0} y={y0} width={S} height={S} />
      <rect className="token-hi" x={x0} y={y0} width={S - 2} height={2} />
      <rect className="token-hi" x={x0} y={y0} width={2} height={S - 2} />
      <rect className="token-lo" x={x0 + 2} y={y0 + S - 2} width={S - 2} height={2} />
      <rect className="token-lo" x={x0 + S - 2} y={y0 + 2} width={2} height={S - 2} />
    </g>
  );
}

export const Tokens = memo(function Tokens({ n }: { n: number }) {
  if (n <= 0) return null;
  if (!Number.isFinite(n)) {
    // ω: beliebig viele Marken (Überdeckungsgraph)
    return (
      <>
        <Block x={-9} y={0} />
        <text className="token-count" x={-2} y={1}>
          ω
        </text>
      </>
    );
  }
  if (n <= 6) return <>{LAYOUTS[n].map(([x, y], i) => <Block key={i} x={x} y={y} />)}</>;
  return (
    <>
      <Block x={-9} y={0} />
      <text className="token-count" x={-2} y={1}>
        {n > 999 ? '999+' : n}
      </text>
    </>
  );
});

export function FlyingBlock({ x, y }: { x: number; y: number }) {
  return <Block x={x} y={y} />;
}
