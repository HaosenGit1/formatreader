/**
 * EasyEDA Pro projects (.epro, also JLCEDA / LCEDA Pro): a ZIP with project.json and one file per
 * schematic sheet (SHEET/…/n.esch), board (PCB/….epcb), symbol (SYMBOL/….esym) and footprint
 * (FOOTPRINT/….efoo). Each file is JSON lines: ["TYPE", id, …]. Schematics are in units of
 * 10 mil, boards in mil, both y up. Parts on a sheet or board point at their symbol or footprint,
 * which is placed (turned, mirrored, flipped to the bottom side) where the part is.
 *
 * Shown: every schematic sheet side by side, and the boards in a row below them.
 */
import { strFromU8, unzipSync } from 'fflate';
import type { Built, Label } from './build';
import { addLayer, arc3, area, capsule, circlePts, finish, line, newOut, skip, stroke, text, type Out } from './eda-draw';
import { hexColor } from './easyeda';

type L = unknown[];
type Json = Record<string, unknown>;
const SCH_U = 0.254; // 10 mil
const MIL = 0.0254;

const n = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(+v) ? +v : d);
const s = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

/** JSON lines (a byte-order mark and blank lines allowed). */
export function jsonLines(src: string): L[] {
  const out: L[] = [];
  for (let ln of src.split(/\r?\n/)) {
    ln = ln.replace(/^﻿/, '').trim();
    if (!ln.startsWith('[')) continue;
    try {
      const v = JSON.parse(ln);
      if (Array.isArray(v) && typeof v[0] === 'string') out.push(v);
    } catch {
      /* a broken line: skipped */
    }
  }
  return out;
}

/** A 2D transform: x' = a·x + c·y + e, y' = b·x + d·y + f. */
interface M {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}
const ID: M = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
const ap = (m: M, x: number, y: number): [number, number] => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
const apPts = (m: M, p: number[]) => {
  const out: number[] = new Array(p.length);
  for (let i = 0; i + 1 < p.length; i += 2) [out[i], out[i + 1]] = ap(m, p[i], p[i + 1]);
  return out;
};
/** Place: optionally mirror (x → −x, or y → −y for a board's bottom side), turn by deg, move, scale to mm. */
function place(x: number, y: number, deg: number, k: number, mirrorX = false, mirrorY = false): M {
  const r = (deg * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const sx = mirrorX ? -1 : 1;
  const sy = mirrorY ? -1 : 1;
  return { a: k * cos * sx, b: k * sin * sx, c: -k * sin * sy, d: k * cos * sy, e: x * k, f: y * k };
}
/** Mirror after turning (EasyEDA mirrors a turned part about its own vertical axis). */
function placeSym(x: number, y: number, deg: number, mirror: boolean): M {
  const r = (deg * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const sx = mirror ? -1 : 1;
  return { a: SCH_U * cos * sx, b: SCH_U * sin, c: -SCH_U * sin * sx, d: SCH_U * cos, e: x * SCH_U, f: y * SCH_U };
}
const det = (m: M) => m.a * m.d - m.b * m.c;
const angleOf = (m: M) => Math.atan2(m.b, m.a);

/** Text kept readable: never upside down; alignment follows the flip. */
function putText(o: Out, m: M, str: string, x: number, y: number, deg: number, height: number, h: Label['align'], v: Label['baseline'], color: number, layer: string) {
  if (!str || !(height > 0)) return;
  const [px, py] = ap(m, x, y);
  let ang = angleOf(m) + (det(m) < 0 ? -1 : 1) * ((deg * Math.PI) / 180);
  if (det(m) < 0) h = h === 'left' ? 'right' : h === 'right' ? 'left' : h;
  const norm = ((ang % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  if (norm > Math.PI / 2 + 1e-6 && norm <= (3 * Math.PI) / 2 + 1e-6) {
    ang -= Math.PI;
    h = h === 'left' ? 'right' : h === 'right' ? 'left' : h;
    v = v === 'top' ? 'bottom' : v === 'bottom' || v === 'alphabetic' ? 'top' : v;
  }
  const lines = str.split(/\r?\n/);
  const step = height * 1.5;
  lines.forEach((part, i) => {
    const off = (v === 'top' ? i : v === 'middle' ? i - (lines.length - 1) / 2 : i - (lines.length - 1)) * step;
    text(o, { x: px + off * Math.sin(ang), y: py - off * Math.cos(ang), height, rotation: ang, text: part, align: h, baseline: v, color, layer });
  });
}

/** Contour data: x y, then "L" x y …, "ARC"/"CARC" angle x y, "C" bezier, or one "CIRCLE"/"R" shape. */
function contour(data: unknown, arcScale = 1): number[] {
  if (!Array.isArray(data)) return [];
  const out: number[] = [];
  let px = 0;
  let py = 0;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (typeof v === 'number') {
      px = v;
      py = n(data[++i]);
      out.push(px, py);
    } else if (v === 'L') {
      while (typeof data[i + 1] === 'number' && typeof data[i + 2] === 'number') {
        px = data[++i] as number;
        py = data[++i] as number;
        out.push(px, py);
      }
    } else if (v === 'ARC' || v === 'CARC') {
      const ang = n(data[++i]) / arcScale;
      const ex = n(data[++i]);
      const ey = n(data[++i]);
      arcByAngle(px, py, ex, ey, ang, out);
      px = ex;
      py = ey;
    } else if (v === 'C') {
      const c = [n(data[++i]), n(data[++i]), n(data[++i]), n(data[++i]), n(data[++i]), n(data[++i])];
      for (let k = 1; k <= 10; k++) {
        const t = k / 10;
        const u = 1 - t;
        out.push(u * u * u * px + 3 * u * u * t * c[0] + 3 * u * t * t * c[2] + t * t * t * c[4], u * u * u * py + 3 * u * u * t * c[1] + 3 * u * t * t * c[3] + t * t * t * c[5]);
      }
      px = c[4];
      py = c[5];
    } else if (v === 'CIRCLE') {
      const cx = n(data[++i]);
      const cy = n(data[++i]);
      out.push(...circlePts(cx, cy, n(data[++i]), 40));
    } else if (v === 'R') {
      const x = n(data[++i]);
      const y = n(data[++i]);
      const w = n(data[++i]);
      const h = n(data[++i]);
      const rot = (n(data[++i]) * Math.PI) / 180;
      const cr = typeof data[i + 1] === 'number' ? Math.min(n(data[++i]), Math.abs(w) / 2, Math.abs(h) / 2) : 0;
      const local = roundRect(0, -h, w, h, cr);
      const c = Math.cos(rot);
      const sn = Math.sin(rot);
      for (let k = 0; k < local.length; k += 2) out.push(x + local[k] * c - local[k + 1] * sn, y + local[k] * sn + local[k + 1] * c);
    }
  }
  return out;
}

/** An arc from one point to another turning `deg` degrees (positive: anticlockwise, y up). */
function arcByAngle(x0: number, y0: number, x1: number, y1: number, deg: number, out: number[]) {
  const a = (deg * Math.PI) / 180;
  const d = Math.hypot(x1 - x0, y1 - y0);
  if (Math.abs(a) < 1e-6 || d < 1e-9) return void out.push(x1, y1);
  const r = d / 2 / Math.sin(Math.abs(a) / 2);
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  const h = r * Math.cos(a / 2);
  // Centre: left of the chord for an anticlockwise arc.
  const ux = -(y1 - y0) / d;
  const uy = (x1 - x0) / d;
  const sg = a > 0 ? 1 : -1;
  const cx = mx + ux * h * sg;
  const cy = my + uy * h * sg;
  const a0 = Math.atan2(y0 - cy, x0 - cx);
  const steps = Math.max(4, Math.ceil((Math.abs(a) / (2 * Math.PI)) * 48));
  for (let k = 1; k <= steps; k++) {
    const t = a0 + (a * k) / steps;
    out.push(cx + Math.abs(r) * Math.cos(t), cy + Math.abs(r) * Math.sin(t));
  }
}

function roundRect(x: number, y: number, w: number, h: number, r: number): number[] {
  if (r <= 0) return [x, y, x + w, y, x + w, y + h, x, y + h];
  const p: number[] = [];
  const corner = (cx: number, cy: number, a0: number) => {
    for (let k = 0; k <= 4; k++) {
      const t = a0 + (k / 4) * (Math.PI / 2);
      p.push(cx + r * Math.cos(t), cy + r * Math.sin(t));
    }
  };
  corner(x + w - r, y + r, -Math.PI / 2);
  corner(x + w - r, y + h - r, 0);
  corner(x + r, y + h - r, Math.PI / 2);
  corner(x + r, y + r, Math.PI);
  return p;
}

// ------------------------------------------------------------------ project

interface Project {
  files: Record<string, Uint8Array>;
  json: Json;
  cache: Map<string, L[]>;
}
function fileLines(p: Project, path: string): L[] {
  let v = p.cache.get(path);
  if (!v) {
    const b = p.files[path];
    v = b ? jsonLines(strFromU8(b)) : [];
    p.cache.set(path, v);
  }
  return v;
}
const devices = (p: Project) => (p.json.devices ?? {}) as Record<string, { attributes?: Record<string, string> }>;

// ------------------------------------------------------------------ schematics

const SL = { wires: 'Wires', labels: 'Net labels', parts: 'Symbols', pins: 'Pins', names: 'Names', values: 'Values', notes: 'Notes', frame: 'Frame', power: 'Power flags' };
const SCH_BODY = 0x880000;
const SCH_WIRE = 0x0099ff;

interface Styles {
  font: Map<string, L>;
  line: Map<string, L>;
}
function styles(lines: L[], into?: Styles): Styles {
  const st = into ?? { font: new Map(), line: new Map() };
  for (const l of lines) {
    if (l[0] === 'FONTSTYLE') st.font.set(s(l[1]), l);
    else if (l[0] === 'LINESTYLE') st.line.set(s(l[1]), l);
  }
  return st;
}
const lineColor = (st: Styles, id: unknown, dflt: number) => hexColor(s(st.line.get(s(id))?.[2]), dflt);
const fillColor = (st: Styles, id: unknown) => {
  const c = s(st.line.get(s(id))?.[4]);
  return c && !/^(none|transparent)$/i.test(c) ? hexColor(c, -1) : null;
};
function fontOf(st: Styles, id: unknown) {
  const f = st.font.get(s(id)) ?? [];
  const size = n(f[5], 7) || 7;
  const va = n(f[10], 2);
  const ha = n(f[11], 0);
  return {
    height: size * 0.62 * SCH_U * 0.85,
    color: hexColor(s(f[3]), -1),
    v: (va === 0 ? 'top' : va === 1 ? 'middle' : 'bottom') as Label['baseline'],
    h: (ha === 1 ? 'center' : ha === 2 ? 'right' : 'left') as Label['align'],
  };
}

/** Graphic shapes shared by symbols and sheets. */
function schGraphic(o: Out, m: M, l: L, st: Styles, layer: string, dflt: number): boolean {
  switch (l[0]) {
    case 'RECT': {
      const [x0, y0, x1, y1] = [n(l[2]), n(l[3]), n(l[4]), n(l[5])];
      const r = Math.min(n(l[6]), Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2);
      const pts = apPts(m, roundRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0), r));
      const fc = fillColor(st, l[9]);
      if (fc !== null) area(o, pts, fc, layer, 1);
      line(o, pts, lineColor(st, l[9], dflt), layer, true);
      return true;
    }
    case 'CIRCLE': {
      const pts = apPts(m, circlePts(n(l[2]), n(l[3]), n(l[4]), 32));
      const fc = fillColor(st, l[5]);
      if (fc !== null) area(o, pts, fc, layer, 1);
      line(o, pts, lineColor(st, l[5], dflt), layer, true);
      return true;
    }
    case 'ARC':
      line(o, apPts(m, arc3(n(l[2]), n(l[3]), n(l[4]), n(l[5]), n(l[6]), n(l[7]))), lineColor(st, l[8], dflt), layer);
      return true;
    case 'BEZIER': {
      const p = (Array.isArray(l[2]) ? l[2] : []).map((v) => n(v));
      const out: number[] = [];
      for (let i = 0; i + 7 < p.length; i += 6) {
        for (let k = 0; k <= 12; k++) {
          const t = k / 12;
          const u = 1 - t;
          out.push(u * u * u * p[i] + 3 * u * u * t * p[i + 2] + 3 * u * t * t * p[i + 4] + t * t * t * p[i + 6], u * u * u * p[i + 1] + 3 * u * u * t * p[i + 3] + 3 * u * t * t * p[i + 5] + t * t * t * p[i + 7]);
        }
      }
      line(o, apPts(m, out), lineColor(st, l[3], dflt), layer);
      return true;
    }
    case 'POLY': {
      const p = (Array.isArray(l[2]) ? l[2] : []).map((v) => n(v));
      const closed = l[3] === true || l[3] === 1;
      const pts = apPts(m, p);
      const fc = closed ? fillColor(st, l[4]) : null;
      if (fc !== null) area(o, pts, fc, layer, 1);
      line(o, pts, lineColor(st, l[4], dflt), layer, closed);
      return true;
    }
    case 'TEXT': {
      if (typeof l[2] !== 'number' || typeof l[3] !== 'number') return true;
      const f = fontOf(st, l[6]);
      putText(o, m, decode(s(l[5])), l[2], l[3], n(l[4]), f.height, f.h, f.v, f.color, layer === SL.parts ? SL.parts : SL.notes);
      return true;
    }
    case 'OBJ':
      skip(o, 'picture');
      return true;
  }
  return false;
}
const decode = (t: string) => t.replace(/&(lt|gt|amp|quot|#39);/g, (_m, e: string) => ({ lt: '<', gt: '>', amp: '&', quot: '"', '#39': "'" })[e] ?? _m);

interface Sym {
  type: number;
  st: Styles;
  /** Lines by part name ("" = for every part). */
  parts: Map<string, L[]>;
  attrs: Map<string, L[]>; // by parent id (pins)
}
function readSymbol(p: Project, uuid: string): Sym | null {
  const lines = fileLines(p, `SYMBOL/${uuid}.esym`);
  if (!lines.length) return null;
  const sym: Sym = { type: 2, st: styles(lines), parts: new Map([['', []]]), attrs: new Map() };
  let part = '';
  for (const l of lines) {
    if (l[0] === 'HEAD') sym.type = n((l[1] as Json)?.symbolType, 2);
    else if (l[0] === 'PART') {
      part = s(l[1]);
      if (!sym.parts.has(part)) sym.parts.set(part, []);
    } else if (l[0] === 'ATTR' && s(l[2])) {
      const k = s(l[2]);
      if (!sym.attrs.has(k)) sym.attrs.set(k, []);
      sym.attrs.get(k)!.push(l);
    } else sym.parts.get(part)!.push(l);
  }
  return sym;
}
function symPart(sym: Sym, name: string): L[] {
  const all = sym.parts.get('') ?? [];
  if (name && sym.parts.has(name)) return [...all, ...sym.parts.get(name)!];
  // "U1.2" → the part whose name ends in ".2"; else the first part.
  const suffix = /\.(\d+)$/.exec(name)?.[1];
  for (const [k, v] of sym.parts) if (k && suffix && k.endsWith(`.${suffix}`)) return [...all, ...v];
  const first = [...sym.parts.entries()].find(([k]) => k);
  return first ? [...all, ...first[1]] : all;
}

function drawPin(o: Out, m: M, l: L, attrs: L[], st: Styles, color: number) {
  if (l[3] === 0 || l[3] === false) return;
  const x = n(l[4]);
  const y = n(l[5]);
  const len = n(l[6]);
  const rot = (n(l[7]) * Math.PI) / 180;
  const dx = Math.cos(rot);
  const dy = Math.sin(rot);
  const ex = x + dx * len;
  const ey = y + dy * len;
  line(o, apPts(m, [x, y, ex, ey]), color, SL.pins);
  if (n(l[9]) === 2) line(o, apPts(m, circlePts(ex - dx * 1.5, ey - dy * 1.5, 1.5, 12)), color, SL.pins, true);
  const attr = (keys: string[]) => attrs.find((a) => keys.includes(s(a[3])));
  const name = attr(['NAME', 'Pin Name']);
  const num = attr(['NUMBER', 'Pin Number']);
  const vertical = Math.abs(dy) > 0.5;
  // Name inside the body, past the pin's inner end; number above the pin's middle.
  if (name && (name[6] === true || name[6] === 1) && s(name[4])) {
    const f = fontOf(st, name[10]);
    const gap = 2;
    const [tx, ty] = [ex + dx * gap, ey + dy * gap];
    const pointsRight = vertical ? dy > 0 : dx > 0;
    putText(o, m, s(name[4]), tx, ty, vertical ? 90 : 0, f.height, pointsRight ? 'left' : 'right', 'middle', -1, SL.pins);
  }
  if (num && (num[6] === true || num[6] === 1) && s(num[4])) {
    const f = fontOf(st, num[10]);
    const [mx, my] = [x + (dx * len) / 2, y + (dy * len) / 2];
    putText(o, m, s(num[4]), vertical ? mx - 0.8 : mx, vertical ? my : my + 0.8, vertical ? 90 : 0, f.height * 0.9, 'center', 'alphabetic', color, SL.pins);
  }
}

/** "={Manufacturer Part}" and the like: the device's own attribute. */
const resolveVar = (v: string, attrs: Record<string, string>) => v.replace(/=?\{([^}]+)\}/g, (m0, k: string) => attrs[k] ?? m0);

const HIDDEN_ATTRS = new Set(['Symbol', 'Device', 'Footprint', 'Unique ID', '3D Model', '3D Model Title', '3D Model Transform', 'Add into BOM', 'Convert to PCB', 'Reuse Block', 'Group ID', 'Channel ID']);

function frameSymbol(p: Project): string {
  const syms = (p.json.symbols ?? {}) as Record<string, { type?: number }>;
  return Object.keys(syms).find((k) => syms[k]?.type === 20 && p.files[`SYMBOL/${k}.esym`]) ?? '';
}

function schSheet(p: Project, lines: L[]): Out {
  const o = newOut();
  addLayer(o, SL.frame, SCH_BODY);
  for (const k of [SL.wires, SL.labels, SL.power, SL.parts, SL.pins, SL.names, SL.values, SL.notes]) addLayer(o, k, -1);
  const st = styles(lines);
  const byParent = new Map<string, L[]>();
  for (const l of lines) {
    const k = l[0] === 'ATTR' ? s(l[2]) : l[0] === 'COMPONENT' || l[0] === 'WIRE' ? s(l[1]) : '';
    if (!k) continue;
    if (!byParent.has(k)) byParent.set(k, []);
    byParent.get(k)!.push(l);
  }
  const symCache = new Map<string, Sym | null>();
  for (const l of lines) {
    o.count++;
    if (l[0] === 'WIRE') {
      const geo = Array.isArray(l[2]) ? (l[2] as unknown[]) : [];
      const col = lineColor(st, l[3], SCH_WIRE);
      for (const seg of geo) if (Array.isArray(seg)) line(o, seg.map((v) => n(v) * SCH_U), col, SL.wires);
      for (const a of byParent.get(s(l[1])) ?? []) {
        if (a[0] !== 'ATTR' || s(a[3]) !== 'NET' || !(a[6] === true || a[6] === 1) || typeof a[7] !== 'number') continue;
        const f = fontOf(st, a[10]);
        putText(o, ID, s(a[4]), a[7] * SCH_U, n(a[8]) * SCH_U, n(a[9]), f.height, f.h, f.v, f.color, SL.labels);
      }
    } else if (l[0] === 'COMPONENT') {
      const id = s(l[1]);
      const attrs = (byParent.get(id) ?? []).filter((a) => a[0] === 'ATTR');
      const val = (k: string) => s(attrs.find((a) => s(a[3]) === k)?.[4]);
      const dev = devices(p)[val('Device')]?.attributes ?? {};
      // A sheet frame often names no symbol: the project's frame (symbol type 20) is used.
      const symId = val('Symbol') || dev.Symbol || (attrs.some((a) => s(a[3]).startsWith('@')) ? frameSymbol(p) : '');
      if (!symCache.has(symId)) symCache.set(symId, symId ? readSymbol(p, symId) : null);
      const sym = symCache.get(symId);
      const m = placeSym(n(l[3]), n(l[4]), n(l[5]), n(l[6]) !== 0 && l[6] !== false);
      const isFrame = !!sym && attrs.some((a) => s(a[3]).startsWith('@'));
      const layer = isFrame ? SL.frame : sym && (sym.type === 18 || sym.type === 19) ? SL.power : SL.parts;
      if (sym) {
        for (const g of symPart(sym, s(l[2]))) {
          if (g[0] === 'PIN') drawPin(o, m, g, sym.attrs.get(s(g[1])) ?? [], sym.st, hexColor('#880000', SCH_BODY));
          else if (g[0] === 'ATTR' || g[0] === 'HEAD' || g[0] === 'DOCTYPE' || g[0] === 'FONTSTYLE' || g[0] === 'LINESTYLE') continue;
          else if (!schGraphic(o, m, g, sym.st, layer, isFrame ? SCH_BODY : SCH_BODY)) skip(o, `symbol ${s(g[0])}`);
        }
      } else skip(o, 'part without its symbol');
      // The part's visible attributes, where the sheet puts them.
      const all: Record<string, string> = { ...dev };
      for (const a of attrs) if (s(a[4])) all[s(a[3])] = s(a[4]);
      for (const a of attrs) {
        const key = s(a[3]);
        const kv = a[5] === true || a[5] === 1;
        const vv = a[6] === true || a[6] === 1;
        if ((!kv && !vv) || typeof a[7] !== 'number' || HIDDEN_ATTRS.has(key)) continue;
        let v = resolveVar(s(a[4]) || dev[key] || '', all);
        if (!v && !kv) continue;
        if (kv && !key.startsWith('@')) v = vv ? `${key}: ${v}` : key;
        const f = fontOf(st, a[10]);
        const lay = isFrame ? SL.frame : key === 'Designator' ? SL.names : layer === SL.power ? SL.power : SL.values;
        putText(o, ID, decode(v), a[7] * SCH_U, n(a[8]) * SCH_U, n(a[9]), f.height, f.h, f.v, f.color, lay);
      }
    } else if (l[0] === 'ATTR' || l[0] === 'DOCTYPE' || l[0] === 'HEAD' || l[0] === 'FONTSTYLE' || l[0] === 'LINESTYLE') {
      o.count--;
    } else if (!schGraphic(o, place(0, 0, 0, SCH_U), l, st, SL.notes, -1)) skip(o, s(l[0]));
  }
  for (const k of [...o.layers.keys()]) if (!o.prims.some((q) => q.layer === k)) o.layers.delete(k);
  return o;
}

// ------------------------------------------------------------------ boards

const PCB_NAMES: Record<number, string> = { 1: 'Top Layer', 2: 'Bottom Layer', 3: 'Top Silkscreen', 4: 'Bottom Silkscreen', 5: 'Top Solder Mask', 6: 'Bottom Solder Mask', 7: 'Top Paste', 8: 'Bottom Paste', 9: 'Top Assembly', 10: 'Bottom Assembly', 11: 'Board Outline', 12: 'Multi-Layer', 13: 'Document', 14: 'Mechanical', 47: 'Holes', 48: 'Component Shape', 49: 'Component Marking', 50: 'Pin Soldering', 51: 'Pin Floating', 52: 'Shell 3D', 56: 'Drill Drawing' };
const PCB_COLORS: Record<number, number> = { 1: 0xff0000, 2: 0x0000ff, 3: 0xffcc00, 4: 0x66cc33, 5: 0x800080, 6: 0xaa00ff, 7: 0x808080, 8: 0x800000, 9: 0x33cc99, 10: 0x5555ff, 11: 0xff00ff, 12: 0xc0c0c0, 13: 0xffffff, 14: 0xf022f0 };
const SHOWN = new Set([1, 2, 3, 4, 11, 12]);
/** A part on the bottom: its top layers become bottom ones and back. */
const FLIP: Record<number, number> = { 1: 2, 2: 1, 3: 4, 4: 3, 5: 6, 6: 5, 7: 8, 8: 7, 9: 10, 10: 9 };

function pcbRank(name: string): number {
  const order = ['Board Outline', 'Bottom Layer', 'Bottom Paste', 'Bottom Solder Mask', 'Bottom Silkscreen', 'Bottom Assembly'];
  const i = order.indexOf(name);
  if (i >= 0) return i;
  if (/^Inner/.test(name)) return 10 + (parseInt(name.slice(6), 10) || 0) / 100;
  return { 'Top Layer': 20, 'Top Paste': 21, 'Top Solder Mask': 22, 'Top Silkscreen': 23, 'Multi-Layer': 24, Vias: 25, 'Pad numbers': 40, Holes: 50 }[name] ?? 30;
}

interface Board {
  o: Out;
  names: Map<number, { name: string; color: number }>;
  holes: number[][];
}
function layerOf(b: Board, id: number): string {
  let L = b.names.get(id);
  if (!L) {
    L = { name: PCB_NAMES[id] ?? (id >= 15 && id <= 44 ? `Inner ${id - 14}` : `Layer ${id}`), color: PCB_COLORS[id] ?? 0x999966 };
    b.names.set(id, L);
  }
  addLayer(b.o, L.name, L.color, SHOWN.has(id));
  return L.name;
}
const colOf = (b: Board, name: string) => b.o.layers.get(name)?.color ?? 0x808080;

function readLayers(b: Board, lines: L[]) {
  for (const l of lines) {
    if (l[0] !== 'LAYER') continue;
    const id = n(l[1]);
    const own = s(l[3]);
    const name = id >= 15 && id <= 44 ? (own && !/^inner\s*\d+$/i.test(own) ? own : `Inner ${id - 14}`) : PCB_NAMES[id] ?? own;
    if (name && !b.names.has(id)) b.names.set(id, { name, color: hexColor(s(l[5]), PCB_COLORS[id] ?? 0x999966) });
  }
}

/** Pads: copper outline, hole, number. */
function drawPad(b: Board, m: M, l: L, lay: (id: number) => number) {
  const layer = layerOf(b, lay(n(l[4])));
  const col = colOf(b, layer);
  const x = n(l[6]);
  const y = n(l[7]);
  const rot = n(l[8]);
  const pm = (() => {
    const r = (rot * Math.PI) / 180;
    const c = Math.cos(r);
    const sn = Math.sin(r);
    return (u: number, v: number) => ap(m, x + u * c - v * sn, y + u * sn + v * c);
  })();
  const local = (pts: number[]) => {
    const out: number[] = [];
    for (let i = 0; i + 1 < pts.length; i += 2) out.push(...pm(pts[i], pts[i + 1]));
    return out;
  };
  const shape = Array.isArray(l[10]) ? (l[10] as unknown[]) : [];
  const kind = s(shape[0]);
  const w = n(shape[1]);
  const h = n(shape[2]);
  if (kind === 'RECT' && w > 0 && h > 0) area(b.o, local(roundRect(-w / 2, -h / 2, w, h, (Math.min(w, h) * n(shape[3])) / 200)), col, layer);
  else if (kind === 'ELLIPSE' && w > 0) area(b.o, local(circlePts(0, 0, Math.max(w, h) / 2, 32)), col, layer);
  else if (kind === 'OVAL' && w > 0 && h > 0) {
    const r = Math.min(w, h) / 2;
    const [ax, ay, bx, by] = w > h ? [-w / 2 + r, 0, w / 2 - r, 0] : [0, -h / 2 + r, 0, h / 2 - r];
    const [p0, p1] = [pm(ax, ay), pm(bx, by)];
    area(b.o, capsule(p0[0], p0[1], p1[0], p1[1], 2 * r * Math.hypot(m.a, m.b)), col, layer);
  } else if (kind === 'POLY' || kind === 'POLYGON') {
    const c = contour(shape[1]);
    // Polygon pads are stored where they sit (relative to the footprint, not the pad).
    if (c.length >= 6) area(b.o, apPts(m, c), col, layer);
  }
  const hole = Array.isArray(l[9]) ? (l[9] as unknown[]) : null;
  if (hole && n(hole[1]) > 0) {
    let hw = n(hole[1]);
    let hh = n(hole[2], hw);
    const dir = n(l[14]);
    if (Math.abs(((((dir % 180) + 180) % 180) - 90)) < 45) [hw, hh] = [hh, hw];
    if (s(hole[0]) === 'SLOT' && Math.abs(hw - hh) > 1e-6) {
      const r = Math.min(hw, hh) / 2;
      const [ax, ay, bx, by] = hw > hh ? [-hw / 2 + r, 0, hw / 2 - r, 0] : [0, -hh / 2 + r, 0, hh / 2 - r];
      const [p0, p1] = [pm(ax, ay), pm(bx, by)];
      b.holes.push(capsule(p0[0], p0[1], p1[0], p1[1], 2 * r * Math.hypot(m.a, m.b)));
    } else {
      const [cx, cy] = ap(m, x, y);
      b.holes.push(circlePts(cx, cy, (Math.max(hw, hh) / 2) * Math.hypot(m.a, m.b), 16));
    }
  }
  const num = s(l[5]);
  if (num && w > 0) {
    const [cx, cy] = ap(m, x, y);
    addLayer(b.o, 'Pad numbers', 0xffffff, true);
    const size = Math.min(w, h || w) * Math.hypot(m.a, m.b) * 0.45;
    text(b.o, { x: cx, y: cy, height: Math.min(size, 1.2), rotation: 0, text: num, align: 'center', baseline: 'middle', color: 0xffffff, layer: 'Pad numbers' });
  }
}

/** One board or footprint line. `m` places footprint lines on the board; `lay` swaps sides. */
function pcbLine(b: Board, m: M, l: L, lay: (id: number) => number, poured: Map<string, L[]>) {
  const o = b.o;
  const k = Math.hypot(m.a, m.b);
  switch (l[0]) {
    case 'LINE': {
      const layer = layerOf(b, lay(n(l[4])));
      stroke(o, apPts(m, [n(l[5]), n(l[6]), n(l[7]), n(l[8])]), n(l[9]) * k, colOf(b, layer), layer);
      return;
    }
    case 'ARC': {
      const layer = layerOf(b, lay(n(l[4])));
      const pts = [n(l[5]), n(l[6])];
      arcByAngle(n(l[5]), n(l[6]), n(l[7]), n(l[8]), n(l[9]), pts);
      stroke(o, apPts(m, pts), n(l[10]) * k, colOf(b, layer), layer);
      return;
    }
    case 'VIA': {
      const [cx, cy] = ap(m, n(l[5]), n(l[6]));
      addLayer(o, 'Vias', 0xc0c0c0, true);
      area(o, circlePts(cx, cy, (n(l[8]) * k) / 2, 16), 0xc0c0c0, 'Vias');
      if (n(l[7]) > 0) b.holes.push(circlePts(cx, cy, (n(l[7]) * k) / 2, 12));
      return;
    }
    case 'POLY': {
      const layer = layerOf(b, lay(n(l[4])));
      const c = contour(l[6]);
      const data = l[6] as unknown[];
      const closed = Array.isArray(data) && (data[0] === 'CIRCLE' || data[0] === 'R');
      const pts = apPts(m, c);
      stroke(o, closed ? [...pts, pts[0], pts[1]] : pts, n(l[5]) * k, colOf(b, layer), layer);
      return;
    }
    case 'FILL': {
      const layer = layerOf(b, lay(n(l[4])));
      let list = l[7] as unknown[];
      if (!Array.isArray(list) || !list.length) return;
      if (!Array.isArray(list[0])) list = [list];
      const rings = list.map((c) => apPts(m, contour(c, m === ID_BOARD ? 10 : 1))).filter((r) => r.length >= 6);
      for (const r of rings) area(o, r, colOf(b, layer), layer, rings.length > 1 ? 1 : 4);
      return;
    }
    case 'TEARDROP': {
      const layer = layerOf(b, lay(n(l[3])));
      const r = apPts(m, contour(l[4]));
      if (r.length >= 6) area(o, r, colOf(b, layer), layer);
      return;
    }
    case 'POUR': {
      const layer = layerOf(b, lay(n(l[4])));
      const col = colOf(b, layer);
      const fills = poured.get(s(l[1]));
      if (fills?.length) {
        for (const f of fills) {
          const data = Array.isArray(f[5]) ? (f[5] as unknown[]) : [];
          const isPoly = f[4] === true || f[4] === 1;
          const rings = data.map((c) => contour(c).map((v) => v * 10)).map((r) => apPts(m, r));
          if (isPoly) for (const r of rings) r.length >= 6 && area(o, r, col, layer, 1);
          else for (const r of rings) stroke(o, r, 0.2, col, layer);
        }
      } else {
        const list = Array.isArray(l[8]) ? (l[8] as unknown[]) : [];
        for (const c of list) {
          const r = apPts(m, contour(c));
          if (r.length >= 6) area(o, r, col, layer, 2);
        }
      }
      return;
    }
    case 'PAD':
      drawPad(b, m, l, lay);
      return;
    case 'STRING': {
      const lid = lay(n(l[3]));
      const layer = layerOf(b, lid);
      const align = n(l[12], 1);
      // Bottom-side text reads mirrored from the top: it runs the other way from its anchor.
      const back = [2, 4, 6, 8, 10].includes(lid) !== (n(l[16]) === 1);
      let h: Label['align'] = align >= 7 ? 'right' : align >= 4 ? 'center' : 'left';
      if (back) h = h === 'left' ? 'right' : h === 'right' ? 'left' : h;
      const v: Label['baseline'] = align % 3 === 1 ? 'top' : align % 3 === 2 ? 'middle' : 'bottom';
      const [x, y] = ap(m, n(l[4]), n(l[5]));
      const height = n(l[8]) * 0.7 * k;
      let ang = ((back ? -1 : 1) * n(l[13]) * Math.PI) / 180;
      let hh = h;
      let vv = v;
      const norm = ((ang % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      if (norm > Math.PI / 2 + 1e-6 && norm <= (3 * Math.PI) / 2 + 1e-6) {
        ang -= Math.PI;
        hh = h === 'left' ? 'right' : h === 'right' ? 'left' : h;
        vv = v === 'top' ? 'bottom' : v === 'bottom' ? 'top' : v;
      }
      text(o, { x, y, height, rotation: ang, text: s(l[6]), align: hh, baseline: vv, color: colOf(b, layer), layer });
      return;
    }
    case 'REGION':
    case 'IMAGE':
      skip(o, l[0] === 'IMAGE' ? 'picture' : 'keep-out region');
      return;
  }
}
const ID_BOARD: M = place(0, 0, 0, MIL);

function buildBoard(p: Project, uuid: string): Out {
  const lines = fileLines(p, `PCB/${uuid}.epcb`);
  const o = newOut();
  const b: Board = { o, names: new Map(), holes: [] };
  readLayers(b, lines);
  // Poured copper: in the board file, or in POUR/<base64 of "<board>_0">.ecop.
  const poured = new Map<string, L[]>();
  const addPoured = (ls: L[]) => {
    for (const l of ls) {
      if (l[0] !== 'POURED' || typeof l[2] !== 'string') continue;
      if (!poured.has(l[2])) poured.set(l[2], []);
      poured.get(l[2])!.push(l);
    }
  };
  addPoured(lines);
  if (!poured.size) {
    const key = btoa(`${uuid}_0`);
    addPoured(fileLines(p, `POUR/${key}.ecop`));
  }
  const same = (id: number) => id;
  const comps = new Map<string, { line: L; attrs: L[] }>();
  for (const l of lines) {
    if (l[0] === 'COMPONENT') comps.set(s(l[1]), { line: l, attrs: [] });
  }
  for (const l of lines) {
    if (l[0] === 'ATTR' && comps.has(s(l[3]))) comps.get(s(l[3]))!.attrs.push(l);
  }
  for (const l of lines) {
    o.count++;
    if (l[0] !== 'COMPONENT' && l[0] !== 'ATTR') pcbLine(b, ID_BOARD, l, same, poured);
  }
  // Parts: their footprint, placed.
  const fpCache = new Map<string, L[]>();
  for (const { line: c, attrs } of comps.values()) {
    const val = (k: string) => s(attrs.find((a) => s(a[7]) === k)?.[8]);
    const dev = devices(p)[val('Device')]?.attributes ?? {};
    const fp = val('Footprint') || dev.Footprint || '';
    if (!fp) continue;
    if (!fpCache.has(fp)) fpCache.set(fp, fileLines(p, `FOOTPRINT/${fp}.efoo`));
    const fl = fpCache.get(fp)!;
    if (!fl.length) {
      skip(o, 'part without its footprint');
      continue;
    }
    const bottom = n(c[3]) === 2;
    const m = place(n(c[4]), n(c[5]), n(c[6]), MIL, false, bottom);
    const lay = bottom ? (id: number) => FLIP[id] ?? id : same;
    for (const l of fl) if (l[0] !== 'ATTR') pcbLine(b, m, l, lay, new Map());
    // The designator (and any other shown attribute), where the board puts it.
    for (const a of attrs) {
      const key = s(a[7]);
      const vv = a[10] === true || a[10] === 1;
      if (!vv || typeof a[5] !== 'number' || key === 'Footprint' || key === 'Device') continue;
      pcbLine(b, ID_BOARD, ['STRING', a[1], 0, a[4], a[5], a[6], s(a[8]), a[11], a[12], a[13], 0, 0, a[16], a[17], 0, 0, 0], same, poured);
    }
  }
  for (const h of b.holes) area(o, h, 0, 'Holes', 3);
  if (b.holes.length) addLayer(o, 'Holes', 0, true);
  const order = [...o.layers.keys()].sort((x, y) => pcbRank(x) - pcbRank(y));
  const pos = new Map(order.map((k, i) => [k, i]));
  o.prims.sort((q, r) => (pos.get(q.layer) ?? 0) - (pos.get(r.layer) ?? 0));
  o.layers = new Map(order.map((k) => [k, o.layers.get(k)!]));
  return o;
}

// ------------------------------------------------------------------ the whole project

function shift(all: Out, o: Out, dx: number, dy: number) {
  for (const q of o.prims) {
    if (q.kind === 'poly') all.prims.push({ ...q, pts: q.pts.map((v, i) => v + (i % 2 ? dy : dx)) });
    else all.prims.push({ ...q, x: q.x + dx, y: q.y + dy });
  }
  for (const [k, v] of o.layers) addLayer(all, k, v.color, v.visible);
  for (const [k, v] of o.skipped) all.skipped.set(k, (all.skipped.get(k) ?? 0) + v);
  all.count += o.count;
}

export function isEasyedaPro(files: Record<string, Uint8Array>): boolean {
  return 'project.json' in files && Object.keys(files).some((f) => /\.(esch|epcb|esym|efoo)$/.test(f));
}

export function buildEasyedaPro(bytes: Uint8Array): Built {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: (f) => !/^(IMAGE|BLOB|FONT|INSTANCE|PANEL)\//.test(f.name) });
  } catch {
    throw new Error('This EasyEDA Pro project could not be unpacked (the ZIP is damaged).');
  }
  if ('project2.json' in files || Object.keys(files).some((f) => f.endsWith('.epru'))) throw new Error('This project was saved by EasyEDA Pro 3, whose project format can’t be read here yet. In EasyEDA Pro, use File → Save As (Local) → “EasyEDA Pro v2” (.epro), or export to Altium or KiCad.');
  if (!isEasyedaPro(files)) throw new Error('This is not an EasyEDA Pro project (no project.json with sheets or boards).');
  const p: Project = { files, json: JSON.parse(strFromU8(files['project.json'])) as Json, cache: new Map() };
  const schematics = (p.json.schematics ?? {}) as Record<string, { name?: string; sheets?: { name?: string; id?: number }[] }>;
  const pcbs = (p.json.pcbs ?? {}) as Record<string, string>;
  const all = newOut();
  addLayer(all, 'Sheet names', -1);
  const title = (x: number, y: number, t: string, h = 5) => text(all, { x, y, height: h, rotation: 0, text: t, align: 'left', baseline: 'bottom', color: -1, layer: 'Sheet names' });
  // Schematic sheets in a row.
  let x0 = 0;
  let rowTop = 0;
  const sheets: { label: string; o: Out }[] = [];
  for (const [id, sch] of Object.entries(schematics)) {
    const list = [...(sch.sheets ?? [])].sort((a, b) => n(a.id) - n(b.id));
    for (const sh of list) {
      const lines = fileLines(p, `SHEET/${id}/${sh.id}.esch`);
      if (!lines.length) continue;
      sheets.push({ label: [sch.name, sh.name].filter(Boolean).join(' · '), o: schSheet(p, lines) });
    }
  }
  const sheetBottoms: number[] = [];
  for (const { label, o } of sheets) {
    const b = finish(o, 'schematic').bounds;
    if (!b) continue;
    shift(all, o, x0 - b.minX, -b.maxY);
    const th = Math.max(2, Math.min(5, (b.maxY - b.minY) * 0.04));
    title(x0, th, label, th);
    sheetBottoms.push(-(b.maxY - b.minY));
    x0 += b.maxX - b.minX + 40;
  }
  rowTop = sheetBottoms.length ? Math.min(...sheetBottoms) - 25 : 0;
  // Boards in a row below.
  x0 = 0;
  for (const [id, name] of Object.entries(pcbs)) {
    if (!p.files[`PCB/${id}.epcb`]) continue;
    const o = buildBoard(p, id);
    const b = finish(o, 'board').bounds;
    if (!b) continue;
    shift(all, o, x0 - b.minX, rowTop - b.maxY);
    const th = Math.max(2, Math.min(5, (b.maxY - b.minY) * 0.06));
    title(x0, rowTop + th, !s(name) || /^pcb$/i.test(s(name)) ? 'PCB' : `${s(name)} · PCB`, th);
    x0 += b.maxX - b.minX + 40;
  }
  if (all.prims.length <= 1) throw new Error('This EasyEDA Pro project has no schematic sheets or boards to show.');
  // Layer list: schematic layers first, then the board's from bottom to top.
  const order = [...all.layers.keys()].sort((a, b) => (Object.values(SL).includes(a) || a === 'Sheet names' ? -1 : pcbRank(a)) - (Object.values(SL).includes(b) || b === 'Sheet names' ? -1 : pcbRank(b)));
  all.layers = new Map(order.map((k) => [k, all.layers.get(k)!]));
  return finish(all, 'board');
}
