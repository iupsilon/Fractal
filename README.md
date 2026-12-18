# Fractal

Esploratore interattivo di frattali nel browser: TypeScript, Vite e WebGL2, pannello lil-gui.
Etichette dell'interfaccia in italiano, codice e commenti in inglese.

## Avvio

```bash
npm install
npm run dev           # http://localhost:5173, HMR anche sui file .glsl
```

Aprire `index.html` o `dist/index.html` dal disco non funziona: i browser bloccano i module
script su `file://`. Per un file unico apribile con doppio clic usare `build:single`.

## Comandi

```bash
npm run dev           # server di sviluppo Vite
npm run build         # typecheck + build in dist/
npm run build:single  # un solo dist-single/index.html, funziona da file://
npm run preview       # serve dist/
npm run typecheck     # solo tsc
npm test              # vitest run (tests/*.test.ts)
npm run lint          # Biome lint
```

## Cosa c'è

- **Piano complesso** (shader WebGL2): Mandelbrot, Burning Ship, Tricorn, Celtic, Buffalo,
  Perpendicolare, Lambda, Phoenix, Magnet I/II, Newton, Halley, Ibrido alternato, Gorgo,
  trascendenti `c·sin z`, `c·cos z`, `c·e^z`, Lyapunov. Julia, esponente variabile,
  sequenze ibride, torsione.
- **Deep zoom** fino a scala 1e-300: perturbazione con orbita di riferimento, BLA, floatexp,
  centro in virgola fissa BigInt oltre 1e-24, fallback double-float.
- **Colore**: palette coseno, orbit trap punto/croce, stripe average, istogramma,
  luce 3D con contorni e caleidoscopio.
- **Altre famiglie**: curve L-system, IFS (felci, alberi, fiamme), attrattori strani e
  Buddhabrot/Anti-Buddhabrot su canvas 2D con densità di punti e Web Worker.
- **Strumenti**: ricerca minibrot, dimensione box-counting, export PNG ad alta risoluzione,
  video zoom WebM, galleria IndexedDB, link condivisibili, undo.

## Precisione

Limite di zoom per tipo (`minScale` in `src/interaction.ts`):

| Percorso | Scala minima |
| --- | --- |
| float32 semplice | 2e-5 |
| double-float | 1e-10 |
| perturbazione floatexp | 1e-300 |
| perturbazione con potenza frazionaria | 1e-28 |
| Lyapunov (float32) | 2e-4 |

## Test e CI

I test coprono il nucleo numerico e le funzioni pure (fixed, deep, bla, minibrot, histogram,
link, scheduler, video). Rendering, GUI e worker si verificano nel browser.

`.github/workflows/ci.yml` esegue typecheck, lint, test e le due build a ogni push su `master`
e a ogni pull request.

## Struttura (estratto)

```text
src/
  params.ts          stato dell'app, tipi, luoghi, palette
  main.ts            frame loop, job, export, undo, tastiera
  renderer.ts        programma WebGL, target, tile, readback
  scheduler.ts       tile e pacer GPU
  deep.ts            deep zoom: perturbazione, BLA, double-float
  shaders/           vertex e fragment shader
  curves.ts          L-system
  ifs.ts             IFS e fiamme
  attractors.ts      attrattori strani
  buddhabrot.ts      Buddhabrot
  density.ts         densità di punti e pool worker
  histogram.ts       colorazione a istogramma
  minibrot.ts        ricerca minibrot
  dimension.ts       dimensione box-counting
  export.ts          export PNG
  video.ts, webm.ts  video zoom
  gallery.ts         galleria IndexedDB
  link.ts            link condivisibili
  gui.ts             pannello lil-gui
tests/               vitest
```
