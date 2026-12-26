import GUI, { type Controller } from 'lil-gui';
import { CURVE_DEFS, clampDepth, segmentCount } from './curves';
import { ATTRACTORS, randomAttractor } from './attractors';
import { BUDDHA, isBuddha } from './buddhabrot';
import { FLAME_RANDOM, IFS_NAMES } from './ifs';
import { minibrotCapable } from './minibrot';
import { COLOR_MODES, HYBRID_LETTERS, hybridSequence, COMPLEX, CURVES, FAMILIES, NATURE, ORBITS, ORBIT_NAMES, FRACTAL_TYPES, MAX_SCALE, MIN_SCALE_DEEP, MIN_SCALE_3D, MAX_SCALE_3D, LYAP_MAX, LYAPUNOV, PHOENIX, PLACES, THREE_D, AUTOMATA, TILINGS, NOISE, DLA, SHAPES_3D, AUTOMATA_NAMES, TILING_NAMES, NOISE_MODES, GROWTH_NAMES, hasPower, isRootFinding, isTranscendental, lyapSequence, type Params } from './params';
import { PALETTES, applyPalette, randomPalette } from './palettes';
import { currentLang, nameMap, t, valueMap } from './i18n';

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
  c.domElement.title = t(text);
  return c;
}

export function buildGui(p: Params, actions: GuiActions): ParamsGui {
  const gui = new GUI({ title: t('Frattali') });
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
    gui.add(p, 'family', valueMap(FAMILIES)).name(t('Famiglia')),
    'Piano complesso: frattali calcolati punto per punto sulla GPU. Curve: figure costruite ripetendo regole di riscrittura (L-system), comprese piante e alberi. ' +
      'Natura: felci, alberi e foglie da sistemi di funzioni iterate (IFS), disegnati col gioco del caos. ' +
      'Orbite e attrattori: la scia di un punto che si muove per sempre senza ripetersi (attrattori strani), o le orbite del Mandelbrot (Buddhabrot). ' +
      'Frattali 3D: forme tridimensionali percorse da raggi di luce (Mandelbulb, Mandelbox, Menger, Julia dei quaternioni). ' +
      'Automi cellulari: regole di vicinato (Regola 30, 90, 110…) e Gioco della vita. ' +
      'Tassellature: Penrose, Apollonio e tassellature iperboliche. Rumore frattale: nuvole, montagne, turbolenza e legno. ' +
      'Crescita: aggregazione per diffusione (DLA) ed Eden.',
  ).onChange(() => {
    actions.resetView();
    refresh();
  });

  // --- Curves ------------------------------------------------------------
  const fCurve = gui.addFolder(t('Curva'));
  tip(
    fCurve.add(p, 'curve', nameMap(Object.keys(CURVE_DEFS))).name(t('Curva')),
    'Curve che riempiono lo spazio (Hilbert, Peano, Moore, Gosper, drago…), curve di Koch e piante ramificate (pianta, albero, cespuglio, erba, alga).',
  ).onChange(() => {
    p.curveDepth = CURVE_DEFS[p.curve].defaultDepth;
    actions.resetView();
    refresh();
  });
  const depthCtl = tip(
    fCurve.add(p, 'curveDepth', 0, 18, 1).name(t('Livello')),
    'Quante volte si applicano le regole. Ogni livello moltiplica i segmenti.',
  );
  tip(fCurve.add(p, 'lineWidth', 0.02, 1, 0.01).name(t('Spessore')), 'Spessore della linea rispetto alla lunghezza di un segmento.');
  tip(fCurve.add(p, 'glow').name(t('Alone')), 'Disegna un alone morbido attorno alla linea.');
  tip(
    fCurve.add(p, 'buildSeconds', 0, 30, 0.5).name(t('Durata costruzione (s)')),
    'Tempo dell’animazione con cui la curva si costruisce. 0 = disegno immediato.',
  );

  // --- Nature (IFS) -------------------------------------------------------
  const fNature = gui.addFolder(t('Natura'));
  tip(
    fNature.add(p, 'ifs', nameMap(IFS_NAMES)).name(t('Forma')),
    'Ogni forma è un insieme di trasformazioni affini: un punto saltella scegliendone una a caso e disegna l’attrattore. ' +
      'Le fiamme aggiungono trasformazioni non lineari (sferica, vortice, cuore…) e sono generate da un seme.',
  ).onChange(() => {
    actions.resetView();
    refresh();
  });
  const seedCtl = tip(
    fNature.add(p, 'flameSeed', 0, 999_999, 1).name(t('Seme fiamma')),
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
  const newFlameCtl = tip(fNature.add(flameActions, 'newFlame').name(t('Nuova fiamma')), 'Sceglie un seme a caso.');
  tip(
    fNature.add(p, 'ifsQuality', 1, 300, 1).name(t('Densità punti')),
    'Punti calcolati per pixel. Più alta = immagine più piena e morbida, ma più lenta.',
  );
  tip(
    fNature.add(p, 'ifsGamma', 0.1, 2, 0.01).name(t('Contrasto')),
    'Curva della luminosità: bassa = anche le zone rade si vedono, alta = risaltano solo le più dense.',
  );

  // --- Orbits (strange attractors, Buddhabrot) ---------------------------
  const fOrbits = gui.addFolder(t('Orbite'));
  const orbitState = { buddha: isBuddha(p.attractor) };
  const setAttr = (prm: readonly number[]) => {
    [p.attrA, p.attrB, p.attrC, p.attrD] = prm;
  };
  tip(
    fOrbits.add(p, 'attractor', nameMap(ORBIT_NAMES)).name(t('Forma')),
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
      if (!prm) return actions.notify(t('Nessun attrattore trovato in questo tentativo: riprova.'));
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
  const randomAttrCtl = tip(fOrbits.add(orbitActions, 'randomize').name(t('Attrattore casuale')), 'Cerca a caso parametri che danno una figura (non un punto fisso né una fuga).');
  const resetAttrCtl = tip(fOrbits.add(orbitActions, 'reset').name(t('Parametri classici')), 'Torna ai parametri noti di questo attrattore.');
  const buddhaIterCtl = tip(
    fOrbits.add(p, 'buddhaIter', 20, 20_000, 10).name(t('Orbita massima')),
    'Quante iterazioni seguire per ogni punto. Più alto = compaiono filamenti fini vicino al bordo del Mandelbrot, ma è più lento.',
  ).onChange(() => {
    // The shortest orbit drawn cannot exceed the longest followed.
    p.buddhaMin = Math.min(p.buddhaMin, p.buddhaIter);
    buddhaMinCtl.max(p.buddhaIter).updateDisplay();
  });
  const buddhaMinCtl = tip(
    fOrbits.add(p, 'buddhaMin', 1, 20_000, 1).name(t('Orbita minima')),
    'Si disegnano solo le orbite lunghe almeno così: alzandola sparisce la nebbia delle orbite brevi e restano i filamenti.',
  );
  tip(fOrbits.add(p, 'orbitQuality', 1, 300, 1).name(t('Densità punti')), 'Punti per pixel. Più alta = immagine più piena e morbida, ma più lenta.');
  tip(
    fOrbits.add(p, 'orbitGamma', 0.1, 2, 0.01).name(t('Contrasto')),
    'Curva della luminosità: bassa = anche le zone rade si vedono, alta = risaltano solo le più dense.',
  );

  // --- 3D fractals -------------------------------------------------------
  const fShape3D = gui.addFolder(t('Frattale 3D'));
  tip(
    fShape3D.add(p, 'shape3d', nameMap(SHAPES_3D)).name(t('Forma')),
    'Mandelbulb, Mandelbox, Menger e Julia dei quaternioni: forme tridimensionali percorse da raggi di luce. Trascina per orbitare, rotella per avvicinarti.',
  ).onChange(() => {
    actions.resetView();
    refresh();
  });
  const shapeScaleCtl = tip(
    fShape3D.add(p, 'shapeScale', -3.5, -1.2, 0.01).name(t('Scala Mandelbox')),
    'Parametro di scala della Mandelbox: valori vicini a −1,5 danno la forma classica, altri creano pieghe e torri.',
  );
  const shapeIterCtl = tip(
    fShape3D.add(p, 'shapeIter', 1, 16, 1).name(t('Iterazioni forma')),
    'Quante volte si ripete la formula della distanza: più iterazioni = più dettagli, ma più lento.',
  );
  tip(
    fShape3D.add(p, 'detail3d', 16, 200, 1).name(t('Passi ray marching')),
    'Passi massimi del raggio che cerca la superficie: più passi = contorni più precisi, ma più lento.',
  );
  tip(
    fShape3D.add(p, 'pitch', -85, 85, 1).name(t('Inclinazione °')),
    'Altezza della telecamera: 0 = orizzonte, 90 = dall’alto.',
  );
  const quatCtls = [
    ['quatCx', 'c x'],
    ['quatCy', 'c y'],
    ['quatCz', 'c z'],
    ['quatCw', 'c w'],
  ].map(([key, label]) =>
    tip(
      fShape3D.add(p, key as 'quatCx' | 'quatCy' | 'quatCz' | 'quatCw', -2, 2, 0.001).name(label),
      'Costante quaternione c = x + yi + zj + wk della Julia a 4 dimensioni: piccoli cambi trasformano la forma.',
    ),
  );

  // --- Cellular automata -------------------------------------------------
  const fAutomata = gui.addFolder(t('Automi cellulari'));
  tip(
    fAutomata.add(p, 'automaton', nameMap(AUTOMATA_NAMES)).name(t('Sistema')),
    'Regole elementari: ogni riga nasce dalla precedente con una regola di 8 vicinati (Regola 30, 90, 110…). Gioco della vita e HighLife: griglia 2D che evolve nel tempo.',
  ).onChange(() => {
    actions.resetView();
    refresh();
  });
  const caRuleCtl = tip(
    fAutomata.add(p, 'caRule', 0, 255, 1).name(t('Regola CA')),
    'Numero della regola elementare (0…255), usato con “Regola personalizzata”.',
  );
  const caStepsCtl = tip(
    fAutomata.add(p, 'caSteps', 10, 500, 1).name(t('Generazioni')),
    'Quante generazioni simulare per il Gioco della vita e HighLife.',
  );
  const caDensityCtl = tip(
    fAutomata.add(p, 'caDensity', 0.02, 0.9, 0.01).name(t('Densità iniziale')),
    'Probabilità che una cella sia viva all’inizio della simulazione Life.',
  );
  tip(
    fAutomata.add(p, 'patternSeed', 0, 999_999, 1).name(t('Seme')),
    'Seme del generatore casuale: lo stesso seme dà sempre la stessa configurazione iniziale.',
  );

  // --- Tilings and geometry ----------------------------------------------
  const fTilings = gui.addFolder(t('Tassellature'));
  tip(
    fTilings.add(p, 'tiling', nameMap(TILING_NAMES)).name(t('Tassellatura')),
    'Penrose P3: rombi aperiodici dal pentagriglia. Apollonio: pacchetti di cerchi tangenti. Iperbolica: tassellatura regolare {p,q} nel disco di Poincaré.',
  ).onChange(() => {
    actions.resetView();
    refresh();
  });
  tip(
    fTilings.add(p, 'tilingDepth', 1, 8, 1).name(t('Livello di dettaglio')),
    'Profondità della costruzione: più livelli = più rombi, cerchi o tessere.',
  );
  tip(fTilings.add(p, 'lineWidth', 0.02, 1, 0.01).name(t('Spessore')), 'Spessore dei lati delle tassellature iperboliche.');
  tip(fTilings.add(p, 'glow').name(t('Alone')), 'Disegna un alone morbido attorno ai lati.');

  // --- Fractal noise ------------------------------------------------------
  const fNoise = gui.addFolder(t('Rumore frattale'));
  const noiseModeCtl = tip(
    fNoise.add(p, 'noiseMode', nameMap(NOISE_MODES)).name(t('Modalità rumore')),
    'Nuvole: fBm classico. Montagne: creste appuntite. Turbolenza: somma di rumore assoluto. Dominio deformato: il rumore piega le proprie coordinate. Vene di legno: anelli disturbati dalla turbolenza.',
  ).onChange(() => refresh());
  const noiseWarpCtl = tip(
    fNoise.add(p, 'noiseWarp', 0, 2, 0.01).name(t('Deformazione')),
    'Intensità della deformazione del dominio o delle vene di legno.',
  );
  tip(fNoise.add(p, 'noiseOctaves', 1, 9, 1).name(t('Ottave')), 'Numero di strati di rumore: più ottave = più dettagli fini.');
  tip(fNoise.add(p, 'noiseFrequency', 0.5, 16, 0.1).name(t('Frequenza')), 'Quante strutture entrano nella vista: più alta = dettagli più piccoli.');
  tip(fNoise.add(p, 'noiseLacunarity', 1.2, 3, 0.01).name(t('Lacunarità')), 'Di quanto cresce la frequenza a ogni ottava.');
  tip(fNoise.add(p, 'noiseGain', 0.2, 0.8, 0.01).name(t('Guadagno')), 'Quanto pesa ogni ottava rispetto alla precedente.');
  tip(
    fNoise.add(p, 'patternSeed', 0, 999_999, 1).name(t('Seme')),
    'Seme del rumore: lo stesso seme dà sempre la stessa immagine.',
  );

  // --- Growth models ------------------------------------------------------
  const fGrowth = gui.addFolder(t('Crescita'));
  tip(
    fGrowth.add(p, 'growth', nameMap(GROWTH_NAMES)).name(t('Modello di crescita')),
    'DLA: particelle che camminano a caso e si attaccano al primo contatto (aggregato frastagliato, dimensione ≈ 1,71). Eden: crescita compatta a partire da un seme.',
  ).onChange(() => {
    actions.resetView();
    refresh();
  });
  const growthParticlesCtl = tip(
    fGrowth.add(p, 'growthParticles', 500, 150_000, 500).name(t('Particelle')),
    'Quante particelle o celle far crescere: più alte = cluster più grande, ma più lento.',
  );
  tip(
    fGrowth.add(p, 'patternSeed', 0, 999_999, 1).name(t('Seme')),
    'Seme del generatore casuale della crescita.',
  );

  // --- Fractal -----------------------------------------------------------
  const typeState = { prev: p.type };
  const fFractal = gui.addFolder(t('Frattale'));
  tip(
    fFractal.add(p, 'type', valueMap(FRACTAL_TYPES)).name(t('Tipo')),
    'Famiglia di frattale. Newton colora i bacini delle radici di z^d − 1. Celtic, Buffalo e Perpendicolare ' +
      'sono varianti del Mandelbrot con valori assoluti. Phoenix aggiunge una frazione del passo precedente. ' +
      'Lambda itera la mappa logistica λ·z(1 − z). Magnet viene dai modelli del magnetismo: ' +
      'i punti che convergono a 1 sono colorati per velocità, neri quelli che non convergono né fuggono. Halley è come Newton ma converge più in fretta: bacini diversi. ' +
      'Ibrido alternato cambia formula a ogni passo seguendo una sequenza di lettere. Gorgo ruota z di un angolo proporzionale a |z| prima di ogni passo. ' +
      'Seno, Coseno ed Esponenziale usano funzioni trascendenti al posto delle potenze: spirali e “capelli” infiniti. ' +
      'Lyapunov colora il piano di due tassi di crescita a, b della mappa logistica: zone ordinate a colori, caos scuro. ' +
      'Razionale combina z^p con c/z: una mappa razionale con un polo nell’origine. Householder è un metodo di Newton di ordine 4 per z^d − 1: bacini ancora più netti.',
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
    fFractal.add(p, 'julia').name(t('Modalità Julia')),
    'Disegna l’insieme di Julia della costante c. Scorciatoia: Shift+clic su un punto del frattale.',
  ).onChange(() => {
    actions.resetView();
    refresh();
  });
  const breatheCtl = tip(
    fFractal.add(p, 'breathe').name(t('Julia che respira')),
    'Anima l’insieme di Julia: la costante c gira lentamente attorno al valore scelto. Esc ferma l’animazione.',
  ).onChange(() => refresh());
  const breatheRCtl = tip(fFractal.add(p, 'breatheRadius', 0.001, 0.5, 0.001).name(t('Ampiezza respiro')), 'Raggio del giro di c.');
  const breatheSCtl = tip(fFractal.add(p, 'breatheSpeed', 0.005, 0.5, 0.005).name(t('Velocità respiro')), 'Giri di c al secondo.');
  const hybridCtl = tip(
    fFractal.add(p, 'hybrid').name(t('Sequenza')),
    t('Una lettera per passo, ripetuta (massimo 8): {letters} = Mandelbrot, Burning Ship, Tricorn, Celtic, Buffalo, Perpendicolare. Esempio: MMB. Il passo P usa sempre l’esponente 2.', {
      letters: Object.keys(HYBRID_LETTERS).join(', '),
    }),
  ).onFinishChange(() => {
    // Show what is actually used: valid letters only, at most 8 (empty = M).
    p.hybrid = hybridSequence(p.hybrid)
      .map((t) => Object.keys(HYBRID_LETTERS).find((k) => HYBRID_LETTERS[k] === t))
      .join('');
    hybridCtl.updateDisplay();
    actions.changed();
  });
  const lyapCtl = tip(
    fFractal.add(p, 'lyapSeq').name(t('Sequenza A/B')),
    t('Lyapunov: a ogni passo la mappa logistica usa il tasso a (asse orizzontale) per la lettera A, b (asse verticale) per B; la sequenza si ripete (massimo {max} lettere). Prova AB, AABAB, BBBBBBAAAAAA.', {
      max: LYAP_MAX,
    }),
  ).onFinishChange(() => {
    p.lyapSeq = lyapSequence(p.lyapSeq);
    lyapCtl.updateDisplay();
    actions.changed();
  });
  const twistCtl = tip(fFractal.add(p, 'twist', -3, 3, 0.01).name(t('Torsione')), 'Gorgo: quanto ruota z per unità di |z|. 0 = Mandelbrot.');
  const cxCtl = tip(fFractal.add(p, 'juliaCx', -2, 2, 0.0001).name(t('c reale')), 'Parte reale della costante c.');
  const cyCtl = tip(fFractal.add(p, 'juliaCy', -2, 2, 0.0001).name(t('c immaginario')), 'Parte immaginaria della costante c.');
  const phxCtl = tip(fFractal.add(p, 'phoenixPx', -2, 2, 0.0001).name(t('p reale')), 'Phoenix: peso del passo precedente (parte reale).');
  const phyCtl = tip(fFractal.add(p, 'phoenixPy', -2, 2, 0.0001).name(t('p immaginario')), 'Phoenix: peso del passo precedente (parte immaginaria).');
  const powerCtl = tip(
    fFractal.add(p, 'power', 1.5, 8, 0.01).name(t('Esponente')),
    'Potenza di z nella formula: 2 è il classico, valori più alti danno più simmetrie.',
  ).onChange(() => refresh()); // the minibrot finder needs an integer power
  tip(
    fFractal.add(p, 'maxIter', 16, 5000, 1).name(t('Dettaglio (iterazioni)')),
    'Iterazioni di base. Più alto = bordi più dettagliati, ma rendering più lento.',
  );
  tip(
    fFractal.add(p, 'autoIter').name(t('Dettaglio automatico')),
    'Aumenta le iterazioni man mano che zoomi, così compaiono sempre nuovi dettagli. Il valore usato è nella barra in basso.',
  );
  const bailCtl = tip(
    fFractal.add(p, 'bailout', 2, 1000, 1).name(t('Raggio di fuga')),
    'Soglia oltre cui un punto è considerato “fuggito”. Valori alti rendono più morbide le sfumature.',
  );
  const relaxCtl = tip(
    fFractal.add(p, 'relax', 0.1, 2, 0.01).name(t('Rilassamento')),
    'Moltiplica il passo di Newton: valori diversi da 1 deformano i bacini.',
  );
  const minibrotCtl = tip(
    fFractal.add({ find: () => actions.findMinibrot() }, 'find').name(t('Cerca minibrot (M)')),
    'Trova la copia in miniatura del Mandelbrot più vicina al centro della vista e ci zooma sopra. Funziona a qualsiasi zoom: inquadra un’antenna o un filamento.',
  );
  const placeNames = [NO_PLACE, ...Object.keys(PLACES)];
  const placeCtl = tip(
    fFractal.add(nav, 'place', Object.fromEntries(placeNames.map((n) => [t(n), n]))).name(t('Luoghi famosi')),
    'Vola in un punto noto: Mandelbrot e altri tipi (il tipo cambia con il luogo).',
  ).onChange((name: string) => {
    if (name === NO_PLACE) return;
    actions.goTo(name);
    nav.place = NO_PLACE;
    placeCtl.updateDisplay();
  });

  // --- Colour ------------------------------------------------------------
  const fColor = gui.addFolder(t('Colore'));
  const modeCtl = tip(
    fColor.add(p, 'colorMode', valueMap(COLOR_MODES)).name(t('Modalità')),
    'Smooth: sfumature per velocità di fuga. Orbit trap: distanza dell’orbita da un punto o da una croce. Stripe: strisce dall’angolo dell’orbita. Smooth istogramma: i colori seguono la distribuzione delle iterazioni nella vista, così restano ben distribuiti a ogni zoom.',
  ).onChange(() => refresh());
  const trapX = tip(fColor.add(p, 'trapX', -2, 2, 0.001).name(t('Trap x')), 'Posizione della trappola (asse reale).');
  const trapY = tip(fColor.add(p, 'trapY', -2, 2, 0.001).name(t('Trap y')), 'Posizione della trappola (asse immaginario).');
  const stripeCtl = tip(fColor.add(p, 'stripeDensity', 1, 20, 0.1).name(t('Densità strisce')), 'Numero di strisce per giro.');

  const preset = { palette: DEFAULT_PALETTE };
  const paletteNames = [CUSTOM, ...Object.keys(PALETTES)];
  const paletteCtl = fColor
    .add(preset, 'palette', Object.fromEntries(paletteNames.map((n) => [t(n), n])))
    .name(t('Palette'))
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
    .name(t('Palette casuale'));
  tip(fColor.add(p, 'colorFreq', 0.05, 4, 0.01).name(t('Ripetizioni colori')), 'Quante volte la palette si ripete.');
  tip(fColor.add(p, 'colorOffset', 0, 1, 0.001).name(t('Spostamento colori')), 'Fa scorrere la palette.');
  const cycleSpeedCtl = tip(
    fColor.add(p, 'cycleSpeed', -1, 1, 0.01).name(t('Animazione')),
    'Fa scorrere i colori nel tempo. 0 = ferma. Esc mette in pausa.',
  );
  const interiorCtl = tip(fColor.addColor(p, 'interior').name(t('Interno')), 'Colore dei punti che non fuggono mai (sfondo per le curve).');

  const f3d = fColor.addFolder(t('Luce 3D e simmetria'));
  const lightCtls = [
    tip(f3d.add(p, 'light', 0, 1, 0.01).name(t('Luce 3D')), 'Illumina il frattale come una superficie in rilievo (effetto metallo/smalto). 0 = piatto.'),
    tip(f3d.add(p, 'lightAngle', 0, 360, 1).name(t('Direzione luce °')), 'Da dove arriva la luce, in gradi.'),
    tip(f3d.add(p, 'lightElevation', 5, 85, 1).name(t('Altezza luce °')), 'Luce radente (bassa) = ombre lunghe; alta = luce piena.'),
    tip(f3d.add(p, 'relief', 0.1, 4, 0.01).name(t('Rilievo')), 'Quanto appare ripida la superficie.'),
    tip(f3d.add(p, 'gloss', 0, 1.5, 0.01).name(t('Lucentezza')), 'Riflessi speculari: alti = aspetto metallico.'),
  ];
  const edgesCtl = tip(
    f3d.add(p, 'edges', 0, 1, 0.01).name(t('Contorni fini')),
    'Scurisce i filamenti sottili vicino al bordo, stimando la distanza dal frattale.',
  );
  tip(
    f3d.add(p, 'kaleido', 1, 16, 1).name(t('Caleidoscopio')),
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
      .name(t('Stile “metallo”')),
    'Imposta luce, lucentezza, contorni e una palette adatta: un punto di partenza per immagini in rilievo.',
  );

  const fPal = fColor.addFolder(t('Coefficienti palette')).close();
  tip(fPal.addColor(p, 'palA').name(t('a (base)')), 'Colore medio della palette.');
  tip(fPal.addColor(p, 'palB').name(t('b (ampiezza)')), 'Quanto i colori oscillano attorno alla base.');
  fPal.add(p.palC, '0', 0, 3, 0.01).name(t('c rosso'));
  fPal.add(p.palC, '1', 0, 3, 0.01).name(t('c verde'));
  fPal.add(p.palC, '2', 0, 3, 0.01).name(t('c blu'));
  tip(fPal.addColor(p, 'palD').name(t('d (fase)')), 'Sfasamento di ogni canale: cambia la sequenza dei colori.');

  // --- View --------------------------------------------------------------
  const fView = gui.addFolder(t('Vista')).close();
  const centerXCtl = fView.add(p, 'centerX').name(t('Centro x'));
  const centerYCtl = fView.add(p, 'centerY').name(t('Centro y'));
  const scaleCtl = tip(fView.add(p, 'scale', MIN_SCALE_DEEP, MAX_SCALE).name(t('Scala')), 'Metà dell’altezza visibile: più piccola = più zoom.');
  fView.add(p, 'rotation', -180, 180, 0.1).name(t('Rotazione °'));
  const samplesCtl = tip(
    fView.add(p, 'samples', valueMap({ '1 (veloce)': 1, '2×2 (4× più lento)': 2, '3×3 (9×)': 3, '4×4 (16×)': 4 })).name(t('Antialiasing')),
    'Campioni per pixel: bordi più puliti, rendering più lento.',
  );
  tip(
    fView.add(p, 'resolutionScale', 0.25, 2, 0.05).name(t('Risoluzione')),
    'Pixel calcolati rispetto allo schermo. Sotto 1 è più veloce, sopra 1 più nitido.',
  );
  fView.add({ reset: () => actions.resetView() }, 'reset').name(t('Reimposta vista (R)'));
  tip(
    fView.add({ link: () => actions.copyLink() }, 'link').name(t('Copia link alla vista')),
    'Copia un indirizzo che riapre esattamente questa vista, anche negli zoom profondi. È anche l’indirizzo nella barra del browser.',
  );

  // --- Export ------------------------------------------------------------
  const fExport = gui.addFolder(t('Esporta')).close();
  tip(
    fExport.add(p, 'exportScale', valueMap({ '1× schermo': 1, '2×': 2, '4×': 4 })).name(t('Dimensione')),
    'Moltiplicatore rispetto ai pixel della vista.',
  );
  fExport.add({ save: () => actions.exportPng() }, 'save').name(t('Esporta HD'));
  const speedCtl = tip(
    fExport.add(p, 'videoSpeed', valueMap({ 'Lenta (1,4× al secondo)': 0.5, 'Media (2× al secondo)': 1, 'Veloce (4× al secondo)': 2, 'Molto veloce (16× al secondo)': 4 })).name(t('Velocità video')),
    "Di quanto si ingrandisce l'immagine ogni secondo di video.",
  );
  const videoCtl = tip(
    fExport.add({ video: () => actions.exportVideo() }, 'video').name(t('Video zoom (WebM)')),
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
  ).name(t('Ripristina predefiniti'));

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
    fShape3D.show(p.family === THREE_D);
    if (p.shape3d === 'Menger' && p.shapeIter > 10) p.shapeIter = 10;
    shapeIterCtl.max(p.shape3d === 'Menger' ? 10 : 16).updateDisplay();
    shapeScaleCtl.show(p.shape3d === 'Mandelbox');
    quatCtls.forEach((c) => {
      c.show(p.shape3d === 'Julia dei quaternioni');
    });
    fAutomata.show(p.family === AUTOMATA);
    caRuleCtl.show(p.automaton === 'Regola personalizzata');
    const life = p.automaton === 'Gioco della vita' || p.automaton === 'HighLife';
    caStepsCtl.show(life);
    caDensityCtl.show(life);
    fTilings.show(p.family === TILINGS);
    fNoise.show(p.family === NOISE);
    noiseWarpCtl.show(p.noiseMode === 'Dominio deformato' || p.noiseMode === 'Vene di legno');
    fGrowth.show(p.family === DLA);
    if (p.growth === 'DLA' && p.growthParticles > 8000) p.growthParticles = 8000;
    growthParticlesCtl.max(p.growth === 'DLA' ? 8000 : 150_000).updateDisplay();
    noiseModeCtl.updateDisplay();
    cycleSpeedCtl.show(p.family === COMPLEX || p.family === CURVES || p.family === NATURE || p.family === ORBITS);
    centerXCtl.show(p.family !== THREE_D);
    centerYCtl.show(p.family !== THREE_D);
    scaleCtl
      .min(p.family === THREE_D ? MIN_SCALE_3D : MIN_SCALE_DEEP)
      .max(p.family === THREE_D ? MAX_SCALE_3D : MAX_SCALE)
      .updateDisplay();
    scaleCtl.domElement.title = t(
      p.family === THREE_D
        ? 'Distanza della telecamera dal frattale: più piccola = più vicina.'
        : 'Metà dell’altezza visibile: più piccola = più zoom.',
    );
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
      depthCtl.domElement.title = t('Livello {level}: {segments} segmenti (massimo {max}).', {
        level: p.curveDepth,
        segments: segmentCount(def, p.curveDepth).toLocaleString(currentLang()),
        max,
      });
    }
    typeState.prev = p.type; // undo/restore change the type without onChange
    const newton = isRootFinding(p.type);
    const trap = p.colorMode === COLOR_MODES['Orbit trap: punto'] || p.colorMode === COLOR_MODES['Orbit trap: croce'];
    const lyap = p.type === LYAPUNOV;
    juliaCtl.name(t(newton ? 'Nova (+c)' : 'Modalità Julia')).show(!lyap);
    lyapCtl.show(lyap);
    const julia = p.julia && !lyap; // the shader ignores the flag for Lyapunov
    cxCtl.show(julia).name(t(p.type === FRACTAL_TYPES['Lambda (logistica)'] ? 'λ reale' : 'c reale'));
    cyCtl.show(julia).name(t(p.type === FRACTAL_TYPES['Lambda (logistica)'] ? 'λ immaginario' : 'c immaginario'));
    phxCtl.show(p.type === PHOENIX);
    breatheCtl.show(julia);
    breatheRCtl.show(julia && p.breathe);
    breatheSCtl.show(julia && p.breathe);
    hybridCtl.show(p.type === FRACTAL_TYPES['Ibrido alternato']);
    twistCtl.show(p.type === FRACTAL_TYPES.Gorgo);
    phyCtl.show(p.type === PHOENIX);
    powerCtl.show(hasPower(p.type));
    minibrotCtl.show(minibrotCapable(p, COMPLEX, FRACTAL_TYPES.Mandelbrot));
    powerCtl.name(t(newton ? 'Grado polinomio' : 'Esponente')).step(newton ? 1 : 0.01);
    bailCtl.show(!newton && !lyap && !isTranscendental(p.type)); // fixed threshold in the shader
    relaxCtl.show(newton);
    const orbitColours = !newton && !lyap && !planar;
    modeCtl.show(orbitColours);
    trapX.show(orbitColours && trap);
    trapY.show(orbitColours && trap);
    stripeCtl.show(orbitColours && p.colorMode === COLOR_MODES['Stripe average']);
    interiorCtl.name(t(planar ? 'Sfondo' : 'Interno'));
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
