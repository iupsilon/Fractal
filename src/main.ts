import './style.css';
import { CurveJob, clearCurveCanvas, drawCurveSegments } from './curveRenderer';
import { Fractal3D, Fractal3DJob, cameraDistance3D, render3DToCanvas } from './fractal3d';
import { BaseCanvasJob } from './canvasJob';
import { makeCanvasJob } from './canvasJobs';
import { CURVE_DEFS, buildCurve, clampDepth } from './curves';
import { ATTRACTORS, AttractorJob, attractorPoints, attractorShape, attrParams } from './attractors';
import { isBuddha } from './buddhabrot';
import { DensityJob, setDensityWorkerFactory } from './density';
import { makeDensityJob } from './densityJobs';
// A separate bundle, inlined so it also works from the single-file build (file://).
import DensityWorker from './densityWorker?worker&inline';
import MinibrotWorker from './minibrotWorker?worker&inline';
import { minibrotCapable, type MinibrotResult } from './minibrot';

setDensityWorkerFactory(() => new DensityWorker());
import { FLAME_RANDOM, boxCountPoints, ifsDef, ifsShape, samplePoints } from './ifs';
import { analyse, boundaryMask, boxCountMask, boxCountPolyline, type DimensionResult } from './dimension';
import { DimensionPanel } from './dimensionPanel';
import { ExportJob, MAX_EXPORT_PIXELS, MAX_EXPORT_SIDE } from './export';
import { VIDEO_FPS, ZoomVideoJob, videoKeyframes, videoSupported } from './video';
import { GalleryStore, GalleryView, fileName, type SavedImage } from './gallery';
import { buildGui } from './gui';
import { canvasToBlob, downloadBlob, makeThumbnail, pixelsToCanvas } from './images';
import { DEEP_FRAC_MIN_SCALE, DF_MIN_SCALE, bitsFor, centerFixed, effectiveIter, isDeep, isDoubleFloat, setCenterDecimal } from './deep';
import { toDecimal } from './fixed';
import { LYAP_MIN_SCALE, attachInteraction, minScale } from './interaction';
import {
  AUTOMATA,
  COMPLEX,
  CURVES,
  DLA,
  NATURE,
  NOISE,
  ORBITS,
  THREE_D,
  TILINGS,
  isCanvasFamily,
  isDensity,
  FRACTAL_TYPES,
  MIN_SCALE,
  NEWTON,
  isRootFinding,
  PLACES,
  createDefaultParams,
  MAX_SCALE,
  defaultView,
  relativeCost,
  restoreParams,
  type Params,
} from './params';
import { Renderer, type RenderTarget } from './renderer';
import { GpuPacer, RenderJob, planTiles, tileCost, tileSizeFor } from './scheduler';
import { histKey, probeTiles } from './histogram';
import { hashFromParams, paramsFromHash } from './link';
import { currentLang, initI18n, t } from './i18n';

initI18n();

let lastNoAttractor = '';
const NO_ATTRACTOR = t('Con questi parametri il punto cade in un punto fisso, in un ciclo o fugge: nessun attrattore da disegnare.');

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const canvas = $<HTMLCanvasElement>('#view');
const curveCanvas = $<HTMLCanvasElement>('#curve');
const view3d = $<HTMLCanvasElement>('#view3d');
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
/** Copy of the one-sample preview pass: guide for the adaptive antialiasing pass. */
let guide: RenderTarget;
/** View job whose preview is in `guide` (null: none yet, or the job has no preview pass). */
let guideJob: RenderJob | null = null;
let pacer: GpuPacer;
let renderer3d: Fractal3D | null = null;
function initGpu(): void {
  renderer = new Renderer(canvas);
  view = renderer.createTarget(Math.max(1, canvas.width), Math.max(1, canvas.height));
  back = renderer.createTarget(Math.max(1, canvas.width), Math.max(1, canvas.height));
  guide = renderer.createTarget(Math.max(1, canvas.width), Math.max(1, canvas.height));
  guideJob = null;
  pacer = new GpuPacer(renderer.gl);
}
try {
  initGpu();
} catch (e) {
  showFatal(e);
  throw e;
}

/** Creates the 3D renderer lazily, so a failure there does not break the 2D families. */
function ensure3D(): Fractal3D {
  if (!renderer3d) renderer3d = new Fractal3D(view3d);
  return renderer3d;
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
// A shared link wins over the last session.
const linked = paramsFromHash(location.hash);
if (linked) restoreParams(params, { ...createDefaultParams(), ...linked });

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(params));
  } catch {
    /* persistence is best effort */
  }
  syncHash();
}

/**
 * The address always describes the committed view: copying it shares it. replaceState adds no
 * browser history entry and fires no hashchange.
 */
function syncHash(): void {
  const hash = hashFromParams(params);
  if (location.hash !== hash) window.history.replaceState(null, '', hash || location.pathname + location.search);
}
syncHash();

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

/** A link pasted into this tab's address bar (a hash without a link changes nothing). */
window.addEventListener('hashchange', () => {
  const p = paramsFromHash(location.hash);
  if (!p) return;
  commit();
  restoreParams(params, { ...createDefaultParams(), ...p });
  lastAnimation = animationKeys();
  committed = structuredClone(params);
  persist();
  ui.refresh();
  ui.markCustomPalette();
  showFamily();
  resize();
  invalidate(false);
});

function undo(): void {
  commit();
  const prev = history.pop();
  if (!prev) {
    toast(t('Niente da annullare'));
    return;
  }
  restoreParams(params, prev);
  lastAnimation = animationKeys(); // restoring is not switching an animation on
  committed = structuredClone(prev);
  persist();
  ui.refresh();
  ui.markCustomPalette();
  resize();
  invalidate(false);
}

// --- Render state -------------------------------------------------------
// Complex family: RenderJob tiles into `view`, paced by GpuPacer. Curves: CurveJob draws
// on the 2D canvas; IFS: IfsJob plays the chaos game into a histogram shown on the same
// canvas. Any change replaces the job; Esc pauses it (and colour cycling).
type ViewJob = RenderJob | CurveJob | DensityJob | BaseCanvasJob | Fractal3DJob;
let viewJob: ViewJob | null = null;
/** Last job that ran to completion: what a save during colour cycling refers to. */
let lastDone: ViewJob | null = null;
let exportJob: ExportJob | null = null;
/** Zoom video being rendered (keyframes through the pacer, frames encoded in between). */
let videoJob: ZoomVideoJob | null = null;
let encoding = false;
let restartPending = true;
/** Next job starts with a 1-sample pass, so a rough image appears quickly. */
let previewPass = true;
let animationPaused = false;
let colorShift = 0;
let lastCycleStep = performance.now();
let contextLost = false;
let contextLosses = 0;
let context3dLost = false;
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
    dimension.message(t('La vista è cambiata: premi “Calcola” per una nuova stima.'));
  } else if (params.family === COMPLEX) dimension.stale();
}

/** True when `a` and `b` differ only in centre and scale (pan/zoom). */
function onlyViewChanged(a: Params, b: Params): boolean {
  const strip = (p: Params) => JSON.stringify({ ...p, centerX: 0, centerY: 0, centerXLo: 0, centerYLo: 0, centerXBig: '', centerYBig: '', scale: 0 });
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
  applyBreath(snapshot);
  jobPhase = breathPhase;
  restartPending = false;

  if (params.family === THREE_D) {
    if (context3dLost) {
      viewJob = null;
      if (!restore3dTimer) {
        toast(t('La GPU si è resettata: ripristino del frattale 3D in corso…'), 'error');
        arm3dRestoreTimeout();
      }
    } else {
      ensure3D();
      viewJob = new Fractal3DJob(snapshot, colorShift);
    }
  } else if (isCanvasFamily(params.family)) {
    viewJob = makeCanvasJob(snapshot, colorShift, curveCanvas.width, curveCanvas.height)!;
    curveCanvasCleared = false;
  } else if (params.family === CURVES) {
    const def = CURVE_DEFS[params.curve];
    const depth = clampDepth(def, params.curveDepth);
    const key = `${params.curve}@${depth}`;
    const path = buildCurve(params.curve, depth);
    const animate = key !== lastCurveKey;
    lastCurveKey = key;
    viewJob = new CurveJob(path, snapshot, colorShift, animate, curveCanvasCleared);
    curveCanvasCleared = false;
  } else if (isDensity(params.family)) {
    const w = curveCanvas.width;
    const h = curveCanvas.height;
    // Only colours changed (palette, cycling): repaint the finished histogram instead of replaying it.
    const reuse = prev instanceof DensityJob && prev.canRecolor(params, w, h) ? prev : undefined;
    viewJob = makeDensityJob(snapshot, colorShift, w, h, reuse);
    // Once per parameter set, not at every pan or zoom step.
    if (viewJob instanceof AttractorJob && !viewJob.shape.ok && viewJob.shape.key !== lastNoAttractor) toast(NO_ATTRACTOR);
    lastNoAttractor = viewJob instanceof AttractorJob && !viewJob.shape.ok ? viewJob.shape.key : '';
    curveCanvasCleared = false; // the IFS paint covers the whole canvas
  } else {
    // Pan/zoom: show the old image moved into place at once, then refine on top of it.
    // The kaleidoscope folds around the centre: a pan is not a rigid shift of the image.
    if (prev instanceof RenderJob && onlyViewChanged(prev.params, params) && params.kaleido === 1) {
      renderer.reproject(view, back, prev.params, params);
      [view, back] = [back, view];
      renderer.present(view);
    }
    // While the Julia set breathes every frame is replaced at once: one sample per pixel is enough.
    const passes = breathing() && !animationPaused ? [1] : previewPass && params.samples > 1 ? [1, params.samples] : [params.samples];
    const tiles = planTiles(view.width, view.height, tileSizeFor(params, params.samples), passes);
    // A breathing Julia keeps the colours of its centre constant: one probe, no flicker.
    const histFrom = breathing() ? structuredClone(params) : snapshot;
    const probe = probeTiles(histFrom, view.width, view.height, (k) => renderer.hasHistogram(k));
    viewJob = new RenderJob([...probe, ...tiles], snapshot, colorShift, histFrom);
    offscreenJob = breathing() && !animationPaused;
  }
  previewPass = false;
  if (paused && viewJob) viewJob.paused = true;
  // A replaced point-cloud job hands its workers over (a finished one shares only its histogram).
  if (prev instanceof DensityJob && prev !== viewJob) prev.dispose();
  if (prev instanceof BaseCanvasJob && prev !== viewJob) prev.dispose();
}

// Colour cycling re-colours a finished job; CPU canvas families would replay their simulation.
const cycling = () =>
  params.cycleSpeed !== 0 && (params.family === COMPLEX || params.family === CURVES || isDensity(params.family));
/** Julia that breathes: the constant c circles around (juliaCx, juliaCy), one frame per render. */
const breathing = () => params.breathe && params.julia && params.family === COMPLEX && params.type !== FRACTAL_TYPES.Lyapunov;
const animating = () => cycling() || breathing();
let breathPhase = 0;
/**
 * The current RenderJob draws into `back` and is swapped in when complete: animation frames
 * then replace each other whole instead of tile by tile.
 */
let offscreenJob = false;

const animationKeys = () => [`${breathing()}|${params.breatheSpeed}`, `${params.cycleSpeed}`];
let lastAnimation = animationKeys();
/** Breathing phase of the frame on screen (the offscreen job may already draw the next one). */
let shownPhase = 0;
let jobPhase = 0;

/** Moves the Julia constant of `p` to the current point of the breathing circle. */
function applyBreath(p: Params): void {
  if (!breathing()) return;
  const a = 2 * Math.PI * breathPhase;
  p.juliaCx += p.breatheRadius * Math.cos(a);
  p.juliaCy += p.breatheRadius * Math.sin(a);
}

/** Params of what is on screen (with the breathing offset), for export. */
function liveParams(): Params {
  const p = structuredClone(params);
  applyBreath(p);
  return p;
}
const viewRunning = () => !!viewJob && !viewJob.done && !viewJob.paused;

function stop(): void {
  if (canvasExport) {
    canvasExport.cancelled = true;
    return;
  }
  if (ifsExport) {
    ifsExport.cancelled = true;
    return;
  }
  if (exportJob) {
    exportJob.dispose();
    exportJob = null;
    toast(t('Esportazione annullata'));
    return;
  }
  if (videoJob) {
    videoJob.cancel();
    videoJob = null;
    toast(t('Video annullato'));
    return;
  }
  if (analysis) {
    cancelAnalysis();
    dimension.message(t('Calcolo annullato.'));
  }
  // The breathing frame on screen has one sample per pixel: when it stops, render that same
  // frame again at full quality (a second Esc pauses that render).
  if (breathing() && !animationPaused && params.family === COMPLEX && params.samples > 1) {
    animationPaused = true;
    breathPhase = shownPhase;
    startViewJob();
    return;
  }
  if (viewJob && !viewJob.done) viewJob.paused = true;
  animationPaused = true;
}

function resume(): void {
  if (viewJob) viewJob.paused = false;
  animationPaused = false;
  lastCycleStep = performance.now();
}

const canStop = () => !!canvasExport || !!ifsExport || !!exportJob || !!videoJob || !!analysis || viewRunning() || (animating() && !animationPaused);
const canResume = () => (!!viewJob && viewJob.paused && !viewJob.done) || (animating() && animationPaused);

function showFamily(): void {
  const is3 = params.family === THREE_D;
  canvas.hidden = is3;
  curveCanvas.hidden = params.family === COMPLEX || is3;
  view3d.hidden = !is3;
}

// --- UI -----------------------------------------------------------------
const ui = buildGui(params, {
  changed: () => {
    // Switching an animation on (or changing its speed) starts it even after an earlier Esc;
    // switching one off leaves a paused one paused.
    const [breath, cycle] = animationKeys();
    if ((breath !== lastAnimation[0] && breathing()) || (cycle !== lastAnimation[1] && cycling())) resume();
    lastAnimation = [breath, cycle];
    showFamily();
    resize();
    invalidate();
  },
  resetView,
  goTo: (name) => {
    commit();
    Object.assign(
      params,
      {
        centerXLo: 0,
        centerYLo: 0,
        centerXBig: '',
        centerYBig: '',
        family: COMPLEX,
        type: FRACTAL_TYPES.Mandelbrot,
        julia: false,
        breathe: false,
        power: 2,
        rotation: 0,
        kaleido: 1,
      },
      PLACES[name],
    );
    params.maxIter = Math.max(params.maxIter, 1000);
    ui.refresh();
    showFamily();
    invalidate();
  },
  copyLink: () => {
    commit();
    persist();
    const failed = () => toast(t('Il browser non permette di copiare: usa l’indirizzo nella barra.'), 'error');
    // No clipboard API outside secure contexts (http on a LAN address).
    if (!navigator.clipboard) return failed();
    navigator.clipboard.writeText(location.href).then(() => toast(t('Link alla vista copiato')), failed);
  },
  findMinibrot: () => findMinibrot(),
  exportPng: () => startExport(liveParams(), currentShift(), canvas.width, canvas.height),
  exportVideo: () => void startVideo(liveParams(), currentShift()),
  resetAll,
  notify: (message) => toast(message),
});

// --- Minibrot finder --------------------------------------------------------------
/** Shown scale over the estimated minibrot radius: the whole minibrot with a margin. */
const MINIBROT_FIT = 2;
let minibrotWorker: Worker | null = null;

/**
 * Looks for the minibrot nearest the view centre (minibrot.ts, in a worker) and zooms onto it.
 * The result is dropped when the view moved meanwhile.
 */
function findMinibrot(): void {
  if (!minibrotCapable(params, COMPLEX, FRACTAL_TYPES.Mandelbrot)) {
    toast(t('Il cerca minibrot funziona sul Mandelbrot (non Julia) con esponente intero.'));
    return;
  }
  minibrotWorker?.terminate();
  const bits = bitsFor(params.scale) + 32;
  const [x, y] = centerFixed(params, bits);
  const view = viewKey(params);
  const worker = new MinibrotWorker();
  minibrotWorker = worker;
  toast(t('Cerco il minibrot più vicino al centro…'));
  const done = () => {
    worker.terminate();
    if (minibrotWorker === worker) minibrotWorker = null;
  };
  worker.onerror = worker.onmessageerror = () => {
    done();
    toast(t('Ricerca del minibrot non riuscita.'), 'error');
  };
  worker.onmessage = (e: MessageEvent<MinibrotResult>) => {
    done();
    const r = e.data;
    if (viewKey(params) !== view) return toast(t('La vista è cambiata: ricerca del minibrot annullata.'));
    if (!r.ok) {
      toast(
        r.reason === 'period'
          ? t('Nessun minibrot vicino al centro entro le iterazioni attuali: zooma su un’antenna o un filamento, o alza il dettaglio.')
          : r.reason === 'far'
            ? t('Il minibrot trovato è lontano dalla vista: zooma un po’ di più su quello che ti interessa.')
            : t('Ricerca del minibrot non riuscita.'),
        r.reason === 'error' ? 'error' : 'info',
      );
      return;
    }
    commit();
    const scale = Math.min(MAX_SCALE, Math.max(minScale(params), r.size * MINIBROT_FIT));
    // Digits the new view needs, with a margin (the full fixed point would be ~330 at 1e-300:
    // the centre also goes into the link and localStorage).
    const digits = Math.ceil(-Math.log10(scale)) + 20;
    setCenterDecimal(params, toDecimal(r.x, r.bits, digits), toDecimal(r.y, r.bits, digits));
    params.scale = scale;
    ui.refresh();
    invalidate();
    toast(t('Minibrot di periodo {period} · Ctrl+Z torna indietro', { period: r.period.toLocaleString(currentLang()) }));
  };
  worker.postMessage({ x, y, bits, radius: params.scale, degree: params.power, maxPeriod: effectiveIter(params) });
}

/** What the minibrot search depends on. */
const viewKey = (p: Params) => JSON.stringify([p.family, p.type, p.julia, p.power, p.centerX, p.centerXLo, p.centerY, p.centerYLo, p.centerXBig, p.centerYBig, p.scale, p.rotation]);

/** All parameters back to their defaults, as one undoable change. */
function resetAll(): void {
  commit();
  restoreParams(params, createDefaultParams());
  // The cycling offset is not a parameter: a fresh start has none.
  colorShift = 0;
  lastAnimation = animationKeys();
  ui.refresh();
  showFamily();
  resize();
  invalidate();
  commit();
  toast(t('Impostazioni predefinite ripristinate · Ctrl+Z annulla'));
}

function resetView(): void {
  Object.assign(params, defaultView(params), { rotation: 0 });
  if (params.family === THREE_D) params.pitch = 15;
  ui.refresh();
  showFamily();
  invalidate();
}

const interactionHooks = {
  onGestureStart: commit,
  onViewChange: () => {
    ui.refresh();
    invalidate();
  },
  onPickJulia: (x: number, y: number) => {
    // Lyapunov has no Julia sets: its plane is two real growth rates.
    if (params.family !== COMPLEX || params.type === FRACTAL_TYPES.Lyapunov) return;
    commit();
    params.juliaCx = x;
    params.juliaCy = y;
    params.julia = true;
    resetView();
  },
};
attachInteraction(canvas, params, interactionHooks);
attachInteraction(view3d, params, interactionHooks);

const store = new GalleryStore();
const gallery = new GalleryView($('#gallery'), store, {
  onRestore: (img: SavedImage) => {
    commit();
    restoreParams(params, img.params);
    lastAnimation = animationKeys();
    params.colorOffset = (params.colorOffset + img.colorShift) % 1;
    colorShift = 0;
    ui.refresh();
    ui.markCustomPalette();
    showFamily();
    resize();
    invalidate();
    toast(t('Parametri ripristinati · Ctrl+Z per tornare indietro'));
  },
  onDownload: (img) => {
    downloadBlob(img.blob, fileName(img));
    toast(t('Scaricata {name}', { name: fileName(img) }));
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
    if (params.family !== COMPLEX) startAnalysis();
    else dimension.message(t('Premi “Calcola” per stimare la dimensione del bordo nella vista corrente.'));
  } else {
    cancelAnalysis();
    btnDimension.focus();
  }
});

btnRun.addEventListener('click', () => (canStop() ? stop() : resume()));
btnUndo.addEventListener('click', undo);
btnSave.addEventListener('click', () => void saveView());
btnExport.addEventListener('click', () => startExport(liveParams(), currentShift(), canvas.width, canvas.height));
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
      if (minibrotWorker) {
        minibrotWorker.terminate();
        minibrotWorker = null;
        toast(t('Ricerca del minibrot interrotta.'));
      } else if (canStop()) stop();
      else if (gallery.isOpen) gallery.toggle(false);
      else if (dimension.isOpen) dimension.toggle(false);
      return;
    }
    const target = e.target as HTMLElement;
    const typing = target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement;
    if (typing) return;
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undo();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    // Buttons: Space would also click them, so let the default happen.
    if (e.key === ' ' && target instanceof HTMLButtonElement) return;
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
        startExport(liveParams(), currentShift(), canvas.width, canvas.height);
        break;
      case 'g':
        showChrome();
        gallery.toggle();
        break;
      case 'd':
        showChrome();
        dimension.toggle();
        break;
      case 'm':
        findMinibrot();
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
  const cw = canvas.clientWidth || window.innerWidth;
  const ch = canvas.clientHeight || window.innerHeight;
  let w = Math.max(1, Math.round(cw * dpr));
  let h = Math.max(1, Math.round(ch * dpr));
  // Same factor on both sides: keeps the aspect ratio, so pixel→complex mapping stays exact.
  const k = Math.min(1, renderer.maxSize / w, renderer.maxSize / h);
  w = Math.max(1, Math.floor(w * k));
  h = Math.max(1, Math.floor(h * k));
  if (canvas.width !== w || canvas.height !== h || view3d.width !== w || view3d.height !== h) {
    canvas.width = w;
    canvas.height = h;
    curveCanvas.width = w;
    curveCanvas.height = h;
    view3d.width = w;
    view3d.height = h;
    curveCanvasCleared = true;
    renderer.resizeTarget(view, w, h);
    renderer.resizeTarget(back, w, h);
    renderer.resizeTarget(guide, w, h);
    if (viewJob instanceof DensityJob) viewJob.dispose();
    if (viewJob instanceof BaseCanvasJob) viewJob.dispose();
    if (viewJob instanceof Fractal3DJob) viewJob.dispose();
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
  if (videoJob) {
    videoJob.cancel();
    videoJob = null;
  }
  if (analysis) dimension.message(t('Calcolo interrotto dal reset della GPU.'));
  cancelAnalysis();
  if (viewJob instanceof DensityJob) viewJob.dispose();
  viewJob = null;
  pacer.reset();
  toast(t('La GPU si è resettata (impostazioni troppo pesanti?). Ripristino in corso…'), 'error');
  restoreTimer = window.setTimeout(
    () => showFatal(t('La GPU non è stata ripristinata. Ricarica la pagina e riduci iterazioni, antialiasing o risoluzione.')),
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
    renderer.resizeTarget(guide, canvas.width, canvas.height);
    // Avoid a reset loop: after a loss, wait for the user before rendering the same heavy view.
    startViewJob(true);
    animationPaused = true;
    toast(
      contextLosses > 1
        ? t('GPU ripristinata. Rendering in pausa: riduci iterazioni o antialiasing, poi premi Spazio.')
        : t('GPU ripristinata. Rendering in pausa: premi Spazio per riprendere.'),
    );
  } catch (e) {
    showFatal(e);
  }
});

// 3D canvas context loss: rebuild the renderer when the browser restores it.
let restore3dTimer = 0;
function arm3dRestoreTimeout(): void {
  clearTimeout(restore3dTimer);
  restore3dTimer = window.setTimeout(() => {
    restore3dTimer = 0;
    if (context3dLost) {
      showFatal(t('La GPU 3D non è stata ripristinata. Ricarica la pagina e riduci passi o iterazioni 3D.'));
    }
  }, 8000);
}
view3d.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  context3dLost = true;
  renderer3d = null;
  if (viewJob instanceof Fractal3DJob) viewJob = null;
  if (params.family === THREE_D) {
    toast(t('La GPU si è resettata: ripristino del frattale 3D in corso…'), 'error');
    arm3dRestoreTimeout();
  }
});
view3d.addEventListener('webglcontextrestored', () => {
  clearTimeout(restore3dTimer);
  restore3dTimer = 0;
  context3dLost = false;
  if (params.family !== THREE_D) return;
  try {
    ensure3D();
    startViewJob();
  } catch (e) {
    toastError(e);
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
    videoJob?.cancel();
    videoJob = null;
    if (analysis) dimension.message(t('Calcolo interrotto da un errore.'));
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
  } else if (viewJob instanceof DensityJob && viewRunning()) {
    viewJob.step(curveCtx, 12);
    if (viewJob.done) onViewDone(viewJob);
  } else if (viewJob instanceof BaseCanvasJob && viewRunning()) {
    viewJob.step(curveCtx, 12);
    if (viewJob.done) onViewDone(viewJob);
  } else if (viewJob instanceof Fractal3DJob && viewRunning() && renderer3d) {
    viewJob.step(renderer3d);
    if (viewJob.done) onViewDone(viewJob);
  }

  if (pacer.ready(now)) {
    let budget = pacer.budget;
    let worked = false;

    // The view always gets at least one tile, so it never stays blank during an export or analysis.
    if (viewJob instanceof RenderJob && viewRunning()) {
      const job = viewJob;
      let used = 0;
      const share = exportJob || videoJob || analysis ? Math.max(1, budget * 0.25) : budget;
      const target = offscreenJob ? back : view;
      for (let t = job.peek(); t && (used === 0 || used + tileCost(t, job.params) <= share); t = job.peek()) {
        job.take();
        used += tileCost(t, job.params);
        if (t.probe) {
          renderer.drawProbe(job.histFrom, t, [view.width, view.height]);
          continue;
        }
        // First antialiased tile after a one-sample pass: that pass becomes the guide.
        const previewed = t.samples > 1 && job.previewed;
        if (previewed && guideJob !== job) {
          renderer.copy(target, guide);
          guideJob = job;
        }
        const g = previewed ? { target: guide, origin: [0, 0] as [number, number] } : undefined;
        renderer.drawTile(target, job.params, { colorShift: job.colorShift, samples: t.samples, guide: g, histKey: histKey(job.histFrom) }, {
          res: [view.width, view.height],
          dst: [t.x, t.y, t.w, t.h],
        });
      }
      if (offscreenJob && job.done) {
        [view, back] = [back, view];
        shownPhase = jobPhase;
      }
      if (!offscreenJob || job.done) renderer.present(view);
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

    if (videoJob) {
      videoJob.step(Math.max(1, budget));
      worked = true;
      if (videoJob.done) void finishVideo(videoJob);
    }

    if (worked) pacer.submitted(now);
  }

  // Colour cycling / breathing Julia: once a frame is complete, advance and render the next one.
  if (animating() && !animationPaused && viewJob?.done && !restartPending) {
    const dt = Math.min(0.1, (now - lastCycleStep) / 1000);
    if (cycling()) colorShift = (colorShift + dt * params.cycleSpeed + 1) % 1;
    if (breathing()) breathPhase = (breathPhase + dt * params.breatheSpeed) % 1;
    lastCycleStep = now;
    startViewJob();
  } else if (!animating() || animationPaused) {
    lastCycleStep = now;
  }
}

function onViewDone(job: ViewJob): void {
  lastDone = job;
  // Curves: the estimate depends only on curve and depth, recompute when those change.
  if (!(job instanceof RenderJob) && dimension.isOpen && curveDimKey() !== shownCurveDim) startAnalysis();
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
  // Curves and IFS: drawn on the CPU, no iterations or precision limits to report.
  const curves = params.family !== COMPLEX;
  const verb = curves ? t('Costruzione') : t('Rendering');
  if (exportJob) {
    value = exportJob.job.progress;
    state = 'export';
    text = t('Esportazione {w}×{h}: {pct}% · Esc annulla', { w: exportJob.width, h: exportJob.height, pct: Math.floor(value * 100) });
    live = t('Esportazione in corso');
  } else if (videoJob) {
    value = videoJob.progress;
    state = 'export';
    const mb = (videoJob.encodedBytes / 1e6).toLocaleString(currentLang(), { maximumFractionDigits: 1 });
    text = t('Video {w}×{h}: fotogramma chiave {frame}/{total} · {pct}% · {mb} MB · Esc annulla', {
      w: videoJob.width,
      h: videoJob.height,
      frame: videoJob.keyframeNumber,
      total: videoJob.keyframes + 1,
      pct: Math.floor(value * 100),
      mb,
    });
    live = t('Video in corso');
  } else if (canvasExport) {
    value = canvasExport.progress;
    state = 'export';
    text = t('Esportazione {w}×{h}: {pct}% · Esc annulla', { w: canvasExport.w, h: canvasExport.h, pct: Math.floor(value * 100) });
    live = t('Esportazione in corso');
  } else if (ifsExport) {
    value = ifsExport.progress;
    state = 'export';
    text = t('Esportazione {w}×{h}: {pct}% · Esc annulla', { w: ifsExport.w, h: ifsExport.h, pct: Math.floor(value * 100) });
    live = t('Esportazione in corso');
  } else if (encoding) {
    state = 'export';
    text = live = t('Codifica del file…');
  } else if (viewJob && !viewJob.done && !(breathing() && !animationPaused && !viewJob.paused)) {
    value = viewJob.progress;
    state = viewJob.paused ? 'paused' : 'running';
    const pct = Math.floor(value * 100);
    text = viewJob.paused ? t('Interrotto al {pct}% · Spazio riprende', { pct }) : t('{verb} {pct}% · Esc interrompe', { verb, pct });
    live = viewJob.paused ? t('Interrotto') : t('{verb} in corso', { verb });
  } else if (animating()) {
    state = animationPaused ? 'paused' : 'cycling';
    const what = breathing() ? t('Julia che respira') : t('Animazione colori');
    text = live = animationPaused ? t('Animazione in pausa · Spazio riprende') : t('{what} · Esc ferma', { what });
  } else if (viewJob) {
    text = t('Completato in {sec} s', { sec: viewJob.elapsed.toFixed(2) });
    live = t('Completato');
  } else {
    text = live = '';
  }
  if (viewJob instanceof CurveJob) text += ` · ${viewJob.path.drawn.toLocaleString(currentLang())} ${t('segmenti')}`;
  if (viewJob instanceof DensityJob) text += ` · ${(viewJob.points / 1e6).toLocaleString(currentLang(), { maximumFractionDigits: 1 })} M ${t('punti')}`;
  if (viewJob instanceof BaseCanvasJob && viewJob.info) text += ` · ${viewJob.info}`;
  if (viewJob instanceof Fractal3DJob && viewJob.info) text += ` · ${viewJob.info}`;
  const iters = effectiveIter(params);
  const cost = relativeCost(params, canvas.width * canvas.height, iters);
  if (cost > 20 && state !== 'export') text += t(' · calcolo ×{cost} più pesante della vista iniziale', { cost: Math.round(cost) });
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
  setText('run', btnRunLabel, stopMode ? t('Interrompi') : t('Riprendi'));
  btnRun.dataset.mode = stopMode ? 'stop' : 'resume';
  btnRun.disabled = !canStop() && !canResume();
  btnRun.classList.toggle('active', canStop());
  btnUndo.disabled = history.length === 0 && JSON.stringify(params) === JSON.stringify(committed);
  btnExport.disabled = !!exportJob || !!videoJob || encoding;
  btnExport.title = t('Calcola e scarica un PNG {w}×{h} (E)', { w: canvas.width * params.exportScale, h: canvas.height * params.exportScale });

  const floor = minScale(params);
  if (params.family === COMPLEX && params.scale <= floor * 1.01 && !warnedPrecision) {
    warnedPrecision = true;
    toast(
      floor === MIN_SCALE || floor === LYAP_MIN_SCALE
        ? params.type === FRACTAL_TYPES.Gorgo
          ? t('Zoom massimo per questo frattale: Gorgo ha lo zoom profondo solo con esponente intero.')
          : t('Zoom massimo per questo frattale: non ha lo zoom profondo.')
        : floor === DF_MIN_SCALE
          ? t('Zoom massimo in doppia precisione raggiunto (×10¹⁰).')
          : floor === DEEP_FRAC_MIN_SCALE
            ? t('Zoom massimo con esponente non intero raggiunto (×10²⁸). Con esponente intero si arriva a ×10³⁰⁰.')
            : t('Zoom massimo raggiunto (×10³⁰⁰).'),
    );
  } else if (params.family === COMPLEX && params.scale > floor * 1.5) {
    warnedPrecision = false;
  }

  const zoom = 1 / params.scale;
  const digits = Math.min(16, Math.max(6, Math.ceil(-Math.log10(params.scale)) + 3));
  const deep = curves ? '' : isDeep(params) ? ` · ${t('zoom profondo')}` : isDoubleFloat(params) ? ` · ${t('doppia precisione')}` : '';
  const viewText =
    params.family === THREE_D
      ? `${t('orbita')} ${params.rotation.toFixed(0)}° / ${params.pitch.toFixed(0)}° · ${t('distanza')} ${cameraDistance3D(params).toFixed(2)}`
      : `${t('centro')} ${(params.centerX + params.centerXLo).toFixed(digits)}, ${(params.centerY + params.centerYLo).toFixed(digits)} · ` +
        `zoom ×${zoom < 1000 ? zoom.toFixed(2) : zoom.toExponential(2)}`;
  setText(
    'hud',
    hud,
    `${viewText}` +
      (curves ? '' : ` · ${iters.toLocaleString(currentLang())} ${t('iterazioni')}${deep}`) +
      ` · ${canvas.width}×${canvas.height}`,
  );
}

// --- Fractal dimension -----------------------------------------------------
// Curves: box counting on the polyline. Complex family: a GPU pass renders class ids
// (escaped / inside, Newton basin), their boundary is box-counted on the pixel grid.
let analysis: { job: RenderJob; target: RenderTarget } | null = null;
/** Curve (`curve@depth`) and IFS (`ifs:name`) dimension results: they do not depend on the view. */
const curveDimCache = new Map<string, DimensionResult>();
let shownCurveDim = '';

function curveDimKey(): string {
  if (params.family === NATURE) return `ifs:${params.ifs}${params.ifs === FLAME_RANDOM ? `#${params.flameSeed}` : ''}`;
  if (params.family === ORBITS) return `orbit:${params.attractor}:${[params.attrA, params.attrB, params.attrC, params.attrD].join()}`;
  if (params.family === THREE_D) return `3d:${params.shape3d}:${params.shapeIter}`;
  if (params.family === AUTOMATA) return `ca:${params.automaton}:${params.caRule}:${params.patternSeed}:${params.caSteps}:${params.caDensity}`;
  if (params.family === TILINGS) return `tiling:${params.tiling}:${params.tilingDepth}`;
  if (params.family === NOISE) return `noise:${params.noiseMode}:${params.patternSeed}:${params.noiseOctaves}:${params.noiseFrequency}`;
  if (params.family === DLA) return `dla:${params.growth}:${params.growthParticles}:${params.patternSeed}`;
  return `${params.curve}@${clampDepth(CURVE_DEFS[params.curve], params.curveDepth)}`;
}

/** Box counting for the CPU families; the inputs are captured, params may change meanwhile. */
function cpuDimension(p: Params): DimensionResult {
  if (p.family === ORBITS) {
    if (isBuddha(p.attractor)) {
      throw new Error(
        t(
          'La Buddhabrot è una densità di orbite, non un insieme con un bordo netto: non ha una dimensione da box-counting. ' +
            'Per la dimensione del bordo usa il Mandelbrot nel piano complesso.',
        ),
      );
    }
    const def = ATTRACTORS[p.attractor];
    const prm = attrParams(p);
    if (!attractorShape(p.attractor, prm).ok) throw new Error(NO_ATTRACTOR);
    // The known dimension holds for the classic parameters only.
    const classic = prm.every((v, i) => v === def.defaults[i]);
    const N = 2_000_000;
    return analyse(
      boxCountPoints(attractorPoints(p.attractor, prm, N)),
      t(
        'Box-counting su {n} punti dell’orbita. Si contano le caselle di lato ε ' +
          'che contengono punti; D è la pendenza della retta. I punti grigi sono scale così fini che i punti ' +
          'non bastano a riempire le caselle.',
        { n: N.toLocaleString(currentLang()) },
      ),
      classic ? def.dimension : undefined,
      t(def.note),
    );
  }
  if (p.family === NATURE) {
    const def = ifsDef(p.ifs, p.flameSeed);
    const N = 2_000_000;
    return analyse(
      boxCountPoints(samplePoints(ifsShape(p.ifs, p.flameSeed), N)),
      t(
        'Box-counting su {n} punti del gioco del caos. Si contano le caselle di lato ε ' +
          'che contengono punti; D è la pendenza della retta. I punti grigi sono scale così fini che i punti ' +
          'non bastano a riempire le caselle.',
        { n: N.toLocaleString(currentLang()) },
      ),
      def.dimension,
      t(def.dimensionNote),
    );
  }
  if (p.family === THREE_D) {
    throw new Error(
      t(
        'La box-counting misura figure piane: per i frattali 3D non è definita in questo modo. Passa a una famiglia piana (per esempio il piano complesso) per una stima.',
      ),
    );
  }
  if (p.family === AUTOMATA) {
    throw new Error(
      t(
        'Gli automi cellulari non hanno un bordo geometrico da box-counting: la dimensione dipende dalla regola e non è una curva nel piano. Usa il piano complesso o una curva per una stima.',
      ),
    );
  }
  if (p.family === TILINGS) {
    throw new Error(
      t(
        'Le tassellature riempiono il piano (o un disco): la loro dimensione è 2 (Apollonio: circa 1,3057). Per una stima numerica usa curve o piano complesso.',
      ),
    );
  }
  if (p.family === NOISE) {
    throw new Error(t('Il rumore frattale è un campo di valori, non un insieme: il box-counting del bordo non si applica.'));
  }
  if (p.family === DLA) {
    throw new Error(
      t(
        'Per DLA ed Eden il box-counting richiederebbe di ricostruire l’aggregato: la dimensione tipica del DLA in 2D è circa 1,71. Passa a curve o piano complesso per una stima numerica.',
      ),
    );
  }
  const def = CURVE_DEFS[p.curve];
  const depth = clampDepth(def, p.curveDepth);
  const path = buildCurve(p.curve, depth);
  return analyse(
    boxCountPolyline(path.points, path.segmentLength),
    t(
      'Box-counting sulla curva al livello {depth} ({segments} segmenti). ' +
        'Si contano le caselle di lato ε toccate dalla curva; D è la pendenza della retta. ' +
        'I punti grigi sono scale più piccole di un segmento, dove la curva sembra una semplice linea (pendenza → 1).',
      { depth, segments: path.drawn.toLocaleString(currentLang()) },
    ),
    def.dimension,
    t(def.dimensionNote),
  );
}

function cancelAnalysis(): void {
  if (!analysis) return;
  renderer.deleteTarget(analysis.target);
  analysis = null;
}

function startAnalysis(): void {
  cancelAnalysis();
  if (params.family !== COMPLEX) {
    const key = curveDimKey();
    const cached = curveDimCache.get(key);
    shownCurveDim = key;
    if (cached) {
      dimension.show(cached);
      return;
    }
    dimension.busy(t('Calcolo…'));
    // Let the "Calcolo…" text paint before the (synchronous) count.
    // Captured now: params may change before the timeout fires, and the result is cached under `key`.
    const p = structuredClone(params);
    setTimeout(() => {
      try {
        const res = cpuDimension(p);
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
  dimension.busy(t('Calcolo del bordo sulla GPU…'));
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
    dimension.message(t('Nella vista non c’è abbastanza bordo da misurare: inquadra il contorno del frattale e ricalcola.'));
    return;
  }
  const p = a.job.params;
  let theoretical: number | undefined;
  let note: string;
  if (isRootFinding(p.type))
    note = t('Bordo tra i bacini di {name}: non esiste una formula semplice per la dimensione.', {
      name: p.type === NEWTON ? 'Newton' : p.type === FRACTAL_TYPES.Halley ? 'Halley' : 'Householder',
    });
  else if (p.type === FRACTAL_TYPES.Mandelbrot && !p.julia && p.power === 2) {
    theoretical = 2;
    note = t(
      'Il bordo del Mandelbrot ha dimensione di Hausdorff 2 (Shishikura, 1998). A risoluzione finita la stima esce più bassa: zooma sul contorno per avvicinarti.',
    );
  } else if (p.julia) note = t('Per gli insiemi di Julia la dimensione dipende da c e in generale non ha formula chiusa.');
  else note = t('Per questa famiglia non è nota una formula chiusa.');
  dimension.show(
    analyse(
      boxCountMask(mask, w, h),
      t(
        'Box-counting sul bordo ({count} pixel di bordo, {w}×{h}). ' +
          'Caselle di 2, 4, 8… pixel; ε è relativo al lato corto della vista. Il primo punto (1 pixel) è escluso dalla retta.',
        { count: count.toLocaleString(currentLang()), w, h },
      ),
      theoretical,
      note,
    ),
  );
}

// --- Saving -------------------------------------------------------------
function currentShift(): number {
  return viewJob?.colorShift ?? colorShift;
}

/**
 * Params to store with a saved image. A breathing Julia is saved as the frame it shows: its c
 * already carries the breathing offset, so breathing must be off or reopening it would circle
 * around the offset point (and drift further at every save).
 */
function frozen(p: Params): Params {
  const q = structuredClone(p);
  if (q.breathe && q.julia && q.family === COMPLEX) q.breathe = false;
  return q;
}

async function addToGallery(src: HTMLCanvasElement, blob: Blob, p: Params, shift: number, partial: boolean): Promise<SavedImage> {
  const img: SavedImage = {
    created: Date.now(),
    width: src.width,
    height: src.height,
    blob,
    thumb: await makeThumbnail(src),
    params: frozen(p),
    colorShift: shift,
    partial,
  };
  img.id = await store.add(img);
  await gallery.refresh();
  return img;
}

function snapshotView(): HTMLCanvasElement {
  if (params.family === THREE_D) {
    const c = document.createElement('canvas');
    c.width = view3d.width;
    c.height = view3d.height;
    c.getContext('2d')!.drawImage(view3d, 0, 0);
    return c;
  }
  if (params.family !== COMPLEX) {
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
  toast(t('Salvataggio…'));
  try {
    // While colours cycle the next frame is always in progress: the screen shows the last complete one.
    const job = animating() && !viewJob.done && lastDone ? lastDone : viewJob;
    const partial = !job.done;
    const src = snapshotView();
    const blob = await canvasToBlob(src);
    await addToGallery(src, blob, job.params, job.colorShift, partial);
    const where = store.persistent ? t('nella galleria') : t('nella galleria (solo per questa sessione)');
    toast(partial ? t('Salvata {where} · incompleta', { where }) : t('Salvata {where}', { where }));
  } catch (e) {
    toastError(e);
  } finally {
    saving = false;
    btnSave.disabled = false;
  }
}

function startExport(p: Params, shift: number, baseW: number, baseH: number): void {
  if (exportJob || videoJob || encoding) {
    toast(t('Esportazione già in corso'));
    return;
  }
  const w = baseW * p.exportScale;
  const h = baseH * p.exportScale;
  if (w * h > MAX_EXPORT_PIXELS || Math.max(w, h) > MAX_EXPORT_SIDE) {
    toast(t('{w}×{h} è troppo grande: scegli una dimensione minore o riduci la risoluzione.', { w, h }), 'error');
    return;
  }
  if (p.family === THREE_D) {
    void export3D(structuredClone(p), shift, w, h);
    return;
  }
  if (isCanvasFamily(p.family)) {
    void exportCanvasFamily(structuredClone(p), shift, w, h);
    return;
  }
  if (p.family === CURVES) {
    void exportCurve(structuredClone(p), shift, w, h);
    return;
  }
  if (isDensity(p.family)) {
    if (p.family === ORBITS && !isBuddha(p.attractor) && !attractorShape(p.attractor, attrParams(p)).ok) {
      toast(NO_ATTRACTOR);
      return;
    }
    void exportIfs(structuredClone(p), shift, w, h);
    return;
  }
  try {
    exportJob = new ExportJob(renderer, structuredClone(p), shift, w, h);
  } catch (e) {
    toastError(e);
  }
}

/** Curves are vector data: the export simply redraws them at the target size. */
async function exportCurve(p: Params, shift: number, w: number, h: number): Promise<void> {
  encoding = true;
  toast(t('Disegno {w}×{h}…', { w, h }));
  await new Promise((r) => setTimeout(r, 30));
  try {
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error(t('Il browser non riesce a creare un’immagine {w}×{h}.', { w, h }));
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

/** 3D export: renders the target size in tiles on a temporary WebGL2 context (cancellable). */
async function export3D(p: Params, shift: number, w: number, h: number): Promise<void> {
  encoding = true;
  canvasExport = { cancelled: false, progress: 0, w, h };
  const run = canvasExport;
  toast(t('Disegno {w}×{h}…', { w, h }));
  await new Promise((r) => setTimeout(r, 30));
  try {
    const out = await render3DToCanvas(p, shift, w, h, {
      cancelled: () => run.cancelled,
      onProgress: (progress) => {
        run.progress = progress;
      },
    });
    if (!out) {
      toast(t('Esportazione annullata'));
      return;
    }
    await deliver(out, p, shift);
  } catch (e) {
    toastError(e);
  } finally {
    encoding = false;
    canvasExport = null;
  }
}

/** Running 2D canvas export (Esc sets `cancelled`). */
let canvasExport: { cancelled: boolean; progress: number; w: number; h: number } | null = null;

/** Automata, tilings, noise and growth: replay the CPU job at the target size in slices. */
async function exportCanvasFamily(p: Params, shift: number, w: number, h: number): Promise<void> {
  encoding = true;
  canvasExport = { cancelled: false, progress: 0, w, h };
  const run = canvasExport;
  let job: BaseCanvasJob | null = null;
  try {
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error(t('Il browser non riesce a creare un’immagine {w}×{h}.', { w, h }));
    job = makeCanvasJob(p, shift, w, h);
    if (!job) throw new Error(t('Famiglia non supportata per l’esportazione.'));
    let shownPct = -1;
    while (!job.done) {
      if (run.cancelled) return toast(t('Esportazione annullata'));
      job.step(ctx, 30);
      run.progress = job.progress;
      const pct = Math.floor(job.progress * 100);
      if (pct !== shownPct) {
        shownPct = pct;
        toast(t('Disegno {w}×{h}: {pct}% · Esc annulla', { w, h, pct }));
      }
      await new Promise((r) => setTimeout(r, 0));
    }
    await deliver(out, p, shift);
  } catch (e) {
    toastError(e);
  } finally {
    job?.dispose();
    encoding = false;
    canvasExport = null;
  }
}

/** Running IFS export (Esc sets `cancelled`). */
let ifsExport: { cancelled: boolean; progress: number; w: number; h: number } | null = null;
/** About a minute of chaos game: big exports at high density get fewer points per pixel. */
const IFS_EXPORT_MAX_POINTS = 1.5e9;

/** IFS: the chaos game replayed at the target size, in slices so the page stays responsive. */
async function exportIfs(p: Params, shift: number, w: number, h: number): Promise<void> {
  encoding = true;
  ifsExport = { cancelled: false, progress: 0, w, h };
  const run = ifsExport;
  let job: DensityJob | null = null;
  try {
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error(t('Il browser non riesce a creare un’immagine {w}×{h}.', { w, h }));
    job = makeDensityJob(p, shift, w, h, undefined, IFS_EXPORT_MAX_POINTS);
    job.previewPaints = false;
    let shownPct = -1;
    while (!job.done) {
      if (run.cancelled) return toast(t('Esportazione annullata'));
      job.step(ctx, 30);
      run.progress = job.progress;
      const pct = Math.floor(job.progress * 100);
      if (pct !== shownPct) {
        shownPct = pct;
        toast(t('Disegno {w}×{h}: {pct}% · Esc annulla', { w, h, pct }));
      }
      await new Promise((r) => setTimeout(r, 0));
    }
    await deliver(out, p, shift);
  } catch (e) {
    toastError(e);
  } finally {
    job?.dispose();
    encoding = false;
    ifsExport = null;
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

/** Zoom video from the starting view down to this one (complex family only). */
async function startVideo(p: Params, shift: number): Promise<void> {
  if (exportJob || videoJob || encoding) return toast(t('Esportazione già in corso'));
  if (p.family !== COMPLEX) return toast(t('Il video zoom è disponibile solo per i frattali del piano complesso.'));
  if (!videoSupported()) return toast(t('Questo browser non supporta la codifica video (WebCodecs).'), 'error');
  const keys = videoKeyframes(p);
  const seconds = (keys / p.videoSpeed).toLocaleString(currentLang(), { maximumFractionDigits: 1 });
  const job = new ZoomVideoJob(renderer, structuredClone(p), shift, canvas.width, canvas.height, p.videoSpeed);
  encoding = true;
  try {
    await job.init();
  } catch (e) {
    return toastError(e);
  } finally {
    encoding = false;
  }
  // Another export started, or the GPU was reset (new renderer) while the encoder was set up.
  if (exportJob || videoJob || contextLost || renderer !== job.renderer) return job.cancel();
  videoJob = job;
  toast(t('Video di {seconds} s a {fps} fotogrammi/s: {frames} fotogrammi chiave da calcolare. Esc annulla.', { seconds, fps: VIDEO_FPS, frames: keys + 1 }));
}

async function finishVideo(job: ZoomVideoJob): Promise<void> {
  videoJob = null;
  encoding = true;
  try {
    const blob = await job.finish();
    const name = `frattale-zoom-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.webm`;
    downloadBlob(blob, name);
    toast(t('Scaricato {name} ({mb} MB, cartella Download)', { name, mb: (blob.size / 1e6).toLocaleString(currentLang(), { maximumFractionDigits: 1 }) }));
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
  toast(t('Scaricata {name} (cartella Download)', { name: fileName(img) }));
  try {
    await addToGallery(out, blob, p, shift, false);
  } catch (e) {
    toast(t('File scaricato, ma non salvato in galleria: {error}', { error: e instanceof Error ? e.message : String(e) }), 'error');
  }
}
