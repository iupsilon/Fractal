import { plotSvg, type DimensionResult } from './dimension';
import { t } from './i18n';

/** Floating panel showing the box-counting estimate, the theoretical value and the log–log plot. */
export class DimensionPanel {
  private readonly body: HTMLElement;
  private readonly btn: HTMLButtonElement;

  constructor(
    private readonly root: HTMLElement,
    onCompute: () => void,
    private readonly onToggle: (open: boolean) => void,
  ) {
    this.body = root.querySelector('.body')!;
    this.btn = root.querySelector('.compute')!;
    this.btn.addEventListener('click', onCompute);
    root.querySelector('.close')!.addEventListener('click', () => this.toggle(false));
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  toggle(open = !this.isOpen): void {
    if (open === this.isOpen) return;
    this.root.hidden = !open;
    this.onToggle(open);
  }

  busy(text: string): void {
    this.btn.disabled = true;
    this.body.replaceChildren(para('muted', text));
  }

  message(text: string): void {
    this.btn.disabled = false;
    this.body.replaceChildren(para('muted', text));
  }

  /** Marks the shown result as referring to a previous view. */
  stale(): void {
    this.btn.disabled = false;
    this.root.querySelector('.result')?.classList.add('stale');
  }

  show(res: DimensionResult): void {
    this.btn.disabled = false;
    const result = document.createElement('div');
    result.className = 'result';

    const big = document.createElement('p');
    big.className = 'value';
    big.textContent = Number.isFinite(res.d) ? `D ≈ ${res.d.toFixed(3)}` : t('D non stimabile');
    const r2 = document.createElement('span');
    r2.className = 'r2';
    r2.textContent = Number.isFinite(res.r2) ? `R² ${res.r2.toFixed(4)}` : '';
    big.append(' ', r2);

    const parts: Element[] = [big];
    if (res.theoretical !== undefined) parts.push(para('theory', t('Valore teorico: {value}', { value: res.theoretical.toFixed(4) })));
    if (res.note) parts.push(para('muted', t(res.note)));
    parts.push(plotSvg(res));
    parts.push(para('muted small', t(res.method)));
    result.append(...parts);
    this.body.replaceChildren(result);
  }
}

function para(cls: string, text: string): HTMLParagraphElement {
  const p = document.createElement('p');
  p.className = cls;
  p.textContent = text;
  return p;
}
