import GUI, { type Controller } from 'lil-gui';
import { CURVE_DEFS, clampDepth, segmentCount } from './curves';
import { ATTRACTORS, randomAttractor } from './attractors';
import { BUDDHA, isBuddha } from './buddhabrot';
import { FLAME_RANDOM, IFS_NAMES } from './ifs';
import { minibrotCapable } from './minibrot';
import { COLOR_MODES, HYBRID_LETTERS, hybridSequence, COMPLEX, CURVES, FAMILIES, NATURE, ORBITS, ORBIT_NAMES, FRACTAL_TYPES, MAX_SCALE, MIN_SCALE_DEEP, LYAP_MAX, LYAPUNOV, PHOENIX, PLACES, hasPower, isRootFinding, isTranscendental, lyapSequence, type Params } from './params';
import { PALETTES, applyPalette, randomPalette } from './palettes';

export interface GuiActions {
  /** Any parameter changed: re-render. */
  changed(): void;
  /** Type or Julia mode changed: jump to that fractal's default framing. */
  resetView(): void;
  /** Zooms onto the minibrot nearest the view centre. */
  findMinibrot(): void;
  /** Copies a link to the current view. */
  copyLink(): void;
  /** Jump to one of PLACES. */
  goTo(place: string): void;
  exportPng(): void;
  /** Zoom video from the starting view to the current one (WebM). */
  exportVideo(): void;
  /** Every parameter back to its default (undoable). */
  resetAll(): void;
  /** Short message to the user. */
  notify(message: string): void;
}

const ATTR_KEYS = ['attrA', 'attrB', 'attrC', 'attrD'] as const;

export interface ParamsGui {
  gui: GUI;
  /** Re-read every controller from params (after mouse interaction, undo or restore). */
  refresh(): void;
  /** Show "Personalizzata" in the palette menu (palette no longer matches a preset). */
  markCustomPalette(): void;
}

const CUSTOM = 'Personalizzata';
/** Palette of createDefaultParams. */
const DEFAULT_PALETTE = 'Arcobaleno';
const NO_PLACE = '— scegli —';

function tip<T extends Controller>(c: T, text: string): T {
  c.domElement.title = text;
  return c;
}

export function buildGui(p: Params, actions: GuiActions): ParamsGui {
  const gui = new GUI({ title: 'Frattali' });
  const nav = { place: NO_PLACE };
  gui.onChange((e) => {
    // Buttons and menus with their own action; export size does not affect the view. The flame
    // seed builds a new flame at every value: it applies on release (onFinishChange below).
    if (typeof e.value === 'function' || e.property === 'exportScale' || e.property === 'videoSpeed' || e.object === nav || e.property === 'flameSeed' || e.object === attrUi) return;
    // Typing a centre by hand replaces the whole double-double value.
    if (e.property === 'centerX') p.centerXLo = 0;
    if (e.property === 'centerY') p.centerYLo = 0;
    if (e.object === p.palA || e.object === p.palB || e.object === p.palC || e.object === p.palD) markCustomPalette();
    actions.changed();
  });

  tip(
    gui.add(p, 'family', FAMILIES).name('Famiglia'),
    'Piano complesso: frattali calcolati punto per punto sulla GPU. Curve: figure costruite ripetendo regole di riscrittura (L-system), comprese piante e alberi. ' +
      'Natura: felci, alberi e foglie da sistemi di funzioni iterate (IFS), disegnati col gioco del caos. ' +
      'Orbite e attrattori: la scia di un punto che si muove per sempre senza ripetersi (attrattori strani), o le orbite del Mandelbrot (Buddhabrot).',
  ).onChange(() => {
    actions.resetView();
    refresh();
  });

  // --- Curves ------------------------------------------------------------
  const fCurve = gui.addFolder('Curva');
  tip(
    fCurve.add(p, 'curve', Object.keys(CURVE_DEFS)).name('Curva'),
    'Curve che riempiono lo spazio (Hilbert, Peano, Moore, Gosper, drago…), curve di Koch e piante ramificate (pianta, albero, cespuglio, erba, alga).',
  ).onChange(() => {
    p.curveDepth = CURVE_DEFS[p.curve].defaultDepth;
    actions.resetView();
    refresh();
  });
  const depthCtl = tip(
    fCurve.add(p, 'curveDepth', 0, 18, 1).name('Livello'),
    'Quante volte si applicano le regole. Ogni livello moltiplica i segmenti.',
  );
  tip(fCurve.add(p, 'lineWidth', 0.02, 1, 0.01).name('Spessore'), 'Spessore della linea rispetto alla lunghezza di un segmento.');
  tip(fCurve.add(p, 'glow').name('Alone'), 'Disegna un alone morbido attorno alla linea.');
  tip(
    fCurve.add(p, 'buildSeconds', 0, 30, 0.5).name('Durata costruzione (s)'),
    'Tempo dell’animazione con cui la curva si costruisce. 0 = disegno immediato.',
  );

  // --- Nature (IFS) -------------------------------------------------------
  const fNature = gui.addFolder('Natura');
  tip(
    fNature.add(p, 'ifs', IFS_NAMES).name('Forma'),
    'Ogni forma è un insieme di trasformazioni affini: un punto saltella scegliendone una a caso e disegna l’attrattore. ' +
      'Le fiamme aggiungono trasformazioni non lineari (sferica, vortice, cuore…) e sono generate da un seme.',
  ).onChange(() => {
    actions.resetView();
    refresh();
  });
  const seedCtl = tip(
    fNature.add(p, 'flameSeed', 0, 999_999, 1).name('Seme fiamma'),
    'Numero da cui nasce la fiamma: ogni seme dà una fiamma diversa, sempre uguale per lo stesso numero.',
  ).onFinishChange(() => {
    actions.resetView();
    actions.changed();
  });
  const flameActions = {
    newFlame: () => {
      p.flameSeed = Math.floor(Math.random() * 1_000_000);
      actions.resetView();
      actions.changed();
      seedCtl.updateDisplay();
    },
  };
  const newFlameCtl = tip(fNature.add(flameActions, 'newFlame').name('Nuova fiamma'), 'Sceglie un seme a caso.');
  tip(
    fNature.add(p, 'ifsQuality', 1, 300, 1).name('Densità punti'),
    'Punti calcolati per pixel. Più alta = immagine più piena e morbida, ma più lenta.',
  );
  tip(
    fNature.add(p, 'ifsGamma', 0.1, 2, 0.01).name('Contrasto'),
    'Curva della luminosità: bassa = anche le zone rade si vedono, alta = risaltano solo le più dense.',
  );

  // --- Orbits (strange attractors, Buddhabrot) ---------------------------
  const fOrbits = gui.addFolder('Orbite');
  const orbitState = { buddha: isBuddha(p.attractor) };
  const setAttr = (prm: readonly number[]) => {
    [p.attrA, p.attrB, p.attrC, p.attrD] = prm;
  };
  tip(
    fOrbits.add(p, 'attractor', ORBIT_NAMES).name('Forma'),
    'Attrattori strani: un punto si muove seguendo una regola fissa e non ripassa mai dallo stesso posto; la sua scia disegna la figura. ' +
      'Buddhabrot: le orbite dei punti che fuggono dal Mandelbrot, sovrapposte (Anti-Buddhabrot: quelle che non fuggono).',
  ).onChange(() => {
    const def = ATTRACTORS[p.attractor];
    if (def) setAttr(def.defaults);
    // The Buddhabrot needs many more points and a steeper tone curve (its sparse halo would
    // drown the figure): switch presets when going in or out of it.
    const buddha = isBuddha(p.attractor);
    if (buddha !== orbitState.buddha) {
      p.orbitQuality = buddha ? 100 : 30;
      p.orbitGamma = buddha ? 1 : 0.5;
      orbitState.buddha = buddha;
    }
    actions.resetView();
    refresh();
  });
  // Each new parameter set costs a framing pass (~30 ms): the sliders edit a copy, applied to
  // params on release, so no job (colour cycling included) sees a value mid-drag.
  const attrUi = { attrA: p.attrA, attrB: p.attrB, attrC: p.attrC, attrD: p.attrD };
  const syncAttrUi = () =>
    ATTR_KEYS.forEach((k) => {
      attrUi[k] = p[k];
    });
  const attrCtls = ATTR_KEYS.map((k) =>
    tip(fOrbits.add(attrUi, k, -3, 3, 0.001), 'Parametro dell’attrattore: piccoli cambi possono trasformare la figura (o farla collassare in pochi punti).').onFinishChange(() => {
      if (p[k] === attrUi[k]) return;
      p[k] = attrUi[k];
      actions.resetView();
      actions.changed();
    }),
  );
  const orbitActions = {
    randomize: () => {
      const prm = randomAttractor(p.attractor);
      if (!prm) return actions.notify('Nessun attrattore trovato in questo tentativo: riprova.');
      setAttr(prm);
      actions.resetView();
      actions.changed();
      syncAttrUi();
      attrCtls.forEach((c) => {
        c.updateDisplay();
      });
    },
    reset: () => {
      const def = ATTRACTORS[p.attractor];
      if (!def) return;
      setAttr(def.defaults);
      actions.resetView();
      actions.changed();
      syncAttrUi();
      attrCtls.forEach((c) => {
        c.updateDisplay();
      });
    },
  };
  const randomAttrCtl = tip(fOrbits.add(orbitActions, 'randomize').name('Attrattore casuale'), 'Cerca a caso parametri che danno una figura (non un punto fisso né una fuga).');
  const resetAttrCtl = tip(fOrbits.add(orbitActions, 'reset').name('Parametri classici'), 'Torna ai parametri noti di questo attrattore.');
  const buddhaIterCtl = tip(
    fOrbits.add(p, 'buddhaIter', 20, 20_000, 10).name('Orbita massima'),
    'Quante iterazioni seguire per ogni punto. Più alto = compaiono filamenti fini vicino al bordo del Mandelbrot, ma è più lento.',
  ).onChange(() => {
    // The shortest orbit drawn cannot exceed the longest followed.
    p.buddhaMin = Math.min(p.buddhaMin, p.buddhaIter);
    buddhaMinCtl.max(p.buddhaIter).updateDisplay();
  });
  const buddhaMinCtl = tip(
    fOrbits.add(p, 'buddhaMin', 1, 20_000, 1).name('Orbita minima'),
    'Si disegnano solo le orbite lunghe almeno così: alzandola sparisce la nebbia delle orbite brevi e restano i filamenti.',
  );
  tip(fOrbits.add(p, 'orbitQuality', 1, 300, 1).name('Densità punti'), 'Punti per pixel. Più alta = immagine più piena e morbida, ma più lenta.');
  tip(
    fOrbits.add(p, 'orbitGamma', 0.1, 2, 0.01).name('Contrasto'),
    'Curva della luminosità: bassa = anche le zone rade si vedono, alta = risaltano solo le più dense.',
  );

  // --- Fractal -----------------------------------------------------------
  const typeState = { prev: p.type };
  const fFractal = gui.addFolder('Frattale');
  tip(
    fFractal.add(p, 'type', FRACTAL_TYPES).name('Tipo'),
    'Famiglia di frattale. Newton colora i bacini delle radici di z^d − 1. Celtic, Buffalo e Perpendicolare ' +
      'sono varianti del Mandelbrot con valori assoluti. Phoenix aggiunge una frazione del passo precedente. ' +
      'Lambda itera la mappa logistica λ·z(1 − z). Magnet viene dai modelli del magnetismo: ' +
      'i punti che convergono a 1 sono colorati per velocità, neri quelli che non convergono né fuggono. Halley è come Newton ma converge più in fretta: bacini diversi. ' +
      'Ibrido alternato cambia formula a ogni passo seguendo una sequenza di lettere. Gorgo ruota z di un angolo proporzionale a |z| prima di ogni passo. ' +
      'Seno, Coseno ed Esponenziale usano funzioni trascendenti al posto delle potenze: spirali e “capelli” infiniti. ' +
      'Lyapunov colora il piano di due tassi di crescita a, b della mappa logistica: zone ordinate a colori, caos scuro.',
  ).onChange(() => {
    if (isRootFinding(p.type)) p.power = Math.max(3, Math.round(p.power));
    // Phoenix switched Julia on by itself: switch it back off when leaving it, or the
    // Phoenix constant would show near-empty dust in the next type.
    if (typeState.prev === PHOENIX && p.type !== PHOENIX) p.julia = false;
    if (p.type === LYAPUNOV) p.julia = false; // no Julia sets: the plane is two real growth rates
    typeState.prev = p.type;
    if (p.type === PHOENIX) {
      // Classic Phoenix Julia set (Shigehiro Ushiki): c = 0.5667, p = −0.5.
      p.julia = true;
      p.juliaCx = 0.5667;
      p.juliaCy = 0;
      p.phoenixPx = -0.5;
      p.phoenixPy = 0;
    }
    actions.resetView();
    refresh();
  });
  const juliaCtl = tip(
    fFractal.add(p, 'julia').name('Modalità Julia'),
    'Disegna l’insieme di Julia della costante c. Scorciatoia: Shift+clic su un punto del frattale.',
  ).onChange(() => {
    actions.resetView();
    refresh();
  });
  const breatheCtl = tip(
    fFractal.add(p, 'breathe').name('Julia che respira'),
    'Anima l’insieme di Julia: la costante c gira lentamente attorno al valore scelto. Esc ferma l’animazione.',
  ).onChange(() => refresh());
  const breatheRCtl = tip(fFractal.add(p, 'breatheRadius', 0.001, 0.5, 0.001).name('Ampiezza respiro'), 'Raggio del giro di c.');
  const breatheSCtl = tip(fFractal.add(p, 'breatheSpeed', 0.005, 0.5, 0.005).name('Velocità respiro'), 'Giri di c al secondo.');
  const hybridCtl = tip(
    fFractal.add(p, 'hybrid').name('Sequenza'),
    `Una lettera per passo, ripetuta (massimo 8): ${Object.keys(HYBRID_LETTERS).join(', ')} = Mandelbrot, Burning Ship, Tricorn, Celtic, Buffalo, Perpendicolare. Esempio: MMB. Il passo P usa sempre l’esponente 2.`,
  ).onFinishChange(() => {
    // Show what is actually used: valid letters only, at most 8 (empty = M).
    p.hybrid = hybridSequence(p.hybrid)
      .map((t) => Object.keys(HYBRID_LETTERS).find((k) => HYBRID_LETTERS[k] === t))
      .join('');
    hybridCtl.updateDisplay();
    actions.changed();
  });
  const lyapCtl = tip(
    fFractal.add(p, 'lyapSeq').name('Sequenza A/B'),
    `Lyapunov: a ogni passo la mappa logistica usa il tasso a (asse orizzontale) per la lettera A, b (asse verticale) per B; la sequenza si ripete (massimo ${LYAP_MAX} lettere). Prova AB, AABAB, BBBBBBAAAAAA.`,
  ).onFinishChange(() => {
    p.lyapSeq = lyapSequence(p.lyapSeq);
    lyapCtl.updateDisplay();
    actions.changed();
  });
  const twistCtl = tip(fFractal.add(p, 'twist', -3, 3, 0.01).name('Torsione'), 'Gorgo: quanto ruota z per unità di |z|. 0 = Mandelbrot.');
  const cxCtl = tip(fFractal.add(p, 'juliaCx', -2, 2, 0.0001).name('c reale'), 'Parte reale della costante c.');
  const cyCtl = tip(fFractal.add(p, 'juliaCy', -2, 2, 0.0001).name('c immaginario'), 'Parte immaginaria della costante c.');
  const phxCtl = tip(fFractal.add(p, 'phoenixPx', -2, 2, 0.0001).name('p reale'), 'Phoenix: peso del passo precedente (parte reale).');
  const phyCtl = tip(fFractal.add(p, 'phoenixPy', -2, 2, 0.0001).name('p immaginario'), 'Phoenix: peso del passo precedente (parte immaginaria).');
  const powerCtl = tip(
    fFractal.add(p, 'power', 1.5, 8, 0.01).name('Esponente'),
    'Potenza di z nella formula: 2 è il classico, valori più alti danno più simmetrie.',
  ).onChange(() => refresh()); // the minibrot finder needs an integer power
  tip(
    fFractal.add(p, 'maxIter', 16, 5000, 1).name('Dettaglio (iterazioni)'),
    'Iterazioni di base. Più alto = bordi più dettagliati, ma rendering più lento.',
  );
  tip(
    fFractal.add(p, 'autoIter').name('Dettaglio automatico'),
    'Aumenta le iterazioni man mano che zoomi, così compaiono sempre nuovi dettagli. Il valore usato è nella barra in basso.',
  );
  const bailCtl = tip(
    fFractal.add(p, 'bailout', 2, 1000, 1).name('Raggio di fuga'),
    'Soglia oltre cui un punto è considerato “fuggito”. Valori alti rendono più morbide le sfumature.',
  );
  const relaxCtl = tip(
    fFractal.add(p, 'relax', 0.1, 2, 0.01).name('Rilassamento'),
    'Moltiplica il passo di Newton: valori diversi da 1 deformano i bacini.',
  );
  const minibrotCtl = tip(
    fFractal.add({ find: () => actions.findMinibrot() }, 'find').name('Cerca minibrot (M)'),
    'Trova la copia in miniatura del Mandelbrot più vicina al centro della vista e ci zooma sopra. Funziona a qualsiasi zoom: inquadra un’antenna o un filamento.',
  );
  const placeCtl = tip(
    fFractal.add(nav, 'place', [NO_PLACE, ...Object.keys(PLACES)]).name('Luoghi famosi'),
    'Vola in un punto noto: Mandelbrot e altri tipi (il tipo cambia con il luogo).',
  ).onChange((name: string) => {
    if (name === NO_PLACE) return;
    actions.goTo(name);
    nav.place = NO_PLACE;
    placeCtl.updateDisplay();
  });

  // --- Colour ------------------------------------------------------------
  const fColor = gui.addFolder('Colore');
  const modeCtl = tip(
    fColor.add(p, 'colorMode', COLOR_MODES).name('Modalità'),
    'Smooth: sfumature per velocità di fuga. Orbit trap: distanza dell’orbita da un punto o da una croce. Stripe: strisce dall’angolo dell’orbita. Smooth istogramma: i colori seguono la distribuzione delle iterazioni nella vista, così restano ben distribuiti a ogni zoom.',
  ).onChange(() => refresh());
  const trapX = tip(fColor.add(p, 'trapX', -2, 2, 0.001).name('Trap x'), 'Posizione della trappola (asse reale).');
  const trapY = tip(fColor.add(p, 'trapY', -2, 2, 0.001).name('Trap y'), 'Posizione della trappola (asse immaginario).');
  const stripeCtl = tip(fColor.add(p, 'stripeDensity', 1, 20, 0.1).name('Densità strisce'), 'Numero di strisce per giro.');

  const preset = { palette: DEFAULT_PALETTE };
  const paletteCtl = fColor
    .add(preset, 'palette', [CUSTOM, ...Object.keys(PALETTES)])
    .name('Palette')
    .onChange((name: string) => {
      if (name === CUSTOM) return;
      applyPalette(p, PALETTES[name]);
      refresh();
    });
  fColor
    .add(
      {
        random: () => {
          applyPalette(p, randomPalette());
          markCustomPalette();
          refresh();
          actions.changed();
        },
      },
      'random',
    )
    .name('Palette casuale');
  tip(fColor.add(p, 'colorFreq', 0.05, 4, 0.01).name('Ripetizioni colori'), 'Quante volte la palette si ripete.');
  tip(fColor.add(p, 'colorOffset', 0, 1, 0.001).name('Spostamento colori'), 'Fa scorrere la palette.');
  tip(
    fColor.add(p, 'cycleSpeed', -1, 1, 0.01).name('Animazione'),
    'Fa scorrere i colori nel tempo. 0 = ferma. Esc mette in pausa.',
  );
  const interiorCtl = tip(fColor.addColor(p, 'interior').name('Interno'), 'Colore dei punti che non fuggono mai (sfondo per le curve).');

  const f3d = fColor.addFolder('Luce 3D e simmetria');
  const lightCtls = [
    tip(f3d.add(p, 'light', 0, 1, 0.01).name('Luce 3D'), 'Illumina il frattale come una superficie in rilievo (effetto metallo/smalto). 0 = piatto.'),
    tip(f3d.add(p, 'lightAngle', 0, 360, 1).name('Direzione luce °'), 'Da dove arriva la luce, in gradi.'),
    tip(f3d.add(p, 'lightElevation', 5, 85, 1).name('Altezza luce °'), 'Luce radente (bassa) = ombre lunghe; alta = luce piena.'),
    tip(f3d.add(p, 'relief', 0.1, 4, 0.01).name('Rilievo'), 'Quanto appare ripida la superficie.'),
    tip(f3d.add(p, 'gloss', 0, 1.5, 0.01).name('Lucentezza'), 'Riflessi speculari: alti = aspetto metallico.'),
  ];
  const edgesCtl = tip(
    f3d.add(p, 'edges', 0, 1, 0.01).name('Contorni fini'),
    'Scurisce i filamenti sottili vicino al bordo, stimando la distanza dal frattale.',
  );
  tip(
    f3d.add(p, 'kaleido', 1, 16, 1).name('Caleidoscopio'),
    'Specchia la vista attorno al centro in N spicchi. 1 = spento.',
  );
  tip(
    f3d
      .add(
        {
          look: () => {
            Object.assign(p, { light: 1, lightAngle: 135, lightElevation: 35, relief: 1.2, gloss: 0.8, edges: 0.4, colorFreq: 1.2 });
            applyPalette(p, PALETTES.Pavone);
            preset.palette = 'Pavone';
            refresh();
            actions.changed();
          },
        },
        'look',
      )
      .name('Stile “metallo”'),
    'Imposta luce, lucentezza, contorni e una palette adatta: un punto di partenza per immagini in rilievo.',
  );

  const fPal = fColor.addFolder('Coefficienti palette').close();
  tip(fPal.addColor(p, 'palA').name('a (base)'), 'Colore medio della palette.');
  tip(fPal.addColor(p, 'palB').name('b (ampiezza)'), 'Quanto i colori oscillano attorno alla base.');
  fPal.add(p.palC, '0', 0, 3, 0.01).name('c rosso');
  fPal.add(p.palC, '1', 0, 3, 0.01).name('c verde');
  fPal.add(p.palC, '2', 0, 3, 0.01).name('c blu');
  tip(fPal.addColor(p, 'palD').name('d (fase)'), 'Sfasamento di ogni canale: cambia la sequenza dei colori.');

  // --- View --------------------------------------------------------------
  const fView = gui.addFolder('Vista').close();
  fView.add(p, 'centerX').name('Centro x');
  fView.add(p, 'centerY').name('Centro y');
  tip(fView.add(p, 'scale', MIN_SCALE_DEEP, MAX_SCALE).name('Scala'), 'Metà dell’altezza visibile: più piccola = più zoom.');
  fView.add(p, 'rotation', -180, 180, 0.1).name('Rotazione °');
  const samplesCtl = tip(
    fView.add(p, 'samples', { '1 (veloce)': 1, '2×2 (4× più lento)': 2, '3×3 (9×)': 3, '4×4 (16×)': 4 }).name('Antialiasing'),
    'Campioni per pixel: bordi più puliti, rendering più lento.',
  );
  tip(
    fView.add(p, 'resolutionScale', 0.25, 2, 0.05).name('Risoluzione'),
    'Pixel calcolati rispetto allo schermo. Sotto 1 è più veloce, sopra 1 più nitido.',
  );
  fView.add({ reset: () => actions.resetView() }, 'reset').name('Reimposta vista (R)');
  tip(
    fView.add({ link: () => actions.copyLink() }, 'link').name('Copia link alla vista'),
    'Copia un indirizzo che riapre esattamente questa vista, anche negli zoom profondi. È anche l’indirizzo nella barra del browser.',
  );

  // --- Export ------------------------------------------------------------
  const fExport = gui.addFolder('Esporta').close();
  tip(
    fExport.add(p, 'exportScale', { '1× schermo': 1, '2×': 2, '4×': 4 }).name('Dimensione'),
    'Moltiplicatore rispetto ai pixel della vista.',
  );
  fExport.add({ save: () => actions.exportPng() }, 'save').name('Esporta HD');
  const speedCtl = tip(
    fExport.add(p, 'videoSpeed', { 'Lenta (1,4× al secondo)': 0.5, 'Media (2× al secondo)': 1, 'Veloce (4× al secondo)': 2, 'Molto veloce (16× al secondo)': 4 }).name('Velocità video'),
    "Di quanto si ingrandisce l'immagine ogni secondo di video.",
  );
  const videoCtl = tip(
    fExport.add({ video: () => actions.exportVideo() }, 'video').name('Video zoom (WebM)'),
    'Video che parte dalla vista iniziale e zooma fino alla vista attuale. Esc annulla.',
  );

  // --- Defaults -----------------------------------------------------------
  tip(
    gui.add(
      {
        defaults: () => {
          actions.resetAll();
          preset.palette = DEFAULT_PALETTE;
          paletteCtl.updateDisplay();
        },
      },
      'defaults',
    ),
    'Riporta tutte le impostazioni ai valori iniziali. Ctrl+Z annulla.',
  ).name('Ripristina predefiniti');

  function markCustomPalette(): void {
    preset.palette = CUSTOM;
    paletteCtl.updateDisplay();
  }

  function refresh(): void {
    // The zoom video renders keyframes with the shader: complex family only.
    speedCtl.show(p.family === COMPLEX);
    videoCtl.show(p.family === COMPLEX);
    const curves = p.family === CURVES;
    // Curves and IFS are drawn on the CPU: none of the complex-plane controls apply.
    const planar = p.family !== COMPLEX;
    fCurve.show(curves);
    fNature.show(p.family === NATURE);
    fOrbits.show(p.family === ORBITS);
    const attr = ATTRACTORS[p.attractor];
    const buddha = isBuddha(p.attractor);
    attrCtls.forEach((c, i) => {
      const label = attr?.labels[i];
      c.show(!!label);
      if (label && attr) c.name(label).min(attr.range[0]).max(attr.range[1]);
    });
    randomAttrCtl.show(!!attr?.randomRange);
    resetAttrCtl.show(!!attr);
    buddhaIterCtl.show(buddha);
    buddhaMinCtl.show(p.attractor === BUDDHA); // the Anti-Buddhabrot draws full-length orbits only
    buddhaMinCtl.max(p.buddhaIter).updateDisplay();
    orbitState.buddha = buddha; // undo/restore change the shape without onChange
    seedCtl.show(p.ifs === FLAME_RANDOM);
    newFlameCtl.show(p.ifs === FLAME_RANDOM);
    fFractal.show(!planar);
    f3d.show(!planar);
    if (curves) {
      const def = CURVE_DEFS[p.curve];
      const max = clampDepth(def, def.maxDepth);
      depthCtl.max(max);
      p.curveDepth = Math.min(p.curveDepth, max);
      depthCtl.domElement.title = `Livello ${p.curveDepth}: ${segmentCount(def, p.curveDepth).toLocaleString('it-IT')} segmenti (massimo ${max}).`;
    }
    typeState.prev = p.type; // undo/restore change the type without onChange
    const newton = isRootFinding(p.type);
    const trap = p.colorMode === COLOR_MODES['Orbit trap: punto'] || p.colorMode === COLOR_MODES['Orbit trap: croce'];
    const lyap = p.type === LYAPUNOV;
    juliaCtl.name(newton ? 'Nova (+c)' : 'Modalità Julia').show(!lyap);
    lyapCtl.show(lyap);
    const julia = p.julia && !lyap; // the shader ignores the flag for Lyapunov
    cxCtl.show(julia).name(p.type === FRACTAL_TYPES['Lambda (logistica)'] ? 'λ reale' : 'c reale');
    cyCtl.show(julia).name(p.type === FRACTAL_TYPES['Lambda (logistica)'] ? 'λ immaginario' : 'c immaginario');
    phxCtl.show(p.type === PHOENIX);
    breatheCtl.show(julia);
    breatheRCtl.show(julia && p.breathe);
    breatheSCtl.show(julia && p.breathe);
    hybridCtl.show(p.type === FRACTAL_TYPES['Ibrido alternato']);
    twistCtl.show(p.type === FRACTAL_TYPES.Gorgo);
    phyCtl.show(p.type === PHOENIX);
    powerCtl.show(hasPower(p.type));
    minibrotCtl.show(minibrotCapable(p, COMPLEX, FRACTAL_TYPES.Mandelbrot));
    powerCtl.name(newton ? 'Grado polinomio' : 'Esponente').step(newton ? 1 : 0.01);
    bailCtl.show(!newton && !lyap && !isTranscendental(p.type)); // fixed threshold in the shader
    relaxCtl.show(newton);
    const orbitColours = !newton && !lyap && !planar;
    modeCtl.show(orbitColours);
    trapX.show(orbitColours && trap);
    trapY.show(orbitColours && trap);
    stripeCtl.show(orbitColours && p.colorMode === COLOR_MODES['Stripe average']);
    interiorCtl.name(planar ? 'Sfondo' : 'Interno');
    // The 3D look needs the orbit derivative: escape-time types except Magnet.
    const shadable = !planar && !newton && !lyap && p.type !== FRACTAL_TYPES['Magnet I'] && p.type !== FRACTAL_TYPES['Magnet II'];
    for (const c of lightCtls) c.show(shadable);
    edgesCtl.show(shadable);
    samplesCtl.show(!planar);
    syncAttrUi(); // undo, restore and the shape menu change params behind the sliders
    gui.controllersRecursive().forEach((c) => {
      c.updateDisplay();
    });
  }

  refresh();
  return { gui, refresh, markCustomPalette };
}
