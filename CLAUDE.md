# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Interactive fractal explorer in the browser: TypeScript + Vite + WebGL2, UI with lil-gui. UI labels are in Italian; code and comments in English.

## Commands

```bash
npm run dev           # Vite dev server (http://localhost:5173), HMR also reloads .glsl files
npm run build         # tsc --noEmit + vite build into dist/
npm run build:single  # one self-contained dist-single/index.html that works from file://
npm run typecheck     # tsc only
npm run preview       # serve dist/
```

No test suite and no linter. Verify changes in the browser (`.claude/launch.json` defines the `fractal-dev` server). Opening `index.html` or `dist/index.html` from disk does not work (module scripts are blocked on `file://`); only the `build:single` output does.

## Architecture

All per-pixel work happens in one fragment shader; TypeScript holds state, schedules GPU work and handles input.

- `src/params.ts`: single mutable `Params` object is the whole app state. `FRACTAL_TYPES` and `COLOR_MODES` values are the integers the shader switches on (`u_type`, `u_colorMode`): keep them in sync with `src/shaders/fractal.frag.glsl`. Also `defaultView()`, `PLACES`, `restoreParams()` (writes arrays in place, see below).
- `src/shaders/fractal.frag.glsl`: escape-time families share `shadeEscape` (Magnet also stops on convergence to 1, coloured as a third class), Newton/Halley/Nova use `shadeNewton`; `escapeStep(z, c, t)` with `stepType(i)` lets Ibrido alternato (type 12) switch formula per step from `u_hybrid`, Gorgo (13) rotates z by `u_twist·|z|` before z^p + c; cosine-palette colouring; optional 3D look (`shade`: orbit derivative `der` tracked ×u_scale and rescaled with `derLog`, giving a distance estimate in pixels and a slope-based normal) and kaleidoscope fold of `d`; N×N supersampling loop. Pixel position is `gl_FragCoord + u_offset` inside an image of size `u_resolution`, so the same shader renders the screen (offset 0) and export tiles (offset = tile origin).
- `src/renderer.ts`: program + uniforms, offscreen `RenderTarget`s (FBO + RGBA8 texture), `drawTile` (scissored draw into a target), `present` (blit to canvas), `read` (sync readPixels, rows bottom-up).
- `src/scheduler.ts`: `RenderJob` = tile list (centre-out, optionally a 1-sample preview pass first) + a params snapshot; `GpuPacer` keeps one fenced batch in flight and sizes batches in work units (`tileCost` = pixels × samples² × maxIter × type weight). This is what makes Esc responsive and avoids GPU watchdog resets: never submit tiles outside the pacer.
- `src/main.ts`: frame loop (`step` inside try/catch, rAF scheduled first), view job lifecycle (any change replaces the job; Esc pauses job and animations), animations (`animating()`: colour cycling and the breathing Julia, whose c is offset by `applyBreath`; breathing frames render offscreen into `back` and swap in when complete; exports use `liveParams()`), export, save to gallery, undo history (changes committed after 400 ms or at gesture start; params also persisted to localStorage), keyboard (capture phase, because lil-gui stops keydown propagation), WebGL context loss/restore. `#error` overlay is only for fatal errors; everything else uses `toast`.
- `src/deep.ts`: deep zoom below `DEEP_THRESHOLD`, two ways. View centre is double-double (`centerX + centerXLo`; move it only via `moveCenter`, diff via `centerDelta`).
  - Perturbation (`deepCapable`: Mandelbrot, Burning Ship, Tricorn, Celtic, Buffalo, Perpendicolare, Lambda, Ibrido; integer power 2–8; Julia too). `referenceOrbit` computes Z_n at the centre in double-double with `stepDD` (must match the shader's `escapeStep`), plus critical orbits for rebasing, one per Hybrid phase; `Renderer` uploads them as an RG32F texture (cached by key) and the shader's `perturbStep` iterates per-pixel deltas (`powDelta` binomial, `diffabs` for abs folds) with rebasing onto the phase of the next step.
  - Double-float (`doubleFloatCapable`: Newton, Halley, Phoenix, Magnet, Gorgo with integer power; also the fallback when a reference orbit escapes at once): the shader iterates with two float32 per number (`escapeStepD`, `dfCosSin`), centre passed as `u_center` + `u_centerLo`, down to `DF_MIN_SCALE`. Non-integer powers stop at `MIN_SCALE`. `effectiveIter` (auto iterations growing with zoom) is what the shader, tile costs and HUD use — never `p.maxIter` directly.
- `src/curves.ts`, `src/curveRenderer.ts`: L-system curves (`family === CURVES`), expanded with an explicit stack into a normalised Float32Array polyline; `CurveJob` draws on the `#curve` 2D canvas with a per-frame time budget (animated construction only when curve/depth change). Same palette/view mapping as the shader.
- `src/ifs.ts`: iterated function systems (`family === NATURE`: ferns, trees, leaves, Sierpiński…). Fractal flames are IFS maps with nonlinear variations (`applyVariations`), generated from a seed (`makeFlame`; `FLAME_RANDOM` uses `params.flameSeed`, `FLAME_PRESETS` fixed seeds). `ifsShape(name, seed)` carries a normalisation `k, ox, oy` applied after each step (not folded into the maps, since variations are not affine) that fits the attractor into the unit square (same view mapping as curves; flames frame the central 99%); `IfsJob` plays the chaos game into a density histogram (hits + summed colour index) painted on the `#curve` canvas with log tone mapping; a job whose params differ only in colour reuses the finished histogram (`canRecolor`), so palette changes and colour cycling do not replay it. L-system plants use `[`/`]` in `curves.ts`: breaks are NaN points, `levels` drive colour and thickness.
- `src/dimension.ts`, `src/dimensionPanel.ts`: box-counting dimension. Curves: on the polyline. Complex family: a classify pass (`u_classify`: escaped/inside or Newton basin) rendered as a paced job, boundary pixels box-counted with an OR-pyramid.
- `src/export.ts`: high-res export renders tile by tile into a tile-sized target and copies each tile into a 2D canvas (y flipped), so GPU memory stays small and the export can be cancelled. Download happens before the gallery save.
- `src/gallery.ts`: `GalleryStore` (IndexedDB, promises resolve on transaction commit; falls back to memory where IndexedDB is denied, e.g. `file://`/`data:` contexts) and `GalleryView` (drawer DOM).
- `src/gui.ts`: lil-gui panel bound directly to `Params`; `refresh()` toggles per-type visibility. Palette arrays must be mutated in place (`applyPalette`, `restoreParams`) because controllers hold references to them.
- `src/interaction.ts`: zoom/pan/pinch, Shift+click Julia picker. `screenToComplex` must mirror the shader's pixel→complex mapping (including rotation); canvas resizing keeps the aspect ratio for the same reason.

## Gotchas

- Shader uses float32: zoom floor is `minScale(p)`: `MIN_SCALE` (2e-5) plain, `DF_MIN_SCALE` (1e-11) double-float, `DEEP_MIN_SCALE` (1e-28, double-double centre limit) perturbation.
- Double-float error terms must go through `bar()` (XOR with the uniform `u_zero`): some drivers' fast math otherwise rewrites them to 0; multiplying by a uniform 1.0 was not enough (div and sin/cos still broke).
- Julia constants, Phoenix p and Gorgo twist reach the shader as float32: a float64 reference for comparisons must `Math.fround` them (at 1e-9 a 1e-8 change of c is another fractal). Perturbation's reference orbit uses the double values, invisible at the switch scale.
- On pan/zoom the old image is reprojected (`Renderer.reproject`, blit between `view` and `back`) before the new job refines it: keep that path when changing the view pipeline.
- Burning Ship and Buffalo flip the imaginary axis inside the shader (pixel and Julia constant).
- Nova adds `c` each Newton step, so convergence is tested on the actual move of `z`.
- Do not name GLSL locals after built-ins or reserved words (e.g. `step`, `flat`).
- Every change ends with an independent code review by a subagent (user's request).
