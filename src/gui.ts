import GUI from 'lil-gui';
import { COLOR_MODES, FRACTAL_TYPES, NEWTON, type Params } from './params';
import { PALETTES, applyPalette, randomPalette } from './palettes';

export interface GuiActions {
  /** Any parameter changed: re-render. */
  changed(): void;
  /** Type or Julia mode changed: jump to that fractal's default framing. */
  resetView(): void;
  exportPng(): void;
}

export interface ParamsGui {
  gui: GUI;
  /** Re-read every controller from params (after mouse interaction or presets). */
  refresh(): void;
}

export function buildGui(p: Params, actions: GuiActions): ParamsGui {
  const gui = new GUI({ title: 'Frattali' });
  gui.onChange(() => actions.changed());

  // --- Fractal -----------------------------------------------------------
  const fFractal = gui.addFolder('Frattale');
  fFractal
    .add(p, 'type', FRACTAL_TYPES)
    .name('Tipo')
    .onChange(() => {
      if (p.type === NEWTON) p.power = Math.max(2, Math.round(p.power) === 2 ? 3 : Math.round(p.power));
      actions.resetView();
      refresh();
    });
  const juliaCtl = fFractal
    .add(p, 'julia')
    .name('Modalità Julia')
    .onChange(() => {
      actions.resetView();
      refresh();
    });
  const cxCtl = fFractal.add(p, 'juliaCx', -2, 2, 0.0001).name('c reale');
  const cyCtl = fFractal.add(p, 'juliaCy', -2, 2, 0.0001).name('c immaginario');
  const powerCtl = fFractal.add(p, 'power', 1.5, 8, 0.01).name('Esponente');
  fFractal.add(p, 'maxIter', 16, 5000, 1).name('Iterazioni max');
  const bailCtl = fFractal.add(p, 'bailout', 2, 1000, 1).name('Raggio di fuga');
  const relaxCtl = fFractal.add(p, 'relax', 0.1, 2, 0.01).name('Rilassamento');

  // --- Colour ------------------------------------------------------------
  const fColor = gui.addFolder('Colore');
  const modeCtl = fColor.add(p, 'colorMode', COLOR_MODES).name('Modalità').onChange(() => refresh());
  const trapX = fColor.add(p, 'trapX', -2, 2, 0.001).name('Trap x');
  const trapY = fColor.add(p, 'trapY', -2, 2, 0.001).name('Trap y');
  const stripeCtl = fColor.add(p, 'stripeDensity', 1, 20, 0.1).name('Densità strisce');

  const preset = { palette: 'Arcobaleno' };
  fColor
    .add(preset, 'palette', Object.keys(PALETTES))
    .name('Palette')
    .onChange((name: string) => {
      applyPalette(p, PALETTES[name]);
      refresh();
    });
  fColor
    .add(
      {
        random: () => {
          applyPalette(p, randomPalette());
          refresh();
          actions.changed();
        },
      },
      'random',
    )
    .name('🎲 Palette casuale');
  fColor.add(p, 'colorFreq', 0.05, 4, 0.01).name('Frequenza');
  fColor.add(p, 'colorOffset', 0, 1, 0.001).name('Offset');
  fColor.add(p, 'cycleSpeed', -1, 1, 0.01).name('Animazione');
  fColor.addColor(p, 'interior').name('Interno');

  const fPal = fColor.addFolder('Coefficienti palette').close();
  fPal.addColor(p, 'palA').name('a (base)');
  fPal.addColor(p, 'palB').name('b (ampiezza)');
  fPal.add(p.palC, '0', 0, 3, 0.01).name('c rosso');
  fPal.add(p.palC, '1', 0, 3, 0.01).name('c verde');
  fPal.add(p.palC, '2', 0, 3, 0.01).name('c blu');
  fPal.addColor(p, 'palD').name('d (fase)');

  // --- View --------------------------------------------------------------
  const fView = gui.addFolder('Vista');
  fView.add(p, 'centerX').name('Centro x');
  fView.add(p, 'centerY').name('Centro y');
  fView.add(p, 'scale').name('Scala');
  fView.add(p, 'rotation', -180, 180, 0.1).name('Rotazione °');
  fView.add(p, 'samples', { '1 (veloce)': 1, '2×2': 2, '3×3': 3, '4×4': 4 }).name('Antialiasing');
  fView.add(p, 'resolutionScale', 0.25, 2, 0.05).name('Risoluzione');
  fView.add({ reset: () => actions.resetView() }, 'reset').name('Reimposta vista');

  // --- Export ------------------------------------------------------------
  const fExport = gui.addFolder('Esporta');
  fExport.add(p, 'exportScale', { '1×': 1, '2×': 2, '4×': 4 }).name('Dimensione');
  fExport.add({ save: () => actions.exportPng() }, 'save').name('Salva PNG');

  function refresh(): void {
    const newton = p.type === NEWTON;
    const trap = p.colorMode === COLOR_MODES['Orbit trap: punto'] || p.colorMode === COLOR_MODES['Orbit trap: croce'];
    juliaCtl.name(newton ? 'Nova (+c)' : 'Modalità Julia');
    cxCtl.show(p.julia);
    cyCtl.show(p.julia);
    powerCtl.name(newton ? 'Grado polinomio' : 'Esponente').step(newton ? 1 : 0.01);
    bailCtl.show(!newton);
    relaxCtl.show(newton);
    modeCtl.show(!newton);
    trapX.show(!newton && trap);
    trapY.show(!newton && trap);
    stripeCtl.show(!newton && p.colorMode === COLOR_MODES['Stripe average']);
    gui.controllersRecursive().forEach((c) => c.updateDisplay());
  }

  refresh();
  return { gui, refresh };
}
