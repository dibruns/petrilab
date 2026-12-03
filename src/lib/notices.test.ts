import { describe, expect, it } from 'vitest';
import notices from '../../THIRD_PARTY_NOTICES.md?raw';
import { parseNotices } from './notices';

describe('Lizenzhinweise', () => {
  const packages = parseNotices(notices);

  it('zerlegt die Datei in die einzelnen Pakete mit Name, Version und Lizenz', () => {
    expect(packages.map((p) => p.name)).toEqual([
      'react',
      'react-dom',
      'scheduler',
      'zustand',
      'd3-force',
      'd3-dispatch',
      'd3-quadtree',
      'd3-timer',
      '@fontsource-variable/inter',
      '@fontsource/silkscreen',
    ]);
    expect(packages.find((p) => p.name === 'react')).toMatchObject({ version: '19.3.1', license: 'MIT' });
    expect(packages.find((p) => p.name === '@fontsource/silkscreen')).toMatchObject({ license: 'OFL-1.1' });
  });

  it('übernimmt den Lizenztext unverändert aus dem Codeblock', () => {
    const zustand = packages.find((p) => p.name === 'zustand')!;
    expect(zustand.text).toMatch(/^MIT License/);
    expect(zustand.text).toContain('Paul Henschel');
    expect(zustand.text).not.toContain('```');
    expect(packages.every((p) => p.text.length > 100)).toBe(true);
  });
});
