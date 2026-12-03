/**
 * KiCad (6 → 10) schematics, circuit boards and libraries, turned into what the CAD viewer draws,
 * in millimetres (y up):
 *  - .kicad_sch: wires, buses, junctions, labels (local, global, hierarchical), symbols drawn from
 *    the copies of their library symbols the file carries (body, pins, pin names and numbers,
 *    reference / value fields), sheets, notes and the page frame with its title block;
 *  - .kicad_pcb: copper (tracks with their width, arcs, pads of every shape, vias, filled zones),
 *    silkscreen, mask, paste, fabrication and courtyard layers, board outline, texts, holes;
 *  - .kicad_sym (symbol library) and .kicad_mod (one footprint), laid out side by side.
 * Every KiCad layer (or, for a schematic, kind of thing) is a layer that can be shown or hidden.
 */
import type { Built, Label, Poly, Prim } from './build';

// ------------------------------------------------------------------ S-expressions

export type Node = Array<string | Node>;

/** KiCad's S-expressions: (head item item …), strings in double quotes with \ escapes. */
export function parseSexpr(text: string): Node {
  const stack: Node[] = [];
  let root: Node | null = null;
  let cur: Node | null = null;
  const n = text.length;
  let i = 0;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === 40) {
      // (
      const node: Node = [];
      if (cur) cur.push(node);
      else if (!root) root = node;
      if (cur) stack.push(cur);
      cur = node;
      i++;
    } else if (c === 41) {
      // )
      cur = stack.pop() ?? null;
      i++;
      if (!cur && root) break;
    } else if (c === 32 || c === 9 || c === 10 || c === 13) i++;
    else if (c === 34) {
      // "string"
      let s = '';
      let j = i + 1;
      let start = j;
      while (j < n) {
        const d = text.charCodeAt(j);
        if (d === 92) {
          s += text.slice(start, j);
          const e = text[j + 1];
          s += e === 'n' ? '\n' : e === 't' ? '\t' : e === 'r' ? '' : e;
          j += 2;
          start = j;
        } else if (d === 34) break;
        else j++;
      }
      s += text.slice(start, j);
      cur?.push(s);
      i = j + 1;
    } else {
      let j = i;
      while (j < n) {
        const d = text.charCodeAt(j);
        if (d === 40 || d === 41 || d === 32 || d === 9 || d === 10 || d === 13) break;
        j++;
      }
      cur?.push(text.slice(i, j));
      i = j;
    }
  }
  if (!root) throw new Error('Not a KiCad file');
  return root;
}

const kids = (n: Node | undefined, head: string): Node[] => (n ? (n.filter((x) => Array.isArray(x) && x[0] === head) as Node[]) : []);
const kid = (n: Node | undefined, head: string): Node | undefined => n?.find((x) => Array.isArray(x) && x[0] === head) as Node | undefined;
const num = (n: Node | undefined, i: number, dflt = 0): number => {
  const v = n?.[i];
  const x = typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(x) ? x : dflt;
};
const str = (n: Node | undefined, i: number): string => (typeof n?.[i] === 'string' ? (n[i] as string) : '');
const has = (n: Node | undefined, atom: string) => !!n?.some((x) => x === atom);
/** "yes"/"no" flags in both forms: (hide yes) and a bare hide. */
const flag = (n: Node | undefined, name: string): boolean => {
  if (!n) return false;
  if (has(n, name)) return true;
  const k = kid(n, name);
  return !!k && str(k, 1) !== 'no';
};
const xy = (n: Node | undefined): [number, number] => [num(n, 1), num(n, 2)];

/** Text markup: ~{overbar}, ^{super}, _{sub} → the plain letters. */
const ESC: Record<string, string> = { slash: '/', backslash: '\\', dblquote: '"', quote: "'", lt: '<', gt: '>', colon: ':', comma: ',', space: ' ', tab: '\t', return: '\n', brl: '{', brr: '}', dollar: '$', tilde: '~', caret: '^', underscore: '_' };
const plain = (s: string) => s.replace(/\{(\w+)\}/g, (m, k: string) => ESC[k] ?? m).replace(/[~^_]\{([^}]*)\}/g, '$1');

// ------------------------------------------------------------------ output helpers

type Bounds = { minX: number; minY: number; maxX: number; maxY: number };
interface Out {
  prims: Prim[];
  layers: Built['layers'];
  skipped: Map<string, number>;
  count: number;
}
const newOut = (): Out => ({ prims: [], layers: new Map(), skipped: new Map(), count: 0 });
const skip = (o: Out, what: string) => o.skipped.set(what, (o.skipped.get(what) ?? 0) + 1);

function circlePts(cx: number, cy: number, r: number, seg = 32): number[] {
  const p: number[] = [];
  const n = Math.max(8, Math.min(seg, Math.ceil(r * 24)));
  for (let i = 0; i < n; i++) p.push(cx + r * Math.cos((i / n) * Math.PI * 2), cy + r * Math.sin((i / n) * Math.PI * 2));
  return p;
}

/** Arc through three points, as a point list from start to end. */
export function arc3(sx: number, sy: number, mx: number, my: number, ex: number, ey: number): number[] {
  const d = 2 * (sx * (my - ey) + mx * (ey - sy) + ex * (sy - my));
  if (Math.abs(d) < 1e-12) return [sx, sy, ex, ey];
  const s2 = sx * sx + sy * sy;
  const m2 = mx * mx + my * my;
  const e2 = ex * ex + ey * ey;
  const cx = (s2 * (my - ey) + m2 * (ey - sy) + e2 * (sy - my)) / d;
  const cy = (s2 * (ex - mx) + m2 * (sx - ex) + e2 * (mx - sx)) / d;
  const r = Math.hypot(sx - cx, sy - cy);
  const a0 = Math.atan2(sy - cy, sx - cx);
  let am = Math.atan2(my - cy, mx - cx);
  let a1 = Math.atan2(ey - cy, ex - cx);
  // Go the way that passes through the middle point.
  const TAU = Math.PI * 2;
  const norm = (a: number) => ((a - a0) % TAU + TAU) % TAU;
  am = norm(am);
  a1 = norm(a1);
  const sweep = am <= a1 ? a1 : a1 - TAU;
  const n = Math.max(4, Math.ceil((Math.abs(sweep) / TAU) * 64));
  const out: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (sweep * i) / n;
    out.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
  }
  return out;
}

/** A line of width w with round ends, as an outline. */
function capsule(x0: number, y0: number, x1: number, y1: number, w: number): number[] {
  const r = w / 2;
  const a = Math.atan2(y1 - y0, x1 - x0);
  const seg = r > 0.4 ? 10 : 6;
  const p: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const t = a + Math.PI / 2 + (i / seg) * Math.PI;
    p.push(x0 + r * Math.cos(t), y0 + r * Math.sin(t));
  }
  for (let i = 0; i <= seg; i++) {
    const t = a - Math.PI / 2 + (i / seg) * Math.PI;
    p.push(x1 + r * Math.cos(t), y1 + r * Math.sin(t));
  }
  return p;
}

function addLayer(o: Out, name: string, color: number, visible = true) {
  if (!o.layers.has(name)) o.layers.set(name, { color, visible });
}
const line = (o: Out, pts: number[], color: number, layer: string, closed = false) => {
  if (pts.length >= 4) o.prims.push({ kind: 'poly', pts, closed, color, layer });
};
/** Counter-clockwise copy: overlapping copper (merged with the non-zero rule) must all turn the same way, or overlaps cancel out. */
function ccw(pts: number[]): number[] {
  let a = 0;
  for (let i = 0, n = pts.length; i < n; i += 2) {
    const j = (i + 2) % n;
    a += pts[i] * pts[j + 1] - pts[j] * pts[i + 1];
  }
  if (a >= 0) return pts;
  const out: number[] = new Array(pts.length);
  for (let i = 0, n = pts.length; i < n; i += 2) {
    out[i] = pts[n - 2 - i];
    out[i + 1] = pts[n - 1 - i];
  }
  return out;
}
const area = (o: Out, pts: number[], color: number, layer: string, fill: Poly['fill'] = 4) => {
  if (pts.length >= 6) o.prims.push({ kind: 'poly', pts: fill === 4 ? ccw(pts) : pts, closed: true, color, layer, fill });
};
/** A thick line: the outline, filled (copper, buses). Thin lines are drawn as plain lines. */
function stroke(o: Out, pts: number[], w: number, color: number, layer: string) {
  if (w <= 0.0001) return line(o, pts, color, layer);
  for (let i = 0; i + 3 < pts.length; i += 2) area(o, capsule(pts[i], pts[i + 1], pts[i + 2], pts[i + 3], w), color, layer);
}
function text(o: Out, t: Omit<Label, 'kind'>) {
  if (!t.text.trim() || !(t.height > 0)) return;
  o.prims.push({ kind: 'text', ...t });
}

function boundsOf(prims: Prim[], layers?: Built['layers'], skipLayers: string[] = []): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of prims) {
    if (skipLayers.includes(p.layer) || (layers && layers.get(p.layer)?.visible === false)) continue;
    if (p.kind === 'poly') {
      for (let i = 0; i < p.pts.length; i += 2) {
        const x = p.pts[i];
        const y = p.pts[i + 1];
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    } else {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      maxY = Math.max(maxY, p.y);
    }
  }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

/** Text height on screen: KiCad's size is the capital height; a font's size is a little larger. */
const TEXT_K = 1.3;
/** Rough width of a text (to place things around it). */
const textWidth = (s: string, size: number) => s.length * size * 0.82;

// ------------------------------------------------------------------ schematics

const SCH = {
  wire: 0x2e9e3e,
  bus: 0x3060d0,
  body: 0xb03c3c,
  bodyFill: 0xe8c040,
  pin: 0xb03c3c,
  pinText: 0x2a8f8f,
  field: 0x2a8f8f,
  label: -1,
  global: 0xb03c3c,
  sheet: 0xa040a0,
  note: 0x3060d0,
  frame: 0xb05050,
};
const L = {
  wires: 'Wires',
  buses: 'Buses',
  junctions: 'Junctions & no-connects',
  symbols: 'Symbols',
  pins: 'Pins',
  pinNames: 'Pin names & numbers',
  refs: 'References',
  values: 'Values',
  fields: 'Other fields',
  labels: 'Net labels',
  sheets: 'Sheets',
  notes: 'Notes & graphics',
  frame: 'Page frame',
};

/** 2×2 matrix (y up) and a move. */
interface Tf {
  a: number;
  b: number;
  c: number;
  d: number;
  x: number;
  y: number;
}
const apply = (t: Tf, x: number, y: number): [number, number] => [t.a * x + t.c * y + t.x, t.b * x + t.d * y + t.y];
const applyPts = (t: Tf, pts: number[]) => {
  const out: number[] = new Array(pts.length);
  for (let i = 0; i < pts.length; i += 2) {
    out[i] = t.a * pts[i] + t.c * pts[i + 1] + t.x;
    out[i + 1] = t.b * pts[i] + t.d * pts[i + 1] + t.y;
  }
  return out;
};
/** Rotate (degrees, counter-clockwise), then mirror (KiCad's "mirror x" flips up/down, "mirror y" left/right). */
function symbolTf(x: number, y: number, rot: number, mirror: string): Tf {
  const r = (rot * Math.PI) / 180;
  const cos = Math.round(Math.cos(r) * 1e9) / 1e9;
  const sin = Math.round(Math.sin(r) * 1e9) / 1e9;
  let a = cos;
  let b = sin;
  let c = -sin;
  let d = cos;
  if (mirror === 'x') ((b = -b), (d = -d));
  if (mirror === 'y') ((a = -a), (c = -c));
  return { a, b, c, d, x, y };
}

/** Horizontal / vertical text justification from (effects (justify left bottom …)). */
function justify(eff: Node | undefined): { h: 'left' | 'center' | 'right'; v: 'top' | 'middle' | 'bottom' } {
  const j = kid(eff, 'justify');
  return { h: has(j, 'left') ? 'left' : has(j, 'right') ? 'right' : 'center', v: has(j, 'top') ? 'top' : has(j, 'bottom') ? 'bottom' : 'middle' };
}
const fontSize = (eff: Node | undefined, dflt = 1.27) => num(kid(kid(eff, 'font'), 'size'), 1, dflt);
const hidden = (n: Node | undefined) => flag(n, 'hide') || flag(kid(n, 'effects'), 'hide');
/** Readable angle: 0 or 90 (180 and 270 are drawn the other way round, as KiCad does). */
const readable = (deg: number) => (((Math.round(deg) % 360) + 360) % 360) % 180;

interface LibSymbol {
  node: Node;
  pinNameOffset: number;
  pinNamesHidden: boolean;
  pinNumbersHidden: boolean;
}

function libSymbols(container: Node | undefined): Map<string, LibSymbol> {
  const map = new Map<string, LibSymbol>();
  for (const s of kids(container, 'symbol')) {
    const pn = kid(s, 'pin_names');
    const pnum = kid(s, 'pin_numbers');
    map.set(str(s, 1), {
      node: s,
      pinNameOffset: kid(pn, 'offset') ? num(kid(pn, 'offset'), 1) : 0.508,
      pinNamesHidden: flag(pn, 'hide'),
      pinNumbersHidden: flag(pnum, 'hide'),
    });
  }
  // Derived symbols (extends "Base") borrow the drawing of their base.
  for (const [, sym] of map) {
    const base = str(kid(sym.node, 'extends'), 1);
    const b = base && (map.get(base) ?? [...map.values()].find((x) => str(x.node, 1).endsWith(`:${base}`)));
    if (b && !kids(sym.node, 'symbol').length) {
      sym.node = [...sym.node, ...kids(b.node, 'symbol')];
      sym.pinNameOffset = b.pinNameOffset;
      sym.pinNamesHidden ||= b.pinNamesHidden;
      sym.pinNumbersHidden ||= b.pinNumbersHidden;
    }
  }
  return map;
}

/** The drawing items of one unit / body style (unit 0 and style 0 are shared by all). */
function unitItems(sym: LibSymbol, unit: number, style: number): Node[] {
  const out: Node[] = [];
  for (const sub of kids(sym.node, 'symbol')) {
    const m = /_(\d+)_(\d+)$/.exec(str(sub, 1));
    const u = m ? Number(m[1]) : 0;
    const c = m ? Number(m[2]) : 0;
    if ((u === 0 || u === unit) && (c === 0 || c === style)) out.push(...(sub.slice(2).filter(Array.isArray) as Node[]));
  }
  // Older libraries can put the items straight into the symbol.
  for (const x of sym.node) if (Array.isArray(x) && ['polyline', 'rectangle', 'circle', 'arc', 'pin', 'text', 'bezier'].includes(x[0] as string)) out.push(x);
  return out;
}

const fillKind = (n: Node) => str(kid(kid(n, 'fill'), 'type'), 1);

/** Library graphics (y up), placed with `t`. */
function drawSymbolBody(o: Out, items: Node[], t: Tf, sym: LibSymbol) {
  for (const it of items) {
    const head = it[0];
    let pts: number[] | null = null;
    let closed = false;
    if (head === 'polyline' || head === 'bezier') {
      pts = kids(kid(it, 'pts'), 'xy').flatMap((p) => xy(p));
      if (head === 'bezier' && pts.length === 8) pts = bezier(pts);
    } else if (head === 'rectangle') {
      const [x0, y0] = xy(kid(it, 'start'));
      const [x1, y1] = xy(kid(it, 'end'));
      pts = [x0, y0, x1, y0, x1, y1, x0, y1];
      closed = true;
    } else if (head === 'circle') {
      const [cx, cy] = xy(kid(it, 'center'));
      pts = circlePts(cx, cy, num(kid(it, 'radius'), 1));
      closed = true;
    } else if (head === 'arc') {
      const s = kid(it, 'start');
      const m = kid(it, 'mid');
      const e = kid(it, 'end');
      if (m) pts = arc3(...xy(s), ...xy(m), ...xy(e));
      else {
        // KiCad 6 beta: (radius (at) (length) (angles a0 a1))
        const r = kid(it, 'radius');
        const c = kid(r, 'at');
        const ang = kid(r, 'angles');
        if (c && ang) {
          const [cx, cy] = xy(c);
          const rad = num(kid(r, 'length'), 1);
          const a0 = (num(ang, 1) * Math.PI) / 180;
          let a1 = (num(ang, 2) * Math.PI) / 180;
          if (a1 < a0) a1 += Math.PI * 2;
          pts = [];
          for (let i = 0; i <= 24; i++) pts.push(cx + rad * Math.cos(a0 + ((a1 - a0) * i) / 24), cy + rad * Math.sin(a0 + ((a1 - a0) * i) / 24));
        }
      }
    } else if (head === 'pin') {
      drawPin(o, it, t, sym);
      continue;
    } else if (head === 'text') {
      if (hidden(it)) continue;
      const at = kid(it, 'at');
      let ang = num(at, 3);
      if (Math.abs(ang) > 360) ang /= 10; // some libraries store tenths of a degree
      const [x, y] = apply(t, num(at, 1), num(at, 2));
      const eff = kid(it, 'effects');
      const j = justify(eff);
      const turned = t.c !== 0;
      text(o, { x, y, height: fontSize(eff) * TEXT_K, rotation: (readable(turned ? ang + 90 : ang) * Math.PI) / 180, text: plain(str(it, 1)), align: j.h, baseline: j.v, color: SCH.body, layer: L.symbols });
      continue;
    } else if (head === 'text_box') {
      const at = kid(it, 'at');
      const sz = kid(it, 'size');
      const [x0, y0] = [num(at, 1), num(at, 2)];
      pts = [x0, y0, x0 + num(sz, 1), y0, x0 + num(sz, 1), y0 - num(sz, 2), x0, y0 - num(sz, 2)];
      closed = true;
    }
    if (!pts || pts.length < 4) continue;
    const placed = applyPts(t, pts);
    const f = fillKind(it);
    if (f === 'background' && closed) area(o, placed, SCH.bodyFill, L.symbols, 2);
    if (f === 'outline' && pts.length >= 6) area(o, placed, SCH.body, L.symbols, 1);
    line(o, placed, SCH.body, L.symbols, closed);
  }
}

function bezier(p: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const a = (1 - t) ** 3;
    const b = 3 * t * (1 - t) ** 2;
    const c = 3 * t * t * (1 - t);
    const d = t ** 3;
    out.push(a * p[0] + b * p[2] + c * p[4] + d * p[6], a * p[1] + b * p[3] + c * p[5] + d * p[7]);
  }
  return out;
}

function drawPin(o: Out, pin: Node, t: Tf, sym: LibSymbol) {
  if (flag(pin, 'hide')) return;
  const at = kid(pin, 'at');
  const [lx, ly] = [num(at, 1), num(at, 2)];
  const ang = (num(at, 3) * Math.PI) / 180;
  const len = num(kid(pin, 'length'), 1, 2.54);
  const [x0, y0] = apply(t, lx, ly);
  const [x1, y1] = apply(t, lx + len * Math.cos(ang), ly + len * Math.sin(ang));
  const style = str(pin, 2);
  line(o, [x0, y0, x1, y1], SCH.pin, L.pins);
  const dx = Math.sign(Math.round((x1 - x0) * 1000));
  const dy = Math.sign(Math.round((y1 - y0) * 1000));
  if (style === 'inverted' || style === 'inverted_clock') {
    const r = 0.4;
    line(o, circlePts(x1 - dx * r, y1 - dy * r, r, 16), SCH.pin, L.pins, true);
  }
  if (style === 'clock' || style === 'inverted_clock') {
    const s = 0.6;
    const px = -dy;
    const py = dx;
    line(o, [x1 + px * s, y1 + py * s, x1 + dx * s, y1 + dy * s, x1 - px * s, y1 - py * s], SCH.pin, L.pins);
  }
  const vertical = dx === 0;
  const rotation = vertical ? Math.PI / 2 : 0;
  const nameNode = kid(pin, 'name');
  const numNode = kid(pin, 'number');
  const name = plain(str(nameNode, 1));
  const number = str(numNode, 1);
  const nameSize = fontSize(kid(nameNode, 'effects')) * TEXT_K;
  const numSize = fontSize(kid(numNode, 'effects')) * TEXT_K;
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  const showName = name && name !== '~' && !sym.pinNamesHidden && !hidden(nameNode);
  const showNum = number && !sym.pinNumbersHidden && !hidden(numNode);
  const gap = 0.25;
  if (showName) {
    if (sym.pinNameOffset > 0) {
      // Inside the body, past the pin's inner end.
      const off = sym.pinNameOffset;
      const forward = vertical ? dy > 0 : dx > 0;
      text(o, { x: x1 + dx * off, y: y1 + dy * off, height: nameSize, rotation, text: name, align: forward ? 'left' : 'right', baseline: 'middle', color: SCH.pinText, layer: L.pinNames });
    } else {
      // Above the pin line (names outside the body).
      text(o, { x: vertical ? mx - gap : mx, y: vertical ? my : my + gap, height: nameSize, rotation, text: name, align: 'center', baseline: 'bottom', color: SCH.pinText, layer: L.pinNames });
    }
  }
  if (showNum) {
    const below = sym.pinNameOffset <= 0 && showName;
    text(o, { x: vertical ? mx + (below ? gap : -gap) : mx, y: vertical ? my : my + (below ? -gap : gap), height: numSize, rotation, text: number, align: 'center', baseline: below ? 'top' : 'bottom', color: SCH.pinText, layer: L.pinNames });
  }
}

/** A symbol's field, where KiCad shows it: its box is turned with the symbol, the text kept readable. */
function drawField(o: Out, prop: Node, t: Tf, layer: string) {
  const value = plain(str(prop, 2));
  if (!value || hidden(prop)) return;
  const at = kid(prop, 'at');
  const eff = kid(prop, 'effects');
  const size = fontSize(eff);
  const h = size * TEXT_K;
  const w = textWidth(value, size);
  const j = justify(eff);
  const turned = Math.abs(t.c) > 0.5;
  const stored = readable(num(at, 3));
  // The field's place in the symbol's own (unturned) frame.
  const D = [num(at, 1), -num(at, 2)];
  const det = t.a * t.d - t.b * t.c;
  const rx = D[0] - t.x;
  const ry = D[1] - t.y;
  const lx = (t.d * rx - t.c * ry) / det;
  const ly = (-t.b * rx + t.a * ry) / det;
  // The text's box around that point.
  const fh = j.h === 'left' ? 0 : j.h === 'right' ? 1 : 0.5;
  const fv = j.v === 'bottom' ? 0 : j.v === 'top' ? 1 : 0.5;
  let box: number[];
  if (stored === 0) box = [lx - w * fh, ly - h * fv, lx + w * (1 - fh), ly + h * (1 - fv)];
  else box = [lx - h * (1 - fv), ly - w * fh, lx + h * fv, ly + w * (1 - fh)];
  const [ax, ay] = apply(t, box[0], box[1]);
  const [bx, by] = apply(t, box[2], box[3]);
  text(o, { x: (ax + bx) / 2, y: (ay + by) / 2, height: h, rotation: ((turned ? 90 - stored : stored) * Math.PI) / 180, text: value, align: 'center', baseline: 'middle', color: SCH.field, layer });
}

/** Labels, notes, sheet names: drawn as written (not turned with anything). */
function plainText(o: Out, node: Node, s: string, color: number, layer: string, at = kid(node, 'at')) {
  if (hidden(node)) return;
  const eff = kid(node, 'effects');
  const j = justify(eff);
  text(o, { x: num(at, 1), y: -num(at, 2), height: fontSize(eff) * TEXT_K, rotation: (readable(num(at, 3)) * Math.PI) / 180, text: plain(s), align: j.h, baseline: j.v, color, layer });
}

/** Global / hierarchical label: the flag around the name, pointing as its kind says. */
function labelFlag(o: Out, node: Node, global: boolean) {
  const at = kid(node, 'at');
  const [x, y] = [num(at, 1), -num(at, 2)];
  const deg = ((Math.round(num(at, 3)) % 360) + 360) % 360;
  const ux = Math.round(Math.cos((deg * Math.PI) / 180));
  const uy = Math.round(Math.sin((deg * Math.PI) / 180));
  const eff = kid(node, 'effects');
  const size = fontSize(eff);
  const name = plain(str(node, 1));
  const shape = str(kid(node, 'shape'), 1);
  const hh = size * 0.75;
  const len = global ? textWidth(name, size) + hh * 1.6 : hh * 2;
  const near = shape === 'input' || shape === 'bidirectional' || shape === 'tri_state';
  const far = shape === 'output' || shape === 'bidirectional' || shape === 'tri_state';
  // Outline in (along, across) units, then turned to the label's direction.
  const local: number[] = [];
  if (near) local.push(0, 0, hh, hh);
  else local.push(0, hh);
  if (far) local.push(len - hh, hh, len, 0, len - hh, -hh);
  else local.push(len, hh, len, -hh);
  if (near) local.push(hh, -hh);
  else local.push(0, -hh);
  const pts: number[] = [];
  for (let i = 0; i < local.length; i += 2) pts.push(x + ux * local[i] - uy * local[i + 1], y + uy * local[i] + ux * local[i + 1]);
  line(o, pts, global ? SCH.global : SCH.sheet, L.labels, true);
  const start = global ? hh * 0.9 : len + hh * 0.6;
  text(o, { x: x + ux * start, y: y + uy * start, height: size * TEXT_K, rotation: deg % 180 === 90 ? Math.PI / 2 : 0, text: name, align: deg === 0 || deg === 90 ? 'left' : 'right', baseline: 'middle', color: global ? SCH.global : SCH.sheet, layer: L.labels });
}

const PAPER: Record<string, [number, number]> = {
  A5: [210, 148], A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594], A0: [1189, 841],
  A: [279.4, 215.9], B: [431.8, 279.4], C: [558.8, 431.8], D: [863.6, 558.8], E: [1117.6, 863.6],
  USLetter: [279.4, 215.9], USLegal: [355.6, 215.9], USLedger: [431.8, 279.4], GERBER: [812.8, 812.8],
};

/** Page edge, border 10 mm in, and the title block in the corner (KiCad's default page). */
function pageFrame(o: Out, root: Node) {
  const p = kid(root, 'paper');
  if (!p) return;
  const kind = str(p, 1);
  let [w, h] = kind === 'User' ? [num(p, 2), num(p, 3)] : PAPER[kind] ?? PAPER.A4;
  if (has(p, 'portrait')) [w, h] = [h, w];
  const c = SCH.frame;
  const lay = L.frame;
  line(o, [0, 0, w, 0, w, -h, 0, -h], c, lay, true);
  const m = 10;
  line(o, [m, -m, w - m, -m, w - m, -(h - m), m, -(h - m)], c, lay, true);
  const tb = kid(root, 'title_block');
  const bw = 110;
  const bh = 32;
  const x0 = w - m - bw;
  const y0 = -(h - m);
  line(o, [x0, y0, x0 + bw, y0, x0 + bw, y0 + bh, x0, y0 + bh], c, lay, true);
  for (const dy of [8, 16, 24]) line(o, [x0, y0 + dy, x0 + bw, y0 + dy], c, lay);
  const field = (name: string) => str(kid(tb, name), 1);
  const comments = kids(tb, 'comment').map((x) => str(x, 2)).filter(Boolean);
  const rows: Array<[string, number]> = [
    [[field('company'), ...comments.slice(0, 1)].filter(Boolean).join(' · '), 28],
    [field('title') ? `Title: ${field('title')}` : '', 20],
    [[field('date') && `Date: ${field('date')}`, field('rev') && `Rev: ${field('rev')}`].filter(Boolean).join('    '), 12],
    [kids(root, 'sheet_instances').length ? 'Sheet: /' : '', 4],
  ];
  for (const [s, dy] of rows) if (s) text(o, { x: x0 + 2, y: y0 + dy, height: 2.2, rotation: 0, text: s, align: 'left', baseline: 'middle', color: c, layer: lay });
}

export function buildKicadSchematic(root: Node): Built {
  const o = newOut();
  addLayer(o, L.frame, SCH.frame);
  for (const name of [L.sheets, L.notes, L.wires, L.buses, L.junctions, L.labels, L.symbols, L.pins, L.pinNames, L.refs, L.values]) addLayer(o, name, -1);
  addLayer(o, L.fields, SCH.field, false);
  pageFrame(o, root);
  const lib = libSymbols(kid(root, 'lib_symbols'));

  for (const n of root) {
    if (!Array.isArray(n)) continue;
    const head = n[0] as string;
    o.count++;
    switch (head) {
      case 'wire':
      case 'bus': {
        const pts = kids(kid(n, 'pts'), 'xy').flatMap((p) => [num(p, 1), -num(p, 2)]);
        if (head === 'bus') stroke(o, pts, 0.3, SCH.bus, L.buses);
        else line(o, pts, SCH.wire, L.wires);
        break;
      }
      case 'bus_entry': {
        const [x, y] = xy(kid(n, 'at'));
        const [dx, dy] = xy(kid(n, 'size'));
        line(o, [x, -y, x + dx, -(y + dy)], SCH.wire, L.wires);
        break;
      }
      case 'junction': {
        const [x, y] = xy(kid(n, 'at'));
        const d = num(kid(n, 'diameter'), 1) || 0.9;
        area(o, circlePts(x, -y, d / 2, 16), SCH.wire, L.junctions, 1);
        break;
      }
      case 'no_connect': {
        const [x, y] = xy(kid(n, 'at'));
        const s = 0.635;
        line(o, [x - s, -y - s, x + s, -y + s], SCH.bus, L.junctions);
        line(o, [x - s, -y + s, x + s, -y - s], SCH.bus, L.junctions);
        break;
      }
      case 'label':
        plainText(o, n, str(n, 1), SCH.label, L.labels);
        break;
      case 'global_label':
        labelFlag(o, n, true);
        break;
      case 'hierarchical_label':
        labelFlag(o, n, false);
        break;
      case 'text':
        plainText(o, n, str(n, 1), SCH.note, L.notes);
        break;
      case 'polyline': {
        const pts = kids(kid(n, 'pts'), 'xy').flatMap((p) => [num(p, 1), -num(p, 2)]);
        line(o, pts, SCH.note, L.notes);
        break;
      }
      case 'rectangle':
      case 'text_box': {
        const s = head === 'rectangle' ? xy(kid(n, 'start')) : xy(kid(n, 'at'));
        const e = head === 'rectangle' ? xy(kid(n, 'end')) : (([w, h]) => [s[0] + w, s[1] + h])(xy(kid(n, 'size')));
        line(o, [s[0], -s[1], e[0], -s[1], e[0], -e[1], s[0], -e[1]], SCH.note, L.notes, true);
        if (head === 'text_box') {
          const eff = kid(n, 'effects');
          text(o, { x: s[0] + 0.8, y: -s[1] - 0.8, height: fontSize(eff) * TEXT_K, rotation: 0, text: plain(str(n, 1)), align: 'left', baseline: 'top', color: SCH.note, layer: L.notes });
        }
        break;
      }
      case 'circle': {
        const [cx, cy] = xy(kid(n, 'center'));
        line(o, circlePts(cx, -cy, num(kid(n, 'radius'), 1)), SCH.note, L.notes, true);
        break;
      }
      case 'arc': {
        const [sx, sy] = xy(kid(n, 'start'));
        const [mx, my] = xy(kid(n, 'mid'));
        const [ex, ey] = xy(kid(n, 'end'));
        line(o, arc3(sx, -sy, mx, -my, ex, -ey), SCH.note, L.notes);
        break;
      }
      case 'bezier': {
        const p = kids(kid(n, 'pts'), 'xy').flatMap((q) => [num(q, 1), -num(q, 2)]);
        if (p.length === 8) line(o, bezier(p), SCH.note, L.notes);
        break;
      }
      case 'sheet': {
        const [x, y] = xy(kid(n, 'at'));
        const [w, h] = xy(kid(n, 'size'));
        line(o, [x, -y, x + w, -y, x + w, -(y + h), x, -(y + h)], SCH.sheet, L.sheets, true);
        for (const p of kids(n, 'property')) {
          const key = str(p, 1);
          if (key === 'Sheetname' || key === 'Sheet name') plainText(o, p, str(p, 2), SCH.sheet, L.sheets);
          else if (key === 'Sheetfile' || key === 'Sheet file') plainText(o, p, `File: ${str(p, 2)}`, SCH.sheet, L.sheets);
        }
        for (const p of kids(n, 'pin')) {
          const at = kid(p, 'at');
          const deg = ((Math.round(num(at, 3)) % 360) + 360) % 360;
          const eff = kid(p, 'effects');
          const size = fontSize(eff);
          const [px, py] = [num(at, 1), -num(at, 2)];
          // Pins sit on the sheet's edge; the name goes inside.
          const inward = deg === 180 ? 1 : deg === 0 ? -1 : 0;
          const vert = deg === 90 || deg === 270;
          const into = deg === 90 ? -1 : 1; // 90: top edge, name goes down
          const s = size * 0.8;
          line(o, vert ? [px - s / 2, py, px, py + into * -s, px + s / 2, py] : [px, py - s / 2, px + inward * s, py, px, py + s / 2], SCH.sheet, L.sheets, true);
          text(o, {
            x: vert ? px : px + inward * size * 1.4,
            y: vert ? py + into * -size * 1.4 : py,
            height: size * TEXT_K,
            rotation: vert ? Math.PI / 2 : 0,
            text: plain(str(p, 1)),
            align: vert ? (deg === 270 ? 'left' : 'right') : inward > 0 ? 'left' : 'right',
            baseline: 'middle',
            color: SCH.sheet,
            layer: L.sheets,
          });
        }
        break;
      }
      case 'symbol': {
        const libId = str(kid(n, 'lib_name'), 1) || str(kid(n, 'lib_id'), 1);
        const at = kid(n, 'at');
        const t = symbolTf(num(at, 1), -num(at, 2), num(at, 3), str(kid(n, 'mirror'), 1));
        const sym = lib.get(libId) ?? lib.get(str(kid(n, 'lib_id'), 1));
        const unit = num(kid(n, 'unit'), 1, 1);
        const style = num(kid(n, 'convert') ?? kid(n, 'body_style'), 1, 1);
        if (sym) drawSymbolBody(o, unitItems(sym, unit, style), t, sym);
        else {
          skip(o, 'symbol without its drawing');
          line(o, applyPts(t, [-2.54, -2.54, 2.54, -2.54, 2.54, 2.54, -2.54, 2.54]), SCH.body, L.symbols, true);
        }
        const units = sym ? new Set(kids(sym.node, 'symbol').map((s) => Number(/_(\d+)_\d+$/.exec(str(s, 1))?.[1] ?? 0)).filter((u) => u > 0)).size : 1;
        for (const p of kids(n, 'property')) {
          const key = str(p, 1);
          if (key === 'Reference' && units > 1 && /\d$/.test(str(p, 2))) {
            // Multi-unit parts show the unit letter: U1A, U1B…
            const q = [...p];
            q[2] = `${str(p, 2)}${String.fromCharCode(64 + unit)}`;
            drawField(o, q, t, L.refs);
          } else drawField(o, p, t, key === 'Reference' ? L.refs : key === 'Value' ? L.values : L.fields);
        }
        break;
      }
      case 'image':
        skip(o, 'picture');
        break;
      default:
        o.count--;
    }
  }
  return finish(o, 'schematic');
}

/** A symbol library: every symbol, side by side, with its name under it. */
export function buildKicadSymbolLib(root: Node): Built {
  const o = newOut();
  for (const name of [L.symbols, L.pins, L.pinNames, L.refs, L.values]) addLayer(o, name, -1);
  const lib = libSymbols(root);
  let x = 0;
  let y = 0;
  let rowH = 0;
  let col = 0;
  const perRow = Math.max(4, Math.ceil(Math.sqrt(lib.size)));
  for (const [name, sym] of lib) {
    const part = newOut();
    drawSymbolBody(part, unitItems(sym, 1, 1), symbolTf(0, 0, 0, ''), sym);
    for (const p of kids(sym.node, 'property')) {
      const key = str(p, 1);
      if (key !== 'Reference' && key !== 'Value') continue;
      // Library fields are placed y-up (like the drawing); placed symbols' fields are y-down.
      const q = p.map((x) => (Array.isArray(x) && x[0] === 'at' ? ['at', str(x, 1), String(-num(x, 2)), str(x, 3)] : x)) as Node;
      drawField(part, q, symbolTf(0, 0, 0, ''), key === 'Reference' ? L.refs : L.values);
    }
    const b = boundsOf(part.prims) ?? { minX: -2, minY: -2, maxX: 2, maxY: 2 };
    const w = b.maxX - b.minX;
    const h = b.maxY - b.minY;
    const dx = x - b.minX;
    const dy = y - b.maxY;
    for (const p of part.prims) {
      if (p.kind === 'poly') p.pts = p.pts.map((v, i) => v + (i % 2 ? dy : dx));
      else ((p.x += dx), (p.y += dy));
      o.prims.push(p);
    }
    text(o, { x: x + w / 2, y: y - h - 3, height: 2, rotation: 0, text: name, align: 'center', baseline: 'top', color: SCH.frame, layer: L.values });
    o.count++;
    rowH = Math.max(rowH, h + 10);
    x += Math.max(w, textWidth(name, 1.6)) + 12;
    if (++col >= perRow) ((col = 0), (x = 0), (y -= rowH), (rowH = 0));
  }
  return finish(o, 'schematic');
}

// ------------------------------------------------------------------ circuit boards

const PCB_COLORS: Record<string, number> = {
  'F.Cu': 0xc83434, 'B.Cu': 0x4d7fc4,
  'F.Silkscreen': 0xf2eda1, 'B.Silkscreen': 0xe8b2a7,
  'F.Mask': 0xd864ff, 'B.Mask': 0x02ffee,
  'F.Paste': 0xb5b5b5, 'B.Paste': 0x84848a,
  'F.Adhesive': 0x848484, 'B.Adhesive': 0x0000c8,
  'F.Fab': 0xafafaf, 'B.Fab': 0x585d84,
  'F.Courtyard': 0xff26e2, 'B.Courtyard': 0x26e9ff,
  'Edge.Cuts': 0xd0d2cd, Margin: 0xff26e2,
  'User.Drawings': 0xc2c2c2, 'User.Comments': 0x5989db, 'User.Eco1': 0xb4dbd2, 'User.Eco2': 0xd8c852,
  Vias: 0xb5b5b5, Holes: 0x000000,
};
const INNER = [0x7fc87f, 0xce7d2c, 0x4fcbcb, 0xdb628b, 0x7f7f7f, 0xc8a0f0, 0xa0c8f0, 0xf0c8a0];
const ALIAS: Record<string, string> = {
  'F.SilkS': 'F.Silkscreen', 'B.SilkS': 'B.Silkscreen', 'F.CrtYd': 'F.Courtyard', 'B.CrtYd': 'B.Courtyard',
  'F.Adhes': 'F.Adhesive', 'B.Adhes': 'B.Adhesive', 'Dwgs.User': 'User.Drawings', 'Cmts.User': 'User.Comments',
  'Eco1.User': 'User.Eco1', 'Eco2.User': 'User.Eco2',
};
const layerName = (s: string) => ALIAS[s] ?? s;
const isCopper = (s: string) => /\.Cu$/.test(s);
/** Shown at first: the outer copper, silkscreen, outline (inner planes would cover the board; one click shows them). */
const SHOWN = /^[FB]\.Cu$|Silkscreen|Edge\.Cuts|User\.(Drawings|Comments)|^Vias$|^Holes$|^Pad numbers$/;

/** Back to front: the bottom side first, the top side, then outline and holes over everything. */
function layerRank(name: string): number {
  if (name === 'Pad numbers') return 1100;
  if (name === 'Holes') return 1000;
  if (name === 'Vias') return 900;
  if (name === 'Edge.Cuts') return 800;
  if (name === 'Margin') return 790;
  if (name.startsWith('User.')) return 700;
  const inner = /^In(\d+)\.Cu$/.exec(name);
  if (inner) return 300 - Number(inner[1]);
  const order = ['B.Fab', 'B.Courtyard', 'B.Adhesive', 'B.Paste', 'B.Mask', 'B.Silkscreen', 'B.Cu'];
  const top = ['F.Cu', 'F.Mask', 'F.Paste', 'F.Adhesive', 'F.Silkscreen', 'F.Courtyard', 'F.Fab'];
  if (order.includes(name)) return 100 + order.indexOf(name);
  if (top.includes(name)) return 400 + top.indexOf(name);
  return 600;
}

/** Points of (pts (xy …) (arc (start) (mid) (end)) …), y flipped. */
function ptsOf(n: Node | undefined): number[] {
  const out: number[] = [];
  for (const p of (kid(n, 'pts') ?? []).slice(1)) {
    if (!Array.isArray(p)) continue;
    if (p[0] === 'xy') out.push(num(p, 1), -num(p, 2));
    else if (p[0] === 'arc') {
      const [sx, sy] = xy(kid(p, 'start'));
      const [mx, my] = xy(kid(p, 'mid'));
      const [ex, ey] = xy(kid(p, 'end'));
      out.push(...arc3(sx, -sy, mx, -my, ex, -ey));
    }
  }
  return out;
}

const widthOf = (n: Node) => num(kid(kid(n, 'stroke'), 'width'), 1, NaN) || num(kid(n, 'width'), 1, 0);
const solid = (n: Node) => {
  const f = kid(n, 'fill');
  const v = str(f, 1);
  return v === 'yes' || v === 'solid' || str(kid(f, 'type'), 1) === 'solid';
};

interface Board {
  o: Out;
  copper: string[];
}

/** A footprint's own coordinates (y down) → board (y up). */
function fpTf(n: Node): Tf {
  const at = kid(n, 'at');
  const r = (num(at, 3) * Math.PI) / 180;
  return { a: Math.cos(r), b: Math.sin(r), c: Math.sin(r), d: -Math.cos(r), x: num(at, 1), y: -num(at, 2) };
}
// (with y flipped: local (x, y) → (x cos + y sin, x sin − y cos)·… — the c/d entries carry the flip)

/** One drawing item (gr_* at board level, fp_* in a footprint). */
function graphic(b: Board, n: Node, t: Tf | null, layerOverride?: string) {
  const o = b.o;
  const layer = layerOverride ?? layerName(str(kid(n, 'layer'), 1));
  if (!layer) return;
  const color = PCB_COLORS[layer] ?? 0xc8c8c8;
  const kind = (n[0] as string).replace(/^(gr|fp)_/, '');
  const place = (x: number, y: number): [number, number] => (t ? apply(t, x, y) : [x, -y]);
  const w = widthOf(n);
  let pts: number[] | null = null;
  let closed = false;
  if (kind === 'line') pts = [...place(...xy(kid(n, 'start'))), ...place(...xy(kid(n, 'end')))];
  else if (kind === 'rect') {
    const [x0, y0] = xy(kid(n, 'start'));
    const [x1, y1] = xy(kid(n, 'end'));
    pts = [...place(x0, y0), ...place(x1, y0), ...place(x1, y1), ...place(x0, y1)];
    closed = true;
  } else if (kind === 'circle') {
    const [cx, cy] = place(...xy(kid(n, 'center')));
    const [ex, ey] = place(...xy(kid(n, 'end')));
    pts = circlePts(cx, cy, Math.hypot(ex - cx, ey - cy), 48);
    closed = true;
  } else if (kind === 'arc') {
    const s = kid(n, 'start');
    const m = kid(n, 'mid');
    const e = kid(n, 'end');
    if (m) pts = arc3(...place(...xy(s)), ...place(...xy(m)), ...place(...xy(e)));
    else {
      // KiCad 5: start = centre, end = first point, angle in degrees.
      const [cx, cy] = xy(s);
      const [px, py] = xy(e);
      const ang = (num(kid(n, 'angle'), 1) * Math.PI) / 180;
      const r = Math.hypot(px - cx, py - cy);
      const a0 = Math.atan2(py - cy, px - cx);
      pts = [];
      const steps = Math.max(4, Math.ceil(Math.abs(ang) * 10));
      for (let i = 0; i <= steps; i++) pts.push(...place(cx + r * Math.cos(a0 + (ang * i) / steps), cy + r * Math.sin(a0 + (ang * i) / steps)));
    }
  } else if (kind === 'poly') {
    const raw = ptsOf(n);
    pts = [];
    for (let i = 0; i < raw.length; i += 2) pts.push(...place(raw[i], -raw[i + 1]));
    closed = true;
  } else if (kind === 'curve') {
    const raw = ptsOf(n);
    const p: number[] = [];
    for (let i = 0; i < raw.length; i += 2) p.push(...place(raw[i], -raw[i + 1]));
    if (p.length === 8) pts = bezier(p);
  }
  if (!pts) return skip(o, n[0] as string);
  o.count++;
  if (closed && solid(n)) area(o, pts, color, layer, 4);
  if (isCopper(layer) && w > 0) stroke(o, closed ? [...pts, pts[0], pts[1]] : pts, w, color, layer);
  else line(o, pts, color, layer, closed);
}

function boardText(b: Board, n: Node, s: string, t: Tf | null, layerOverride?: string) {
  if (hidden(n)) return;
  const layer = layerOverride ?? layerName(str(kid(n, 'layer'), 1));
  const at = kid(n, 'at');
  const [x, y] = t ? apply(t, num(at, 1), num(at, 2)) : [num(at, 1), -num(at, 2)];
  const eff = kid(n, 'effects');
  const j = justify(eff);
  b.o.count++;
  text(b.o, { x, y, height: fontSize(eff, 1) * TEXT_K, rotation: (readable(num(at, 3)) * Math.PI) / 180, text: plain(s), align: j.h, baseline: j.v === 'middle' ? 'middle' : j.v, color: PCB_COLORS[layer] ?? 0xc8c8c8, layer });
}

/** Copper layers a pad or via is on: "*.Cu", "F&B.Cu", or names. */
function padLayers(b: Board, n: Node): string[] {
  const out = new Set<string>();
  for (const v of (kid(n, 'layers') ?? []).slice(1)) {
    if (typeof v !== 'string') continue;
    if (v === '*.Cu') b.copper.forEach((c) => out.add(c));
    else if (v === 'F&B.Cu') ['F.Cu', 'B.Cu'].forEach((c) => out.add(c));
    else if (v === '*.Mask') ['F.Mask', 'B.Mask'].forEach((c) => out.add(c));
    else if (v === '*.Paste') ['F.Paste', 'B.Paste'].forEach((c) => out.add(c));
    else out.add(layerName(v));
  }
  return [...out];
}

/** A pad's outline, centred on 0,0, before turning. */
function padShape(shape: string, w: number, h: number, n: Node): number[] {
  if (shape === 'circle') return circlePts(0, 0, w / 2, 32);
  if (shape === 'oval') {
    if (Math.abs(w - h) < 1e-6) return circlePts(0, 0, w / 2, 32);
    return w > h ? capsule(-(w - h) / 2, 0, (w - h) / 2, 0, h) : capsule(0, -(h - w) / 2, 0, (h - w) / 2, w);
  }
  if (shape === 'roundrect' || shape === 'chamfered_rect') {
    const r = Math.min(w, h) * Math.min(0.5, num(kid(n, 'roundrect_rratio'), 1, shape === 'roundrect' ? 0.25 : 0));
    if (r > 1e-6) {
      const p: number[] = [];
      const corner = (cx: number, cy: number, a0: number) => {
        for (let i = 0; i <= 6; i++) p.push(cx + r * Math.cos(a0 + (i / 6) * (Math.PI / 2)), cy + r * Math.sin(a0 + (i / 6) * (Math.PI / 2)));
      };
      corner(w / 2 - r, h / 2 - r, 0);
      corner(-w / 2 + r, h / 2 - r, Math.PI / 2);
      corner(-w / 2 + r, -h / 2 + r, Math.PI);
      corner(w / 2 - r, -h / 2 + r, (3 * Math.PI) / 2);
      return p;
    }
  }
  if (shape === 'trapezoid') {
    const d = kid(n, 'rect_delta');
    const dx = num(d, 1) / 2;
    const dy = num(d, 2) / 2;
    return [-w / 2 - dy, h / 2 + dx, w / 2 + dy, h / 2 - dx, w / 2 - dy, -h / 2 + dx, -w / 2 + dy, -h / 2 - dx];
  }
  return [-w / 2, -h / 2, w / 2, -h / 2, w / 2, h / 2, -w / 2, h / 2];
}

function pad(b: Board, n: Node, fp: Tf, holes: Array<{ pts: number[] }>) {
  const o = b.o;
  const type = str(n, 2);
  const shape = str(n, 3);
  const at = kid(n, 'at');
  const [cx, cy] = apply(fp, num(at, 1), num(at, 2));
  const rot = (num(at, 3) * Math.PI) / 180;
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const [w, h] = xy(kid(n, 'size'));
  const turn = (pts: number[]) => {
    const out: number[] = [];
    for (let i = 0; i < pts.length; i += 2) {
      // Pad-local y is down: flip, then turn counter-clockwise.
      const x = pts[i];
      const y = -pts[i + 1];
      out.push(cx + x * cos - y * sin, cy + x * sin + y * cos);
    }
    return out;
  };
  let outline: number[][] = [];
  if (shape === 'custom') {
    const anchor = str(kid(kid(n, 'options'), 'anchor'), 1) || 'circle';
    outline.push(turn(padShape(anchor, w, h, n)));
    for (const prim of (kid(n, 'primitives') ?? []).slice(1)) {
      if (!Array.isArray(prim)) continue;
      const pw = widthOf(prim);
      if (prim[0] === 'gr_poly') {
        const raw = ptsOf(prim);
        const local: number[] = [];
        for (let i = 0; i < raw.length; i += 2) local.push(raw[i], -raw[i + 1]);
        outline.push(turn(local));
        if (pw > 0) for (let i = 0; i + 3 < local.length; i += 2) outline.push(turn(capsule(local[i], local[i + 1], local[i + 2], local[i + 3], pw)));
      } else if (prim[0] === 'gr_circle') {
        const [ccx, ccy] = xy(kid(prim, 'center'));
        const [ex, ey] = xy(kid(prim, 'end'));
        outline.push(turn(circlePts(ccx, ccy, Math.hypot(ex - ccx, ey - ccy) + pw / 2)));
      } else if (prim[0] === 'gr_line') {
        const [x0, y0] = xy(kid(prim, 'start'));
        const [x1, y1] = xy(kid(prim, 'end'));
        outline.push(turn(capsule(x0, y0, x1, y1, pw)));
      } else if (prim[0] === 'gr_rect') {
        const [x0, y0] = xy(kid(prim, 'start'));
        const [x1, y1] = xy(kid(prim, 'end'));
        outline.push(turn([x0, y0, x1, y0, x1, y1, x0, y1]));
      }
    }
  } else outline = [turn(padShape(shape, w, h, n))];

  if (type !== 'np_thru_hole') {
    for (const layer of padLayers(b, n)) {
      if (!isCopper(layer) && !/Mask|Paste/.test(layer)) continue;
      addLayer(b.o, layer, PCB_COLORS[layer] ?? INNER[0], SHOWN.test(layer));
      for (const pts of outline) area(o, pts, PCB_COLORS[layer] ?? 0xc8963e, layer, 4);
    }
  }
  o.count++;
  // The pad's number on it (shown once zoomed in far enough to read).
  const label = str(n, 1);
  if (label && type !== 'np_thru_hole' && w > 0 && h > 0) {
    const size = Math.min(w, h, 2) * 0.45;
    text(o, { x: cx, y: cy, height: size, rotation: 0, text: label, align: 'center', baseline: 'middle', color: 0xffffff, layer: 'Pad numbers' });
  }
  const drill = kid(n, 'drill');
  if (drill && (type === 'thru_hole' || type === 'np_thru_hole')) {
    const oval = has(drill, 'oval');
    const vals = drill.slice(1).filter((v) => typeof v === 'string' && v !== 'oval').map(Number);
    const dw = vals[0] || 0;
    const dh = oval ? vals[1] || dw : dw;
    const off = kid(drill, 'offset');
    const ox = num(off, 1);
    const oy = num(off, 2);
    if (dw > 0) {
      const local = dw === dh ? circlePts(ox, oy, dw / 2, 24) : padShape('oval', dw, dh, n).map((v, i) => v + (i % 2 ? oy : ox));
      holes.push({ pts: turn(local) });
    }
  }
}

export function buildKicadBoard(root: Node): Built {
  const o = newOut();
  const copper: string[] = [];
  for (const l of (kid(root, 'layers') ?? []).slice(1)) {
    if (!Array.isArray(l)) continue;
    const name = layerName(str(l, 1));
    if (isCopper(name)) copper.push(name);
  }
  if (!copper.length) copper.push('F.Cu', 'B.Cu');
  copper.forEach((c, i) => {
    if (!PCB_COLORS[c]) PCB_COLORS[c] = INNER[(i - 1 + INNER.length) % INNER.length];
  });
  const b: Board = { o, copper };
  const holes: Array<{ pts: number[] }> = [];
  addLayer(o, 'Holes', 0, true);

  const footprint = (n: Node, t: Tf) => {
    o.count++;
    const ref = str(kids(n, 'property').find((p) => str(p, 1) === 'Reference'), 2) || str(kids(n, 'fp_text').find((p) => str(p, 1) === 'reference'), 2);
    const value = str(kids(n, 'property').find((p) => str(p, 1) === 'Value'), 2) || str(kids(n, 'fp_text').find((p) => str(p, 1) === 'value'), 2);
    const sub = (s: string) => s.replace(/\$\{REFERENCE\}/g, ref).replace(/\$\{VALUE\}/g, value);
    for (const c of n) {
      if (!Array.isArray(c)) continue;
      const head = c[0] as string;
      if (/^fp_(line|rect|circle|arc|poly|curve)$/.test(head)) graphic(b, c, t);
      else if (head === 'fp_text') boardText(b, c, sub(str(c, 2)), t);
      else if (head === 'property' && kid(c, 'layer')) boardText(b, c, sub(str(c, 2)), t);
      else if (head === 'pad') pad(b, c, t, holes);
      else if (head === 'zone') zone(b, c);
    }
  };

  for (const n of root) {
    if (!Array.isArray(n)) continue;
    const head = n[0] as string;
    switch (head) {
      case 'footprint':
      case 'module':
        footprint(n, fpTf(n));
        break;
      case 'segment': {
        const layer = layerName(str(kid(n, 'layer'), 1));
        const [x0, y0] = xy(kid(n, 'start'));
        const [x1, y1] = xy(kid(n, 'end'));
        area(o, capsule(x0, -y0, x1, -y1, num(kid(n, 'width'), 1, 0.25)), PCB_COLORS[layer] ?? 0xc8963e, layer);
        o.count++;
        break;
      }
      case 'arc': {
        const layer = layerName(str(kid(n, 'layer'), 1));
        const [sx, sy] = xy(kid(n, 'start'));
        const [mx, my] = xy(kid(n, 'mid'));
        const [ex, ey] = xy(kid(n, 'end'));
        stroke(o, arc3(sx, -sy, mx, -my, ex, -ey), num(kid(n, 'width'), 1, 0.25), PCB_COLORS[layer] ?? 0xc8963e, layer);
        o.count++;
        break;
      }
      case 'via': {
        const [x, y] = xy(kid(n, 'at'));
        const size = num(kid(n, 'size'), 1, 0.8);
        const drill = num(kid(n, 'drill'), 1, size / 2);
        area(o, circlePts(x, -y, size / 2, 20), PCB_COLORS.Vias, 'Vias');
        holes.push({ pts: circlePts(x, -y, drill / 2, 16) });
        o.count++;
        break;
      }
      case 'zone':
        zone(b, n);
        break;
      case 'gr_text':
        boardText(b, n, str(n, 1), null);
        break;
      case 'gr_text_box': {
        const layer = layerName(str(kid(n, 'layer'), 1));
        const s = xy(kid(n, 'start'));
        const e = xy(kid(n, 'end'));
        if (kid(n, 'start')) line(o, [s[0], -s[1], e[0], -s[1], e[0], -e[1], s[0], -e[1]], PCB_COLORS[layer] ?? 0xc8c8c8, layer, true);
        text(o, { x: s[0] + 0.5, y: -s[1] - 0.5, height: fontSize(kid(n, 'effects'), 1) * TEXT_K, rotation: 0, text: plain(str(n, 1)), align: 'left', baseline: 'top', color: PCB_COLORS[layer] ?? 0xc8c8c8, layer });
        break;
      }
      case 'dimension': {
        // The measurement's text, where KiCad shows it.
        const t = kid(n, 'gr_text');
        if (t) boardText(b, t, str(t, 1), null);
        else skip(o, 'dimension');
        break;
      }
      default:
        if (/^gr_(line|rect|circle|arc|poly|curve)$/.test(head)) graphic(b, n, null);
    }
  }
  // Holes go through everything: drawn last, in the background colour.
  for (const h of holes) area(o, h.pts, 0, 'Holes', 3);
  for (const p of o.prims) addLayer(o, p.layer, PCB_COLORS[p.layer] ?? 0xc8c8c8, SHOWN.test(p.layer));
  o.prims = o.prims.map((p, i) => ({ p, i, r: layerRank(p.layer) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.p);
  return finish(o, 'board');
}

function zone(b: Board, n: Node) {
  const o = b.o;
  const fills = kids(n, 'filled_polygon');
  const color = (l: string) => PCB_COLORS[l] ?? 0xc8963e;
  o.count++;
  if (fills.length) {
    for (const f of fills) {
      const layer = layerName(str(kid(f, 'layer'), 1) || str(kid(n, 'layer'), 1));
      area(o, ptsOf(f), color(layer), layer, 4);
    }
    return;
  }
  // Not filled (or a keep-out area): its outline.
  const layers = kid(n, 'layers') ? padLayers(b, n) : [layerName(str(kid(n, 'layer'), 1))];
  for (const p of kids(n, 'polygon')) for (const layer of layers) if (layer) line(o, ptsOf(p), color(layer), layer, true);
}

/** One footprint on its own (.kicad_mod). */
export function buildKicadFootprint(root: Node): Built {
  const board: Node = ['kicad_pcb', ['layers', ['0', 'F.Cu'], ['31', 'B.Cu']], [...root.map((x, i) => (i === 0 ? 'footprint' : x)).filter((x) => !(Array.isArray(x) && x[0] === 'at')), ['at', '0', '0']]];
  return buildKicadBoard(board);
}

function finish(o: Out, kind: 'schematic' | 'board'): Built {
  const bounds = boundsOf(o.prims, kind === 'board' ? o.layers : undefined);
  return { prims: o.prims, layouts: [], units: 4, layers: o.layers, bounds, entityCount: o.count, skipped: o.skipped };
}

// ------------------------------------------------------------------ entry

export type KicadKind = 'schematic' | 'board' | 'symbols' | 'footprint';

export function kicadKind(head: string): KicadKind | null {
  const m = /^\s*\((kicad_sch|kicad_pcb|kicad_symbol_lib|footprint|module)\b/.exec(head);
  if (!m) return null;
  return m[1] === 'kicad_sch' ? 'schematic' : m[1] === 'kicad_pcb' ? 'board' : m[1] === 'kicad_symbol_lib' ? 'symbols' : 'footprint';
}

export function buildKicad(bytes: Uint8Array): Built {
  const textAll = new TextDecoder('utf-8').decode(bytes);
  const kind = kicadKind(textAll.slice(0, 200));
  const root = parseSexpr(textAll);
  if (kind === 'schematic') return buildKicadSchematic(root);
  if (kind === 'board') return buildKicadBoard(root);
  if (kind === 'symbols') return buildKicadSymbolLib(root);
  if (kind === 'footprint') return buildKicadFootprint(root);
  throw new Error('Not a KiCad schematic, board or library');
}
