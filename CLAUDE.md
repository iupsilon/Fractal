# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Interactive fractal explorer in the browser: TypeScript + Vite + WebGL2, UI with lil-gui. UI labels are in Italian; code and comments in English.

## Commands

```bash
npm run dev        # Vite dev server (http://localhost:5173), HMR also reloads .glsl files
npm run build      # tsc --noEmit + vite build into dist/
npm run typecheck  # tsc only
npm run preview    # serve dist/
```

No test suite and no linter yet. Verify changes visually in the browser (`.claude/launch.json` defines the `fractal-dev` server).

## Architecture

All per-pixel work happens in one fragment shader; TypeScript only holds state, maps it to uniforms and handles input.

- `src/params.ts`: single mutable `Params` object is the whole app state (fractal, view, colour, export). `FRACTAL_TYPES` and `COLOR_MODES` values are the integers the shader switches on (`u_type`, `u_colorMode`): keep them in sync with `src/shaders/fractal.frag.glsl`. `defaultView()` gives the framing per type.
- `src/shaders/fractal.frag.glsl`: escape-time families (Mandelbrot, Burning Ship, Tricorn; any power; Julia variant via `u_julia`) share `shadeEscape`; Newton/Nova uses `shadeNewton`. Colouring is a cosine palette `a + b·cos(2π(c·t + d))` driven by smooth iteration count, orbit traps or stripe average. Supersampling is an N×N loop inside the shader (`u_samples`).
- `src/shaders/fullscreen.vert.glsl`: fullscreen triangle from `gl_VertexID`, no vertex buffers.
- `src/renderer.ts`: compiles the program, sets every uniform from `Params` each draw. Shaders are imported with Vite `?raw`. `draw(..., tiled=true)` splits into 512px scissor tiles; used by PNG export so large renders do not trip the GPU watchdog.
- `src/main.ts`: render-on-demand loop (`dirty` flag; redraws continuously only when `cycleSpeed != 0`). During interaction it renders with 1 sample, then refines after 150 ms. PNG export temporarily resizes the canvas and calls `toBlob` in the same task as the draw (drawing buffer is not preserved).
- `src/gui.ts`: lil-gui panel. Controllers bind directly to `Params`; `refresh()` toggles per-type visibility and re-reads values after mouse input. Palette arrays must be mutated in place (`applyPalette`) because controllers hold references to them.
- `src/interaction.ts`: wheel/double-click zoom anchored at cursor, drag pan, pinch, Shift+click picks the Julia constant. `screenToComplex` must mirror the shader's pixel→complex mapping (including rotation).

## Gotchas

- Shader uses float32: zoom is clamped at `MIN_SCALE` (2e-5) because deeper views pixelate. Deep zoom would need double-float emulation or perturbation theory.
- Burning Ship flips the imaginary axis inside the shader (both the pixel and the Julia constant) so the ship is upright and Shift+click stays consistent.
- Nova mode adds `c` each Newton step, so convergence is tested on the actual move of `z`, not on the Newton step.
- Do not name GLSL locals after built-ins (e.g. `step`).
