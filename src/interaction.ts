import { DF_MIN_SCALE, deepCapable, deepMinScale, doubleFloatCapable, moveCenter } from './deep';
import { COMPLEX, LYAPUNOV, MAX_SCALE, MAX_SCALE_3D, MIN_SCALE, MIN_SCALE_3D, THREE_D, type Params } from './params';

export interface InteractionHooks {
  /** A new pan/zoom gesture starts: the place to snapshot the view for undo. */
  onGestureStart(): void;
  /** Centre, scale or Julia constant changed. */
  onViewChange(): void;
  /** Shift+click: use this complex point as the Julia constant. */
  onPickJulia(x: number, y: number): void;
}

/** Offset of a client-space point from the view centre, in complex-plane units. */
export function screenOffset(p: Params, canvas: HTMLCanvasElement, clientX: number, clientY: number): [number, number] {
  const r = canvas.getBoundingClientRect();
  const x = ((clientX - r.left - 0.5 * r.width) / r.height) * 2 * p.scale;
  const y = ((0.5 * r.height - (clientY - r.top)) / r.height) * 2 * p.scale;
  const a = (p.rotation * Math.PI) / 180;
  return [Math.cos(a) * x - Math.sin(a) * y, Math.sin(a) * x + Math.cos(a) * y];
}

/** The shader's kaleidoscope: folds an offset from the centre into the first mirrored wedge. */
export function kaleidoFold(p: Params, x: number, y: number): [number, number] {
  if (p.kaleido <= 1 || p.family !== COMPLEX) return [x, y];
  const wedge = (2 * Math.PI) / p.kaleido;
  let a = Math.atan2(y, x);
  a -= wedge * Math.floor(a / wedge);
  a = Math.min(a, wedge - a);
  const r = Math.hypot(x, y);
  return [r * Math.cos(a), r * Math.sin(a)];
}

/** Maps a client-space point to the complex plane, mirroring the shader's mapping (float64). */
export function screenToComplex(p: Params, canvas: HTMLCanvasElement, clientX: number, clientY: number): [number, number] {
  const [x, y] = kaleidoFold(p, ...screenOffset(p, canvas, clientX, clientY));
  return [p.centerX + p.centerXLo + x, p.centerY + p.centerYLo + y];
}

/**
 * Lyapunov's growth rates a, b lie in 2…4, where float32 steps are 2.4e-7–4.8e-7: below this
 * scale neighbouring pixels would share the same a, b (blocks).
 */
export const LYAP_MIN_SCALE = 2e-4;

/** Zoom floor for these params: perturbation and double-float go deeper than plain float32. */
export const minScale = (p: Params) =>
  p.family === THREE_D
    ? MIN_SCALE_3D
    : deepCapable(p)
      ? deepMinScale(p)
      : doubleFloatCapable(p)
        ? DF_MIN_SCALE
        : p.family === COMPLEX && p.type === LYAPUNOV
          ? LYAP_MIN_SCALE
          : MIN_SCALE;

export function attachInteraction(canvas: HTMLCanvasElement, p: Params, hooks: InteractionHooks): void {
  // A burst of wheel events counts as one gesture.
  let lastWheel = 0;
  const zoomAt = (clientX: number, clientY: number, factor: number) => {
    if (p.family === THREE_D) {
      // 3D: scale is the camera distance (orbit around the origin).
      const next = Math.min(MAX_SCALE_3D, Math.max(MIN_SCALE_3D, p.scale * factor));
      if (next === p.scale) return;
      p.scale = next;
      hooks.onViewChange();
      return;
    }
    // With the kaleidoscope the image is mirrored around the centre: zooming towards the cursor
    // would re-centre the fold somewhere else, so zoom about the centre instead.
    const [ox, oy] = p.kaleido > 1 && p.family === COMPLEX ? [0, 0] : screenOffset(p, canvas, clientX, clientY);
    const next = Math.min(MAX_SCALE, Math.max(minScale(p), p.scale * factor));
    const f = next / p.scale;
    // At the zoom limit (or a pinch with no change) do nothing: re-rendering would restart from 0%.
    if (f === 1) return;
    p.scale = next;
    // Keep the point under the cursor fixed; the move is applied in double-double.
    moveCenter(p, ox * (1 - f), oy * (1 - f));
    hooks.onViewChange();
  };

  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      if (e.timeStamp - lastWheel > 400) hooks.onGestureStart();
      lastWheel = e.timeStamp;
      const delta = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 40 : e.deltaY;
      zoomAt(e.clientX, e.clientY, Math.exp(delta * 0.0015));
    },
    { passive: false },
  );

  canvas.addEventListener('dblclick', (e) => {
    hooks.onGestureStart();
    zoomAt(e.clientX, e.clientY, e.altKey ? 2 : 0.5);
  });

  // Pointer drag (pan) and two-finger pinch (zoom).
  const pointers = new Map<number, { x: number; y: number }>();
  let pinchDist = 0;

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (e.shiftKey) {
      const [x, y] = screenToComplex(p, canvas, e.clientX, e.clientY);
      hooks.onPickJulia(x, y);
      return;
    }
    if (pointers.size === 0) hooks.onGestureStart();
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.classList.add('dragging');
    if (pointers.size === 2) pinchDist = pinchDistance();
  });

  canvas.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };

    if (pointers.size === 1) {
      if (cur.x === prev.x && cur.y === prev.y) return;
      if (p.family === THREE_D) {
        // 3D orbit camera: drag horizontally = yaw, vertically = elevation.
        const wrap = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;
        p.rotation = wrap(p.rotation - (cur.x - prev.x) * 0.35);
        p.pitch = Math.min(85, Math.max(-85, p.pitch + (cur.y - prev.y) * 0.35));
        pointers.set(e.pointerId, cur);
        hooks.onViewChange();
        return;
      }
      const h = canvas.getBoundingClientRect().height;
      const dx = (-(cur.x - prev.x) / h) * 2 * p.scale;
      const dy = ((cur.y - prev.y) / h) * 2 * p.scale;
      const a = (p.rotation * Math.PI) / 180;
      moveCenter(p, Math.cos(a) * dx - Math.sin(a) * dy, Math.sin(a) * dx + Math.cos(a) * dy);
      pointers.set(e.pointerId, cur);
      hooks.onViewChange();
      return;
    }

    pointers.set(e.pointerId, cur);
    const d = pinchDistance();
    if (pinchDist > 0 && d > 0) {
      const [a, b] = [...pointers.values()];
      zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, pinchDist / d);
    }
    pinchDist = d;
  });

  const release = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    pinchDist = pointers.size === 2 ? pinchDistance() : 0;
    if (pointers.size === 0) canvas.classList.remove('dragging');
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  function pinchDistance(): number {
    if (pointers.size < 2) return 0;
    const [a, b] = [...pointers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
}
