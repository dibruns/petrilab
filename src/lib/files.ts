import { CANVAS_CSS, LIGHT_EXPORT_VARS, resolveVars } from '../canvas/canvasStyle';
import { canvasRegistry } from '../canvas/Canvas';

export function slugify(name: string): string {
  const s = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
  return s || 'petrinetz';
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadText(text: string, filename: string, type: string) {
  downloadBlob(new Blob([text], { type }), filename);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback für Kontexte ohne Clipboard-API
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

/** Erzeugt ein eigenständiges, druckfreundliches SVG des aktuellen Netzes. */
export function buildSvgExport(): { svg: string; width: number; height: number } | null {
  const world = canvasRegistry.world;
  if (!world) return null;
  const parts = [...world.querySelectorAll<SVGGElement>('.layer')];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const g of parts) {
    if (!g.childElementCount) continue;
    const b = g.getBBox();
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  if (!Number.isFinite(minX)) return null;
  const pad = 24;
  const x = Math.floor(minX - pad);
  const y = Math.floor(minY - pad);
  const width = Math.ceil(maxX - minX + pad * 2);
  const height = Math.ceil(maxY - minY + pad * 2);

  const clone = world.cloneNode(true) as SVGGElement;
  clone.removeAttribute('transform');
  clone.querySelectorAll('.no-export').forEach((el) => el.remove());
  clone.querySelectorAll('[class]').forEach((el) => {
    const keep = (el.getAttribute('class') ?? '')
      .split(/\s+/)
      .filter((c) => !['selected', 'hover', 'enabled', 'firing', 'arc-in', 'arc-out', 'arc-target'].includes(c));
    el.setAttribute('class', keep.join(' '));
  });
  clone.querySelectorAll('[data-node-id],[data-arc-id],[data-kind]').forEach((el) => {
    el.removeAttribute('data-node-id');
    el.removeAttribute('data-arc-id');
    el.removeAttribute('data-kind');
  });

  const css = resolveVars(CANVAS_CSS, LIGHT_EXPORT_VARS);
  const svg =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" class="pm-net" viewBox="${x} ${y} ${width} ${height}" width="${width}" height="${height}">` +
    `<style>${css}</style>` +
    `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="#ffffff"/>` +
    new XMLSerializer().serializeToString(clone).replace(/ xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, '') +
    `</svg>`;
  return { svg, width, height };
}

export async function svgToPngBlob(svg: string, width: number, height: number, scale = 2): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Das Bild konnte nicht gerendert werden.'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG-Export fehlgeschlagen.'))), 'image/png'),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
