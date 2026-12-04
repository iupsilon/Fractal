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
- `src/shaders/fractal.frag.glsl`: escape-time families share `shadeEscape` (Magnet also stops on convergence to 1, coloured as a third class), Newton/Halley/Nova use `shadeNewton`; cosine-palette colouring; optional 3D look (`shade`: orbit derivative `der` tracked ×u_scale and rescaled with `derLog`, giving a distance estimate in pixels and a slope-based normal) and kaleidoscope fold of `d`; N×N supersampling loop. Pixel position is `gl_FragCoord + u_offset` inside an image of size `u_resolution`, so the same shader renders the screen (offset 0) and export tiles (offset = tile origin).
- `src/renderer.ts`: program + uniforms, offscreen `RenderTarget`s (FBO + RGBA8 texture), `drawTile` (scissored draw into a target), `present` (blit to canvas), `read` (sync readPixels, rows bottom-up).
- `src/scheduler.ts`: `RenderJob` = tile list (centre-out, optionally a 1-sample preview pass first) + a params snapshot; `GpuPacer` keeps one fenced batch in flight and sizes batches in work units (`tileCost` = pixels × samples² × maxIter × type weight). This is what makes Esc responsive and avoids GPU watchdog resets: never submit tiles outside the pacer.
- `src/main.ts`: frame loop (`step` inside try/catch, rAF scheduled first), view job lifecycle (any change replaces the job; Esc pauses job and colour cycling), export, save to gallery, undo history (changes committed after 400 ms or at gesture start; params also persisted to localStorage), keyboard (capture phase, because lil-gui stops keydown propagation), WebGL context loss/restore. `#error` overlay is only for fatal errors; everything else uses `toast`.
- `src/deep.ts`: deep zoom by perturbation. View centre is double-double (`centerX + centerXLo`; move it only via `moveCenter`, diff via `centerDelta`). `referenceOrbit` computes Z_n at the centre in double-double; `Renderer` uploads it as an RG32F texture (cached by key) and the shader iterates per-pixel deltas with rebasing. Active for Mandelbrot/Julia with power 2 below `DEEP_THRESHOLD`; other types stop at `MIN_SCALE`. `effectiveIter` (auto iterations growing with zoom) is what the shader, tile costs and HUD use — never `p.maxIter` directly.
- `src/curves.ts`, `src/curveRenderer.ts`: L-system curves (`family === CURVES`), expanded with an explicit stack into a normalised Float32Array polyline; `CurveJob` draws on the `#curve` 2D canvas with a per-frame time budget (animated construction only when curve/depth change). Same palette/view mapping as the shader.
- `src/dimension.ts`, `src/dimensionPanel.ts`: box-counting dimension. Curves: on the polyline. Complex family: a classify pass (`u_classify`: escaped/inside or Newton basin) rendered as a paced job, boundary pixels box-counted with an OR-pyramid.
- `src/export.ts`: high-res export renders tile by tile into a tile-sized target and copies each tile into a 2D canvas (y flipped), so GPU memory stays small and the export can be cancelled. Download happens before the gallery save.
- `src/gallery.ts`: `GalleryStore` (IndexedDB, promises resolve on transaction commit; falls back to memory where IndexedDB is denied, e.g. `file://`/`data:` contexts) and `GalleryView` (drawer DOM).
- `src/gui.ts`: lil-gui panel bound directly to `Params`; `refresh()` toggles per-type visibility. Palette arrays must be mutated in place (`applyPalette`, `restoreParams`) because controllers hold references to them.
- `src/interaction.ts`: zoom/pan/pinch, Shift+click Julia picker. `screenToComplex` must mirror the shader's pixel→complex mapping (including rotation); canvas resizing keeps the aspect ratio for the same reason.

## Gotchas

- Shader uses float32: without perturbation zoom is clamped at `MIN_SCALE` (2e-5); with it at `DEEP_MIN_SCALE` (1e-28, double-double centre limit).
- On pan/zoom the old image is reprojected (`Renderer.reproject`, blit between `view` and `back`) before the new job refines it: keep that path when changing the view pipeline.
- Burning Ship and Buffalo flip the imaginary axis inside the shader (pixel and Julia constant).
- Nova adds `c` each Newton step, so convergence is tested on the actual move of `z`.
- Do not name GLSL locals after built-ins or reserved words (e.g. `step`, `flat`).
- Every change ends with an independent code review by a subagent (user's request).
