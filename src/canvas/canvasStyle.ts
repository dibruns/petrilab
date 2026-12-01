/**
 * Stile des Netz-Canvas. Sie liegen als String vor, damit dieselben Regeln
 * im Live-SVG und im exportierten SVG gelten. Beim Export werden die
 * CSS-Variablen durch die hellen Druckfarben ersetzt.
 */
export const CANVAS_CSS = `
.pm-net text { font-family: "Cambria Math", "STIX Two Math", "Latin Modern Math", "Times New Roman", serif; }
.pm-net .label { font-size: 15px; font-style: italic; fill: var(--c-label); text-anchor: middle; dominant-baseline: hanging; paint-order: stroke; stroke: var(--c-halo); stroke-width: 4px; stroke-linejoin: round; pointer-events: none; }
.pm-net .t-label { font-size: 14px; font-style: italic; fill: var(--c-label); text-anchor: middle; dominant-baseline: central; pointer-events: none; }
.pm-net .role-bg { fill: var(--c-node-stroke); }
.pm-net .role-text { font-size: 12px; font-style: italic; font-weight: 700; fill: var(--c-halo); text-anchor: middle; dominant-baseline: central; pointer-events: none; }
.pm-net .shape { fill: var(--c-node-fill); stroke: var(--c-node-stroke); stroke-width: 2px; }
.pm-net .arc-line { fill: none; stroke: var(--c-arc); stroke-width: 1.6px; }
.pm-net .arc-head { fill: var(--c-arc); }
.pm-net .arc-weight { font-size: 14px; font-weight: 600; fill: var(--c-label); text-anchor: middle; dominant-baseline: central; paint-order: stroke; stroke: var(--c-halo); stroke-width: 5px; stroke-linejoin: round; pointer-events: none; }
.pm-net .token { fill: var(--c-token); }
.pm-net .token-hi { fill: var(--c-token-hi); }
.pm-net .token-lo { fill: var(--c-token-lo); }
.pm-net .token-count { font-family: "Silkscreen", ui-monospace, monospace; font-size: 13px; fill: var(--c-label); dominant-baseline: central; }
.pm-net .pin { fill: var(--c-node-stroke); }
`;

export const LIGHT_EXPORT_VARS: Record<string, string> = {
  '--c-label': '#1f2328',
  '--c-halo': '#ffffff',
  '--c-node-fill': '#ffffff',
  '--c-node-stroke': '#22262c',
  '--c-arc': '#3c4148',
  '--c-token': '#c8372d',
  '--c-token-hi': '#ef6a5c',
  '--c-token-lo': '#8a241c',
};

export function resolveVars(css: string, vars: Record<string, string>): string {
  return css.replace(/var\((--[a-z-]+)\)/g, (m, name: string) => vars[name] ?? m);
}
