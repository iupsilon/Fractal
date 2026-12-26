import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// `vite build --mode single` inlines all JS/CSS into one HTML file that works from file://
// (browsers block module scripts loaded from file:// URLs).
// strictPort stays off: if 5173 is taken Vite picks the next free port.
export default defineConfig(({ mode }) => ({
  base: './',
  server: { port: 5173 },
  ...(mode === 'single' ? { plugins: [viteSingleFile()], build: { outDir: 'dist-single' } } : {}),
}));
