import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// `vite build --mode single` inlines all JS/CSS into one HTML file that works from file://
// (browsers block module scripts loaded from file:// URLs).
export default defineConfig(({ mode }) =>
  mode === 'single'
    ? { base: './', plugins: [viteSingleFile()], build: { outDir: 'dist-single' } }
    : {},
);
