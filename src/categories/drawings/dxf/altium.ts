/**
 * Altium Designer (and Protel 99 SE / DXP) files, turned into what the CAD viewer draws, in
 * millimetres (y up):
 *  - .SchDoc: wires, buses, junctions, net labels, power ports, ports, parts (body, pins with names
 *    and numbers, designators, comments), sheet symbols and their entries, notes, the page frame;
 *  - .SchLib: every symbol (each part of a multi-part symbol) laid out side by side;
 *  - .PcbDoc / .PcbLib: see altium-pcb.ts.
 * The files are OLE compound files (like old Office documents); each stream holds records, most
 * of them "|KEY=VALUE|KEY=VALUE" text. A schematic unit is 10 mil, with "_FRAC" parts in 1/100000.
 */
import { isOle, readOle, type Ole } from './ole';
import type { Built, Label } from './build';
import { addLayer, area, circlePts, finish as finishOut, line, newOut, skip, stroke, text, type Out } from './eda-draw';

// ------------------------------------------------------------------ records

export type Rec = Record<string, string>;

const latin1 = new TextDecoder('latin1');
const utf8 = new TextDecoder('utf-8', { fatal: true });

/** A value read as Latin-1 (how Altium writes it), re-read as UTF-8 when its bytes are valid UTF-8. */
function fixText(v: string): string {
  if (!/[\x80-\xff]/.test(v)) return v;
  const bytes = Uint8Array.from(v, (c) => c.charCodeAt(0));
  try {
    return utf8.decode(bytes);
  } catch {
    return v;
  }
}

/** One "|KEY=VALUE|…" record. Keys are upper-cased (Altium writes both "Size1" and "SIZE1"). */
export function parseProps(s: string): Rec {
  const r: Rec = {};
  for (const part of s.split('|')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim().toUpperCase();
    let v = part.slice(eq + 1).trim();
    if (key.startsWith('%UTF8%')) {
      try {
        r[key.slice(6)] = utf8.decode(Uint8Array.from(v, (c) => c.charCodeAt(0)));
      } catch {
        /* keep the plain value */
      }
      continue;
    }
    v = fixText(v);
    if (!(key in r)) r[key] = v;
  }
  return r;
}

/**
 * A stream of records: each is a 4-byte length (the top byte says "binary"), then the record. Text
 * records end with a 0 byte. Binary records (pins in libraries) go to `binary`.
 */
export function readRecords(b: Uint8Array, binary?: (rec: Uint8Array) => Rec | null): Rec[] {
  const out: Rec[] = [];
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let p = 0;
  while (p + 4 <= b.length) {
    const head = dv.getUint32(p, true);
    const len = head & 0xffffff;
    const isBin = head >>> 24 !== 0;
    p += 4;
    if (p + len > b.length) break;
    const rec = b.subarray(p, p + len);
    p += len;
    if (isBin) out.push(binary?.(rec) ?? {});
    else out.push(parseProps(latin1.decode(rec[len - 1] === 0 ? rec.subarray(0, len - 1) : rec)));
  }
  return out;
}

/** A library pin stored as binary (SchLib, newer Altium). */
function binaryPin(b: Uint8Array): Rec | null {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 30 || dv.getInt32(0, true) !== 2) return null;
  let p = 4;
  const u8 = () => b[p++];
  const i16 = () => ((p += 2), dv.getInt16(p - 2, true));
  const pas = () => {
    const n = u8();
    const s = latin1.decode(b.subarray(p, p + n));
    p += n;
    return fixText(s);
  };
  try {
    const r: Rec = { RECORD: '2' };
    p++;
    r.OWNERPARTID = String(i16());
    r.OWNERPARTDISPLAYMODE = String(u8());
    r.SYMBOL_INNEREDGE = String(u8());
    r.SYMBOL_OUTEREDGE = String(u8());
    r.SYMBOL_INNER = String(u8());
    r.SYMBOL_OUTER = String(u8());
    r.TEXT = pas();
    p++;
    r.ELECTRICAL = String(u8());
    r.PINCONGLOMERATE = String(u8());
    r.PINLENGTH = String(i16());
    r['LOCATION.X'] = String(i16());
    r['LOCATION.Y'] = String(i16());
    r.COLOR = String(((p += 4), dv.getInt32(p - 4, true)));
    r.NAME = pas();
    r.DESIGNATOR = pas();
    return r;
  } catch {
    return null;
  }
}

/** The compound file (or null: the ASCII form), and one of its streams. */
export function openCompound(bytes: Uint8Array): Ole | null {
  return isOle(bytes) ? readOle(bytes) : null;
}
export function streamOf(doc: Ole, path: string): Uint8Array | null {
  return doc.read(path);
}

// ------------------------------------------------------------------ numbers

const U = 0.254; // one schematic unit (10 mil) in mm
const int = (r: Rec, k: string, d = 0) => {
  const v = parseInt(r[k] ?? '', 10);
  return Number.isFinite(v) ? v : d;
};
const flt = (r: Rec, k: string, d = 0) => {
  const v = parseFloat(r[k] ?? '');
  return Number.isFinite(v) ? v : d;
};
const bool = (r: Rec, k: string) => r[k] === 'T' || r[k] === 'TRUE';
/** A length in schematic units (with its _FRAC), in mm. */
const len = (r: Rec, k: string) => (int(r, k) + int(r, k + '_FRAC') / 100000) * U;
const pt = (r: Rec, kx: string, ky: string): [number, number] => [len(r, kx), len(r, ky)];

/** Altium colours are 0xBBGGRR. Dark ones are lifted so they read on a dark background too. */
function color(r: Rec, k: string, dflt: number): number {
  if (!(k in r)) return dflt;
  const v = int(r, k);
  const red = v & 255;
  const g = (v >> 8) & 255;
  const b = (v >> 16) & 255;
  const max = Math.max(red, g, b);
  if (max < 40) return -1;
  if (max >= 0x90) return (red << 16) | (g << 8) | b;
  const k2 = 0xc0 / max;
  const lift = (c: number) => Math.min(255, Math.round(0x30 + c * k2 * 0.75));
  return (lift(red) << 16) | (lift(g) << 8) | lift(b);
}

/** Altium's overbar markup ("R\E\S\E\T\") and the "~1" line breaks of text frames. */
const clean = (s: string) => s.replace(/\\/g, '');

// ------------------------------------------------------------------ schematic

const L = {
  wires: 'Wires',
  buses: 'Buses',
  junctions: 'Junctions & no-ERC marks',
  parts: 'Parts',
  pins: 'Pins',
  pinText: 'Pin names & numbers',
  refs: 'Designators',
  params: 'Comments & parameters',
  labels: 'Net labels',
  power: 'Power ports',
  ports: 'Ports',
  sheets: 'Sheet symbols',
  notes: 'Notes & graphics',
  frame: 'Page frame',
};
const C = {
  wire: 0x3050d0,
  bus: 0x3050d0,
  part: 0xc03030,
  partFill: 0xffffb0,
  pinText: -1,
  ref: 0x3050d0,
  label: 0xc03030,
  power: 0xc03030,
  port: 0xc03030,
  portFill: 0xffffb0,
  sheet: 0x7a5030,
  sheetFill: 0xb0ffb0,
  note: 0x3050d0,
  frame: 0xc03030,
};

/** Text sizes: a font size is in points (Altium prints at true scale); 0.72 matches how large its fonts look on the sheet. */
const PT = 0.3528 * 0.72;

interface Sheet {
  o: Out;
  fonts: Map<number, { size: number; rot: number }>;
  params: Map<string, string>;
}

const JUST_H: Label['align'][] = ['left', 'center', 'right'];
const JUST_V: Label['baseline'][] = ['bottom', 'middle', 'top'];

/** A text at an anchor, turned in 90° steps (0 → 3), kept readable (never upside down). */
function put(o: Out, s: string, x: number, y: number, size: number, orient: number, just: number, col: number, layer: string, mirrored = false) {
  let h = just % 3;
  let v = Math.floor(just / 3);
  if (mirrored) h = 2 - h;
  let rot = ((orient % 4) + 4) % 4;
  if (rot >= 2) {
    rot -= 2;
    h = 2 - h;
    v = 2 - v;
  }
  for (const [i, part] of s.split(/~1|\r?\n/).entries()) {
    const off = i * size * 1.2;
    const dx = rot ? off : 0;
    const dy = rot ? 0 : -off;
    text(o, { x: x + dx, y: y + dy, height: size, rotation: (rot * Math.PI) / 2, text: part, align: JUST_H[h], baseline: JUST_V[v], color: col, layer });
  }
}

function fontSize(sh: Sheet, r: Rec, k = 'FONTID'): number {
  return (sh.fonts.get(int(r, k, 1))?.size ?? 10) * PT;
}

/** "=Title" → the sheet's Title parameter. */
function resolve(sh: Sheet, s: string, own?: Map<string, string>): string {
  if (!s.startsWith('=')) return s;
  const k = s.slice(1).toUpperCase();
  return own?.get(k) ?? sh.params.get(k) ?? s;
}

const widthOf = (r: Rec) => {
  const w = int(r, 'LINEWIDTH');
  return w <= 0 ? 0 : [0, 0.254, 0.5, 1][Math.min(w, 3)] ?? 0;
};
function edge(o: Out, pts: number[], r: Rec, col: number, layer: string, closed = false) {
  const w = widthOf(r);
  if (closed && pts.length >= 4) pts = [...pts, pts[0], pts[1]];
  if (w > 0.3) stroke(o, pts, w, col, layer);
  else line(o, pts, col, layer);
}
function fillArea(o: Out, pts: number[], r: Rec, fillCol: number, layer: string) {
  if (bool(r, 'ISSOLID') && !bool(r, 'TRANSPARENT')) area(o, pts, color(r, 'AREACOLOR', fillCol), layer, 2);
}

function ellipsePts(cx: number, cy: number, rx: number, ry: number, a0 = 0, a1 = 360): number[] {
  const out: number[] = [];
  let sweep = a1 - a0;
  if (sweep <= 0) sweep += 360;
  const n = Math.max(8, Math.ceil((sweep / 360) * 64));
  for (let i = 0; i <= n; i++) {
    const a = ((a0 + (sweep * i) / n) * Math.PI) / 180;
    out.push(cx + rx * Math.cos(a), cy + ry * Math.sin(a));
  }
  return out;
}

function bezierPts(p: number[]): number[] {
  const out: number[] = [p[0], p[1]];
  for (let s = 0; s + 7 < p.length; s += 6) {
    const [x0, y0, x1, y1, x2, y2, x3, y3] = p.slice(s, s + 8);
    for (let i = 1; i <= 16; i++) {
      const t = i / 16;
      const m = 1 - t;
      out.push(m * m * m * x0 + 3 * m * m * t * x1 + 3 * m * t * t * x2 + t * t * t * x3, m * m * m * y0 + 3 * m * m * t * y1 + 3 * m * t * t * y2 + t * t * t * y3);
    }
  }
  return out;
}

const listPts = (r: Rec) => {
  const n = int(r, 'LOCATIONCOUNT');
  const pts: number[] = [];
  for (let i = 1; i <= n; i++) pts.push(...pt(r, 'X' + i, 'Y' + i));
  return pts;
};

/** A drawing record (line, rectangle, arc, …), on a part, the page template or the sheet itself. */
function graphic(sh: Sheet, r: Rec, layer: string, lineCol: number, fillCol: number): boolean {
  const o = sh.o;
  const col = color(r, 'COLOR', lineCol);
  switch (int(r, 'RECORD')) {
    case 13: // line
      edge(o, [...pt(r, 'LOCATION.X', 'LOCATION.Y'), ...pt(r, 'CORNER.X', 'CORNER.Y')], r, col, layer);
      return true;
    case 6: // polyline
      edge(o, listPts(r), r, col, layer);
      return true;
    case 7: {
      // polygon
      const pts = listPts(r);
      fillArea(o, pts, r, fillCol, layer);
      edge(o, pts, r, col, layer, true);
      return true;
    }
    case 14:
    case 10: {
      // rectangle, rounded rectangle
      const [x0, y0] = pt(r, 'LOCATION.X', 'LOCATION.Y');
      const [x1, y1] = pt(r, 'CORNER.X', 'CORNER.Y');
      const rx = Math.min(Math.abs(x1 - x0) / 2, len(r, 'CORNERXRADIUS'));
      const ry = Math.min(Math.abs(y1 - y0) / 2, len(r, 'CORNERYRADIUS'));
      const [ax, bx] = [Math.min(x0, x1), Math.max(x0, x1)];
      const [ay, by] = [Math.min(y0, y1), Math.max(y0, y1)];
      const pts =
        rx > 0 && ry > 0
          ? [...ellipsePts(bx - rx, by - ry, rx, ry, 0, 90), ...ellipsePts(ax + rx, by - ry, rx, ry, 90, 180), ...ellipsePts(ax + rx, ay + ry, rx, ry, 180, 270), ...ellipsePts(bx - rx, ay + ry, rx, ry, 270, 360)]
          : [ax, ay, bx, ay, bx, by, ax, by];
      fillArea(o, pts, r, fillCol, layer);
      edge(o, pts, r, col, layer, true);
      return true;
    }
    case 8: {
      // ellipse / circle
      const [cx, cy] = pt(r, 'LOCATION.X', 'LOCATION.Y');
      const rx = len(r, 'RADIUS');
      const ry = 'SECONDARYRADIUS' in r ? len(r, 'SECONDARYRADIUS') : rx;
      const pts = ellipsePts(cx, cy, rx, ry).slice(0, -2);
      fillArea(o, pts, r, fillCol, layer);
      edge(o, pts, r, col, layer, true);
      return true;
    }
    case 12:
    case 11:
    case 9: {
      // arc, elliptical arc, pie
      const [cx, cy] = pt(r, 'LOCATION.X', 'LOCATION.Y');
      const rx = len(r, 'RADIUS');
      const ry = int(r, 'RECORD') === 11 && 'SECONDARYRADIUS' in r ? len(r, 'SECONDARYRADIUS') : rx;
      const a0 = flt(r, 'STARTANGLE');
      const a1 = flt(r, 'ENDANGLE', 360);
      const pts = a0 === a1 || (a0 === 0 && a1 === 360) ? ellipsePts(cx, cy, rx, ry) : ellipsePts(cx, cy, rx, ry, a0, a1);
      if (int(r, 'RECORD') === 9) {
        pts.push(cx, cy);
        fillArea(o, pts, r, fillCol, layer);
        edge(o, pts, r, col, layer, true);
      } else edge(o, pts, r, col, layer);
      return true;
    }
    case 5: // bezier
      edge(o, bezierPts(listPts(r)), r, col, layer);
      return true;
    case 4: {
      // free text
      if (bool(r, 'ISHIDDEN') || r.TEXT === '*') return true;
      const [x, y] = pt(r, 'LOCATION.X', 'LOCATION.Y');
      put(o, clean(resolve(sh, r.TEXT ?? '')), x, y, fontSize(sh, r), int(r, 'ORIENTATION'), int(r, 'JUSTIFICATION'), color(r, 'COLOR', lineCol), layer, bool(r, 'ISMIRRORED'));
      return true;
    }
    case 28:
    case 209: {
      // text frame, note
      const [x0, y0] = pt(r, 'LOCATION.X', 'LOCATION.Y');
      const [x1, y1] = pt(r, 'CORNER.X', 'CORNER.Y');
      const box = [x0, y0, x1, y0, x1, y1, x0, y1];
      fillArea(o, box, r, 0xffffff, layer);
      if (bool(r, 'SHOWBORDER') || int(r, 'RECORD') === 209) edge(o, box, r, col, layer, true);
      const m = len(r, 'TEXTMARGIN') || 0.5;
      const align = int(r, 'ALIGNMENT', 1);
      const size = fontSize(sh, r);
      const top = Math.max(y0, y1) - m;
      const lines = clean(resolve(sh, r.TEXT ?? '')).split(/~1|\r?\n/);
      const left = Math.min(x0, x1) + m;
      const right = Math.max(x0, x1) - m;
      lines.forEach((s, i) =>
        text(o, {
          x: align === 2 ? (left + right) / 2 : align === 3 ? right : left,
          y: top - i * size * 1.25,
          height: size,
          rotation: 0,
          text: s,
          align: align === 2 ? 'center' : align === 3 ? 'right' : 'left',
          baseline: 'top',
          width: bool(r, 'WORDWRAP') ? right - left : undefined,
          color: color(r, 'TEXTCOLOR', lineCol),
          layer,
        }),
      );
      return true;
    }
  }
  return false;
}

/** A pin: the line, an inversion circle / clock wedge, its name inside the body, its number on the line. */
function pin(sh: Sheet, r: Rec) {
  const o = sh.o;
  const conglom = int(r, 'PINCONGLOMERATE');
  if (conglom & 4) return; // hidden
  const orient = conglom & 3;
  const [x, y] = pt(r, 'LOCATION.X', 'LOCATION.Y');
  const length = len(r, 'PINLENGTH');
  const dx = [1, 0, -1, 0][orient];
  const dy = [0, 1, 0, -1][orient];
  const col = color(r, 'COLOR', C.part);
  const outer = int(r, 'SYMBOL_OUTEREDGE');
  const inner = int(r, 'SYMBOL_INNEREDGE');
  const dot = outer === 1 ? 0.6 * U * 10 * 0.25 : 0; // inversion circle, ~6 units across
  line(o, [x + dx * dot * 2, y + dy * dot * 2, x + dx * length, y + dy * length], col, L.pins);
  if (dot) line(o, circlePts(x + dx * dot, y + dy * dot, dot, 16), col, L.pins, true);
  if (inner === 3) {
    // clock: a small wedge inside the body
    const s = 0.9;
    const nx = -dy;
    const ny = dx;
    line(o, [x + nx * s, y + ny * s, x - dx * s * 1.2, y - dy * s * 1.2, x - nx * s, y - ny * s], col, L.pins);
  }
  const size = 8 * PT;
  const rot = orient & 1;
  const name = clean(r.NAME ?? '');
  if (conglom & 8 && name) {
    const g = 0.6;
    text(o, { x: x - dx * g, y: y - dy * g, height: size, rotation: (rot * Math.PI) / 2, text: name, align: orient < 2 ? 'right' : 'left', baseline: 'middle', color: C.pinText, layer: L.pinText });
  }
  const num = clean(r.DESIGNATOR ?? '');
  if (conglom & 16 && num) {
    const g = 0.3;
    const mx = x + (dx * length) / 2 + (rot ? -g : 0);
    const my = y + (dy * length) / 2 + (rot ? 0 : g);
    text(o, { x: mx, y: my, height: size * 0.9, rotation: (rot * Math.PI) / 2, text: num, align: 'center', baseline: 'bottom', color: C.pinText, layer: L.pinText });
  }
}

/** Power ports: the symbol (bar, arrow, ground, earth …) leaves the connection point in its direction. */
function powerPort(sh: Sheet, r: Rec) {
  const o = sh.o;
  const [x, y] = pt(r, 'LOCATION.X', 'LOCATION.Y');
  const orient = int(r, 'ORIENTATION') & 3;
  const dx = [1, 0, -1, 0][orient];
  const dy = [0, 1, 0, -1][orient];
  const col = color(r, 'COLOR', C.power);
  // local (a along the direction, b across) → sheet
  const P = (a: number, b: number) => [x + (dx * a - dy * b) * U, y + (dy * a + dx * b) * U];
  const seg = (...ab: number[]) => {
    const pts: number[] = [];
    for (let i = 0; i < ab.length; i += 2) pts.push(...P(ab[i], ab[i + 1]));
    line(o, pts, col, L.power);
  };
  const style = int(r, 'STYLE');
  let end = 10;
  switch (style) {
    case 0: // circle
      seg(0, 0, 6, 0);
      line(o, circlePts(...(P(8, 0) as [number, number]), 2 * U, 16), col, L.power, true);
      end = 10;
      break;
    case 1:
    case 7: // arrow
      seg(0, 0, 6, 0);
      seg(6, -3, 10, 0, 6, 3, 6, -3);
      break;
    case 3: // wave
      seg(0, 0, 6, 0);
      seg(6, -4, 8, -2, 6, 0, 4, 2, 6, 4);
      end = 8;
      break;
    case 4:
    case 8: // power ground
      seg(0, 0, 10, 0);
      seg(10, -10, 10, 10);
      seg(13, -7, 13, 7);
      seg(16, -4, 16, 4);
      seg(19, -1, 19, 1);
      end = 21;
      break;
    case 5: // signal ground
      seg(0, 0, 10, 0);
      seg(10, -10, 20, 0, 10, 10, 10, -10);
      end = 21;
      break;
    case 6:
    case 9: // earth
      seg(0, 0, 10, 0);
      seg(10, -10, 10, 10);
      for (const b of [-10, -3, 4]) seg(10, b, 16, b - 5);
      end = 17;
      break;
    default: // bar
      seg(0, 0, 10, 0);
      seg(10, -5, 10, 5);
      end = 11;
  }
  if (r.SHOWNETNAME === 'F' || !r.TEXT) return;
  const [tx, ty] = P(end + 1, 0);
  const align: Label['align'] = orient === 0 ? 'left' : orient === 2 ? 'right' : 'center';
  const baseline: Label['baseline'] = orient === 1 ? 'bottom' : orient === 3 ? 'top' : 'middle';
  text(o, { x: tx, y: ty, height: fontSize(sh, r), rotation: 0, text: clean(r.TEXT), align, baseline, color: col, layer: L.power });
}

/** A port: a box with pointed ends, the name inside. */
function port(sh: Sheet, r: Rec) {
  const o = sh.o;
  const [x, y] = pt(r, 'LOCATION.X', 'LOCATION.Y');
  const w = len(r, 'WIDTH') || 5;
  const hh = (len(r, 'HEIGHT') || 10 * U) / 2;
  const style = int(r, 'STYLE');
  const vertical = style >= 4;
  const s = vertical ? style - 4 : style;
  const pl = s === 1 || s === 3 ? hh : 0; // pointed at the start (left / bottom)
  const pr = s === 2 || s === 3 ? hh : 0; // pointed at the end
  const local = [0, 0, pl, hh, w - pr, hh, w, 0, w - pr, -hh, pl, -hh];
  const pts: number[] = [];
  for (let i = 0; i < local.length; i += 2) pts.push(vertical ? x - local[i + 1] : x + local[i], vertical ? y + local[i] : y + local[i + 1]);
  area(o, pts, color(r, 'AREACOLOR', C.portFill), L.ports, 2);
  line(o, pts, color(r, 'COLOR', C.port), L.ports, true);
  const align = int(r, 'ALIGNMENT');
  const size = Math.min(fontSize(sh, r, 'TEXTFONTID'), hh * 1.6);
  const a = align === 1 ? w - pr - 0.4 : align === 2 ? pl + 0.4 : w / 2;
  text(o, {
    x: vertical ? x : x + a,
    y: vertical ? y + a : y,
    height: size,
    rotation: vertical ? Math.PI / 2 : 0,
    text: clean(r.NAME ?? ''),
    align: align === 1 ? 'right' : align === 2 ? 'left' : 'center',
    baseline: 'middle',
    color: color(r, 'TEXTCOLOR', -1),
    layer: L.ports,
  });
}

const SHEET_SIZES: Array<[number, number]> = [
  [1150, 760], [1550, 1110], [2230, 1570], [3150, 2230], [4460, 3150], [950, 750], [1500, 950], [2000, 1500], [3200, 2000],
  [4200, 3200], [1100, 850], [1400, 850], [1700, 1100], [990, 790], [1540, 990], [2060, 1560], [3260, 2060], [4280, 3280],
];

/** The sheet border with its zone letters and numbers, and Altium's standard title block. */
function pageFrame(sh: Sheet, r: Rec, hasTemplate: boolean) {
  const o = sh.o;
  let [w, h] = SHEET_SIZES[int(r, 'SHEETSTYLE')] ?? SHEET_SIZES[0];
  if (bool(r, 'USECUSTOMSHEET')) [w, h] = [int(r, 'CUSTOMX', w), int(r, 'CUSTOMY', h)];
  if (int(r, 'WORKSPACEORIENTATION') === 1) [w, h] = [h, w];
  const W = w * U;
  const H = h * U;
  const col = C.frame;
  line(o, [0, 0, W, 0, W, H, 0, H], col, L.frame, true);
  if (r.BORDERON === 'F') return;
  const m = (bool(r, 'USECUSTOMSHEET') && 'CUSTOMMARGINWIDTH' in r ? int(r, 'CUSTOMMARGINWIDTH') : 20) * U;
  line(o, [m, m, W - m, m, W - m, H - m, m, H - m], col, L.frame, true);
  const xz = bool(r, 'USECUSTOMSHEET') ? int(r, 'CUSTOMXZONES', 6) : Math.max(4, Math.round(w / 200));
  const yz = bool(r, 'USECUSTOMSHEET') ? int(r, 'CUSTOMYZONES', 4) : Math.max(4, Math.round(h / 200));
  const zs = m * 0.5;
  for (let i = 0; i < xz; i++) {
    const x0 = m + ((W - 2 * m) * i) / xz;
    const x1 = m + ((W - 2 * m) * (i + 1)) / xz;
    if (i) for (const yy of [0, H - m]) line(o, [x0, yy, x0, yy + m], col, L.frame);
    for (const yy of [m / 2, H - m / 2]) text(o, { x: (x0 + x1) / 2, y: yy, height: zs, rotation: 0, text: String(i + 1), align: 'center', baseline: 'middle', color: col, layer: L.frame });
  }
  for (let i = 0; i < yz; i++) {
    const y1 = H - m - ((H - 2 * m) * i) / yz;
    const y0 = H - m - ((H - 2 * m) * (i + 1)) / yz;
    if (i) for (const xx of [0, W - m]) line(o, [xx, y1, xx + m, y1], col, L.frame);
    for (const xx of [m / 2, W - m / 2]) text(o, { x: xx, y: (y0 + y1) / 2, height: zs, rotation: 0, text: String.fromCharCode(65 + i), align: 'center', baseline: 'middle', color: col, layer: L.frame });
  }
  if (r.TITLEBLOCKON === 'F' || hasTemplate) return;
  // Standard title block: 350 × 80 units in the bottom-right corner.
  const bx = W - m - 350 * U;
  const by = m;
  const X = (u: number) => bx + u * U;
  const Y = (u: number) => by + u * U;
  line(o, [X(0), Y(0), X(350), Y(0), X(350), Y(80), X(0), Y(80)], col, L.frame, true);
  line(o, [X(0), Y(50), X(350), Y(50)], col, L.frame);
  line(o, [X(0), Y(20), X(350), Y(20)], col, L.frame);
  line(o, [X(0), Y(10), X(250), Y(10)], col, L.frame);
  line(o, [X(50), Y(20), X(50), Y(50)], col, L.frame);
  line(o, [X(250), Y(0), X(250), Y(50)], col, L.frame);
  const p = (k: string) => {
    const v = sh.params.get(k);
    return v && v !== '*' ? v : '';
  };
  const cap = 6 * PT;
  const val = 9 * PT;
  const cell = (cx: number, cy: number, label: string, value: string) => {
    text(o, { x: X(cx + 2), y: Y(cy - 2), height: cap, rotation: 0, text: label, align: 'left', baseline: 'top', color: col, layer: L.frame });
    if (value) text(o, { x: X(cx + 6), y: Y(cy - 12), height: val, rotation: 0, text: value, align: 'left', baseline: 'top', color: -1, layer: L.frame });
  };
  cell(0, 80, 'Title', p('TITLE'));
  cell(0, 50, 'Size', p('SHEETSIZE') || (['A4', 'A3', 'A2', 'A1', 'A0', 'A', 'B', 'C', 'D', 'E', 'Letter', 'Legal', 'Tabloid'][int(r, 'SHEETSTYLE')] ?? ''));
  cell(50, 50, 'Number', p('DOCUMENTNUMBER'));
  cell(250, 50, 'Revision', p('REVISION'));
  text(o, { x: X(2), y: Y(15), height: cap, rotation: 0, text: 'Date: ' + p('DATE'), align: 'left', baseline: 'middle', color: col, layer: L.frame });
  text(o, { x: X(2), y: Y(5), height: cap, rotation: 0, text: 'File: ' + p('DOCUMENTFULLPATHANDNAME'), align: 'left', baseline: 'middle', color: col, layer: L.frame });
  text(o, { x: X(150), y: Y(15), height: cap, rotation: 0, text: 'Sheet ' + [p('SHEETNUMBER'), p('SHEETTOTAL')].filter(Boolean).join(' of '), align: 'left', baseline: 'middle', color: col, layer: L.frame });
  text(o, { x: X(150), y: Y(5), height: cap, rotation: 0, text: 'Drawn By: ' + p('DRAWNBY'), align: 'left', baseline: 'middle', color: col, layer: L.frame });
}

function readFonts(r: Rec): Sheet['fonts'] {
  const fonts: Sheet['fonts'] = new Map();
  const n = int(r, 'FONTIDCOUNT');
  for (let i = 1; i <= n; i++) fonts.set(i, { size: int(r, 'SIZE' + i, 10), rot: int(r, 'ROTATION' + i) });
  return fonts;
}

function schLayers(o: Out) {
  addLayer(o, L.frame, C.frame);
  for (const name of [L.sheets, L.notes, L.wires, L.buses, L.junctions, L.labels, L.power, L.ports, L.parts, L.pins, L.pinText, L.refs, L.params]) addLayer(o, name, -1);
}

/** A schematic sheet from its records (the first is the header). */
export function buildAltiumSchematic(recs: Rec[]): Built {
  const o = newOut();
  schLayers(o);
  const body = recs.slice(1); // OWNERINDEX counts records after the header
  const sheetRec = body.find((r) => r.RECORD === '31') ?? {};
  const sh: Sheet = { o, fonts: readFonts(sheetRec), params: new Map() };
  for (const r of body) if (r.RECORD === '41' && !('OWNERINDEX' in r) && r.NAME) sh.params.set(r.NAME.toUpperCase(), r.TEXT ?? '');

  // Which records belong to a part, a template or a sheet symbol; a part shows one of its parts (A, B…) and display modes.
  const owner = (r: Rec) => int(r, 'OWNERINDEX', -1);
  const parts = new Map<number, Rec>();
  const ownParams = new Map<number, Map<string, string>>();
  body.forEach((r, i) => {
    if (r.RECORD === '1') parts.set(i, r);
  });
  for (const r of body) {
    if (r.RECORD !== '41' || !parts.has(owner(r))) continue;
    if (!ownParams.has(owner(r))) ownParams.set(owner(r), new Map());
    ownParams.get(owner(r))!.set((r.NAME ?? '').toUpperCase(), r.TEXT ?? '');
  }
  /** The part a record belongs to, following owners up (a pin's owner may be a part, or another record of it). */
  const partOf = (r: Rec): Rec | undefined => {
    let i = owner(r);
    for (let d = 0; d < 4 && i >= 0; d++) {
      const rec = body[i];
      if (!rec) return undefined;
      if (rec.RECORD === '1') return rec;
      i = owner(rec);
    }
    return undefined;
  };
  const shown = (r: Rec, part: Rec) => {
    const id = int(r, 'OWNERPARTID', -1);
    if (id > 0 && id !== int(part, 'CURRENTPARTID', 1)) return false;
    return int(r, 'OWNERPARTDISPLAYMODE') === int(part, 'DISPLAYMODE');
  };
  const templates = new Set<number>();
  body.forEach((r, i) => {
    if (r.RECORD === '39') templates.add(i);
  });
  const sheetSyms = new Map<number, Rec>();
  body.forEach((r, i) => {
    if (r.RECORD === '15') sheetSyms.set(i, r);
  });

  pageFrame(sh, sheetRec, templates.size > 0);

  for (const r of body) {
    o.count++;
    const rec = int(r, 'RECORD', -1);
    const own = owner(r);
    if (templates.has(own)) {
      if (!graphic(sh, r, L.frame, C.frame, 0xffffff)) skip(o, 'template item');
      continue;
    }
    const part = own >= 0 ? partOf(r) : undefined;
    if (part && !shown(r, part)) continue;
    switch (rec) {
      case 27: // wire
        line(o, listPts(r), color(r, 'COLOR', C.wire), L.wires);
        break;
      case 26: // bus
        stroke(o, listPts(r), 0.35, color(r, 'COLOR', C.bus), L.buses);
        break;
      case 37: // bus entry
        line(o, [...pt(r, 'LOCATION.X', 'LOCATION.Y'), ...pt(r, 'CORNER.X', 'CORNER.Y')], color(r, 'COLOR', C.wire), L.wires);
        break;
      case 29: {
        const [x, y] = pt(r, 'LOCATION.X', 'LOCATION.Y');
        area(o, circlePts(x, y, 0.5, 16), color(r, 'COLOR', C.wire), L.junctions, 1);
        break;
      }
      case 22: {
        // no ERC
        const [x, y] = pt(r, 'LOCATION.X', 'LOCATION.Y');
        const s = 0.8;
        const col = color(r, 'COLOR', C.part);
        line(o, [x - s, y - s, x + s, y + s], col, L.junctions);
        line(o, [x - s, y + s, x + s, y - s], col, L.junctions);
        break;
      }
      case 25: {
        const [x, y] = pt(r, 'LOCATION.X', 'LOCATION.Y');
        put(o, clean(r.TEXT ?? ''), x, y, fontSize(sh, r), int(r, 'ORIENTATION'), int(r, 'JUSTIFICATION'), color(r, 'COLOR', C.label), L.labels, bool(r, 'ISMIRRORED'));
        break;
      }
      case 17:
        powerPort(sh, r);
        break;
      case 18:
        port(sh, r);
        break;
      case 2:
        if (part) pin(sh, r);
        break;
      case 34: // designator
      case 41: {
        // parameter
        // Only a part's or a sheet symbol's own fields (not simulation-model settings under them).
        if (bool(r, 'ISHIDDEN') || !(body[own]?.RECORD === '1' || body[own]?.RECORD === '15')) break;
        const [x, y] = pt(r, 'LOCATION.X', 'LOCATION.Y');
        let s = resolve(sh, r.TEXT ?? '', ownParams.get(own));
        if (!s || s === '*') break;
        if (rec === 34 && part && int(part, 'PARTCOUNT') > 2) s += String.fromCharCode(64 + int(part, 'CURRENTPARTID', 1));
        if (bool(r, 'SHOWNAME') && r.NAME) s = `${r.NAME}: ${s}`;
        const isSheet = sheetSyms.has(own);
        put(o, clean(s), x, y, fontSize(sh, r), int(r, 'ORIENTATION'), int(r, 'JUSTIFICATION'), color(r, 'COLOR', C.ref), isSheet ? L.sheets : rec === 34 ? L.refs : L.params, bool(r, 'ISMIRRORED'));
        break;
      }
      case 15: {
        const [x, y] = pt(r, 'LOCATION.X', 'LOCATION.Y');
        const w = len(r, 'XSIZE');
        const h = len(r, 'YSIZE');
        const box = [x, y, x + w, y, x + w, y - h, x, y - h];
        if (bool(r, 'ISSOLID')) area(o, box, color(r, 'AREACOLOR', C.sheetFill), L.sheets, 2);
        line(o, box, color(r, 'COLOR', C.sheet), L.sheets, true);
        break;
      }
      case 16: {
        // sheet entry, on its sheet symbol's edge
        const ss = sheetSyms.get(own);
        if (!ss) break;
        const [x, y] = pt(ss, 'LOCATION.X', 'LOCATION.Y');
        const w = len(ss, 'XSIZE');
        const h = len(ss, 'YSIZE');
        const d = (int(r, 'DISTANCEFROMTOP') * 10 + int(r, 'DISTANCEFROMTOP_FRAC1') / 100000) * U;
        const side = int(r, 'SIDE');
        const [ex, ey] = side === 0 ? [x, y - d] : side === 1 ? [x + w, y - d] : side === 2 ? [x + d, y] : [x + d, y - h];
        const ix = side === 0 ? 1 : side === 1 ? -1 : 0; // into the sheet
        const iy = side === 2 ? -1 : side === 3 ? 1 : 0;
        const L1 = 3.5;
        const hw = 1;
        const nx = -iy;
        const ny = ix;
        const pts = [ex + nx * hw, ey + ny * hw, ex + ix * L1 + nx * hw, ey + iy * L1 + ny * hw, ex + ix * L1 - nx * hw, ey + iy * L1 - ny * hw, ex - nx * hw, ey - ny * hw];
        area(o, pts, color(r, 'AREACOLOR', C.portFill), L.sheets, 2);
        line(o, pts, color(r, 'COLOR', C.port), L.sheets, true);
        const vertical = side >= 2;
        text(o, {
          x: ex + ix * (L1 + 0.6),
          y: ey + iy * (L1 + 0.6),
          height: fontSize(sh, r, 'TEXTFONTID'),
          rotation: vertical ? Math.PI / 2 : 0,
          text: clean(r.NAME ?? ''),
          align: side === 1 || side === 2 ? 'right' : 'left',
          baseline: 'middle',
          color: color(r, 'TEXTCOLOR', -1),
          layer: L.sheets,
        });
        break;
      }
      case 32:
      case 33: {
        // sheet name, sheet file name
        if (bool(r, 'ISHIDDEN')) break;
        const [x, y] = pt(r, 'LOCATION.X', 'LOCATION.Y');
        put(o, clean(r.TEXT ?? ''), x, y, fontSize(sh, r), int(r, 'ORIENTATION'), 0, color(r, 'COLOR', -1), L.sheets);
        break;
      }
      case 1:
      case 31:
      case 39:
      case 44:
      case 45:
      case 46:
      case 47:
      case 48:
      case 43:
      case 211:
      case 225:
        break; // parts, sheet options, templates, model links: no drawing of their own
      case 30:
        skip(o, 'picture');
        break;
      case 215:
      case 216:
      case 217:
      case 218:
        skip(o, 'signal harness');
        break;
      default:
        if (!graphic(sh, r, part ? L.parts : L.notes, part ? C.part : C.note, part ? C.partFill : 0xffffff)) skip(o, `record ${rec}`);
    }
  }
  return finish(o, 'schematic');
}

/** A symbol library: every symbol, each of its parts side by side, one symbol per row block. */
export function buildAltiumSchLib(doc: Ole): Built {
  const o = newOut();
  schLayers(o);
  const head = readRecords(streamOf(doc, 'FileHeader') ?? new Uint8Array())[0] ?? {};
  const sh: Sheet = { o, fonts: readFonts(head), params: new Map() };
  // The symbols' storages, in the library's own order.
  const dirs = doc.paths.filter((p) => /^Root Entry\/[^/]+\/Data$/i.test(p)).map((p) => p.slice(11, -5));
  const order: string[] = [];
  for (let i = 0; i < int(head, 'COMPCOUNT'); i++) {
    const ref = head['LIBREF' + i];
    if (!ref) continue;
    const dir = dirs.find((d) => d === ref) ?? dirs.find((d) => d === ref.slice(0, 31).replace(/\//g, '_'));
    if (dir && !order.includes(dir)) order.push(dir);
  }
  for (const d of dirs) if (!order.includes(d)) order.push(d);

  const cols = Math.max(1, Math.ceil(Math.sqrt(order.length)));
  let cx = 0;
  let cy = 0;
  let rowH = 0;
  order.forEach((dir, k) => {
    const recs = readRecords(streamOf(doc, dir + '/Data') ?? new Uint8Array(), binaryPin);
    const comp = recs[0] ?? {};
    const partCount = Math.max(1, int(comp, 'PARTCOUNT', 2) - 1);
    let px = cx;
    let blockH = 0;
    for (let part = 1; part <= partCount; part++) {
      const sub = newOut();
      const subSh: Sheet = { o: sub, fonts: sh.fonts, params: sh.params };
      for (const r of recs.slice(1)) {
        const id = int(r, 'OWNERPARTID', -1);
        if ((id > 0 && id !== part) || int(r, 'OWNERPARTDISPLAYMODE') !== 0) continue;
        sub.count++;
        if (r.RECORD === '2') pin(subSh, r);
        // Designator and comment positions in a library are where they last sat on some sheet (the library editor doesn't show them).
        else if (!['34', '41', '44', '45', '46', '47', '48'].includes(r.RECORD ?? '') && !graphic(subSh, r, L.parts, C.part, C.partFill)) skip(o, `record ${r.RECORD}`);
      }
      const bb = boundsOfOut(sub) ?? { minX: 0, minY: 0, maxX: 10, maxY: 10 };
      const dx = px - bb.minX;
      const dy = cy - bb.maxY;
      for (const p of sub.prims) {
        if (p.kind === 'poly') for (let i = 0; i < p.pts.length; i += 2) (p.pts[i] += dx), (p.pts[i + 1] += dy);
        else (p.x += dx), (p.y += dy);
        o.prims.push(p);
      }
      o.count += sub.count;
      const title = (comp.LIBREFERENCE || dir) + (partCount > 1 ? ` (${String.fromCharCode(64 + part)})` : '');
      text(o, { x: px, y: cy + 2, height: 2, rotation: 0, text: title, align: 'left', baseline: 'bottom', color: C.frame, layer: L.frame });
      px += bb.maxX - bb.minX + 12;
      blockH = Math.max(blockH, bb.maxY - bb.minY);
    }
    rowH = Math.max(rowH, blockH);
    cx = px + 8;
    if ((k + 1) % cols === 0) {
      cx = 0;
      cy -= rowH + 16;
      rowH = 0;
    }
  });
  return finish(o, 'schematic');
}

/** Done: only the layers something was drawn on are listed. */
function finish(o: Out, kind: 'schematic' | 'board'): Built {
  const used = new Set(o.prims.map((p) => p.layer));
  for (const name of [...o.layers.keys()]) if (!used.has(name)) o.layers.delete(name);
  return finishOut(o, kind);
}

function boundsOfOut(o: Out) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of o.prims) {
    const xs = p.kind === 'poly' ? p.pts : [p.x, p.y];
    for (let i = 0; i < xs.length; i += 2) {
      minX = Math.min(minX, xs[i]);
      maxX = Math.max(maxX, xs[i]);
      minY = Math.min(minY, xs[i + 1]);
      maxY = Math.max(maxY, xs[i + 1]);
    }
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

// ------------------------------------------------------------------ entry

export type AltiumKind = 'schdoc' | 'schlib' | 'pcbdoc' | 'pcblib';

/** What an Altium file is, from its streams (a compound file) or its first line (ASCII). */
export function altiumKind(bytes: Uint8Array): AltiumKind | null {
  const doc = openCompound(bytes);
  if (!doc) {
    const head = latin1.decode(bytes.subarray(0, 200));
    return /^\|?HEADER=Protel for Windows - Schematic Capture Ascii/i.test(head) ? 'schdoc' : null;
  }
  const paths = doc.paths.map((p) => p.toLowerCase());
  if (paths.includes('root entry/board6/data') || paths.includes('root entry/tracks6/data')) return 'pcbdoc';
  if (paths.includes('root entry/library/data')) return 'pcblib';
  const fh = streamOf(doc, 'FileHeader');
  if (fh) {
    const h = readRecords(fh.subarray(0, 4096))[0]?.HEADER ?? latin1.decode(fh.subarray(4, 200));
    if (/Schematic Library/i.test(h)) return 'schlib';
    if (/Schematic Capture/i.test(h)) return 'schdoc';
    if (/PCB.*Library/i.test(h)) return 'pcblib';
  }
  return null;
}

export const ALTIUM_KIND_NAME: Record<AltiumKind, string> = { schdoc: 'Altium schematic', schlib: 'Altium schematic library', pcbdoc: 'Altium PCB', pcblib: 'Altium PCB library' };

export async function buildAltium(bytes: Uint8Array): Promise<Built> {
  const kind = altiumKind(bytes);
  if (kind === 'pcbdoc' || kind === 'pcblib') {
    const { buildAltiumPcb } = await import('./altium-pcb');
    return buildAltiumPcb(openCompound(bytes)!, kind);
  }
  if (kind === 'schlib') return buildAltiumSchLib(openCompound(bytes)!);
  if (kind === 'schdoc') {
    const doc = openCompound(bytes);
    if (doc) return buildAltiumSchematic(readRecords(streamOf(doc, 'FileHeader') ?? new Uint8Array()));
    const recs = latin1
      .decode(bytes)
      .split(/\r?\n/)
      .filter((l) => l.includes('='))
      .map(parseProps);
    return buildAltiumSchematic(recs);
  }
  throw new Error('Not an Altium design file');
}
