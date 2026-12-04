import './style.css';
import { CurveJob, clearCurveCanvas, drawCurveSegments } from './curveRenderer';
import { CURVE_DEFS, DEFAULT_CURVE, buildCurve, clampDepth } from './curves';
import { analyse, boundaryMask, boxCountMask, boxCountPolyline, type DimensionResult } from './dimension';
import { DimensionPanel } from './dimensionPanel';
import { ExportJob, MAX_EXPORT_PIXELS, MAX_EXPORT_SIDE } from './export';
import { GalleryStore, GalleryView, fileName, type SavedImage } from './gallery';
import { buildGui } from './gui';
import { canvasToBlob, downloadBlob, makeThumbnail, pixelsToCanvas } from './images';
import { effectiveIter, isDeep } from './deep';
import { attachInteraction, minScale } from './interaction';
import {
  COMPLEX,
  CURVES,
  FRACTAL_TYPES,
  MIN_SCALE,
  NEWTON,
  isRootFinding,
  PLACES,
  createDefaultParams,
  defaultView,
  relativeCost,
  restoreParams,
  type Params,
} from './params';
import { Renderer, type RenderTarget } from './renderer';
import { GpuPacer, RenderJob, planTiles, tileCost, tileSizeFor } from './scheduler';

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const canvas = $<HTMLCanvasElement>('#view');
const curveCanvas = $<HTMLCanvasElement>('#curve');
const curveCtx = curveCanvas.getContext('2d')!;
const hud = $<HTMLDivElement>('#hud');
const toolbar = $<HTMLDivElement>('#toolbar');
const errorBox = $<HTMLPreElement>('#error');
const btnRun = $<HTMLButtonElement>('#btn-run');
const btnRunLabel = btnRun.querySelector<HTMLSpanElement>('.label')!;
const btnUndo = $<HTMLButtonElement>('#btn-undo');
const btnSave = $<HTMLButtonElement>('#btn-save');
const btnExport = $<HTMLButtonElement>('#btn-export');
const btnGallery = $<HTMLButtonElement>('#btn-gallery');
const btnDimension = $<HTMLButtonElement>('#btn-dimension');
const galleryCount = $<HTMLSpanElement>('#gallery-count');
const statusText = $<HTMLSpanElement>('#status-text');
const statusLive = $<HTMLSpanElement>('#status-live');
const progress = $<HTMLDivElement>('#progress');
const progressBar = progress.firstElementChild as HTMLDivElement;
const toastBox = $<HTMLDivElement>('#toast');

/** Fatal: the app cannot run (no WebGL2, shader error, GPU gone). */
function showFatal(e: unknown): void {
  errorBox.textContent = e instanceof Error ? e.message : String(e);
  errorBox.hidden = false;
}

let toastTimer = 0;
function toast(msg: string, kind: 'info' | 'error' = 'info'): void {
  toastBox.textContent = msg;
  toastBox.className = kind;
  toastBox.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => (toastBox.hidden = true), kind === 'error' ? 6000 : 3000);
}
const toastError = (e: unknown) => toast(e instanceof Error ? e.message : String(e), 'error');

// --- GPU ----------------------------------------------------------------
let renderer: Renderer;
/** What is on screen (complex family). `back` is scratch space for reprojection. */
let view: RenderTarget;
let back: RenderTarget;
let pacer: GpuPacer;
function initGpu(): void {
  renderer = new Renderer(canvas);
  view = renderer.createTarget(Math.max(1, canvas.width), Math.max(1, canvas.height));
  back = renderer.createTarget(Math.max(1, canvas.width), Math.max(1, canvas.height));
  pacer = new GpuPacer(renderer.gl);
}
try {
  initGpu();
} catch (e) {
  showFatal(e);
  throw e;
}

// --- Params, undo history, persistence ----------------------------------
const STORAGE_KEY = 'fractal-params-v1';
const params = createDefaultParams();
try {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved) restoreParams(params, JSON.parse(saved) as Partial<Params>);
} catch {
  /* storage unavailable or corrupt: start from defaults */
}
if (!(params.curve in CURVE_DEFS)) params.curve = DEFAULT_CURVE;

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(params));
  } catch {
    /* persistence is best effort */
  }
}

// Changes are committed to history after a short pause, so a slider drag or a wheel
// burst becomes one undo step; a new gesture commits immediately.
const history: Params[] = [];
let committed = structuredClone(params);
let commitTimer = 0;

function commit(): void {
  clearTimeout(commitTimer);
  if (JSON.stringify(params) === JSON.stringify(committed)) return;
  history.push(committed);
  if (history.length > 100) history.shift();
  committed = structuredClone(params);
  persist();
}

function scheduleCommit(): void {
  clearTimeout(commitTimer);
  commitTimer = window.setTimeout(commit, 400);
}
// Do not lose the last edit when the page is closed within the commit delay.
window.addEventListener('pagehide', commit);
document.addEventListener('visibilitychange', () => document.hidden && commit());

function undo(): void {
  commit();
  const prev = history.pop();
  if (!prev) return toast('Niente da annullare');
  restoreParams(params, prev);
  committed = structuredClone(prev);
  persist();
  ui.refresh();
  ui.markCustomPalette();
  resize();
  invalidate(false);
}

// --- Render state -------------------------------------------------------
// Complex family: RenderJob tiles into `view`, paced by GpuPacer. Curves: CurveJob draws
// on the 2D canvas. Any change replaces the job; Esc pauses it (and colour cycling).
type ViewJob = RenderJob | CurveJob;
let viewJob: ViewJob | null = null;
/** Last job that ran to completion: what a save during colour cycling refers to. */
let lastDone: ViewJob | null = null;
let exportJob: ExportJob | null = null;
let encoding = false;
let restartPending = true;
/** Next job starts with a 1-sample pass, so a rough image appears quickly. */
let previewPass = true;
let animationPaused = false;
let colorShift = 0;
let lastCycleStep = performance.now();
let contextLost = false;
let contextLosses = 0;
let warnedPrecision = false;
/** Curve + depth last drawn: the construction is animated only when they change. */
let lastCurveKey = '';

function invalidate(record = true): void {
  restartPending = true;
  previewPass = true;
  if (record) scheduleCommit();
  if (!dimension.isOpen) return;
  // A complex-plane estimate refers to one view: drop a running one, grey out a shown one.
  if (analysis) {
    cancelAnalysis();
    dimension.message('La vista è cambiata: premi “Calcola” per una nuova stima.');
  } else if (params.family !== CURVES) dimension.stale();
}

/** True when `a` and `b` differ only in centre and scale (pan/zoom). */
function onlyViewChanged(a: Params, b: Params): boolean {
  const strip = (p: Params) => JSON.stringify({ ...p, centerX: 0, centerY: 0, centerXLo: 0, centerYLo: 0, scale: 0 });
  return strip(a) === strip(b);
}

function startViewJob(paused = false): void {
  const prev = viewJob;
  // Zoomed deeper than this fractal supports (e.g. exponent changed at deep zoom): back off.
  if (params.scale < minScale(params)) {
    params.scale = minScale(params);
    ui.refresh();
    scheduleCommit();
  }
  const snapshot = structuredClone(params);
  restartPending = false;

  if (params.family === CURVES) {
    const def = CURVE_DEFS[params.curve];
    const depth = clampDepth(def, params.curveDepth);
    const key = `${params.curve}@${depth}`;
    const path = buildCurve(params.curve, depth);
    const animate = key !== lastCurveKey;
    lastCurveKey = key;
    viewJob = new CurveJob(path, snapshot, colorShift, animate, curveCanvasCleared);
    curveCanvasCleared = false;
  } else {
    // Pan/zoom: show the old image moved into place at once, then refine on top of it.
    // The kaleidoscope folds around the centre: a pan is not a rigid shift of the image.
    if (prev instanceof RenderJob && onlyViewChanged(prev.params, params) && params.kaleido === 1) {
      renderer.reproject(view, back, prev.params, params);
      [view, back] = [back, view];
      renderer.present(view);
    }
    const passes = previewPass && params.samples > 1 ? [1, params.samples] : [params.samples];
    const tiles = planTiles(view.width, view.height, tileSizeFor(params, params.samples), passes);
    viewJob = new RenderJob(tiles, snapshot, colorShift);
  }
  previewPass = false;
  if (paused) viewJob.paused = true;
}

const cycling = () => params.cycleSpeed !== 0;
const viewRunning = () => !!viewJob && !viewJob.done && !viewJob.paused;

function stop(): void {
  if (exportJob) {
    exportJob.dispose();
    exportJob = null;
    toast('Esportazione annullata');
    return;
  }
  if (analysis) {
    cancelAnalysis();
    dimension.message('Calcolo annullato.');
  }
  if (viewJob && !viewJob.done) viewJob.paused = true;
  animationPaused = true;
}

function resume(): void {
  if (viewJob) viewJob.paused = false;
  animationPaused = false;
  lastCycleStep = performance.now();
}

const canStop = () => !!exportJob || !!analysis || viewRunning() || (cycling() && !animationPaused);
const canResume = () => (!!viewJob && viewJob.paused && !viewJob.done) || (cycling() && animationPaused);

function showFamily(): void {
  const curves = params.family === CURVES;
  curveCanvas.hidden = !curves;
}

// --- UI -----------------------------------------------------------------
const ui = buildGui(params, {
  changed: () => {
    showFamily();
    resize();
    invalidate();
  },
  resetView,
  goTo: (name) => {
    commit();
    Object.assign(params, PLACES[name], {
      centerXLo: 0,
      centerYLo: 0,
      family: COMPLEX,
      type: FRACTAL_TYPES.Mandelbrot,
      julia: false,
      power: 2,
      rotation: 0,
    });
    params.maxIter = Math.max(params.maxIter, 1000);
    ui.refresh();
    showFamily();
    invalidate();
  },
  exportPng: () => startExport(params, currentShift(), canvas.width, canvas.height),
});

function resetView(): void {
  Object.assign(params, defaultView(params), { rotation: 0 });
  ui.refresh();
  showFamily();
  invalidate();
}

attachInteraction(canvas, params, {
  onGestureStart: commit,
  onViewChange: () => {
    ui.refresh();
    invalidate();
  },
  onPickJulia: (x, y) => {
    if (params.family !== COMPLEX) return;
    commit();
    params.juliaCx = x;
    params.juliaCy = y;
    params.julia = true;
    resetView();
  },
});

const store = new GalleryStore();
const gallery = new GalleryView($('#gallery'), store, {
  onRestore: (img: SavedImage) => {
    commit();
    restoreParams(params, img.params);
    params.colorOffset = (params.colorOffset + img.colorShift) % 1;
    colorShift = 0;
    ui.refresh();
    ui.markCustomPalette();
    showFamily();
    resize();
    invalidate();
    toast('Parametri ripristinati · Ctrl+Z per tornare indietro');
  },
  onDownload: (img) => {
    downloadBlob(img.blob, fileName(img));
    toast(`Scaricata ${fileName(img)}`);
  },
  // Re-render at the saved frame size, not the current window's.
  onExportHd: (img) => startExport(img.params, img.colorShift, img.width, img.height),
  onCountChange: (n) => (galleryCount.textContent = n ? `(${n})` : ''),
  onError: toastError,
  onToggle: (open) => {
    btnGallery.setAttribute('aria-expanded', String(open));
    if (open) {
      dimension.toggle(false);
      // On narrow windows the drawer and the panel cannot both fit.
      if (window.innerWidth < 1100) ui.gui.close();
    } else btnGallery.focus();
  },
});
gallery.refresh().catch(toastError);

const dimension = new DimensionPanel($('#dimension'), () => startAnalysis(), (open) => {
  btnDimension.setAttribute('aria-expanded', String(open));
  if (open) {
    gallery.toggle(false);
    if (params.family === CURVES) startAnalysis();
    else dimension.message('Premi “Calcola” per stimare la dimensione del bordo nella vista corrente.');
  } else {
    cancelAnalysis();
    btnDimension.focus();
  }
});

btnRun.addEventListener('click', () => (canStop() ? stop() : resume()));
btnUndo.addEventListener('click', undo);
btnSave.addEventListener('click', () => void saveView());
btnExport.addEventListener('click', () => startExport(params, currentShift(), canvas.width, canvas.height));
btnGallery.addEventListener('click', () => gallery.toggle());
btnDimension.addEventListener('click', () => dimension.toggle());

function showChrome(): void {
  document.body.classList.remove('chrome-hidden');
  ui.gui.show(true);
}

// Capture phase: lil-gui stops keydown propagation from its own controls.
window.addEventListener(
  'keydown',
  (e) => {
    // Esc works even while a panel control has focus: stopping a heavy render must always be reachable.
    if (e.key === 'Escape') {
      if (canStop()) stop();
      else if (gallery.isOpen) gallery.toggle(false);
      else if (dimension.isOpen) dimension.toggle(false);
      return;
    }
    const t = e.target as HTMLElement;
    const typing = t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;
    if (typing) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undo();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    // Buttons: Space would also click them, so let the default happen.
    if (e.key === ' ' && t instanceof HTMLButtonElement) return;
    switch (e.key.toLowerCase()) {
      case ' ':
        e.preventDefault();
        if (canResume()) resume();
        else if (canStop()) stop();
        break;
      case 'backspace':
        e.preventDefault();
        undo();
        break;
      case 'r':
        commit();
        resetView();
        break;
      case 's':
        void saveView();
        break;
      case 'e':
        startExport(params, currentShift(), canvas.width, canvas.height);
        break;
      case 'g':
        showChrome();
        gallery.toggle();
        break;
      case 'd':
        showChrome();
        dimension.toggle();
        break;
      case 'h': {
        const hide = !document.body.classList.contains('chrome-hidden');
        if (hide) {
          (document.activeElement as HTMLElement | null)?.blur();
          gallery.toggle(false);
          dimension.toggle(false);
        }
        document.body.classList.toggle('chrome-hidden', hide);
        ui.gui.show(!hide);
        break;
      }
    }
  },
  { capture: true },
);

/** Set when resizing wiped the curve canvas: the next curve job must draw on it directly. */
let curveCanvasCleared = false;

function resize(): void {
  const dpr = window.devicePixelRatio * params.resolutionScale;
  let w = Math.max(1, Math.round(canvas.clientWidth * dpr));
  let h = Math.max(1, Math.round(canvas.clientHeight * dpr));
  // Same factor on both sides: keeps the aspect ratio, so pixel→complex mapping stays exact.
  const k = Math.min(1, renderer.maxSize / w, renderer.maxSize / h);
  w = Math.max(1, Math.floor(w * k));
  h = Math.max(1, Math.floor(h * k));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    curveCanvas.width = w;
    curveCanvas.height = h;
    curveCanvasCleared = true;
    renderer.resizeTarget(view, w, h);
    renderer.resizeTarget(back, w, h);
    viewJob = null; // old image no longer matches the buffer: no reprojection
    invalidate(false);
  }
}
new ResizeObserver(resize).observe(canvas);
new ResizeObserver(() => document.body.style.setProperty('--toolbar-h', `${toolbar.offsetHeight}px`)).observe(toolbar);
showFamily();
resize();

// --- WebGL context loss --------------------------------------------------
let restoreTimer = 0;
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  contextLost = true;
  contextLosses++;
  exportJob = null;
  if (analysis) dimension.message('Calcolo interrotto dal reset della GPU.');
  cancelAnalysis();
  viewJob = null;
  pacer.reset();
  toast('La GPU si è resettata (impostazioni troppo pesanti?). Ripristino in corso…', 'error');
  restoreTimer = window.setTimeout(
    () => showFatal('La GPU non è stata ripristinata. Ricarica la pagina e riduci iterazioni, antialiasing o risoluzione.'),
    8000,
  );
});
canvas.addEventListener('webglcontextrestored', () => {
  clearTimeout(restoreTimer);
  try {
    initGpu();
    contextLost = false;
    resize();
    renderer.resizeTarget(view, canvas.width, canvas.height);
    renderer.resizeTarget(back, canvas.width, canvas.height);
    // Avoid a reset loop: after a loss, wait for the user before rendering the same heavy view.
    startViewJob(true);
    animationPaused = true;
    toast(
      contextLosses > 1
        ? 'GPU ripristinata. Rendering in pausa: riduci iterazioni o antialiasing, poi premi Spazio.'
        : 'GPU ripristinata. Rendering in pausa: premi Spazio per riprendere.',
    );
  } catch (e) {
    showFatal(e);
  }
});

// --- Frame loop ---------------------------------------------------------
function frame(now: number): void {
  requestAnimationFrame(frame);
  if (contextLost) return;
  try {
    step(now);
  } catch (e) {
    // Never let one failure kill the loop: drop export and analysis, report.
    exportJob?.dispose();
    exportJob = null;
    if (analysis) dimension.message('Calcolo interrotto da un errore.');
    cancelAnalysis();
    toastError(e);
  }
  updateStatus();
}

function step(now: number): void {
  if (restartPending) startViewJob();

  // Curves are drawn on the CPU (2D canvas): a time budget per frame, no GPU pacing.
  if (viewJob instanceof CurveJob && viewRunning()) {
    viewJob.step(curveCtx, curveCanvas.width, curveCanvas.height, 12);
    if (viewJob.done) onViewDone(viewJob);
  }

  if (pacer.ready(now)) {
    let budget = pacer.budget;
    let worked = false;

    // The view always gets at least one tile, so it never stays blank during an export or analysis.
    if (viewJob instanceof RenderJob && viewRunning()) {
      const job = viewJob;
      let used = 0;
      const share = exportJob || analysis ? Math.max(1, budget * 0.25) : budget;
      for (let t = job.peek(); t && (used === 0 || used + tileCost(t, job.params) <= share); t = job.peek()) {
        job.take();
        used += tileCost(t, job.params);
        renderer.drawTile(view, job.params, { colorShift: job.colorShift, samples: t.samples }, {
          res: [view.width, view.height],
          dst: [t.x, t.y, t.w, t.h],
        });
      }
      renderer.present(view);
      budget -= used;
      worked = true;
      if (job.done) onViewDone(job);
    }

    if (analysis) {
      budget -= stepAnalysis(Math.max(1, budget));
      worked = true;
    }

    if (exportJob) {
      exportJob.step(Math.max(1, budget));
      worked = true;
      if (exportJob.job.done) void finishExport(exportJob);
    }

    if (worked) pacer.submitted(now);
  }

  // Colour cycling: once a frame is complete, advance the palette and render the next one.
  if (cycling() && !animationPaused && viewJob?.done && !restartPending) {
    colorShift = (colorShift + Math.min(0.1, (now - lastCycleStep) / 1000) * params.cycleSpeed + 1) % 1;
    lastCycleStep = now;
    startViewJob();
  } else if (!cycling() || animationPaused) {
    lastCycleStep = now;
  }
}

function onViewDone(job: ViewJob): void {
  lastDone = job;
  // Curves: the estimate depends only on curve and depth, recompute when those change.
  if (job instanceof CurveJob && dimension.isOpen && curveDimKey() !== shownCurveDim) startAnalysis();
}

requestAnimationFrame(frame);

// --- Status bar -----------------------------------------------------------
// DOM writes only when something changed: the loop runs every frame.
const shown = new Map<string, string>();
function setText(key: string, el: HTMLElement, text: string): void {
  if (shown.get(key) === text) return;
  shown.set(key, text);
  el.textContent = text;
}

function updateStatus(): void {
  let text: string;
  let live: string;
  let value = 1;
  let state = 'idle';
  const curves = params.family === CURVES;
  const verb = curves ? 'Costruzione' : 'Rendering';
  if (exportJob) {
    value = exportJob.job.progress;
    state = 'export';
    text = `Esportazione ${exportJob.width}×${exportJob.height}: ${Math.floor(value * 100)}% · Esc annulla`;
    live = 'Esportazione in corso';
  } else if (encoding) {
    state = 'export';
    text = live = 'Codifica PNG…';
  } else if (viewJob && !viewJob.done) {
    value = viewJob.progress;
    state = viewJob.paused ? 'paused' : 'running';
    text = viewJob.paused
      ? `Interrotto al ${Math.floor(value * 100)}% · Spazio riprende`
      : `${verb} ${Math.floor(value * 100)}% · Esc interrompe`;
    live = viewJob.paused ? 'Interrotto' : `${verb} in corso`;
  } else if (cycling()) {
    state = animationPaused ? 'paused' : 'cycling';
    text = live = animationPaused ? 'Animazione in pausa · Spazio riprende' : 'Animazione colori · Esc ferma';
  } else if (viewJob) {
    text = `Completato in ${viewJob.elapsed.toFixed(2)} s`;
    live = 'Completato';
  } else {
    text = live = '';
  }
  if (curves && viewJob instanceof CurveJob) text += ` · ${viewJob.path.segments.toLocaleString('it-IT')} segmenti`;
  const iters = effectiveIter(params);
  const cost = relativeCost(params, canvas.width * canvas.height, iters);
  if (cost > 20 && state !== 'export') text += ` · calcolo ×${Math.round(cost)} più pesante della vista iniziale`;
  setText('status', statusText, text);
  // Screen readers get state changes only, not every percent.
  setText('live', statusLive, live);
  progress.dataset.state = state;
  progress.classList.toggle('heavy', cost > 20);
  const pct = (value * 100).toFixed(1);
  if (shown.get('pct') !== pct) {
    shown.set('pct', pct);
    progressBar.style.width = `${pct}%`;
    progress.setAttribute('aria-valuenow', String(Math.floor(value * 100)));
  }

  const stopMode = canStop() || !canResume();
  setText('run', btnRunLabel, stopMode ? 'Interrompi' : 'Riprendi');
  btnRun.dataset.mode = stopMode ? 'stop' : 'resume';
  btnRun.disabled = !canStop() && !canResume();
  btnRun.classList.toggle('active', canStop());
  btnUndo.disabled = history.length === 0 && JSON.stringify(params) === JSON.stringify(committed);
  btnExport.disabled = !!exportJob || encoding;
  btnExport.title = `Calcola e scarica un PNG ${canvas.width * params.exportScale}×${canvas.height * params.exportScale} (E)`;

  const floor = minScale(params);
  if (!curves && params.scale <= floor * 1.01 && !warnedPrecision) {
    warnedPrecision = true;
    toast(
      floor === MIN_SCALE
        ? 'Zoom massimo per questo frattale. Lo zoom profondo funziona con Mandelbrot e Julia (esponente 2).'
        : 'Zoom massimo raggiunto (×10²⁸): oltre serve più precisione numerica.',
    );
  } else if (params.scale > floor * 1.5) {
    warnedPrecision = false;
  }

  const zoom = 1 / params.scale;
  const digits = Math.min(16, Math.max(6, Math.ceil(-Math.log10(params.scale)) + 3));
  const deep = !curves && isDeep(params) ? ' · zoom profondo' : '';
  setText(
    'hud',
    hud,
    `centro ${(params.centerX + params.centerXLo).toFixed(digits)}, ${(params.centerY + params.centerYLo).toFixed(digits)} · ` +
      `zoom ×${zoom < 1000 ? zoom.toFixed(2) : zoom.toExponential(2)}` +
      (curves ? '' : ` · ${iters.toLocaleString('it-IT')} iterazioni${deep}`) +
      ` · ${canvas.width}×${canvas.height}`,
  );
}

// --- Fractal dimension -----------------------------------------------------
// Curves: box counting on the polyline. Complex family: a GPU pass renders class ids
// (escaped / inside, Newton basin), their boundary is box-counted on the pixel grid.
let analysis: { job: RenderJob; target: RenderTarget } | null = null;
/** Curve dimension results by `curve@depth`: they do not depend on the view. */
const curveDimCache = new Map<string, DimensionResult>();
let shownCurveDim = '';

function curveDimKey(): string {
  return `${params.curve}@${clampDepth(CURVE_DEFS[params.curve], params.curveDepth)}`;
}

function cancelAnalysis(): void {
  if (!analysis) return;
  renderer.deleteTarget(analysis.target);
  analysis = null;
}

function startAnalysis(): void {
  cancelAnalysis();
  if (params.family === CURVES) {
    const key = curveDimKey();
    const cached = curveDimCache.get(key);
    shownCurveDim = key;
    if (cached) return dimension.show(cached);
    dimension.busy('Calcolo…');
    // Let the "Calcolo…" text paint before the (synchronous) count.
    // Captured now: params may change before the timeout fires, and the result is cached under `key`.
    const curve = params.curve;
    const def = CURVE_DEFS[curve];
    const depth = clampDepth(def, params.curveDepth);
    setTimeout(() => {
      try {
        const path = buildCurve(curve, depth);
        const res = analyse(
            boxCountPolyline(path.points, path.segmentLength),
            `Box-counting sulla curva al livello ${depth} (${path.segments.toLocaleString('it-IT')} segmenti). ` +
              'Si contano le caselle di lato ε toccate dalla curva; D è la pendenza della retta. ' +
              'I punti grigi sono scale più piccole di un segmento, dove la curva sembra una semplice linea (pendenza → 1).',
            def.dimension,
            def.dimensionNote,
          );
        curveDimCache.set(key, res);
        if (shownCurveDim === key) dimension.show(res);
      } catch (e) {
        if (shownCurveDim === key) dimension.message(e instanceof Error ? e.message : String(e));
      }
    }, 30);
    return;
  }
  shownCurveDim = '';
  const p = structuredClone(params);
  const target = renderer.createTarget(view.width, view.height);
  analysis = { job: new RenderJob(planTiles(view.width, view.height, tileSizeFor(p, 1), [1]), p, 0), target };
  dimension.busy('Calcolo del bordo sulla GPU…');
}

/** Renders classification tiles within `budget`; returns units used. */
function stepAnalysis(budget: number): number {
  const a = analysis!;
  let used = 0;
  for (let t = a.job.peek(); t && (used === 0 || used + tileCost(t, a.job.params) <= budget); t = a.job.peek()) {
    a.job.take();
    used += tileCost(t, a.job.params);
    renderer.drawTile(a.target, a.job.params, { colorShift: 0, samples: 1, classify: true }, {
      res: [a.target.width, a.target.height],
      dst: [t.x, t.y, t.w, t.h],
    });
  }
  if (a.job.done) finishAnalysis(a);
  return used;
}

function finishAnalysis(a: { job: RenderJob; target: RenderTarget }): void {
  const { width: w, height: h } = a.target;
  const px = renderer.read(a.target, 0, 0, w, h);
  cancelAnalysis();
  const cls = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) cls[i] = px[4 * i];
  const mask = boundaryMask(cls, w, h);
  let count = 0;
  for (const v of mask) count += v;
  if (count < 16) {
    dimension.message('Nella vista non c’è abbastanza bordo da misurare: inquadra il contorno del frattale e ricalcola.');
    return;
  }
  const p = a.job.params;
  let theoretical: number | undefined;
  let note: string;
  if (isRootFinding(p.type))
    note = `Bordo tra i bacini di ${p.type === NEWTON ? 'Newton' : 'Halley'}: non esiste una formula semplice per la dimensione.`;
  else if (p.type === FRACTAL_TYPES.Mandelbrot && !p.julia && p.power === 2) {
    theoretical = 2;
    note =
      'Il bordo del Mandelbrot ha dimensione di Hausdorff 2 (Shishikura, 1998). A risoluzione finita la stima esce più bassa: zooma sul contorno per avvicinarti.';
  } else if (p.julia) note = 'Per gli insiemi di Julia la dimensione dipende da c e in generale non ha formula chiusa.';
  else note = 'Per questa famiglia non è nota una formula chiusa.';
  dimension.show(
    analyse(
      boxCountMask(mask, w, h),
      `Box-counting sul bordo (${count.toLocaleString('it-IT')} pixel di bordo, ${w}×${h}). ` +
        'Caselle di 2, 4, 8… pixel; ε è relativo al lato corto della vista. Il primo punto (1 pixel) è escluso dalla retta.',
      theoretical,
      note,
    ),
  );
}

// --- Saving -------------------------------------------------------------
function currentShift(): number {
  return viewJob?.colorShift ?? colorShift;
}

async function addToGallery(src: HTMLCanvasElement, blob: Blob, p: Params, shift: number, partial: boolean): Promise<SavedImage> {
  const img: SavedImage = {
    created: Date.now(),
    width: src.width,
    height: src.height,
    blob,
    thumb: await makeThumbnail(src),
    params: structuredClone(p),
    colorShift: shift,
    partial,
  };
  img.id = await store.add(img);
  await gallery.refresh();
  return img;
}

function snapshotView(): HTMLCanvasElement {
  if (params.family === CURVES) {
    const c = document.createElement('canvas');
    c.width = curveCanvas.width;
    c.height = curveCanvas.height;
    c.getContext('2d')!.drawImage(curveCanvas, 0, 0);
    return c;
  }
  return pixelsToCanvas(renderer.read(view, 0, 0, view.width, view.height), view.width, view.height);
}

let saving = false;
/** Saves what is on screen right now, finished or not. */
async function saveView(): Promise<void> {
  if (!viewJob || saving) return;
  saving = true;
  btnSave.disabled = true;
  toast('Salvataggio…');
  try {
    // While colours cycle the next frame is always in progress: the screen shows the last complete one.
    const job = cycling() && !viewJob.done && lastDone ? lastDone : viewJob;
    const partial = !job.done;
    const src = snapshotView();
    const blob = await canvasToBlob(src);
    await addToGallery(src, blob, job.params, job.colorShift, partial);
    const where = store.persistent ? 'nella galleria' : 'nella galleria (solo per questa sessione)';
    toast(partial ? `Salvata ${where} · incompleta` : `Salvata ${where}`);
  } catch (e) {
    toastError(e);
  } finally {
    saving = false;
    btnSave.disabled = false;
  }
}

function startExport(p: Params, shift: number, baseW: number, baseH: number): void {
  if (exportJob || encoding) return toast('Esportazione già in corso');
  const w = baseW * params.exportScale;
  const h = baseH * params.exportScale;
  if (w * h > MAX_EXPORT_PIXELS || Math.max(w, h) > MAX_EXPORT_SIDE) {
    return toast(`${w}×${h} è troppo grande: scegli una dimensione minore o riduci la risoluzione.`, 'error');
  }
  if (p.family === CURVES) return void exportCurve(structuredClone(p), shift, w, h);
  try {
    exportJob = new ExportJob(renderer, structuredClone(p), shift, w, h);
  } catch (e) {
    toastError(e);
  }
}

/** Curves are vector data: the export simply redraws them at the target size. */
async function exportCurve(p: Params, shift: number, w: number, h: number): Promise<void> {
  encoding = true;
  toast(`Disegno ${w}×${h}…`);
  await new Promise((r) => setTimeout(r, 30));
  try {
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error(`Il browser non riesce a creare un'immagine ${w}×${h}.`);
    const def = CURVE_DEFS[p.curve];
    const path = buildCurve(p.curve, clampDepth(def, p.curveDepth));
    clearCurveCanvas(ctx, w, h, p);
    drawCurveSegments(ctx, w, h, path, p, shift, 0, path.segments);
    await deliver(out, p, shift);
  } catch (e) {
    toastError(e);
  } finally {
    encoding = false;
  }
}

async function finishExport(job: ExportJob): Promise<void> {
  exportJob = null;
  job.dispose();
  encoding = true;
  try {
    await deliver(job.out, job.job.params, job.job.colorShift);
  } catch (e) {
    toastError(e);
  } finally {
    encoding = false;
  }
}

/** Download first: the file must not depend on the gallery (quota, IndexedDB denied). */
async function deliver(out: HTMLCanvasElement, p: Params, shift: number): Promise<void> {
  const blob = await canvasToBlob(out);
  const img: SavedImage = {
    created: Date.now(),
    width: out.width,
    height: out.height,
    blob,
    thumb: blob,
    params: p,
    colorShift: shift,
    partial: false,
  };
  downloadBlob(blob, fileName(img));
  toast(`Scaricata ${fileName(img)} (cartella Download)`);
  try {
    await addToGallery(out, blob, p, shift, false);
  } catch (e) {
    toast(`File scaricato, ma non salvato in galleria: ${e instanceof Error ? e.message : e}`, 'error');
  }
}
