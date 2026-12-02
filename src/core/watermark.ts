/**
 * Watermarks on paper (Print / PDF): the visitor's own words, faint and slanted, repeated over
 * every printed page — or none (the default). The choice is remembered on this device.
 *
 * Pages the browser prints itself get a fixed layer that repeats on every sheet; a PDF gets the
 * same picture drawn into a printed copy (categories/words/pdf/pdf-watermark.ts).
 * The file itself is never changed.
 */
import { h } from './dom';

export interface PrintOptions {
  /** Words to print over every page, or null for none. */
  watermark: string | null;
  /** Size of the words on paper, in points (12…96). */
  size: number;
  /** PDF only: take out the watermarks the file already has (the standard, removable kinds). */
  removeOriginal: boolean;
}

const KEY = 'fr.print';
const MAX_LEN = 60;
export const SIZE_MIN = 12;
export const SIZE_MAX = 96;
export const SIZE_DEFAULT = 32;
const clampSize = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(Math.min(SIZE_MAX, Math.max(SIZE_MIN, n))) : SIZE_DEFAULT);

export interface Saved {
  on: boolean;
  text: string;
  size: number;
  remove: boolean;
}

export function loadPrintSettings(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Saved>;
    return { on: v.on === true, text: typeof v.text === 'string' ? v.text.slice(0, MAX_LEN) : '', size: clampSize(v.size), remove: v.remove === true };
  } catch {
    return { on: false, text: '', size: SIZE_DEFAULT, remove: false };
  }
}

export function savePrintSettings(v: Saved): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ on: v.on, text: v.text.slice(0, MAX_LEN), size: clampSize(v.size), remove: v.remove }));
  } catch {
    /* private mode: not remembered */
  }
}

/** What the next print uses, from the remembered choice. */
export function currentPrintOptions(): PrintOptions {
  const v = loadPrintSettings();
  const text = v.text.trim();
  return { watermark: v.on && text ? text : null, size: v.size, removeOriginal: v.remove };
}

export const cleanWatermarkText = (t: string): string => t.replace(/\s+/g, ' ').trim().slice(0, MAX_LEN);

export interface Tile {
  /** PNG with transparency. */
  png: string;
  /** Size of one tile on paper, in points (1/72 inch; CSS: pt). */
  width: number;
  height: number;
  /** How far the words reach across, left to right, in points. */
  across: number;
}

/**
 * One tile of the watermark: the words in grey, slanted 30° upwards, with room around them so
 * that tiles repeated side by side make an even pattern. `turn`: extra clockwise rotation in
 * degrees (a PDF page shown turned).
 */
export function watermarkTile(text: string, sizePt: number, turn = 0, maxWidthPt = 500): Tile | null {
  let fontPx = clampSize(sizePt);
  const scale = fontPx > 60 ? 2 : 3; // pixels per point: sharp on paper
  const fontOf = (pt: number) => `600 ${pt * scale}px system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', 'Noto Sans CJK SC', sans-serif`;
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  if (!g) return null;
  g.font = fontOf(fontPx);
  // Long words in large type would run off the paper: made just small enough to fit across a page.
  const across = (g.measureText(text).width / scale) * Math.cos(Math.PI / 6);
  if (across > maxWidthPt) {
    fontPx = Math.max(6, fontPx * (maxWidthPt / across));
    g.font = fontOf(fontPx);
  }
  const font = fontOf(fontPx);
  const textW = Math.max(g.measureText(text).width, fontPx * scale * 2);
  const angle = ((-30 + turn) * Math.PI) / 180;
  const boxW = textW + fontPx * scale * 2.5;
  const boxH = fontPx * scale * 3.2;
  const cos = Math.abs(Math.cos(angle));
  const sin = Math.abs(Math.sin(angle));
  c.width = Math.ceil(boxW * cos + boxH * sin);
  c.height = Math.ceil(boxW * sin + boxH * cos);
  g.font = font;
  g.fillStyle = 'rgba(110, 110, 110, 0.28)';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.translate(c.width / 2, c.height / 2);
  g.rotate(angle);
  g.fillText(text, 0, 0);
  try {
    return { png: c.toDataURL('image/png'), width: c.width / scale, height: c.height / scale, across: (textW / scale) * cos + fontPx * sin };
  } catch {
    return null;
  }
}

/** The layer over every printed page; an element to put at the end of <body>. */
export function watermarkLayer(text: string, sizePt: number, doc: Document = document): HTMLElement | null {
  // Sized in points as chosen, but never wider than the paper (whatever the print scale):
  // the words reach at most 85% across a page (vw = the page width when printing).
  const tile = watermarkTile(text, sizePt, 0, Infinity);
  if (!tile) return null;
  const fit = (85 * tile.width) / tile.across;
  const el = doc.createElement('div');
  el.className = 'fr-watermark';
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = [
    'display:none',
    'position:fixed',
    'inset:0',
    'z-index:2147483647',
    'pointer-events:none',
    `background-image:url("${tile.png}")`,
    'background-repeat:repeat',
    `background-size:min(${tile.width}pt, ${fit.toFixed(2)}vw) auto`,
    'background-position:center',
    'print-color-adjust:exact',
    '-webkit-print-color-adjust:exact',
  ].join(';');
  return el;
}

/** CSS that shows the layer on paper only (for a printing frame of its own, like a book). */
export const WATERMARK_PRINT_CSS = '@media print { .fr-watermark { display: block !important; } }';

/** For pages printed by the browser (window.print): add the layer before printing. */
export function addPrintWatermark(o: PrintOptions): void {
  removePrintWatermark();
  if (!o.watermark) return;
  const layer = watermarkLayer(o.watermark, o.size);
  if (!layer) return;
  layer.id = 'fr-watermark';
  document.body.append(layer, h('style', { id: 'fr-watermark-css' }, WATERMARK_PRINT_CSS));
}

export function removePrintWatermark(): void {
  document.getElementById('fr-watermark')?.remove();
  document.getElementById('fr-watermark-css')?.remove();
}
