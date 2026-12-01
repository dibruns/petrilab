let counter = 0;

/** Erzeugt eine kollisionsarme ID, auch ohne `crypto.randomUUID` (z. B. über file://). */
export function uid(prefix: string): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') {
    return `${prefix}_${c.randomUUID().slice(0, 8)}`;
  }
  counter = (counter + 1) % 1_000_000;
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}${counter.toString(36)}`;
}

export function arcId(source: string, target: string): string {
  return `${source}->${target}`;
}
