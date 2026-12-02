/**
 * A printed copy of a PDF with watermarks changed: the file's own watermarks taken out (the
 * standard, removable kinds) and/or the visitor's words drawn over every page.
 * Works on a copy in memory; the file itself is never changed.
 *
 * Removable kinds (what Word, WPS, Acrobat and most PDF tools write):
 *  - marked content `/Artifact <</Subtype /Watermark …>> BDC … EMC` in page content;
 *  - layers (optional content) named "Watermark" / "水印", or marked for printing as a watermark,
 *    and everything drawn in them (`/OC /x BDC … EMC`, form XObjects with /OC);
 *  - Acrobat watermark forms (/PieceInfo /ADBE_CompoundType /Private /Watermark);
 *  - watermark annotations (/Subtype /Watermark).
 * A watermark that is simply part of the page (printed into a scan, plain text with no marking)
 * cannot be told apart from the page and stays.
 */
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFRef, PDFStream, PDFString, type PDFContext, type PDFObject, type PDFImage } from 'pdf-lib';
import { watermarkTile } from '../../../core/watermark';

export interface WatermarkResult {
  bytes: Uint8Array;
  /** Watermarks taken out (blocks of page content, forms, annotations). */
  removed: number;
}

export class EncryptedPdfError extends Error {}

const N = (s: string) => PDFName.of(s);
const WATERMARK_NAME = /water\s*-?\s*mark|水印|浮水印|wasserzeichen|filigrane|marca\s+de\s+agua|透かし/i;

const text = (o: PDFObject | undefined): string => (o instanceof PDFString || o instanceof PDFHexString ? o.decodeText() : o instanceof PDFName ? o.decodeText() : '');

// ------------------------------------------------------------------ content streams

const isWs = (b: number) => b === 0 || b === 9 || b === 10 || b === 12 || b === 13 || b === 32;
const isDelim = (b: number) => b === 0x28 || b === 0x29 || b === 0x3c || b === 0x3e || b === 0x5b || b === 0x5d || b === 0x7b || b === 0x7d || b === 0x2f || b === 0x25;
const latin1 = (a: Uint8Array, s: number, e: number) => {
  let out = '';
  for (let i = s; i < e; i++) out += String.fromCharCode(a[i]);
  return out;
};

export type Operand = { kind: 'name'; value: string } | { kind: 'dict'; raw: string } | { kind: 'other' };

/** End of a literal string starting at `i` (the '('). */
function skipString(a: Uint8Array, i: number): number {
  let depth = 0;
  for (; i < a.length; i++) {
    const b = a[i];
    if (b === 0x5c) i++;
    else if (b === 0x28) depth++;
    else if (b === 0x29 && --depth === 0) return i + 1;
  }
  return a.length;
}

/** End of a dictionary starting at `i` (the '<<'). */
function skipDict(a: Uint8Array, i: number): number {
  let depth = 0;
  while (i < a.length) {
    const b = a[i];
    if (b === 0x28) i = skipString(a, i);
    else if (b === 0x3c && a[i + 1] === 0x3c) (depth++, (i += 2));
    else if (b === 0x3e && a[i + 1] === 0x3e) {
      i += 2;
      if (--depth === 0) return i;
    } else i++;
  }
  return a.length;
}

/**
 * Takes out every marked-content block (BDC … EMC) that `remove(tag, props)` picks, nested blocks
 * included. Returns null when nothing was taken out.
 */
export function stripMarkedContent(a: Uint8Array, remove: (tag: string, props: Operand) => boolean): { bytes: Uint8Array; removed: number } | null {
  const ranges: Array<[number, number]> = [];
  const stack: Array<{ start: number; remove: boolean }> = [];
  let operands: Operand[] = [];
  let opStart = -1;
  let removing = 0; // open blocks being removed
  let i = 0;
  while (i < a.length) {
    const b = a[i];
    if (isWs(b)) {
      i++;
      continue;
    }
    if (b === 0x25) {
      while (i < a.length && a[i] !== 10 && a[i] !== 13) i++;
      continue;
    }
    if (opStart < 0) opStart = i;
    if (b === 0x28) {
      i = skipString(a, i);
      operands.push({ kind: 'other' });
    } else if (b === 0x3c && a[i + 1] === 0x3c) {
      const end = skipDict(a, i);
      operands.push({ kind: 'dict', raw: latin1(a, i, end) });
      i = end;
    } else if (b === 0x3c) {
      while (i < a.length && a[i] !== 0x3e) i++;
      i++;
      operands.push({ kind: 'other' });
    } else if (b === 0x2f) {
      let j = i + 1;
      while (j < a.length && !isWs(a[j]) && !isDelim(a[j])) j++;
      operands.push({ kind: 'name', value: latin1(a, i + 1, j).replace(/#([0-9a-f]{2})/gi, (_, x) => String.fromCharCode(parseInt(x, 16))) });
      i = j;
    } else if (isDelim(b)) {
      // [ ] { } and stray > ) : array brackets and the like; arrays are never BDC operands we read.
      if (b === 0x5b) operands.push({ kind: 'other' });
      i++;
    } else {
      let j = i;
      while (j < a.length && !isWs(a[j]) && !isDelim(a[j])) j++;
      const tok = latin1(a, i, j);
      i = j;
      if (/^[+-]?(\d|\.\d)/.test(tok) || tok === 'true' || tok === 'false' || tok === 'null') {
        operands.push({ kind: 'other' });
        continue;
      }
      if (tok === 'BI') {
        // Inline picture: its data is binary and runs to "EI" between white space.
        let k = i;
        while (k < a.length && !(a[k] === 0x49 && a[k + 1] === 0x44 && isWs(a[k - 1]) && (k + 2 >= a.length || isWs(a[k + 2])))) k++;
        k += 3;
        while (k < a.length && !(isWs(a[k - 1]) && a[k] === 0x45 && a[k + 1] === 0x49 && (k + 2 >= a.length || isWs(a[k + 2]) || isDelim(a[k + 2])))) k++;
        i = Math.min(a.length, k + 2);
      } else if (tok === 'BDC' || tok === 'BMC') {
        const tag = tok === 'BDC' ? operands[operands.length - 2] : operands[operands.length - 1];
        const props = tok === 'BDC' ? operands[operands.length - 1] : { kind: 'other' as const };
        const r = tag?.kind === 'name' && remove(tag.value, props ?? { kind: 'other' });
        stack.push({ start: opStart, remove: r });
        if (r) removing++;
      } else if (tok === 'EMC') {
        const top = stack.pop();
        if (top?.remove) {
          removing--;
          if (!removing) ranges.push([top.start, i]);
        }
      }
      operands = [];
      opStart = -1;
    }
  }
  if (!ranges.length) return null;
  const parts: Uint8Array[] = [];
  let at = 0;
  for (const [s, e] of ranges) {
    parts.push(a.subarray(at, s));
    at = e;
  }
  parts.push(a.subarray(at));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length + 1, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
    out[o++] = 10;
  }
  return { bytes: out, removed: ranges.length };
}

// ------------------------------------------------------------------ the document

function decoded(ctx: PDFContext, o: PDFObject | undefined): Uint8Array | null {
  const s = o instanceof PDFRef ? ctx.lookup(o) : o;
  if (!(s instanceof PDFRawStream)) return null;
  try {
    return decodePDFRawStream(s).decode();
  } catch {
    return null; // a compression this library does not read: left as it is
  }
}

/** Layers that are watermarks: named so, or marked as such for printing / as a page element. */
function watermarkLayers(doc: PDFDocument): Set<PDFRef> {
  const ctx = doc.context;
  const found = new Set<PDFRef>();
  const ocp = doc.catalog.lookupMaybe(N('OCProperties'), PDFDict);
  const ocgs = ocp?.lookupMaybe(N('OCGs'), PDFArray);
  if (!ocgs) return found;
  for (let i = 0; i < ocgs.size(); i++) {
    const ref = ocgs.get(i);
    const g = ctx.lookup(ref);
    if (!(ref instanceof PDFRef) || !(g instanceof PDFDict)) continue;
    const usage = g.lookupMaybe(N('Usage'), PDFDict);
    const printSub = usage?.lookupMaybe(N('Print'), PDFDict)?.get(N('Subtype'));
    const pageSub = usage?.lookupMaybe(N('PageElement'), PDFDict)?.get(N('Subtype'));
    if (WATERMARK_NAME.test(text(g.get(N('Name')))) || text(printSub) === 'Watermark' || text(pageSub) === 'WM') found.add(ref);
  }
  // Also keep them off on screen and paper in readers that honour layers.
  if (found.size) {
    const d = ocp?.lookupMaybe(N('D'), PDFDict);
    if (d) {
      const off = d.lookupMaybe(N('OFF'), PDFArray) ?? ctx.obj([]);
      for (const r of found) off.push(r);
      d.set(N('OFF'), off);
      const on = d.lookupMaybe(N('ON'), PDFArray);
      if (on) for (let i = on.size() - 1; i >= 0; i--) if (found.has(on.get(i) as PDFRef)) on.remove(i);
    }
  }
  return found;
}

/** An /OC entry (a layer, or a membership dictionary of layers) that is a watermark layer. */
function inLayers(ctx: PDFContext, oc: PDFObject | undefined, layers: Set<PDFRef>): boolean {
  if (!oc || !layers.size) return false;
  if (oc instanceof PDFRef && layers.has(oc)) return true;
  const d = oc instanceof PDFRef ? ctx.lookup(oc) : oc;
  if (!(d instanceof PDFDict) || text(d.get(N('Type'))) !== 'OCMD') return false;
  const g = d.get(N('OCGs'));
  if (g instanceof PDFRef && layers.has(g)) return true;
  const arr = d.lookupMaybe(N('OCGs'), PDFArray);
  if (!arr || !arr.size()) return false;
  for (let i = 0; i < arr.size(); i++) if (!layers.has(arr.get(i) as PDFRef)) return false;
  return true;
}

function isWatermarkForm(ctx: PDFContext, dict: PDFDict, layers: Set<PDFRef>): boolean {
  if (inLayers(ctx, dict.get(N('OC')), layers)) return true;
  const piece = dict.lookupMaybe(N('PieceInfo'), PDFDict)?.lookupMaybe(N('ADBE_CompoundType'), PDFDict);
  return text(piece?.get(N('Private'))) === 'Watermark';
}

/** Clean one content (a page's, or a form's): returns the number of blocks taken out. */
function cleanContent(ctx: PDFContext, bytes: Uint8Array, resources: PDFDict | undefined, layers: Set<PDFRef>): { bytes: Uint8Array; removed: number } | null {
  const props = resources?.lookupMaybe(N('Properties'), PDFDict);
  return stripMarkedContent(bytes, (tag, p) => {
    if (tag === 'Artifact' || tag === 'Watermark') {
      if (tag === 'Watermark') return true;
      if (p.kind === 'dict') return /\/Subtype\s*\/Watermark\b/.test(p.raw);
      if (p.kind === 'name') {
        const d = props?.lookupMaybe(N(p.value), PDFDict);
        return text(d?.get(N('Subtype'))) === 'Watermark';
      }
      return false;
    }
    if (tag === 'OC' && p.kind === 'name') return inLayers(ctx, props?.get(N(p.value)), layers);
    return false;
  });
}

/** Forms (XObjects) used by a page: empty the watermark ones, clean the others' content. */
function cleanForms(ctx: PDFContext, resources: PDFDict | undefined, layers: Set<PDFRef>, seen: Set<PDFRef>, depth: number): number {
  const xobjects = resources?.lookupMaybe(N('XObject'), PDFDict);
  if (!xobjects || depth > 6) return 0;
  let removed = 0;
  for (const [, ref] of xobjects.entries()) {
    if (!(ref instanceof PDFRef) || seen.has(ref)) continue;
    seen.add(ref);
    const form = ctx.lookup(ref);
    if (!(form instanceof PDFStream) || text(form.dict.get(N('Subtype'))) !== 'Form') continue;
    if (isWatermarkForm(ctx, form.dict, layers)) {
      // The same form (size, place), drawing nothing.
      const empty = ctx.stream(new Uint8Array(0));
      for (const [k, v] of form.dict.entries()) if (![N('Filter'), N('DecodeParms'), N('Length')].includes(k)) empty.dict.set(k, v);
      ctx.assign(ref, empty);
      removed++;
      continue;
    }
    const own = form.dict.lookupMaybe(N('Resources'), PDFDict);
    const bytes = decoded(ctx, form);
    const cleaned = bytes && cleanContent(ctx, bytes, own, layers);
    if (cleaned) {
      const fresh = ctx.flateStream(cleaned.bytes);
      for (const [k, v] of form.dict.entries()) if (![N('Filter'), N('DecodeParms'), N('Length')].includes(k)) fresh.dict.set(k, v);
      ctx.assign(ref, fresh);
      removed += cleaned.removed;
    }
    removed += cleanForms(ctx, own, layers, seen, depth + 1);
  }
  return removed;
}

function removeWatermarks(doc: PDFDocument): number {
  const ctx = doc.context;
  const layers = watermarkLayers(doc);
  const seen = new Set<PDFRef>();
  let removed = 0;
  for (const page of doc.getPages()) {
    const node = page.node;
    const resources = node.Resources();
    // The page's content, as one piece (a block may start in one part and end in the next).
    const contents = node.Contents();
    const pieces: Uint8Array[] = [];
    let readable = true;
    if (contents instanceof PDFArray) {
      for (let i = 0; i < contents.size(); i++) {
        const d = decoded(ctx, contents.get(i));
        if (!d) readable = false;
        else pieces.push(d);
      }
    } else if (contents) {
      const d = decoded(ctx, node.get(N('Contents')));
      if (!d) readable = false;
      else pieces.push(d);
    }
    if (readable && pieces.length) {
      const all = new Uint8Array(pieces.reduce((n, p) => n + p.length + 1, 0));
      let o = 0;
      for (const p of pieces) {
        all.set(p, o);
        o += p.length;
        all[o++] = 10;
      }
      const cleaned = cleanContent(ctx, all, resources, layers);
      if (cleaned) {
        node.set(N('Contents'), ctx.register(ctx.flateStream(cleaned.bytes)));
        removed += cleaned.removed;
      }
    }
    removed += cleanForms(ctx, resources, layers, seen, 0);

    const annots = node.Annots();
    if (annots) {
      for (let i = annots.size() - 1; i >= 0; i--) {
        const a = annots.lookupMaybe(i, PDFDict);
        if (a && (text(a.get(N('Subtype'))) === 'Watermark' || inLayers(ctx, a.get(N('OC')), layers))) {
          annots.remove(i);
          removed++;
        }
      }
    }
  }
  return removed;
}

async function addWatermark(doc: PDFDocument, words: string, size: number): Promise<void> {
  const images = new Map<string, { img: PDFImage; w: number; h: number }>();
  for (const page of doc.getPages()) {
    const turn = (((page.getRotation().angle % 360) + 360) % 360) as number;
    const box = page.getCropBox();
    // As wide as the page reads (a turned page reads across its height); at most the words in full.
    const across = Math.round(0.85 * (turn % 180 ? box.height : box.width));
    const key = `${turn}/${across}`;
    let tile = images.get(key);
    if (!tile) {
      // On a page shown turned, the words are turned back so they read the same on paper.
      const t = watermarkTile(words, size, -turn, across);
      if (!t) throw new Error('watermark picture');
      tile = { img: await doc.embedPng(t.png), w: t.width, h: t.height };
      images.set(key, tile);
    }
    // Tiles from the page's centre outwards, so the pattern is centred on every page.
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const nx = Math.ceil(box.width / tile.w / 2) + 1;
    const ny = Math.ceil(box.height / tile.h / 2) + 1;
    for (let ix = -nx; ix <= nx; ix++) {
      for (let iy = -ny; iy <= ny; iy++) {
        page.drawImage(tile.img, { x: cx + (ix - 0.5) * tile.w, y: cy + (iy - 0.5) * tile.h, width: tile.w, height: tile.h });
      }
    }
  }
}

export async function changeWatermarks(bytes: Uint8Array, opts: { remove: boolean; add: string | null; size: number }): Promise<WatermarkResult> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false, throwOnInvalidObject: false });
  // A locked (encrypted) PDF: anything added would be scrambled by the reader's decryption.
  if (doc.isEncrypted) throw new EncryptedPdfError('encrypted');
  const removed = opts.remove ? removeWatermarks(doc) : 0;
  if (opts.add) await addWatermark(doc, opts.add, opts.size);
  return { bytes: await doc.save({ updateFieldAppearances: false }), removed };
}
