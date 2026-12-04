import './style.css';
import { buildGui } from './gui';
import { attachInteraction } from './interaction';
import { MIN_SCALE, createDefaultParams, defaultView } from './params';
import { Renderer } from './renderer';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const hud = document.querySelector<HTMLDivElement>('#hud')!;
const help = document.querySelector<HTMLDivElement>('#help')!;
const errorBox = document.querySelector<HTMLPreElement>('#error')!;

function showError(e: unknown): void {
  errorBox.textContent = e instanceof Error ? e.message : String(e);
  errorBox.hidden = false;
}

let renderer: Renderer;
try {
  renderer = new Renderer(canvas);
} catch (e) {
  showError(e);
  throw e;
}

const params = createDefaultParams();

// Render on demand: only when something changed or colours are cycling.
let dirty = true;
let lowQuality = false;
let lastInteraction = 0;
const INTERACTION_GRACE_MS = 150;
const requestRender = () => {
  dirty = true;
};

const ui = buildGui(params, {
  changed: () => {
    resize();
    requestRender();
  },
  resetView,
  exportPng: () => void exportPng(),
});

function resetView(): void {
  Object.assign(params, defaultView(params.type, params.julia), { rotation: 0 });
  ui.refresh();
  requestRender();
}

attachInteraction(canvas, params, {
  onViewChange: () => {
    lastInteraction = performance.now();
    ui.refresh();
    requestRender();
  },
  onPickJulia: (x, y) => {
    params.juliaCx = x;
    params.juliaCy = y;
    params.julia = true;
    resetView();
  },
});

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.key === 'r' || e.key === 'R') resetView();
  if (e.key === 'h' || e.key === 'H') {
    ui.gui.show(ui.gui._hidden);
    help.hidden = !help.hidden;
  }
});

function resize(): void {
  const dpr = window.devicePixelRatio * params.resolutionScale;
  const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    requestRender();
  }
}
new ResizeObserver(resize).observe(canvas);
resize();

let colorShift = 0;
let lastFrame = performance.now();

function frame(now: number): void {
  const dt = (now - lastFrame) / 1000;
  lastFrame = now;
  if (params.cycleSpeed !== 0) {
    colorShift = (colorShift + dt * params.cycleSpeed) % 1;
    dirty = true;
  }

  // While the user drags or zooms, drop supersampling; refine once they stop.
  const interacting = now - lastInteraction < INTERACTION_GRACE_MS;
  if (lowQuality && !interacting) dirty = true;

  if (dirty) {
    renderer.draw(params, { colorShift, samples: interacting ? 1 : params.samples });
    lowQuality = interacting && params.samples > 1;
    dirty = false;
    updateHud();
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

function updateHud(): void {
  const zoom = 1 / params.scale;
  const limit = params.scale <= MIN_SCALE * 1.01 ? ' · limite di precisione float32' : '';
  hud.textContent =
    `centro ${params.centerX.toFixed(10)}, ${params.centerY.toFixed(10)} · ` +
    `zoom ×${zoom < 1000 ? zoom.toFixed(2) : zoom.toExponential(2)} · ` +
    `${canvas.width}×${canvas.height}${limit}`;
}

async function exportPng(): Promise<void> {
  const { width, height } = canvas;
  const w = width * params.exportScale;
  const h = height * params.exportScale;
  if (Math.max(w, h) > renderer.maxSize) {
    alert(`Dimensione ${w}×${h} oltre il limite della GPU (${renderer.maxSize}px). Scegli una dimensione minore.`);
    return;
  }
  try {
    canvas.width = w;
    canvas.height = h;
    renderer.draw(params, { colorShift, samples: Math.max(2, params.samples) }, true);
    // toBlob snapshots the drawing buffer synchronously, before it is cleared.
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/png'));
    if (!blob) throw new Error('Esportazione PNG fallita.');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `frattale-${new Date().toISOString().replace(/[:.]/g, '-')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  } catch (e) {
    showError(e);
  } finally {
    canvas.width = width;
    canvas.height = height;
    requestRender();
  }
}
