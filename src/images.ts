import { t } from './i18n';

/** Copies GL pixels (rows bottom-up) into an ImageData (rows top-down). */
export function toImageData(px: Uint8Array, w: number, h: number): ImageData {
  const img = new ImageData(w, h);
  const row = w * 4;
  for (let y = 0; y < h; y++) {
    img.data.set(px.subarray((h - 1 - y) * row, (h - y) * row), y * row);
  }
  return img;
}

export function pixelsToCanvas(px: Uint8Array, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  c.getContext('2d')!.putImageData(toImageData(px, w, h), 0, 0);
  return c;
}

export function canvasToBlob(c: HTMLCanvasElement, type = 'image/png', quality?: number): Promise<Blob> {
  return new Promise((res, rej) =>
    c.toBlob((b) => (b ? res(b) : rej(new Error(t('Codifica immagine fallita.')))), type, quality),
  );
}

export function makeThumbnail(src: HTMLCanvasElement, maxSide = 320): Promise<Blob> {
  const k = Math.min(1, maxSide / Math.max(src.width, src.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(src.width * k));
  c.height = Math.max(1, Math.round(src.height * k));
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return canvasToBlob(c, 'image/jpeg', 0.85);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  // Large PNGs can take a while to be handed to the download manager.
  setTimeout(() => URL.revokeObjectURL(a.href), 120_000);
}
