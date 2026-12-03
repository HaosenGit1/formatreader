/**
 * Autodesk EAGLE (6 and later) and Fusion 360 Electronics files — XML, millimetres, y up — turned
 * into what the CAD viewer draws:
 *  - .brd: copper (wires with their width, arcs, SMD and through-hole pads, vias, pour outlines),
 *    silkscreen, names, values, documentation, board outline, holes; every EAGLE layer a toggle;
 *  - .sch: every sheet (side by side), symbols with pins and their pad numbers, names and values,
 *    nets with junctions and labels, buses, frames;
 *  - .lbr: the library's symbols and packages.
 * EAGLE doesn't store a pour's computed copper, only its outline: pours are drawn as a tint.
 */
import type { Built, Label } from './build';
import { addLayer, area, capsule, circlePts, finish, line, newOut, stroke, text, type Out } from './eda-draw';
import { at, kid, kids, num, parseXml, type XEl } from './xml-lite';

const PALETTE = [0x000000, 0x3232c8, 0x32c832, 0x32c8c8, 0xc83232, 0xc832c8, 0xc8c832, 0xc8c8c8, 0x646464, 0x4060ff, 0x40e040, 0x40e0e0, 0xff4040, 0xff40ff, 0xe0d000, 0xffffff];
/** Shown at first on a board: outer copper, pads, vias, outline, silkscreen, names, holes. */
const BOARD_SHOWN = new Set([1, 16, 17, 18, 20, 21, 22, 25, 26, 27, 28, 44, 45, 46]);
/** Bottom ↔ top for parts placed on the bottom side ("M" in their rotation). */
const FLIP: Record<number, number> = { 1: 16, 16: 1, 21: 22, 22: 21, 23: 24, 24: 23, 25: 26, 26: 25, 27: 28, 28: 27, 29: 30, 30: 29, 31: 32, 32: 31, 33: 34, 34: 33, 35: 36, 36: 35, 37: 38, 38: 37, 39: 40, 40: 39, 41: 42, 42: 41, 51: 52, 52: 51 };

interface Tf { a: number; b: number; c: number; d: number; x: number; y: number; deg: number; mirror: boolean; spin: boolean }
const ID: Tf = { a: 1, b: 0, c: 0, d: 1, x: 0, y: 0, deg: 0, mirror: false, spin: false };

/** "MR90", "SR45", "R180" … */
function parseRot(s: string | undefined): { deg: number; mirror: boolean; spin: boolean } {
  const m = /^(S?)(M?)R?(-?[\d.]+)?$/.exec(s ?? '');
  return { spin: !!m?.[1], mirror: !!m?.[2], deg: m?.[3] ? parseFloat(m[3]) : 0 };
}
function tfOf(x: number, y: number, rot: string | undefined): Tf {
  const r = parseRot(rot);
  const t = (r.deg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  const mx = r.mirror ? -1 : 1;
  return { a: c * mx, b: s * mx, c: -s, d: c, x, y, deg: r.deg, mirror: r.mirror, spin: r.spin };
}
/** Outer ∘ inner. */
function compose(o: Tf, i: Tf): Tf {
  return {
    a: o.a * i.a + o.c * i.b,
    b: o.b * i.a + o.d * i.b,
    c: o.a * i.c + o.c * i.d,
    d: o.b * i.c + o.d * i.d,
    x: o.a * i.x + o.c * i.y + o.x,
    y: o.b * i.x + o.d * i.y + o.y,
    deg: o.deg + (o.mirror ? -i.deg : i.deg),
    mirror: o.mirror !== i.mirror,
    spin: o.spin || i.spin,
  };
}
const ap = (t: Tf, x: number, y: number): [number, number] => [t.a * x + t.c * y + t.x, t.b * x + t.d * y + t.y];
const apPts = (t: Tf, p: number[]) => {
  const out: number[] = [];
  for (let i = 0; i < p.length; i += 2) out.push(...ap(t, p[i], p[i + 1]));
  return out;
};

/** A wire from (x1, y1) to (x2, y2), straight or an arc of `curve` degrees (anticlockwise). */
function wirePts(x1: number, y1: number, x2: number, y2: number, curve: number): number[] {
  if (!curve) return [x1, y1, x2, y2];
  const th = (curve * Math.PI) / 180;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const chord = Math.hypot(dx, dy);
  if (chord < 1e-9) return [x1, y1, x2, y2];
  const r = chord / (2 * Math.sin(Math.abs(th) / 2));
  // The centre is to the left of the chord for an anticlockwise arc under 180°.
  const h = Math.sqrt(Math.max(0, r * r - (chord / 2) ** 2)) * (Math.abs(th) > Math.PI ? -1 : 1) * Math.sign(th);
  const cx = (x1 + x2) / 2 - (dy / chord) * h;
  const cy = (y1 + y2) / 2 + (dx / chord) * h;
  const a0 = Math.atan2(y1 - cy, x1 - cx);
  const n = Math.max(4, Math.ceil((Math.abs(th) / (Math.PI * 2)) * 64));
  const pts: number[] = [];
  for (let i = 0; i <= n; i++) pts.push(cx + r * Math.cos(a0 + (th * i) / n), cy + r * Math.sin(a0 + (th * i) / n));
  return pts;
}
function polyPts(el: XEl): number[] {
  const vs = kids(el, 'vertex');
  const pts: number[] = [];
  vs.forEach((v, i) => {
    const w = vs[(i + 1) % vs.length];
    const seg = wirePts(num(v, 'x'), num(v, 'y'), num(w, 'x'), num(w, 'y'), num(v, 'curve'));
    pts.push(...seg.slice(0, -2));
  });
  return pts;
}

// ------------------------------------------------------------------ layers

interface Ctx {
  o: Out;
  layers: Map<number, { name: string; color: number }>;
  board: boolean;
  holes: number[][];
  /** Text replacements in a package or symbol (">NAME", ">VALUE"). */
  vars?: Record<string, string>;
}

function readLayers(drawing: XEl | undefined): Ctx['layers'] {
  const m = new Map<number, { name: string; color: number }>();
  for (const l of kids(kid(drawing, 'layers'), 'layer')) m.set(num(l, 'number'), { name: l.attrs.name ?? `Layer ${l.attrs.number}`, color: PALETTE[num(l, 'color', 7) % 16] ?? 0xc8c8c8 });
  return m;
}
function layer(c: Ctx, n: number, mirror = false): string {
  const id = mirror ? (FLIP[n] ?? n) : n;
  const l = c.layers.get(id) ?? { name: `Layer ${id}`, color: 0xc8c8c8 };
  const name = l.name;
  if (!c.o.layers.has(name)) addLayer(c.o, name, l.color === 0 ? -1 : l.color, c.board ? BOARD_SHOWN.has(id) : true);
  return name;
}
const colorOf = (c: Ctx, name: string) => c.o.layers.get(name)?.color ?? -1;

// ------------------------------------------------------------------ primitives

function textOf(c: Ctx, el: XEl): string {
  const s = el.text.trim();
  if (s.startsWith('>') && c.vars) {
    const v = c.vars[s.slice(1).toUpperCase()];
    if (v !== undefined) return v;
  }
  return s;
}

/** Text placed EAGLE's way: anchored by `align` (default bottom-left), kept readable unless spun. */
function eagleText(c: Ctx, t: Tf, x: number, y: number, size: number, s: string, rot: string | undefined, align: string | undefined, name: string) {
  if (!s) return;
  const own = parseRot(rot);
  const [px, py] = ap(t, x, y);
  let deg = t.mirror ? t.deg - own.deg : t.deg + own.deg;
  const mirrored = t.mirror !== own.mirror;
  const [vv, hh] = align === 'center' ? ['center', 'center'] : (align ?? 'bottom-left').split('-');
  let h: Label['align'] = hh === 'left' ? 'left' : hh === 'right' ? 'right' : 'center';
  let v: Label['baseline'] = vv === 'top' ? 'top' : vv === 'center' ? 'middle' : 'bottom';
  if (mirrored) h = h === 'left' ? 'right' : h === 'right' ? 'left' : h;
  deg = ((deg % 360) + 360) % 360;
  if (!(own.spin || t.spin) && deg > 90 && deg <= 270) {
    deg -= 180;
    h = h === 'left' ? 'right' : h === 'right' ? 'left' : h;
    v = v === 'top' ? 'bottom' : v === 'bottom' ? 'top' : v;
  }
  const lines = s.split('\n');
  const rad = (deg * Math.PI) / 180;
  lines.forEach((ln, i) => {
    const off = (v === 'bottom' ? lines.length - 1 - i : v === 'top' ? -i : (lines.length - 1) / 2 - i) * size * 1.4;
    text(c.o, { x: px - Math.sin(rad) * off, y: py + Math.cos(rad) * off, height: size, rotation: rad, text: ln, align: h, baseline: v, color: colorOf(c, name), layer: name });
  });
}

function primitive(c: Ctx, el: XEl, t: Tf) {
  const o = c.o;
  o.count++;
  const L = (n = num(el, 'layer')) => layer(c, n, t.mirror && c.board);
  switch (el.name) {
    case 'wire': {
      const name = L();
      const pts = apPts(t, wirePts(num(el, 'x1'), num(el, 'y1'), num(el, 'x2'), num(el, 'y2'), num(el, 'curve')));
      const w = num(el, 'width');
      if (w > 0.05 || c.board) stroke(o, pts, Math.max(w, c.board ? 0.05 : 0), colorOf(c, name), name);
      else line(o, pts, colorOf(c, name), name);
      break;
    }
    case 'circle': {
      const name = L();
      const [cx, cy] = ap(t, num(el, 'x'), num(el, 'y'));
      const r = num(el, 'radius');
      const w = num(el, 'width');
      if (w <= 0) area(o, circlePts(cx, cy, r, 48), colorOf(c, name), name);
      else {
        const pts = circlePts(cx, cy, r, 64);
        stroke(o, [...pts, pts[0], pts[1]], w, colorOf(c, name), name);
      }
      break;
    }
    case 'rectangle': {
      const name = L();
      const x1 = num(el, 'x1'), y1 = num(el, 'y1'), x2 = num(el, 'x2'), y2 = num(el, 'y2');
      const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
      const inner = compose(t, tfOf(cx, cy, el.attrs.rot));
      const hw = Math.abs(x2 - x1) / 2, hh = Math.abs(y2 - y1) / 2;
      area(o, apPts(inner, [-hw, -hh, hw, -hh, hw, hh, -hw, hh]), colorOf(c, name), name);
      break;
    }
    case 'polygon': {
      const name = L();
      const pts = apPts(t, polyPts(el));
      const w = num(el, 'width');
      const isPour = c.board && (num(el, 'layer') <= 16);
      area(o, pts, colorOf(c, name), name, isPour ? 2 : 4);
      if (w > 0) stroke(o, [...pts, pts[0], pts[1]], w, colorOf(c, name), name);
      break;
    }
    case 'text': {
      const name = L();
      eagleText(c, t, num(el, 'x'), num(el, 'y'), num(el, 'size', 1.778), textOf(c, el), el.attrs.rot, el.attrs.align, name);
      break;
    }
    case 'hole': {
      const [cx, cy] = ap(t, num(el, 'x'), num(el, 'y'));
      c.holes.push(circlePts(cx, cy, num(el, 'drill') / 2, 24));
      layer(c, 45);
      break;
    }
    case 'frame':
      frame(c, el, t);
      break;
    case 'smd':
      smd(c, el, t);
      break;
    case 'pad':
      pad(c, el, t);
      break;
  }
}

/** A drawing frame: border, zone letters and numbers. */
function frame(c: Ctx, el: XEl, t: Tf) {
  const name = layer(c, num(el, 'layer', 94));
  const col = colorOf(c, name);
  const x1 = num(el, 'x1'), y1 = num(el, 'y1'), x2 = num(el, 'x2'), y2 = num(el, 'y2');
  const [ax, bx] = [Math.min(x1, x2), Math.max(x1, x2)];
  const [ay, by] = [Math.min(y1, y2), Math.max(y1, y2)];
  const cols = num(el, 'columns', 8);
  const rows = num(el, 'rows', 5);
  const m = 4;
  const box = (p: number[]) => line(c.o, apPts(t, p), col, name, true);
  box([ax, ay, bx, ay, bx, by, ax, by]);
  box([ax + m, ay + m, bx - m, ay + m, bx - m, by - m, ax + m, by - m]);
  for (let i = 0; i < cols; i++) {
    const xa = ax + m + ((bx - ax - 2 * m) * i) / cols;
    const xb = ax + m + ((bx - ax - 2 * m) * (i + 1)) / cols;
    if (i) for (const yy of [ay, by - m]) line(c.o, apPts(t, [xa, yy, xa, yy + m]), col, name);
    for (const yy of [ay + m / 2, by - m / 2]) text(c.o, { ...pos(t, (xa + xb) / 2, yy), height: 2.2, rotation: 0, text: String(i + 1), align: 'center', baseline: 'middle', color: col, layer: name });
  }
  for (let i = 0; i < rows; i++) {
    const ya = by - m - ((by - ay - 2 * m) * i) / rows;
    const yb = by - m - ((by - ay - 2 * m) * (i + 1)) / rows;
    if (i) for (const xx of [ax, bx - m]) line(c.o, apPts(t, [xx, ya, xx + m, ya]), col, name);
    for (const xx of [ax + m / 2, bx - m / 2]) text(c.o, { ...pos(t, xx, (ya + yb) / 2), height: 2.2, rotation: 0, text: String.fromCharCode(65 + i), align: 'center', baseline: 'middle', color: col, layer: name });
  }
}
const pos = (t: Tf, x: number, y: number) => {
  const [px, py] = ap(t, x, y);
  return { x: px, y: py };
};

function rotated(t: Tf, cx: number, cy: number, rot: string | undefined, local: number[]): number[] {
  return apPts(compose(t, tfOf(cx, cy, rot)), local);
}

function smd(c: Ctx, el: XEl, t: Tf) {
  const name = layer(c, num(el, 'layer', 1), t.mirror);
  const w = num(el, 'dx');
  const h = num(el, 'dy');
  const round = Math.min(100, num(el, 'roundness')) / 100;
  let local: number[];
  if (round > 0) {
    const r = (Math.min(w, h) / 2) * round;
    const a = w / 2 - r;
    const b = h / 2 - r;
    local = [];
    for (const [cx, cy, s] of [[a, b, 0], [-a, b, 90], [-a, -b, 180], [a, -b, 270]] as const)
      for (let i = 0; i <= 6; i++) {
        const th = ((s + i * 15) * Math.PI) / 180;
        local.push(cx + r * Math.cos(th), cy + r * Math.sin(th));
      }
  } else local = [-w / 2, -h / 2, w / 2, -h / 2, w / 2, h / 2, -w / 2, h / 2];
  const x = num(el, 'x');
  const y = num(el, 'y');
  area(c.o, rotated(t, x, y, el.attrs.rot, local), colorOf(c, name), name);
  padNumber(c, t, x, y, el.attrs.name ?? '', Math.min(w, h), Math.max(w, h), el.attrs.rot, w < h);
}

function pad(c: Ctx, el: XEl, t: Tf) {
  const name = layer(c, 17);
  const drill = num(el, 'drill');
  const d = num(el, 'diameter') || drill * 1.6 + 0.25;
  const shape = el.attrs.shape ?? 'round';
  const x = num(el, 'x');
  const y = num(el, 'y');
  let local: number[];
  if (shape === 'square') local = [-d / 2, -d / 2, d / 2, -d / 2, d / 2, d / 2, -d / 2, d / 2];
  else if (shape === 'octagon') {
    const k = d / 2;
    const e = k * Math.tan(Math.PI / 8);
    local = [k, -e, k, e, e, k, -e, k, -k, e, -k, -e, -e, -k, e, -k];
  } else if (shape === 'long') local = capsule(-d / 2, 0, d / 2, 0, d);
  else if (shape === 'offset') local = capsule(0, 0, d, 0, d);
  else local = circlePts(0, 0, d / 2, 32);
  area(c.o, rotated(t, x, y, el.attrs.rot, local), colorOf(c, name), name);
  const [hx, hy] = ap(t, x, y);
  c.holes.push(circlePts(hx, hy, drill / 2, 24));
  padNumber(c, t, x, y, el.attrs.name ?? '', d * 0.9, d * (shape === 'long' ? 2 : 1), el.attrs.rot, false);
}

function padNumber(c: Ctx, t: Tf, x: number, y: number, label: string, small: number, big: number, rot: string | undefined, upright: boolean) {
  if (!label || small < 0.2) return;
  addLayer(c.o, 'Pad numbers', -1, true);
  const [px, py] = ap(t, x, y);
  const h = Math.min(small * 0.55, 1.2, (big / Math.max(1, label.length)) * 1.1);
  let deg = t.deg + parseRot(rot).deg + (upright ? 90 : 0);
  deg = ((deg % 180) + 180) % 180;
  if (deg > 90) deg -= 180;
  text(c.o, { x: px, y: py, height: h, rotation: (deg * Math.PI) / 180, text: label, align: 'center', baseline: 'middle', color: -1, layer: 'Pad numbers' });
}

function via(c: Ctx, el: XEl) {
  const name = layer(c, 18);
  const drill = num(el, 'drill');
  const d = num(el, 'diameter') || drill * 1.6 + 0.2;
  const x = num(el, 'x');
  const y = num(el, 'y');
  if (el.attrs.shape === 'square') area(c.o, [x - d / 2, y - d / 2, x + d / 2, y - d / 2, x + d / 2, y + d / 2, x - d / 2, y + d / 2], colorOf(c, name), name);
  else area(c.o, circlePts(x, y, d / 2, 20), colorOf(c, name), name);
  c.holes.push(circlePts(x, y, drill / 2, 16));
}

/** Library lookups: libraries carry their packages, symbols and device sets. */
function libraries(root: XEl | undefined) {
  const libs = new Map<string, XEl>();
  for (const lib of kids(kid(root, 'libraries'), 'library')) {
    const key = lib.attrs.name ?? '';
    const urn = lib.attrs.urn;
    libs.set(key, lib);
    if (urn) libs.set(`${key}\u0000${urn}`, lib);
  }
  const libOf = (e: XEl) => (e.attrs.library_urn && libs.get(`${e.attrs.library}\u0000${e.attrs.library_urn}`)) || libs.get(e.attrs.library ?? '');
  return { libs, libOf };
}

// ------------------------------------------------------------------ board

function buildBoard(drawing: XEl): Built {
  const o = newOut();
  const c: Ctx = { o, layers: readLayers(drawing), board: true, holes: [] };
  const board = kid(drawing, 'board')!;
  const { libOf } = libraries(board);
  // Bottom side first: draw order follows EAGLE's layer numbers, highest (bottom) first, then top.
  for (const el of kid(board, 'plain')?.children ?? []) primitive(c, el, ID);
  for (const sig of kids(kid(board, 'signals'), 'signal')) {
    for (const el of sig.children) {
      if (el.name === 'via') via(c, el);
      else if (el.name === 'wire' && num(el, 'layer') === 19) continue; // airwires
      else primitive(c, el, ID);
    }
  }
  for (const e of kids(kid(board, 'elements'), 'element')) {
    const lib = libOf(e);
    const pkg = kids(kid(lib, 'packages'), 'package').find((p) => p.attrs.name === e.attrs.package);
    const t = tfOf(num(e, 'x'), num(e, 'y'), e.attrs.rot);
    const smashed = e.attrs.smashed === 'yes';
    c.vars = { NAME: e.attrs.name ?? '', VALUE: e.attrs.value ?? '' };
    for (const el of pkg?.children ?? []) {
      // A smashed part's name and value are drawn from its own attributes instead.
      if (smashed && el.name === 'text' && /^>(NAME|VALUE)$/i.test(el.text.trim())) continue;
      primitive(c, el, t);
    }
    if (smashed)
      for (const a of kids(e, 'attribute')) {
        if (a.attrs.display === 'off' || !a.attrs.layer || !a.attrs.x) continue;
        const key = (a.attrs.name ?? '').toUpperCase();
        const value = a.attrs.value ?? c.vars[key] ?? '';
        const shown = a.attrs.display === 'name' ? a.attrs.name ?? '' : a.attrs.display === 'both' ? `${a.attrs.name}=${value}` : value;
        // Attribute positions are absolute; only the part's mirroring applies to their layer.
        eagleText(c, { ...ID }, num(a, 'x'), num(a, 'y'), num(a, 'size', 1.778), shown, a.attrs.rot, a.attrs.align, layer(c, num(a, 'layer')));
      }
    c.vars = undefined;
  }
  for (const h of c.holes) area(o, h, 0, 'Holes', 3);
  if (c.holes.length) addLayer(o, 'Holes', 0, true);
  // Layers in EAGLE order, bottom (16, 22, 26 …) under top (1, 21, 25 …).
  const rank = (n: string) => {
    const id = [...c.layers].find(([, l]) => l.name === n)?.[0] ?? 100;
    if (n === 'Holes') return 1000;
    if (n === 'Pad numbers') return 999;
    const bottom = [16, 22, 24, 26, 28, 30, 32, 34, 36, 38, 40, 42, 52];
    if (bottom.includes(id)) return id - 100;
    if (id >= 2 && id <= 15) return -50 + id;
    return id;
  };
  const order = [...o.layers.keys()].sort((a, b) => rank(a) - rank(b));
  const posOf = new Map(order.map((n, i) => [n, i]));
  o.prims.sort((p, q) => (posOf.get(p.layer) ?? 0) - (posOf.get(q.layer) ?? 0));
  o.layers = new Map(order.map((n) => [n, o.layers.get(n)!]));
  return finish(o, 'board');
}

// ------------------------------------------------------------------ schematic

const PIN_LEN: Record<string, number> = { point: 0, short: 2.54, middle: 5.08, long: 7.62 };

/** A symbol pin: the line from its connection point, a dot or clock mark, name and pad number. */
function pin(c: Ctx, el: XEl, t: Tf, pads: Map<string, string>) {
  const name = layer(c, 94);
  const textLayer = layer(c, 95);
  const len = PIN_LEN[el.attrs.length ?? 'long'] ?? 7.62;
  const x = num(el, 'x');
  const y = num(el, 'y');
  const inner = compose(t, tfOf(x, y, el.attrs.rot));
  const fn = el.attrs.function ?? '';
  const dot = /dot/.test(fn) ? 0.9 : 0;
  line(c.o, apPts(inner, [0, 0, len - dot * 2, 0]), colorOf(c, name), name);
  if (dot) line(c.o, apPts(inner, circlePts(len - dot, 0, dot, 16)), colorOf(c, name), name, true);
  if (/clk/.test(fn)) line(c.o, apPts(inner, [len, 0.8, len + 1.4, 0, len, -0.8]), colorOf(c, name), name);
  const vis = el.attrs.visible ?? 'both';
  const pinName = (el.attrs.name ?? '').replace(/@.*$/, '');
  // Directions on the sheet decide which way the texts read.
  const [ex, ey] = ap(inner, len, 0);
  const [ox, oy] = ap(inner, 0, 0);
  const dx = Math.sign(Math.round((ex - ox) * 1000));
  const dy = Math.sign(Math.round((ey - oy) * 1000));
  const vertical = dx === 0;
  const size = 1.778 * 1.1;
  if ((vis === 'both' || vis === 'pin') && pinName && len > 0) {
    const g = 1.4;
    text(c.o, { x: ex + dx * g, y: ey + dy * g, height: size, rotation: vertical ? Math.PI / 2 : 0, text: pinName.replace(/!([^!]*)!?/g, '$1'), align: (vertical ? dy > 0 : dx > 0) ? 'left' : 'right', baseline: 'middle', color: -1, layer: textLayer });
  }
  const padName = pads.get(el.attrs.name ?? '');
  if ((vis === 'both' || vis === 'pad') && padName && len > 0) {
    const mx = (ox + ex) / 2 + (vertical ? -0.4 : 0);
    const my = (oy + ey) / 2 + (vertical ? 0 : 0.4);
    text(c.o, { x: mx, y: my, height: size * 0.85, rotation: vertical ? Math.PI / 2 : 0, text: padName, align: 'center', baseline: 'bottom', color: colorOf(c, name), layer: name });
  }
}

function drawSymbol(c: Ctx, sym: XEl | undefined, t: Tf, pads: Map<string, string>, smashed: boolean) {
  for (const el of sym?.children ?? []) {
    if (el.name === 'pin') pin(c, el, t, pads);
    else if (smashed && el.name === 'text' && /^>(NAME|VALUE|PART|GATE)$/i.test(el.text.trim())) continue;
    else primitive(c, el, t);
  }
}

function buildSchematic(drawing: XEl, fileName: string): Built {
  const o = newOut();
  const c: Ctx = { o, layers: readLayers(drawing), board: false, holes: [] };
  const sch = kid(drawing, 'schematic')!;
  const { libOf } = libraries(sch);
  const parts = new Map(kids(kid(sch, 'parts'), 'part').map((p) => [p.attrs.name ?? '', p]));
  const sheets = kids(kid(sch, 'sheets'), 'sheet');
  let offset = 0;
  sheets.forEach((sheet, si) => {
    // Each sheet beside the last.
    const sub = newOut();
    // What a frame's title block asks for; what the file doesn't know is left empty.
    const sheetVars: Record<string, string> = { SHEET: `${si + 1}/${sheets.length}`, SHEETS: String(sheets.length), SHEETNR: String(si + 1), DRAWING_NAME: fileName, LAST_DATE_TIME: '', PLOT_DATE_TIME: '', AUTHOR: '' };
    const sc: Ctx = { ...c, o: sub, layers: c.layers, vars: sheetVars };
    for (const el of kid(sheet, 'plain')?.children ?? []) primitive(sc, el, ID);
    for (const inst of kids(kid(sheet, 'instances'), 'instance')) {
      const part = parts.get(inst.attrs.part ?? '');
      if (!part) continue;
      const lib = libOf(part);
      const ds = kids(kid(lib, 'devicesets'), 'deviceset').find((d) => d.attrs.name === part.attrs.deviceset);
      const gates = kids(kid(ds, 'gates'), 'gate');
      const gate = gates.find((g) => g.attrs.name === inst.attrs.gate);
      const sym = kids(kid(lib, 'symbols'), 'symbol').find((s) => s.attrs.name === gate?.attrs.symbol);
      const device = kids(kid(ds, 'devices'), 'device').find((d) => d.attrs.name === (part.attrs.device ?? ''));
      const pads = new Map<string, string>();
      for (const cn of kids(kid(device, 'connects'), 'connect')) if (cn.attrs.gate === inst.attrs.gate) pads.set(cn.attrs.pin ?? '', (cn.attrs.pad ?? '').split(' ')[0]);
      const t = tfOf(num(inst, 'x'), num(inst, 'y'), inst.attrs.rot);
      const gateSuffix = gates.length > 1 && !/^G\$\d+$/.test(gate?.attrs.name ?? '') ? gate?.attrs.name ?? '' : '';
      const value = part.attrs.value ?? (ds?.attrs.uservalue === 'yes' ? '' : `${part.attrs.deviceset ?? ''}${part.attrs.device ?? ''}`);
      sc.vars = { ...sheetVars, NAME: (part.attrs.name ?? '') + gateSuffix, VALUE: value, PART: part.attrs.name ?? '', GATE: gate?.attrs.name ?? '' };
      for (const a of kids(part, 'attribute')) sc.vars[(a.attrs.name ?? '').toUpperCase()] = a.attrs.value ?? '';
      const smashed = inst.attrs.smashed === 'yes';
      drawSymbol(sc, sym, t, pads, smashed);
      if (smashed)
        for (const a of kids(inst, 'attribute')) {
          if (a.attrs.display === 'off' || !a.attrs.x) continue;
          const key = (a.attrs.name ?? '').toUpperCase();
          const value2 = a.attrs.value ?? sc.vars[key] ?? '';
          const shown = a.attrs.display === 'name' ? a.attrs.name ?? '' : a.attrs.display === 'both' ? `${a.attrs.name}=${value2}` : value2;
          eagleText(sc, ID, num(a, 'x'), num(a, 'y'), num(a, 'size', 1.778), shown, a.attrs.rot, a.attrs.align, layer(sc, num(a, 'layer', 95)));
        }
      sc.vars = sheetVars;
    }
    for (const group of [...kids(kid(sheet, 'nets'), 'net'), ...kids(kid(sheet, 'busses'), 'bus')]) {
      const isBus = group.name === 'bus';
      for (const seg of kids(group, 'segment'))
        for (const el of seg.children) {
          if (el.name === 'wire') {
            const name = layer(sc, num(el, 'layer', isBus ? 92 : 91));
            const pts = wirePts(num(el, 'x1'), num(el, 'y1'), num(el, 'x2'), num(el, 'y2'), num(el, 'curve'));
            if (isBus) stroke(sub, pts, 0.5, colorOf(sc, name), name);
            else line(sub, pts, colorOf(sc, name), name);
          } else if (el.name === 'junction') {
            const name = layer(sc, 91);
            area(sub, circlePts(num(el, 'x'), num(el, 'y'), 0.5, 16), colorOf(sc, name), name, 1);
          } else if (el.name === 'label') {
            const name = layer(sc, num(el, 'layer', 95));
            const s = group.attrs.name ?? '';
            if (el.attrs.xref === 'yes') {
              // A cross-reference label: the name in a flag.
              const size = num(el, 'size', 1.778);
              const w = s.length * size * 0.8 + size;
              const local = [0, 0, size * 0.6, size * 0.6, w, size * 0.6, w, -size * 0.6, size * 0.6, -size * 0.6];
              const t2 = tfOf(num(el, 'x'), num(el, 'y'), el.attrs.rot);
              line(sub, apPts(t2, local), colorOf(sc, name), name, true);
              eagleText(sc, t2, size * 0.8, 0, size, s, undefined, 'center-left', name);
            } else eagleText(sc, ID, num(el, 'x'), num(el, 'y'), num(el, 'size', 1.778), s, el.attrs.rot, el.attrs.align, name);
          }
        }
    }
    // Place this sheet to the right of the previous one.
    let minX = Infinity, maxX = -Infinity, minY = Infinity;
    for (const p of sub.prims) {
      const xs = p.kind === 'poly' ? p.pts : [p.x, p.y];
      for (let i = 0; i < xs.length; i += 2) (minX = Math.min(minX, xs[i])), (maxX = Math.max(maxX, xs[i])), (minY = Math.min(minY, xs[i + 1]));
    }
    if (!Number.isFinite(minX)) return;
    const dx = offset - minX;
    for (const p of sub.prims) {
      if (p.kind === 'poly') for (let i = 0; i < p.pts.length; i += 2) p.pts[i] += dx;
      else p.x += dx;
      o.prims.push(p);
    }
    for (const [n, l] of sub.layers) if (!o.layers.has(n)) o.layers.set(n, l);
    o.count += sub.count;
    if (sheets.length > 1) {
      addLayer(o, 'Sheet names', 0x808080, true);
      const desc = kid(sheet, 'description')?.text.trim().replace(/<[^>]+>/g, '') ?? '';
      text(o, { x: offset, y: minY - 6, height: 5, rotation: 0, text: `Sheet ${si + 1}${desc ? ` — ${desc}` : ''}`, align: 'left', baseline: 'top', color: 0x808080, layer: 'Sheet names' });
    }
    offset += maxX - minX + 40;
  });
  return finish(o, 'schematic');
}

// ------------------------------------------------------------------ library

function buildLibrary(drawing: XEl): Built {
  const o = newOut();
  const lib = kid(drawing, 'library')!;
  const c: Ctx = { o, layers: readLayers(drawing), board: false, holes: [] };
  const items: Array<{ title: string; draw: (sc: Ctx) => void }> = [];
  for (const s of kids(kid(lib, 'symbols'), 'symbol')) items.push({ title: s.attrs.name ?? '', draw: (sc) => drawSymbol(sc, s, ID, new Map(), false) });
  for (const p of kids(kid(lib, 'packages'), 'package')) items.push({ title: p.attrs.name ?? '', draw: (sc) => p.children.forEach((el) => primitive(sc, el, ID)) });
  const cols = Math.max(1, Math.ceil(Math.sqrt(items.length)));
  let cx = 0;
  let cy = 0;
  let rowH = 0;
  items.forEach((it, k) => {
    const sub = newOut();
    const sc: Ctx = { ...c, o: sub, holes: [], vars: { NAME: '>NAME', VALUE: '>VALUE' } };
    it.draw(sc);
    for (const h of sc.holes) sub.prims.push({ kind: 'poly', pts: h, closed: true, color: 0, layer: 'Holes', fill: 3 });
    if (sc.holes.length) addLayer(sub, 'Holes', 0, true);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of sub.prims) {
      const xs = p.kind === 'poly' ? p.pts : [p.x, p.y];
      for (let i = 0; i < xs.length; i += 2) (minX = Math.min(minX, xs[i])), (maxX = Math.max(maxX, xs[i])), (minY = Math.min(minY, xs[i + 1])), (maxY = Math.max(maxY, xs[i + 1]));
    }
    if (!Number.isFinite(minX)) (minX = minY = 0), (maxX = maxY = 1);
    const dx = cx - minX;
    const dy = cy - maxY;
    for (const p of sub.prims) {
      if (p.kind === 'poly') for (let i = 0; i < p.pts.length; i += 2) (p.pts[i] += dx), (p.pts[i + 1] += dy);
      else (p.x += dx), (p.y += dy);
      o.prims.push(p);
    }
    for (const [n, l] of sub.layers) if (!o.layers.has(n)) o.layers.set(n, l);
    o.count++;
    const w = maxX - minX;
    const th = Math.min(2.5, Math.max(0.8, w * 0.07));
    addLayer(o, 'Item names', 0x808080, true);
    text(o, { x: cx, y: cy + th * 2, height: th, rotation: 0, text: it.title, align: 'left', baseline: 'bottom', color: 0x808080, layer: 'Item names' });
    rowH = Math.max(rowH, maxY - minY + th * 3.5);
    cx += Math.max(w, it.title.length * th * 0.62) + Math.max(4, w * 0.3);
    if ((k + 1) % cols === 0) {
      cx = 0;
      cy -= rowH + 6;
      rowH = 0;
    }
  });
  // Every layer used is shown in a library (a package's silkscreen and pads are what you look for).
  for (const l of o.layers.values()) l.visible = true;
  return finish(o, 'schematic');
}

// ------------------------------------------------------------------ entry

export type EagleKind = 'board' | 'schematic' | 'library';
export function eagleKind(head: string): EagleKind | null {
  if (!/<eagle[\s>]/.test(head)) return null;
  const m = /<(board|schematic|library)[\s>/]/.exec(head);
  return m ? (m[1] as EagleKind) : 'board';
}
export const EAGLE_KIND_NAME: Record<EagleKind, string> = { board: 'EAGLE board', schematic: 'EAGLE schematic', library: 'EAGLE library' };

export function buildEagle(bytes: Uint8Array, name = ''): Built {
  const src = new TextDecoder('utf-8').decode(bytes);
  const drawing = at(parseXml(src), 'eagle/drawing');
  if (!drawing) throw new Error(bytes[0] === 0x10 ? 'This is an EAGLE file from before version 6 (binary). Open it in EAGLE 6 or later and save it again to get the XML form.' : 'Not an EAGLE file');
  if (kid(drawing, 'board')) return buildBoard(drawing);
  if (kid(drawing, 'schematic')) return buildSchematic(drawing, name.replace(/\.[^.]*$/, ''));
  if (kid(drawing, 'library')) return buildLibrary(drawing);
  throw new Error('Not an EAGLE board, schematic or library');
}
