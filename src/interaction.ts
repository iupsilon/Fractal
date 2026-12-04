import { MAX_SCALE, MIN_SCALE, type Params } from './params';

export interface InteractionHooks {
  /** Centre, scale or Julia constant changed. */
  onViewChange(): void;
  /** Shift+click: use this complex point as the Julia constant. */
  onPickJulia(x: number, y: number): void;
}

/** Maps a client-space point to the complex plane, mirroring the shader's mapping. */
export function screenToComplex(p: Params, canvas: HTMLCanvasElement, clientX: number, clientY: number): [number, number] {
  const r = canvas.getBoundingClientRect();
  const x = ((clientX - r.left - 0.5 * r.width) / r.height) * 2 * p.scale;
  const y = ((0.5 * r.height - (clientY - r.top)) / r.height) * 2 * p.scale;
  const a = (p.rotation * Math.PI) / 180;
  return [p.centerX + Math.cos(a) * x - Math.sin(a) * y, p.centerY + Math.sin(a) * x + Math.cos(a) * y];
}

export function attachInteraction(canvas: HTMLCanvasElement, p: Params, hooks: InteractionHooks): void {
  const zoomAt = (clientX: number, clientY: number, factor: number) => {
    const [px, py] = screenToComplex(p, canvas, clientX, clientY);
    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, p.scale * factor));
    const f = next / p.scale;
    p.scale = next;
    p.centerX = px + (p.centerX - px) * f;
    p.centerY = py + (p.centerY - py) * f;
    hooks.onViewChange();
  };

  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const delta = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * 40 : e.deltaY;
      zoomAt(e.clientX, e.clientY, Math.exp(delta * 0.0015));
    },
    { passive: false },
  );

  canvas.addEventListener('dblclick', (e) => zoomAt(e.clientX, e.clientY, e.altKey ? 2 : 0.5));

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
      const h = canvas.getBoundingClientRect().height;
      const dx = (-(cur.x - prev.x) / h) * 2 * p.scale;
      const dy = ((cur.y - prev.y) / h) * 2 * p.scale;
      const a = (p.rotation * Math.PI) / 180;
      p.centerX += Math.cos(a) * dx - Math.sin(a) * dy;
      p.centerY += Math.sin(a) * dx + Math.cos(a) * dy;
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
