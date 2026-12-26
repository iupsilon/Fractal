# Fractal

## [▶ Try Fractal live](https://iupsilon.github.io/Fractal/)

[Gallery and documentation](https://iupsilon.github.io/Fractal/docs/)

[![CI](https://github.com/iupsilon/Fractal/actions/workflows/ci.yml/badge.svg)](https://github.com/iupsilon/Fractal/actions/workflows/ci.yml)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![Node.js 22.12+](https://img.shields.io/badge/Node.js-22.12%2B-339933?logo=nodedotjs&logoColor=white)](package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](package.json)
[![WebGL2](https://img.shields.io/badge/WebGL-2-5586A4?logo=webgl&logoColor=white)](package.json)

**An interactive fractal universe that runs entirely in your browser.** Dive from the Mandelbrot set down to scale 1e-300, grow L-system plants, paint fractal flames, chase strange attractors, explore Buddhabrot orbits, raymarch 3D fractals, simulate cellular automata and fractal noise, and export high-resolution art — all in the browser, with no backend.

![Mandelbrot spiral](docs/screenshots/mandelbrot-spiral.jpg)

## Try it in 30 seconds

Requirements: Node.js 22.12+ and a browser with WebGL2.

```bash
npm install
npm run dev
```

Open <http://localhost:5173>, scroll to zoom, drag to pan and press **H** to hide the panels and enjoy the image.

Prefer a portable file? Build the self-contained version and double-click it — no server needed:

```bash
npm run build:single  # output: dist-single/index.html
```

For a regular production build:

```bash
npm run build         # output: dist/
npm run preview       # serve dist/
```

The regular production build must be served over HTTP(S): browsers block ES modules on `file://`. The single-file build works directly from disk.

## Gallery

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/mandelbrot-spiral.jpg" alt="Mandelbrot spiral"><br><sub><b>Complex plane</b> — Mandelbrot spiral with 3D lighting</sub></td>
    <td width="50%"><img src="docs/screenshots/burning-ship.jpg" alt="Burning Ship"><br><sub><b>Complex plane</b> — Burning Ship</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/julia.jpg" alt="Julia set"><br><sub><b>Complex plane</b> — Julia set</sub></td>
    <td width="50%"><img src="docs/screenshots/lyapunov.jpg" alt="Lyapunov fractal"><br><sub><b>Complex plane</b> — Lyapunov fractal</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/sine-julia.jpg" alt="Sine Julia set"><br><sub><b>Transcendental</b> — Julia set of c·sin z</sub></td>
    <td width="50%"><img src="docs/screenshots/curves-hilbert.jpg" alt="Hilbert curve"><br><sub><b>L-system curves</b> — Hilbert curve</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/curves-plant.jpg" alt="L-system plant"><br><sub><b>L-system curves</b> — Branching plant</sub></td>
    <td width="50%"><img src="docs/screenshots/ifs-fern.jpg" alt="IFS fern"><br><sub><b>IFS nature</b> — Barnsley fern</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/ifs-flame.jpg" alt="Fractal flame"><br><sub><b>IFS nature</b> — Fractal flame</sub></td>
    <td width="50%"><img src="docs/screenshots/attractor-clifford.jpg" alt="Clifford attractor"><br><sub><b>Strange attractors</b> — Clifford attractor</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/attractor-aizawa.jpg" alt="Aizawa attractor"><br><sub><b>Strange attractors</b> — Aizawa attractor</sub></td>
    <td width="50%"><img src="docs/screenshots/buddhabrot.jpg" alt="Buddhabrot"><br><sub><b>Orbits</b> — Buddhabrot</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/fractal3d-mandelbulb.jpg" alt="Mandelbulb"><br><sub><b>3D fractals</b> — Mandelbulb</sub></td>
    <td width="50%"><img src="docs/screenshots/tiling-apollonian.jpg" alt="Apollonian gasket"><br><sub><b>Tilings</b> — Apollonian gasket</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/tiling-penrose.jpg" alt="Penrose P3 tiling"><br><sub><b>Tilings</b> — Penrose P3 rhombi</sub></td>
    <td width="50%"><img src="docs/screenshots/tiling-hyperbolic.jpg" alt="Hyperbolic tiling {7,3}"><br><sub><b>Tilings</b> — Hyperbolic {7,3}</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/noise-ridged.jpg" alt="Ridged fractal noise"><br><sub><b>Fractal noise</b> — Ridged mountains</sub></td>
    <td width="50%"><img src="docs/screenshots/growth-dla.jpg" alt="Diffusion-limited aggregation"><br><sub><b>Growth</b> — Diffusion-limited aggregation</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/automata-rule30.jpg" alt="Rule 30 cellular automaton"><br><sub><b>Cellular automata</b> — Rule 30</sub></td>
    <td width="50%"><img src="docs/screenshots/automata-life.jpg" alt="Game of Life"><br><sub><b>Cellular automata</b> — Game of Life</sub></td>
  </tr>
</table>

### Interface

The controls cover each fractal family, live parameters and a gallery of saved views right in the browser.

![Fractal explorer interface](docs/screenshots/ui.png)

## Features

- **Complex plane in real time**: Mandelbrot, Burning Ship, Tricorn, Celtic, Buffalo, Perpendicular, Lambda, Phoenix, Magnet I/II, Newton, Halley, Householder, alternating Hybrid, Gorgo, rational `z² + c/z` and transcendental maps `c·sin z`, `c·cos z`, `c·e^z`, plus Lyapunov fractals. Julia mode, variable exponent, hybrid sequences and twist.
- **Deep zoom to 1e-300**: perturbation with a reference orbit, BLA acceleration, floatexp arithmetic, BigInt fixed-point centre beyond 1e-24 and a double-float fallback.
- **Colouring playground**: cosine palettes, point/cross orbit traps, stripe average, histogram colouring, 3D lighting with edges and kaleidoscope.
- **3D fractals**: WebGL2 raymarched Mandelbulb, Mandelbox, Menger sponge and quaternion Julia set. Drag to orbit the camera, scroll to move closer.
- **Cellular automata**: elementary rules (30, 90, 110, 45, 60, 150, 22, 126 and a custom rule) as spacetime diagrams, plus Conway's Game of Life and HighLife on a toroidal grid.
- **Tilings and geometry**: Penrose P3 rhombi from the pentagrid, Apollonian circle packing and hyperbolic `{7,3}`, `{5,4}`, `{8,3}` tilings in the Poincaré disk.
- **Fractal noise**: gradient-noise fBm clouds, ridged mountains, turbulence, two-stage domain warp and wood grain with a reproducible seed.
- **Growth models**: diffusion-limited aggregation (DLA) and compact Eden growth, simulated incrementally on a grid.
- **More than the Mandelbrot set**: L-system curves drawn as polylines, plus iterated function systems (ferns, trees, fractal flames), strange attractors and Buddhabrot/Anti-Buddhabrot rendered as point clouds on a 2D canvas with density accumulation and Web Workers.
- **Built-in tools**: minibrot search, box-counting fractal dimension, high-resolution PNG export, WebM zoom video export, IndexedDB gallery, shareable links and undo history.
- **Ten UI languages**: Italiano, English, Español, Français, Deutsch, Português, Русский, 中文, 日本語 and العربية (right-to-left). Pick one in the toolbar or pass `?lang=en`; the choice is saved in `localStorage`.

## Controls

| Input | Action |
| --- | --- |
| Mouse wheel / pinch | Zoom |
| Drag | Pan |
| Double click | Zoom ×2 (hold Alt to zoom out) |
| Shift + click | Pick Julia constant from that point |
| Esc / Space | Stop / resume rendering |
| Ctrl+Z / Backspace | Undo |
| S | Save current view to gallery |
| E | Export high-resolution PNG |
| G | Open gallery |
| D | Estimate fractal dimension |
| M | Find nearest minibrot |
| R | Reset view |
| H | Hide / show panels |

## Commands

```bash
npm run dev           # Vite dev server, HMR also reloads .glsl files
npm run build         # typecheck + build into dist/
npm run build:pages   # production build + docs/ gallery + .nojekyll into dist/
npm run build:single  # one self-contained dist-single/index.html, works from file://
npm run preview       # serve dist/
npm run typecheck     # tsc only
npm test              # vitest run (tests/*.test.ts, node: pure modules only)
npm run lint          # Biome lint (warnings are errors)
```

## Precision

Zoom limit per rendering path (`minScale` in `src/interaction.ts`):

| Path | Minimum scale |
| --- | --- |
| Plain float32 | 2e-5 |
| Double-float | 1e-10 |
| Floatexp perturbation | 1e-300 |
| Fractional-power perturbation | 1e-28 |
| Lyapunov (float32) | 2e-4 |

The rational map `z² + c/z` uses only the plain float32 path (minimum scale 2e-5); Householder
root-finding also has a double-float path.

## Tests and CI

Tests cover the numeric core and pure helpers (fixed point, deep zoom, BLA, minibrot, histogram, links, scheduler, video) and the new families (automata, tilings, noise, growth, params). Rendering, GUI and workers are verified in the browser.

`.github/workflows/ci.yml` runs typecheck, lint, tests and both builds on every push to `master` and on pull requests.

## Project structure

```text
src/
  params.ts          app state, fractal types, places, palettes
  main.ts            frame loop, jobs, export, undo, keyboard
  renderer.ts        WebGL program, targets, tiles, readback
  scheduler.ts       tiles and GPU pacer
  deep.ts            deep zoom: perturbation, BLA, double-float
  shaders/           vertex, 2D fractal and 3D raymarch fragment shaders
  curves.ts          L-systems
  automata.ts        elementary cellular automata, Game of Life, HighLife
  tilings.ts         Penrose P3, Apollonian gasket, hyperbolic tilings
  noise.ts           gradient noise, fBm, ridged, turbulence, warp, wood
  dla.ts             diffusion-limited aggregation and Eden growth
  fractal3d.ts       3D raymarched fractals
  canvasJob.ts       shared time-budgeted 2D canvas job base
  canvasJobs.ts      CPU canvas family dispatcher
  rng.ts             deterministic seeded random generator
  ifs.ts             IFS and flames
  attractors.ts      strange attractors
  buddhabrot.ts      Buddhabrot
  density.ts         point density and worker pool
  histogram.ts       histogram colouring
  minibrot.ts        minibrot search
  dimension.ts       box-counting dimension
  export.ts          PNG export
  video.ts, webm.ts  zoom video export
  gallery.ts         IndexedDB gallery
  link.ts            shareable links
  i18n.ts            UI translations
  gui.ts             lil-gui panel
tests/               vitest tests
docs/screenshots/    README screenshots
```

## License

Licensed under the [Apache License 2.0](LICENSE).
