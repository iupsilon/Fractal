import { AUTOMATA, CURVES, DLA, FRACTAL_TYPES, LYAPUNOV, NATURE, NOISE, ORBITS, THREE_D, TILINGS, isRootFinding, type Params } from './params';
import { currentLang, t } from './i18n';

export interface SavedImage {
  id?: number;
  created: number;
  width: number;
  height: number;
  blob: Blob;
  thumb: Blob;
  params: Params;
  /** Colour-cycling shift at save time; folded into colorOffset on restore. */
  colorShift: number;
  /** Saved while the render was still incomplete. */
  partial: boolean;
}

const DB_NAME = 'fractal-gallery';
const STORE = 'images';

/**
 * Saved images live in IndexedDB, so they survive reloads. Where IndexedDB is denied
 * (some file:// or private contexts) it falls back to memory and `persistent` is false.
 */
export class GalleryStore {
  private readonly db: Promise<IDBDatabase | null>;
  private readonly memory = new Map<number, SavedImage>();
  private nextMemoryId = 1;
  persistent = true;

  constructor() {
    this.db = new Promise<IDBDatabase | null>((res) => {
      try {
        const r = indexedDB.open(DB_NAME, 1);
        r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
        r.onsuccess = () => {
          // Another tab upgrading the schema: close so it is not blocked.
          r.result.onversionchange = () => r.result.close();
          res(r.result);
        };
        r.onerror = () => res(null);
        r.onblocked = () => res(null);
      } catch {
        res(null);
      }
    }).then((db) => {
      this.persistent = !!db;
      return db;
    });
  }

  /** Resolves on transaction commit, so quota errors (reported as aborts) reject. */
  private async run<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
    const db = await this.db;
    if (!db) return undefined;
    return new Promise<T>((res, rej) => {
      const tx = db.transaction(STORE, mode);
      const r = op(tx.objectStore(STORE));
      tx.oncomplete = () => res(r.result);
      tx.onerror = () => rej(tx.error ?? r.error);
      tx.onabort = () => rej(tx.error ?? new Error(t('Salvataggio annullato dal browser (spazio esaurito?).')));
    });
  }

  async all(): Promise<SavedImage[]> {
    const stored = ((await this.run('readonly', (s) => s.getAll())) as SavedImage[] | undefined) ?? [];
    return [...stored, ...this.memory.values()].sort((a, b) => b.created - a.created);
  }

  async add(img: SavedImage): Promise<number> {
    const id = await this.run('readwrite', (s) => s.add(img));
    if (id !== undefined) return Number(id);
    // Memory ids are negative so they never collide with IndexedDB keys.
    const memId = -this.nextMemoryId++;
    this.memory.set(memId, { ...img, id: memId });
    return memId;
  }

  async remove(id: number): Promise<void> {
    if (this.memory.delete(id)) return;
    await this.run('readwrite', (s) => s.delete(id));
  }
}

export function describe(p: Params): string {
  if (p.family === CURVES) return p.curve;
  if (p.family === NATURE) return p.ifs;
  if (p.family === ORBITS) return p.attractor;
  if (p.family === THREE_D) return p.shape3d;
  if (p.family === AUTOMATA) return p.automaton;
  if (p.family === TILINGS) return p.tiling;
  if (p.family === NOISE) return p.noiseMode;
  if (p.family === DLA) return p.growth;
  const name = Object.entries(FRACTAL_TYPES).find(([, v]) => v === p.type)?.[0] ?? '?';
  if (p.type === LYAPUNOV) return `${name} ${p.lyapSeq}`;
  if (!p.julia) return name;
  return `${name} ${isRootFinding(p.type) ? 'Nova' : 'Julia'}`;
}

function zoomLabel(p: Params): string {
  const z = 1 / p.scale;
  return `zoom ×${z < 1000 ? z.toFixed(z < 10 ? 2 : 0) : z.toExponential(1)}`;
}

/** Same description with the names translated for the interface (file names stay ASCII). */
function displayLabel(p: Params): string {
  if (p.family === CURVES) return t(p.curve);
  if (p.family === NATURE) return t(p.ifs);
  if (p.family === ORBITS) return t(p.attractor);
  if (p.family === THREE_D) return t(p.shape3d);
  if (p.family === AUTOMATA) return t(p.automaton);
  if (p.family === TILINGS) return t(p.tiling);
  if (p.family === NOISE) return t(p.noiseMode);
  if (p.family === DLA) return t(p.growth);
  const name = Object.entries(FRACTAL_TYPES).find(([, v]) => v === p.type)?.[0] ?? '?';
  const shown = t(name);
  if (p.type === LYAPUNOV) return `${shown} ${p.lyapSeq}`;
  if (!p.julia) return shown;
  return `${shown} ${isRootFinding(p.type) ? 'Nova' : 'Julia'}`;
}

export function fileName(img: SavedImage): string {
  const kind = describe(img.params).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const d = new Date(img.created);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `frattale-${kind}-${img.width}x${img.height}-${stamp}.png`;
}

export interface GalleryHooks {
  onRestore(img: SavedImage): void;
  onDownload(img: SavedImage): void;
  onExportHd(img: SavedImage): void;
  onCountChange(n: number): void;
  onError(e: unknown): void;
  onToggle(open: boolean): void;
}

export class GalleryView {
  private urls: string[] = [];
  private readonly grid: HTMLElement;
  private readonly note: HTMLElement;

  constructor(
    private readonly root: HTMLElement,
    private readonly store: GalleryStore,
    private readonly hooks: GalleryHooks,
  ) {
    this.grid = root.querySelector('.grid')!;
    this.note = root.querySelector('.note')!;
    root.querySelector('.close')!.addEventListener('click', () => this.toggle(false));
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  toggle(open = !this.isOpen): void {
    if (open === this.isOpen) return;
    this.root.hidden = !open;
    this.hooks.onToggle(open);
    if (open) {
      (this.root.querySelector('.close') as HTMLElement).focus();
    } else {
      this.clear();
    }
    this.refresh().catch(this.hooks.onError);
  }

  private clear(): void {
    this.urls.forEach((u) => {
      URL.revokeObjectURL(u);
    });
    this.urls = [];
    this.grid.replaceChildren();
  }

  async refresh(): Promise<void> {
    const items = await this.store.all();
    this.hooks.onCountChange(items.length);
    if (!this.isOpen) return;
    this.note.hidden = this.store.persistent;
    this.clear();
    if (items.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = t('Nessuna immagine salvata. Usa “Salva” (tasto S) per aggiungere la vista corrente.');
      this.grid.replaceChildren(empty);
      return;
    }
    this.grid.replaceChildren(...items.map((img) => this.card(img)));
  }

  private card(img: SavedImage): HTMLElement {
    const card = document.createElement('figure');
    card.className = 'card';
    const label = displayLabel(img.params);

    const thumbBtn = document.createElement('button');
    thumbBtn.type = 'button';
    thumbBtn.className = 'thumb';
    thumbBtn.title = t('Ripristina questi parametri');
    thumbBtn.setAttribute('aria-label', t('Ripristina {label}', { label }));
    const pic = document.createElement('img');
    const url = URL.createObjectURL(img.thumb);
    this.urls.push(url);
    pic.src = url;
    pic.alt = '';
    thumbBtn.append(pic);
    if (img.partial) {
      const badge = document.createElement('span');
      badge.className = 'badge';
      badge.textContent = t('incompleta');
      thumbBtn.append(badge);
    }

    const caption = document.createElement('figcaption');
    const date = new Date(img.created).toLocaleString(currentLang(), { dateStyle: 'short', timeStyle: 'short' });
    caption.textContent = `${label} · ${zoomLabel(img.params)} · ${img.width}×${img.height} · ${date}`;

    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.append(
      button(t('Scarica'), t('Scarica il PNG salvato ({w}×{h})', { w: img.width, h: img.height }), () => this.hooks.onDownload(img)),
      button(t('Esporta HD'), t('Ricalcola questa immagine ad alta risoluzione e scaricala'), () => this.hooks.onExportHd(img)),
      button(
        t('Elimina'),
        t('Elimina dalla galleria'),
        () => {
          if (img.id === undefined || !confirm(t('Eliminare questa immagine dalla galleria?'))) return;
          this.store
            .remove(img.id)
            .then(() => this.refresh())
            .catch(this.hooks.onError);
        },
        'danger',
      ),
    );

    card.append(thumbBtn, caption, actions);
    thumbBtn.addEventListener('click', () => this.hooks.onRestore(img));
    return card;
  }
}

function button(label: string, title: string, onClick: () => void, cls = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.title = title;
  if (cls) b.className = cls;
  b.addEventListener('click', onClick);
  return b;
}
