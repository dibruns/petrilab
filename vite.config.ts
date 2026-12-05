import { defineConfig, type Plugin } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';
import pkg from './package.json' with { type: 'json' };

/** Benennt die erzeugte index.html in petrilab.html um (nur Einzeldatei-Build). */
function renameHtml(name: string): Plugin {
  return {
    name: 'petrilab-rename-html',
    enforce: 'post',
    generateBundle(_, bundle) {
      const html = bundle['index.html'];
      if (html) html.fileName = name;
    },
  };
}

/**
 * `vite build`               → dist/ (mehrere Dateien, für einen Webserver)
 * `vite build --mode single` → dist-single/petrilab.html (eine Datei zum Teilen, läuft per Doppelklick)
 */
export default defineConfig(({ mode }) => {
  const single = mode === 'single';
  return {
    plugins: [react(), ...(single ? [viteSingleFile({ removeViteModuleLoader: true }), renameHtml('petrilab.html')] : [])],
    base: './',
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)),
    },
    build: single
      ? {
          outDir: 'dist-single',
          emptyOutDir: true,
          copyPublicDir: false,
          // In der Einzeldatei gibt es keine nachzuladenden Module: Vites modulepreload-Polyfill wäre toter Code
          modulePreload: { polyfill: false },
        }
      : undefined,
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts'],
    },
  };
});
