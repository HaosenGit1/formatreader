/**
 * EasyEDA Standard (the free online editor, also LCEDA): schematics, symbols, boards and
 * footprints, saved as JSON ("EasyEDA Source"). Shapes are "~"-separated strings with
 * SVG-like paths, in units of 10 mil, y down; everything is already where it is drawn
 * (a part's shapes are stored placed, turned and flipped), so no transforms are needed.
 * Board texts carry their own stroke outlines, so they look exactly as in EasyEDA.
 */
import type { Built, Label } from './build';
import { addLayer, area, capsule, circlePts, finish, line, newOut, skip, stroke, text, type Out } from './eda-draw';

const U = 0.254; // 10 mil in millimetres

// ------------------------------------------------------------------ SVG-like paths

export interface Sub {
  pts: number[];
  closed: boolean;
}

/** Points along an SVG elliptical arc (endpoint form), not including the start. */
function svgArc(x1: number, y1: number, rx: number, ry: number, phiDeg: number, large: boolean, sweep: boolean, x2: number, y2: number, out: number[]) {
  if (!(rx > 0 && ry > 0) || (x1 === x2 && y1 === y2)) return void out.push(x2, y2);
  const phi = (phiDeg * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const xp = cos * dx + sin * dy;
  const yp = -sin * dx + cos * dy;
  const lam = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lam > 1) {
    rx *= Math.sqrt(lam);
    ry *= Math.sqrt(lam);
  }
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
  let co = Math.sqrt(Math.max(0, num / (rx * rx * yp * yp + ry * ry * xp * xp)));
  if (large === sweep) co = -co;
  const cxp = (co * rx * yp) / ry;
  const cyp = (-co * ry * xp) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const ang = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let dt = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && dt > 0) dt -= Math.PI * 2;
  else if (sweep && dt < 0) dt += Math.PI * 2;
  const n = Math.max(4, Math.ceil((Math.abs(dt) / (Math.PI * 2)) * 48));
  for (let i = 1; i <= n; i++) {
    const t = t1 + (dt * i) / n;
    const ex = rx * Math.cos(t);
    const ey = ry * Math.sin(t);
    out.push(cos * ex - sin * ey + cx, sin * ex + cos * ey + cy);
  }
}

/** An SVG path ("M x y L … A … C … Z", relative commands too) as point lists in file units. */
export function parsePath(d: string): Sub[] {
  const toks = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
  const subs: Sub[] = [];
  let cur: Sub | null = null;
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let cmd = 'M';
  let lcx = 0; // last control point (for S)
  let lcy = 0;
  let i = 0;
  const isNum = () => i < toks.length && !/^[a-zA-Z]$/.test(toks[i]);
  const n = () => parseFloat(toks[i++]);
  const start = () => {
    if (cur && cur.pts.length >= 4) subs.push(cur);
    cur = { pts: [x, y], closed: false };
  };
  while (i < toks.length) {
    if (!isNum()) cmd = toks[i++];
    const rel = cmd === cmd.toLowerCase();
    const C = cmd.toUpperCase();
    if (C === 'Z') {
      const c = cur as Sub | null;
      if (c) {
        c.closed = true;
        if (c.pts.length >= 4) subs.push(c);
        cur = null;
      }
      x = sx;
      y = sy;
      if (!isNum()) continue;
      cmd = 'L';
      continue;
    }
    if (!isNum()) continue;
    if (C === 'M') {
      x = (rel ? x : 0) + n();
      y = (rel ? y : 0) + n();
      sx = x;
      sy = y;
      start();
      cmd = rel ? 'l' : 'L';
      continue;
    }
    if (!cur) start();
    const pts = (cur as unknown as Sub).pts;
    if (C === 'L') {
      x = (rel ? x : 0) + n();
      y = (rel ? y : 0) + n();
      pts.push(x, y);
    } else if (C === 'H') {
      x = (rel ? x : 0) + n();
      pts.push(x, y);
    } else if (C === 'V') {
      y = (rel ? y : 0) + n();
      pts.push(x, y);
    } else if (C === 'A') {
      const rx = Math.abs(n());
      const ry = Math.abs(n());
      const rot = n();
      const large = n() !== 0;
      const sweep = n() !== 0;
      const ex = (rel ? x : 0) + n();
      const ey = (rel ? y : 0) + n();
      svgArc(x, y, rx, ry, rot, large, sweep, ex, ey, pts);
      x = ex;
      y = ey;
    } else if (C === 'C' || C === 'S' || C === 'Q') {
      const ox = rel ? x : 0;
      const oy = rel ? y : 0;
      let c1x: number, c1y: number, c2x: number, c2y: number;
      if (C === 'S') {
        c1x = 2 * x - lcx;
        c1y = 2 * y - lcy;
        c2x = ox + n();
        c2y = oy + n();
      } else if (C === 'Q') {
        const qx = ox + n();
        const qy = oy + n();
        c1x = x + ((qx - x) * 2) / 3;
        c1y = y + ((qy - y) * 2) / 3;
        c2x = qx;
        c2y = qy;
      } else {
        c1x = ox + n();
        c1y = oy + n();
        c2x = ox + n();
        c2y = oy + n();
      }
      const ex = ox + n();
      const ey = oy + n();
      if (C === 'Q') {
        c2x = ex + ((c2x - ex) * 2) / 3;
        c2y = ey + ((c2y - ey) * 2) / 3;
      }
      for (let k = 1; k <= 10; k++) {
        const t = k / 10;
        const u = 1 - t;
        pts.push(u * u * u * x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * ex, u * u * u * y + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * ey);
      }
      lcx = c2x;
      lcy = c2y;
      x = ex;
      y = ey;
      continue;
    } else {
      i++; // an unknown command's number
      continue;
    }
    lcx = x;
    lcy = y;
  }
  if (cur && (cur as Sub).pts.length >= 4) subs.push(cur);
  return subs;
}

// ------------------------------------------------------------------ shared

/** File units to millimetres, y up. */
interface Tx {
  ox: number;
  oy: number;
}
const X = (t: Tx, v: number) => (v - t.ox) * U;
const Y = (t: Tx, v: number) => -(v - t.oy) * U;
const mapPts = (t: Tx, p: number[]) => p.map((v, i) => (i % 2 ? Y(t, v) : X(t, v)));
const nums = (s: string | undefined) => (s ?? '').trim().split(/[\s,]+/).filter(Boolean).map(Number);
const f = (s: string | undefined, d = 0) => {
  const v = parseFloat(s ?? '');
  return Number.isFinite(v) ? v : d;
};

/** "#880000" → a colour that reads on a light and a dark background (very dark ones become the foreground). */
export function hexColor(s: string | undefined, dflt: number): number {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec((s ?? '').trim());
  if (!m) return dflt;
  let h = m[1];
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  const v = parseInt(h, 16);
  const r = v >> 16;
  const g = (v >> 8) & 255;
  const b = v & 255;
  const max = Math.max(r, g, b);
  if (max < 40) return -1;
  if (max >= 0x90) return v;
  const k = 0xc0 / max;
  const lift = (c: number) => Math.min(255, Math.round(0x30 + c * k * 0.75));
  return (lift(r) << 16) | (lift(g) << 8) | lift(b);
}

const noFill = (s: string | undefined) => !s || /^(none|transparent)$/i.test(s.trim()) || /^#?fff(fff)?$/i.test(s.trim());

/**
 * Several outlines (letters, a pour and its cut-outs) filled together: the viewer fills shapes of
 * one colour even-odd in one go, so each outline is its own shape and the holes stay open.
 */
function rings(o: Out, rs: number[][], color: number, layer: string) {
  for (const r of rs) area(o, r, color, layer, rs.length > 1 ? 1 : 4);
}

const readable = (deg: number) => {
  const d = ((deg % 360) + 360) % 360;
  return d > 90 && d <= 270;
};

// ------------------------------------------------------------------ schematics

const SL = { wires: 'Wires', buses: 'Buses', junctions: 'Junctions', labels: 'Net labels', power: 'Power flags', parts: 'Symbols', pins: 'Pins', names: 'Names', values: 'Values', notes: 'Notes', frame: 'Frame', info: 'Sheet names' };

/** Point size ("9pt", "7") to a cap height in millimetres (1 pt draws as 1.33 units). */
const capHeight = (size: string | undefined, dflt = 7) => {
  const v = parseFloat(size ?? '');
  return (Number.isFinite(v) && v > 0 ? v : dflt) * 1.333 * 0.7 * U;
};

function schText(o: Out, t: Tx, s: string, x: number, y: number, rot: number, anchor: string | undefined, size: string | undefined, color: number, layer: string, baseline: Label['baseline'] = 'alphabetic') {
  if (!s) return;
  let align: Label['align'] = anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left';
  let bl = baseline;
  let ang = -rot;
  if (readable(rot)) {
    ang += 180;
    align = align === 'left' ? 'right' : align === 'right' ? 'left' : 'center';
    bl = bl === 'alphabetic' || bl === 'bottom' ? 'top' : bl === 'top' ? 'bottom' : bl;
  }
  const h = capHeight(size);
  const lines = s.replace(/\\n/g, '\n').split('\n');
  const a = (ang * Math.PI) / 180;
  lines.forEach((part, i) => {
    const off = i * h * 1.5;
    text(o, { x: X(t, x) + off * Math.sin(a), y: Y(t, y) - off * Math.cos(a), height: h, rotation: a, text: decodeHtml(part), align, baseline: bl, color, layer });
  });
}

const decodeHtml = (s: string) => s.replace(/&(lt|gt|amp|quot|#39|nbsp);/g, (_m, e: string) => ({ lt: '<', gt: '>', amp: '&', quot: '"', '#39': "'", nbsp: ' ' })[e] ?? _m);

function drawPath(o: Out, t: Tx, d: string, color: number, layer: string, fill: string | undefined, strokeCol?: string) {
  const subs = parsePath(d);
  const solid = !noFill(fill);
  for (const s of subs) {
    const pts = mapPts(t, s.pts);
    if (solid && pts.length >= 6) area(o, pts, fill && strokeCol && fill.toLowerCase() === strokeCol.toLowerCase() ? color : hexColor(fill, color), layer, 1);
    line(o, pts, color, layer, s.closed);
  }
}

/** One drawing shape, inside a symbol or on the sheet. */
function schShape(o: Out, t: Tx, a: string[], layer: string): boolean {
  switch (a[0]) {
    case 'PL':
    case 'PG': {
      const p = nums(a[1]);
      if (p.length < 4) return true;
      const col = hexColor(a[2], -1);
      const pts = mapPts(t, p);
      if (a[0] === 'PG' && !noFill(a[5])) area(o, pts, a[5]?.toLowerCase() === a[2]?.toLowerCase() ? col : hexColor(a[5], col), layer, 1);
      line(o, pts, col, layer, a[0] === 'PG');
      return true;
    }
    case 'PT':
      drawPath(o, t, a[1] ?? '', hexColor(a[2], -1), layer, a[5], a[2]);
      return true;
    case 'A':
      drawPath(o, t, a[1] ?? '', hexColor(a[3], -1), layer, a[6], a[3]);
      return true;
    case 'R': {
      const x = f(a[1]);
      const y = f(a[2]);
      const w = f(a[5]);
      const h = f(a[6]);
      if (!(w > 0 && h > 0)) return true;
      const col = hexColor(a[7], -1);
      const pts = mapPts(t, [x, y, x + w, y, x + w, y + h, x, y + h]);
      if (!noFill(a[10])) area(o, pts, a[10]?.toLowerCase() === a[7]?.toLowerCase() ? col : hexColor(a[10], col), layer, 1);
      line(o, pts, col, layer, true);
      return true;
    }
    case 'E': {
      const col = hexColor(a[5], -1);
      const rx = f(a[3]);
      const ry = f(a[4], rx);
      const p: number[] = [];
      for (let i = 0; i < 32; i++) p.push(f(a[1]) + rx * Math.cos((i / 32) * Math.PI * 2), f(a[2]) + ry * Math.sin((i / 32) * Math.PI * 2));
      const pts = mapPts(t, p);
      if (!noFill(a[8])) area(o, pts, a[8]?.toLowerCase() === a[5]?.toLowerCase() ? col : hexColor(a[8], col), layer, 1);
      line(o, pts, col, layer, true);
      return true;
    }
    case 'T': {
      if (a[13] === '0') return true;
      const mark = a[1];
      const lay = mark === 'P' ? SL.names : mark === 'N' ? SL.values : layer;
      const base = a[10] === 'middle' || a[10] === 'central' ? 'middle' : a[10] === 'hanging' || a[10] === 'text-before-edge' ? 'top' : 'alphabetic';
      schText(o, t, a[12] ?? '', f(a[2]), f(a[3]), f(a[4]), a[14], a[7], hexColor(a[5], -1), lay, base);
      return true;
    }
    case 'P':
      return true; // handled by the caller (needs the whole "^^" record)
  }
  return false;
}

/** A pin: its line, name, number, the inversion dot and clock mark. */
function schPin(o: Out, t: Tx, rec: string) {
  const seg = rec.split('^^').map((s) => s.split('~'));
  if (seg[0][1] === 'none') return;
  const [path, col] = seg[2] ?? [];
  drawPath(o, t, path ?? '', hexColor(col, 0x880000), SL.pins, undefined);
  for (const k of [3, 4]) {
    const p = seg[k];
    if (!p || p[0] !== '1' || !p[4]) continue;
    schText(o, t, p[4], f(p[1]), f(p[2]), f(p[3]), p[5], p[7], hexColor(p[8], -1), SL.pins, 'middle');
  }
  const dot = seg[5];
  if (dot && dot[0] === '1') line(o, mapPts(t, circlePts(f(dot[1]), f(dot[2]), 3, 16)), hexColor(col, 0x880000), SL.pins, true);
  const clock = seg[6];
  if (clock && clock[0] === '1') drawPath(o, t, clock[1] ?? '', hexColor(col, 0x880000), SL.pins, undefined);
}

function schSheet(shapes: string[]): Out {
  const o = newOut();
  addLayer(o, SL.frame, 0x880000);
  for (const name of [SL.wires, SL.buses, SL.junctions, SL.labels, SL.power, SL.parts, SL.pins, SL.names, SL.values, SL.notes]) addLayer(o, name, -1);
  const t: Tx = { ox: 0, oy: 0 };
  for (const shape of shapes) {
    const parts = shape.split('#@$');
    const a = parts[0].split('~');
    o.count++;
    switch (a[0]) {
      case 'LIB': {
        const frame = /~frame_lib/.test(parts[0]);
        const layer = frame ? SL.frame : SL.parts;
        for (const p of parts.slice(1)) {
          const b = p.split('~');
          if (b[0] === 'P') schPin(o, t, p);
          else if (frame && b[0] === 'T') b[13] !== '0' && schText(o, t, b[12] ?? '', f(b[2]), f(b[3]), f(b[4]), b[14], b[7], hexColor(b[5], -1), SL.frame, b[10] === 'middle' ? 'middle' : 'alphabetic');
          else if (!schShape(o, t, b, layer)) skip(o, `symbol ${b[0]}`);
        }
        break;
      }
      case 'W':
      case 'B': {
        const p = nums(a[1]);
        const pts = mapPts(t, p);
        if (a[0] === 'B') stroke(o, pts, 0.35, hexColor(a[2], 0x0000ff), SL.buses);
        else line(o, pts, hexColor(a[2], 0x0099ff), SL.wires);
        break;
      }
      case 'BE': {
        const p = [f(a[2]), f(a[3]), f(a[4]), f(a[5])];
        line(o, mapPts(t, p), 0x0099ff, SL.wires);
        break;
      }
      case 'J': {
        const r = Math.max(f(a[3], 2.5), 1.5);
        area(o, mapPts(t, circlePts(f(a[1]), f(a[2]), r, 16)), hexColor(a[4], 0xcc0000), SL.junctions, 1);
        break;
      }
      case 'O':
        drawPath(o, t, a[4] ?? '', hexColor(a[5], 0xff0000), SL.wires, undefined);
        break;
      case 'N':
        schText(o, t, a[5] ?? '', f(a[8], f(a[1])), f(a[9], f(a[2])), f(a[3]), a[7], a[11], hexColor(a[4], -1), SL.labels);
        break;
      case 'F': {
        const seg = parts[0].split('^^');
        const head = seg[0].split('~');
        const name = (seg[2] ?? '').split('~');
        const layer = head[1] === 'part_netLabel_netPort' || /netPort|netLabel_[A-Z]*Port/i.test(head[1]) ? SL.labels : SL.power;
        for (const s of seg.slice(3)) {
          const b = s.split('~');
          if (!schShape(o, t, b, layer)) skip(o, `flag ${b[0]}`);
        }
        if (name[6] !== '0') schText(o, t, name[0] ?? '', f(name[2]), f(name[3]), f(name[4]), name[5], name[8], hexColor(name[1], -1), layer);
        break;
      }
      case 'P':
        schPin(o, t, parts[0]);
        break;
      case 'I':
      case 'Pimage':
        skip(o, 'picture');
        break;
      case 'AR':
        // An arrowhead on a line: its outline is the path in field 6.
        drawPath(o, t, a[6] ?? '', hexColor(a[7], -1), SL.notes, a[7]);
        break;
      default:
        if (!schShape(o, t, a, SL.notes)) skip(o, a[0] || 'shape');
    }
  }
  for (const k of [...o.layers.keys()]) if (!o.prims.some((p) => p.layer === k)) o.layers.delete(k);
  return o;
}

/** Sheets side by side, each named above its top-left corner. */
function combineSheets(sheets: { title: string; o: Out }[]): Built {
  if (sheets.length === 1) return finish(sheets[0].o, 'schematic');
  const all = newOut();
  let x0 = 0;
  for (const { title, o } of sheets) {
    const b = finish(o, 'schematic').bounds;
    if (!b) continue;
    const dx = x0 - b.minX;
    for (const p of o.prims) {
      if (p.kind === 'poly') all.prims.push({ ...p, pts: p.pts.map((v, i) => (i % 2 ? v : v + dx)) });
      else all.prims.push({ ...p, x: p.x + dx });
    }
    for (const [k, v] of o.layers) addLayer(all, k, v.color, v.visible);
    for (const [k, v] of o.skipped) all.skipped.set(k, (all.skipped.get(k) ?? 0) + v);
    all.count += o.count;
    addLayer(all, SL.info, -1);
    const th = Math.max(2, Math.min(5, (b.maxY - b.minY) * 0.04));
    text(all, { x: x0, y: b.maxY + th, height: th, rotation: 0, text: title, align: 'left', baseline: 'bottom', color: -1, layer: SL.info });
    x0 += b.maxX - b.minX + 40;
  }
  return finish(all, 'schematic');
}

// ------------------------------------------------------------------ boards

const PCB_NAMES: Record<string, string> = {
  1: 'Top Layer', 2: 'Bottom Layer', 3: 'Top Silkscreen', 4: 'Bottom Silkscreen', 5: 'Top Paste', 6: 'Bottom Paste', 7: 'Top Solder Mask', 8: 'Bottom Solder Mask', 9: 'Ratlines', 10: 'Board Outline', 11: 'Multi-Layer', 12: 'Document', 13: 'Top Assembly', 14: 'Bottom Assembly', 15: 'Mechanical', 19: '3D Model', 99: 'Component Shape', 100: 'Lead Shape', 101: 'Component Marking',
};
const PCB_COLORS: Record<string, number> = { 1: 0xff0000, 2: 0x0000ff, 3: 0xffcc00, 4: 0x66cc33, 5: 0x808080, 6: 0x800000, 7: 0x800080, 8: 0xaa00ff, 10: 0xff00ff, 11: 0xc0c0c0, 12: 0xffffff, 13: 0x33cc99, 14: 0x5555ff, 15: 0xf022f0, 99: 0x00cccc, 100: 0xcc9999, 101: 0x66ffcc };
const SHOWN_IDS = new Set(['1', '2', '3', '4', '10', '11']);

function pcbRank(name: string): number {
  const order = ['Board Outline', 'Bottom Layer', 'Bottom Paste', 'Bottom Solder Mask', 'Bottom Silkscreen', 'Bottom Assembly'];
  const i = order.indexOf(name);
  if (i >= 0) return i;
  if (/^Inner/.test(name)) return 10;
  return { 'Top Layer': 20, 'Top Paste': 21, 'Top Solder Mask': 22, 'Top Silkscreen': 23, 'Multi-Layer': 24, Vias: 25, 'Pad numbers': 40, Holes: 50 }[name] ?? 30;
}

interface Board {
  o: Out;
  t: Tx;
  names: Map<string, { name: string; color: number }>;
  holes: number[][];
}

function layerOf(b: Board, id: string): string {
  let L = b.names.get(id);
  if (!L) {
    const inner = /^(\d+)$/.test(id) && +id >= 21 && +id <= 52 ? `Inner ${+id - 20}` : null;
    L = { name: PCB_NAMES[id] ?? inner ?? `Layer ${id}`, color: PCB_COLORS[id] ?? 0x999966 };
    b.names.set(id, L);
  }
  addLayer(b.o, L.name, L.color, SHOWN_IDS.has(id));
  return L.name;
}
const colOf = (b: Board, name: string) => b.o.layers.get(name)?.color ?? 0x808080;

function pcbPad(b: Board, a: string[]) {
  const { o, t } = b;
  const shape = a[1];
  const cx = f(a[2]);
  const cy = f(a[3]);
  const w = f(a[4]);
  const h = f(a[5]);
  const layer = layerOf(b, a[6] || '11');
  const col = colOf(b, layer);
  const pts = nums(a[10]);
  if ((shape === 'RECT' || shape === 'POLYGON') && pts.length >= 6) area(o, mapPts(t, pts), col, layer);
  else if (shape === 'OVAL' && pts.length >= 4 && Math.abs(w - h) > 1e-6) area(o, capsule(X(t, pts[0]), Y(t, pts[1]), X(t, pts[2]), Y(t, pts[3]), Math.min(w, h) * U), col, layer);
  else if (shape === 'RECT') {
    const r = (f(a[11]) * Math.PI) / 180;
    const c = Math.cos(r);
    const s = Math.sin(r);
    const p: number[] = [];
    for (const [u, v] of [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]) p.push(cx + u * c - v * s, cy + u * s + v * c);
    area(o, mapPts(t, p), col, layer);
  } else area(o, circlePts(X(t, cx), Y(t, cy), (Math.max(w, h) * U) / 2, 24), col, layer);
  // The hole: round, or a slot between two points.
  const hr = f(a[9]);
  if (hr > 0) {
    const slot = nums(a[14]);
    if (f(a[13]) > 0 && slot.length >= 4) b.holes.push(capsule(X(t, slot[0]), Y(t, slot[1]), X(t, slot[2]), Y(t, slot[3]), hr * 2 * U));
    else b.holes.push(circlePts(X(t, cx), Y(t, cy), hr * U, 16));
  }
  const num = a[8];
  if (num && w > 0 && h > 0) {
    addLayer(o, 'Pad numbers', 0xffffff, true);
    const size = Math.min(w, h) * U * 0.45;
    text(o, { x: X(t, cx), y: Y(t, cy), height: Math.min(size, 1.2), rotation: 0, text: num, align: 'center', baseline: 'middle', color: 0xffffff, layer: 'Pad numbers' });
  }
}

function pcbShape(b: Board, a: string[]) {
  const { o, t } = b;
  switch (a[0]) {
    case 'TRACK': {
      const layer = layerOf(b, a[2]);
      stroke(o, mapPts(t, nums(a[4])), f(a[1]) * U, colOf(b, layer), layer);
      return;
    }
    case 'ARC': {
      const layer = layerOf(b, a[2]);
      for (const s of parsePath(a[4] ?? '')) stroke(o, mapPts(t, s.pts), f(a[1]) * U, colOf(b, layer), layer);
      return;
    }
    case 'CIRCLE': {
      const layer = layerOf(b, a[5]);
      const p = circlePts(X(t, f(a[1])), Y(t, f(a[2])), f(a[3]) * U, 48);
      stroke(o, [...p, p[0], p[1]], f(a[4]) * U, colOf(b, layer), layer);
      return;
    }
    case 'RECT': {
      const layer = layerOf(b, a[5]);
      const x = f(a[1]);
      const y = f(a[2]);
      const w = f(a[3]);
      const h = f(a[4]);
      const pts = mapPts(t, [x, y, x + w, y, x + w, y + h, x, y + h]);
      if (a[9] !== 'none') area(o, pts, colOf(b, layer), layer);
      else stroke(o, [...pts, pts[0], pts[1]], f(a[8]) * U, colOf(b, layer), layer);
      return;
    }
    case 'SOLIDREGION': {
      const kind = (a[4] ?? '').toLowerCase();
      const rs = parsePath(a[3] ?? '').map((s) => mapPts(t, s.pts));
      if (!rs.length) return;
      if (kind === 'npth' || (a[1] === '11' && kind !== 'cutout')) {
        for (const r of rs) b.holes.push(r);
        return;
      }
      if (kind === 'cutout') return;
      const layer = layerOf(b, a[1]);
      rings(o, rs, colOf(b, layer), layer);
      return;
    }
    case 'COPPERAREA': {
      const layer = layerOf(b, a[2]);
      const col = colOf(b, layer);
      let fills: string[][] = [];
      try {
        const v = JSON.parse(a[10] || '[]');
        if (Array.isArray(v)) fills = v.filter(Array.isArray);
      } catch {
        /* no fill stored */
      }
      const drawn = fills.filter((poly) => poly.length);
      if (!drawn.length) {
        for (const s of parsePath(a[4] ?? '')) area(o, mapPts(t, s.pts), col, layer, 2);
        return;
      }
      for (const poly of drawn) {
        rings(o, poly.flatMap((d) => parsePath(String(d))).map((s) => mapPts(t, s.pts)), col, layer);
      }
      return;
    }
    case 'VIA': {
      const cx = X(t, f(a[1]));
      const cy = Y(t, f(a[2]));
      addLayer(o, 'Vias', 0xc0c0c0, true);
      area(o, circlePts(cx, cy, (f(a[3]) * U) / 2, 16), 0xc0c0c0, 'Vias');
      if (f(a[5]) > 0) b.holes.push(circlePts(cx, cy, f(a[5]) * U, 12));
      return;
    }
    case 'HOLE':
      b.holes.push(circlePts(X(t, f(a[1])), Y(t, f(a[2])), f(a[3]) * U, 24));
      return;
    case 'PAD':
      pcbPad(b, a);
      return;
    case 'TEXT': {
      if (a[12] === 'none') return;
      const layer = layerOf(b, a[7]);
      const col = colOf(b, layer);
      const subs = parsePath(a[11] ?? '');
      if (subs.length && a[14]) {
        // A TrueType text: the path is the letters' outlines.
        for (const s of subs) area(o, mapPts(t, s.pts), col, layer, 1);
      } else if (subs.length) for (const s of subs) stroke(o, mapPts(t, s.pts), f(a[4]) * U, col, layer);
      else {
        const rot = f(a[5]);
        text(o, { x: X(t, f(a[2])), y: Y(t, f(a[3])), height: f(a[9]) * U * 0.7, rotation: (-rot * Math.PI) / 180, text: a[10] ?? '', align: 'left', baseline: 'alphabetic', color: col, layer });
      }
      return;
    }
    case 'SVGNODE': {
      try {
        const n = JSON.parse(a[1] ?? '{}') as { layerid?: string; attrs?: Record<string, string> };
        if (!n.layerid || n.layerid === '19' || !n.attrs?.d) return;
        const layer = layerOf(b, n.layerid);
        for (const s of parsePath(n.attrs.d)) area(o, mapPts(t, s.pts), colOf(b, layer), layer, 1);
      } catch {
        skip(o, 'picture');
      }
      return;
    }
    case 'DIMENSION': {
      const layer = layerOf(b, a[1]);
      for (const s of parsePath(a[2] ?? '')) stroke(o, mapPts(t, s.pts), f(a[7], 0.4) * U, colOf(b, layer), layer);
      return;
    }
    case 'LIB':
      return;
  }
  skip(o, a[0] || 'shape');
}

function buildBoard(doc: Doc): Built {
  const o = newOut();
  const head = (doc.head ?? {}) as Record<string, unknown>;
  const b: Board = { o, t: { ox: f(String(head.x ?? 0)), oy: f(String(head.y ?? 0)) }, names: new Map(), holes: [] };
  for (const l of (doc.layers ?? []) as string[]) {
    const p = String(l).split('~');
    if (!p[0] || !PCB_NAMES[p[0]] && !/^\d+$/.test(p[0])) continue;
    const inner = +p[0] >= 21 && +p[0] <= 52 ? (p[1] && !/^Inner\d+$/.test(p[1]) ? p[1] : `Inner ${+p[0] - 20}`) : null;
    b.names.set(p[0], { name: PCB_NAMES[p[0]] ?? inner ?? p[1], color: hexColor(p[2], PCB_COLORS[p[0]] ?? 0x999966) });
  }
  for (const shape of (doc.shape ?? []) as string[]) {
    o.count++;
    if (shape.startsWith('LIB~')) for (const p of shape.split('#@$').slice(1)) pcbShape(b, p.split('~'));
    else pcbShape(b, shape.split('~'));
  }
  for (const h of b.holes) area(o, h, 0, 'Holes', 3);
  if (b.holes.length) addLayer(o, 'Holes', 0, true);
  const order = [...o.layers.keys()].sort((x, y) => pcbRank(x) - pcbRank(y));
  const pos = new Map(order.map((n, i) => [n, i]));
  o.prims.sort((p, q) => (pos.get(p.layer) ?? 0) - (pos.get(q.layer) ?? 0));
  o.layers = new Map(order.map((n) => [n, o.layers.get(n)!]));
  // A footprint on its own: every layer it uses is shown.
  if (String(head.docType) === '4') for (const v of o.layers.values()) v.visible = true;
  return finish(o, 'board');
}

// ------------------------------------------------------------------ documents

interface Doc {
  head?: { docType?: string | number; [k: string]: unknown };
  docType?: string | number;
  shape?: string[];
  layers?: string[];
  schematics?: { title?: string; dataStr?: Doc | string }[];
  title?: string;
  dataStr?: Doc | string;
  result?: Doc;
}

export type EasyedaKind = 'schematic' | 'symbol' | 'board' | 'footprint';
export const EASYEDA_KIND_NAME: Record<EasyedaKind, string> = { schematic: 'EasyEDA schematic', symbol: 'EasyEDA symbol', board: 'EasyEDA PCB', footprint: 'EasyEDA footprint' };

/** The editor document, out of the envelopes the EasyEDA server and the LCSC parts API wrap it in. */
function unwrap(d: Doc): Doc {
  for (let i = 0; i < 3; i++) {
    if (d.result && typeof d.result === 'object') d = d.result;
    else if (!d.head && !d.schematics && d.dataStr) d = typeof d.dataStr === 'string' ? (JSON.parse(d.dataStr) as Doc) : d.dataStr;
    else break;
  }
  return d;
}

const docTypeOf = (d: Doc) => String(d.head?.docType ?? d.docType ?? '');

/** Is this JSON text an EasyEDA Standard document? (From its first few kilobytes.) */
export function looksEasyeda(head: string): boolean {
  return /"editorVersion"\s*:/.test(head) && /"docType"\s*:/.test(head) && /^\s*\{/.test(head);
}

export function easyedaKind(d: Doc): EasyedaKind | null {
  const t = docTypeOf(d);
  return t === '1' || t === '5' ? 'schematic' : t === '2' || t === '18' ? 'symbol' : t === '3' || t === '14' ? 'board' : t === '4' ? 'footprint' : null;
}

export function parseEasyeda(bytes: Uint8Array): Doc {
  let s = new TextDecoder('utf-8').decode(bytes);
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  return unwrap(JSON.parse(s) as Doc);
}

export function buildEasyeda(bytes: Uint8Array): Built {
  const doc = parseEasyeda(bytes);
  const kind = easyedaKind(doc);
  if (!kind) throw new Error('This JSON file is not an EasyEDA schematic, symbol, board or footprint.');
  if (kind === 'board' || kind === 'footprint') return buildBoard(doc);
  if (docTypeOf(doc) === '5') {
    const sheets = (doc.schematics ?? []).map((s, i) => {
      const d = typeof s.dataStr === 'string' ? (JSON.parse(s.dataStr) as Doc) : (s.dataStr ?? {});
      return { title: s.title || `Sheet ${i + 1}`, o: schSheet((d.shape ?? []) as string[]) };
    });
    if (!sheets.length) throw new Error('This EasyEDA schematic has no sheets.');
    return combineSheets(sheets);
  }
  const o = schSheet((doc.shape ?? []) as string[]);
  if (kind === 'symbol') for (const v of o.layers.values()) v.visible = true;
  return finish(o, 'schematic');
}
