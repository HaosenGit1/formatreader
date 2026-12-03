/**
 * Altium Designer circuit boards (.PcbDoc) and footprint libraries (.PcbLib), turned into what the
 * CAD viewer draws, in millimetres (y up): tracks, arcs, pads of every shape, vias, fills, copper
 * regions and poured polygons, texts, the board outline, holes — every Altium layer a toggle.
 * Each kind of object has its own stream of binary records ("Tracks6/Data", "Pads6/Data" …); a
 * record is a type byte, then sub-records (a 4-byte length, then the bytes). Lengths are in
 * 1/10000 mil. Text-style records ("|KEY=VALUE|") describe the board and its components.
 */
import type { Built } from './build';
import { addLayer, area, capsule, circlePts, finish, line, newOut, skip, stroke, text, type Out } from './eda-draw';
import { parseProps, readRecords, streamOf, type AltiumKind, type Rec } from './altium';
import type { Ole } from './ole';

const MM = 0.00000254; // 1/10000 mil in mm
const latin1 = new TextDecoder('latin1');
const utf16 = new TextDecoder('utf-16le');

// ------------------------------------------------------------------ layers

const COPPER_TOP = 1;
const COPPER_BOTTOM = 32;
const MULTI = 74;

function defaultLayerName(id: number): string {
  if (id === 1) return 'Top Layer';
  if (id === 32) return 'Bottom Layer';
  if (id >= 2 && id <= 31) return `Mid-Layer ${id - 1}`;
  if (id >= 39 && id <= 54) return `Internal Plane ${id - 38}`;
  if (id >= 57 && id <= 72) return `Mechanical ${id - 56}`;
  const other: Record<number, string> = {
    33: 'Top Overlay', 34: 'Bottom Overlay', 35: 'Top Paste', 36: 'Bottom Paste', 37: 'Top Solder', 38: 'Bottom Solder',
    55: 'Drill Guide', 56: 'Keep-Out Layer', 73: 'Drill Drawing', 74: 'Multi-Layer',
  };
  if (other[id]) return other[id];
  // Altium 19+ ("V7") numbers: copper 0x0100xxxx, mechanical 0x0102xxxx, others 0x0103xxxx.
  if (id >= 0x01000000 && id < 0x01010000) return (id & 0xffff) === 1 ? 'Top Layer' : (id & 0xffff) === 0xffff ? 'Bottom Layer' : `Mid-Layer ${(id & 0xffff) - 1}`;
  if (id >= 0x01020000 && id < 0x01030000) return `Mechanical ${id & 0xffff}`;
  if (id >= 0x01030000 && id < 0x01040000) return { 6: 'Top Overlay', 7: 'Bottom Overlay', 8: 'Top Paste', 9: 'Bottom Paste', 10: 'Top Solder', 11: 'Bottom Solder', 12: 'Drill Guide', 13: 'Keep-Out Layer', 14: 'Drill Drawing', 15: 'Multi-Layer' }[id & 0xffff] ?? `Layer ${id}`;
  return `Layer ${id}`;
}

/** Altium's own default layer colours. */
function layerColor(id: number, name: string): number {
  if (id === 1 || name === 'Top Layer') return 0xff2020;
  if (id === 32 || name === 'Bottom Layer') return 0x2040ff;
  if (/^Mid-Layer/.test(name)) return [0xbcbc28, 0x2ea52e, 0x9a3fbf, 0x00a0a0, 0xc06000, 0x6080c0][(id - 2) % 6];
  if (/^Internal Plane/.test(name)) return [0x2ea52e, 0xbcbc28, 0x9a3fbf, 0x00a0a0][(id - 39) % 4];
  if (name === 'Top Overlay') return 0xe0c800;
  if (name === 'Bottom Overlay') return 0x909020;
  if (/Paste/.test(name)) return 0x909090;
  if (name === 'Top Solder') return 0xa040a0;
  if (name === 'Bottom Solder') return 0xd040d0;
  if (name === 'Keep-Out Layer') return 0xd030d0;
  if (name === 'Multi-Layer') return 0xa0a0a0;
  if (/^Mechanical/.test(name)) return [0xc030c0, 0x30a0a0, 0xa06030, 0x6060c0][(parseInt(name.slice(11), 10) - 1) % 4 || 0] ?? 0xc030c0;
  return 0x808080;
}

/** Shown at first: the outer copper, overlays, board shape, keep-out, mechanical 1; the rest are a click away. */
const SHOWN = /^(Top Layer|Bottom Layer|Top Overlay|Bottom Overlay|Multi-Layer|Keep-Out Layer|Mechanical 1|Board outline|Vias|Holes|Pad numbers)$/;

/** Drawing order: bottom things first, so the top side ends up on top. */
function rank(name: string): number {
  const order = ['Board outline', 'Bottom Layer', 'Bottom Paste', 'Bottom Solder', 'Bottom Overlay'];
  const i = order.indexOf(name);
  if (i >= 0) return i;
  if (/^Internal Plane/.test(name)) return 10;
  if (/^Mid-Layer/.test(name)) return 11;
  return { 'Top Layer': 20, 'Top Paste': 21, 'Top Solder': 22, 'Top Overlay': 23, 'Multi-Layer': 24, Vias: 25, 'Keep-Out Layer': 26, 'Pad numbers': 40, Holes: 50 }[name] ?? 30;
}

// ------------------------------------------------------------------ binary reader

class Reader {
  p = 0;
  end: number;
  dv: DataView;
  constructor(public b: Uint8Array) {
    this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    this.end = b.length;
  }
  get left() {
    return this.b.length - this.p;
  }
  u8() {
    return this.b[this.p++];
  }
  u16() {
    return (this.p += 2), this.dv.getUint16(this.p - 2, true);
  }
  i32() {
    return (this.p += 4), this.dv.getInt32(this.p - 4, true);
  }
  u32() {
    return (this.p += 4), this.dv.getUint32(this.p - 4, true);
  }
  f64() {
    return (this.p += 8), this.dv.getFloat64(this.p - 8, true);
  }
  mm() {
    return this.i32() * MM;
  }
  skip(n: number) {
    this.p += n;
  }
  /** A sub-record: returns its end. */
  sub(): number {
    const n = this.u32();
    this.end = this.p + n;
    return n;
  }
  toEnd() {
    this.p = this.end;
  }
  str8() {
    const n = this.u8();
    const s = latin1.decode(this.b.subarray(this.p, this.p + n));
    this.p += n;
    return s;
  }
  props(): Rec {
    const n = this.u32() & 0xffffff;
    const s = latin1.decode(this.b.subarray(this.p, this.p + n)).replace(/\0$/, '');
    this.p += n;
    return parseProps(s);
  }
}

// ------------------------------------------------------------------ records

interface Prim {
  type: number;
  layer: number;
  component: number;
  polygon: number;
  /** Footprint-local items in a library don't care; on a board, a pad's or text's owner. */
  rec: Record<string, unknown>;
}

/** Reads one record of any of the board's binary kinds; returns null at a record it doesn't know. */
function readPrim(r: Reader, strings: Map<number, string>): Prim | null {
  const type = r.u8();
  try {
    switch (type) {
      case 4: {
        // track
        r.sub();
        const layer6 = r.u8();
        r.skip(2);
        const net = r.u16();
        const polygon = r.u16();
        const component = r.u16();
        r.skip(4);
        const x0 = r.mm(), y0 = r.mm(), x1 = r.mm(), y1 = r.mm();
        const width = r.mm();
        r.skip(3);
        let layer = layer6;
        if (r.end - r.p >= 9) {
          r.skip(5);
          layer = v7(layer6, r.u32());
        }
        r.toEnd();
        return { type, layer, component, polygon, rec: { x0, y0, x1, y1, width, net } };
      }
      case 1: {
        // arc
        r.sub();
        const layer6 = r.u8();
        r.skip(2);
        const net = r.u16();
        const polygon = r.u16();
        const component = r.u16();
        r.skip(4);
        const cx = r.mm(), cy = r.mm();
        const radius = r.mm();
        const a0 = r.f64(), a1 = r.f64();
        const width = r.mm();
        r.skip(2);
        let layer = layer6;
        if (r.end - r.p >= 9) {
          r.skip(5);
          layer = v7(layer6, r.u32());
        }
        r.toEnd();
        return { type, layer, component, polygon, rec: { cx, cy, radius, a0, a1, width, net } };
      }
      case 2: {
        // pad
        r.sub();
        const name = r.str8();
        r.toEnd();
        for (let i = 0; i < 3; i++) (r.sub(), r.toEnd());
        const len5 = r.sub();
        if (len5 < 110) return (r.toEnd(), null);
        const layer = r.u8();
        r.skip(2);
        const net = r.u16();
        r.skip(2);
        const component = r.u16();
        r.skip(4);
        const x = r.mm(), y = r.mm();
        const top = [r.mm(), r.mm()];
        const mid = [r.mm(), r.mm()];
        const bot = [r.mm(), r.mm()];
        const hole = r.mm();
        const shapes = [r.u8(), r.u8(), r.u8()];
        const rot = r.f64();
        const plated = r.u8() !== 0;
        r.skip(1);
        const mode = r.u8();
        r.toEnd();
        // Sub-record 6: per-layer sizes, hole shape, rounded corners.
        let holeShape = 0;
        let slot = 0;
        let slotRot = 0;
        let altTop = 0;
        let radiusPct = 0;
        const len6 = r.left >= 4 ? r.sub() : 0;
        if (len6 >= 596) {
          r.skip(29 * 4 * 2 + 29 + 1);
          holeShape = r.u8();
          slot = r.mm();
          slotRot = r.f64();
          r.skip(32 * 4 * 2 + 1);
          altTop = r.u8();
          r.skip(31);
          radiusPct = r.u8();
        }
        if (len6) r.toEnd();
        return { type, layer, component, polygon: 0xffff, rec: { name, x, y, top, mid, bot, hole, shapes, rot, plated, mode, holeShape, slot, slotRot, altTop, radiusPct, net } };
      }
      case 3: {
        // via
        r.sub();
        r.skip(3);
        const net = r.u16();
        r.skip(2);
        const component = r.u16();
        r.skip(4);
        const x = r.mm(), y = r.mm();
        const d = r.mm();
        const hole = r.mm();
        const from = r.u8();
        const to = r.u8();
        r.toEnd();
        return { type, layer: MULTI, component, polygon: 0xffff, rec: { x, y, d, hole, from, to, net } };
      }
      case 6: {
        // fill (a rotated rectangle)
        r.sub();
        const layer6 = r.u8();
        r.skip(2);
        const net = r.u16();
        r.skip(2);
        const component = r.u16();
        r.skip(4);
        const x0 = r.mm(), y0 = r.mm(), x1 = r.mm(), y1 = r.mm();
        const rot = r.f64();
        let layer = layer6;
        if (r.end - r.p >= 9) {
          r.skip(5);
          layer = v7(layer6, r.u32());
        }
        r.toEnd();
        return { type, layer, component, polygon: 0xffff, rec: { x0, y0, x1, y1, rot, net } };
      }
      case 5: {
        // text
        const len1 = r.sub();
        const layer6 = r.u8();
        r.skip(6);
        const component = r.u16();
        r.skip(4);
        const x = r.mm(), y = r.mm();
        const height = r.mm();
        r.skip(2);
        const rot = r.f64();
        const mirrored = r.u8() !== 0;
        const strokeW = r.mm();
        let isComment = false;
        let isDesignator = false;
        let wide = -1;
        let layer = layer6;
        let truetype = false;
        let frame: [number, number] | null = null;
        if (len1 >= 123) {
          isComment = r.u8() !== 0;
          isDesignator = r.u8() !== 0;
          r.skip(1);
          truetype = r.u8() === 1;
          r.skip(2 + 64 + 1 + 4);
          wide = r.u32();
          r.skip(4 + 1);
          const fw = r.mm();
          const fh = r.mm();
          if (fw > 0 && fh > 0) frame = [fw, fh];
          r.skip(1 + 4);
          if (r.end - r.p >= 93) {
            r.skip(8 + 8 + 4 + 1 + 1 + 1 + 1 + 64 + 1);
            layer = v7(layer6, r.u32());
          }
        }
        r.toEnd();
        r.sub();
        const legacy = r.str8();
        r.toEnd();
        const s = (strings.get(wide) ?? legacy).replace(/\r\n/g, '\n');
        return { type, layer, component, polygon: 0xffff, rec: { x, y, height, rot, mirrored, strokeW, isComment, isDesignator, text: s, truetype, frame } };
      }
      case 11: {
        // region (copper, cut-out, polygon fill …); "extended" outlines are read by the caller's flag
        r.sub();
        const layer6 = r.u8();
        r.skip(2);
        const net = r.u16();
        const polygon = r.u16();
        const component = r.u16();
        r.skip(5);
        const holeCount = r.u16();
        r.skip(2);
        const props = r.props();
        return { type, layer: layer6, component, polygon, rec: { net, holeCount, props } };
      }
      case 12: {
        // 3D body: nothing to draw in 2D
        r.sub();
        r.toEnd();
        return { type, layer: 0, component: 0xffff, polygon: 0xffff, rec: {} };
      }
    }
  } catch {
    /* fall through */
  }
  return null;
}

function v7(l6: number, l7: number): number {
  // Mechanical 17+ only exist as "V7" numbers.
  return l7 >= 0x01020011 && l7 <= 0x0102ffff ? l7 : l6;
}

/** A region's outline and holes (regions are read in two forms: plain points, or points with arcs). */
function readRegionShape(r: Reader, extended: boolean, holeCount: number): { outline: number[]; holes: number[][] } {
  const outline: number[] = [];
  let n = r.u32();
  if (extended) {
    n++;
    for (let i = 0; i < n; i++) {
      const round = r.u8() !== 0;
      const x = r.mm(), y = r.mm();
      const cx = r.mm(), cy = r.mm();
      const rad = r.mm();
      const a0 = r.f64(), a1 = r.f64();
      if (round && rad > 0) outline.push(...arcPts(cx, cy, rad, a0, a1, x, y));
      else outline.push(x, y);
    }
  } else for (let i = 0; i < n; i++) outline.push(r.f64() * MM, r.f64() * MM);
  const holes: number[][] = [];
  for (let k = 0; k < holeCount; k++) {
    const m = r.u32();
    const h: number[] = [];
    for (let i = 0; i < m; i++) h.push(r.f64() * MM, r.f64() * MM);
    holes.push(h);
  }
  return { outline, holes };
}

/** An arc's points from a0 to a1 (degrees, anticlockwise), started at whichever end is nearest (x, y). */
function arcPts(cx: number, cy: number, rad: number, a0: number, a1: number, x?: number, y?: number): number[] {
  let sweep = a1 - a0;
  if (sweep <= 0) sweep += 360;
  const n = Math.max(4, Math.ceil((sweep / 360) * 64));
  const pts: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = ((a0 + (sweep * i) / n) * Math.PI) / 180;
    pts.push(cx + rad * Math.cos(a), cy + rad * Math.sin(a));
  }
  if (x !== undefined && y !== undefined) {
    const dStart = Math.hypot(pts[0] - x, pts[1] - y);
    const dEnd = Math.hypot(pts[pts.length - 2] - x, pts[pts.length - 1] - y);
    if (dEnd < dStart) {
      const rev: number[] = [];
      for (let i = pts.length - 2; i >= 0; i -= 2) rev.push(pts[i], pts[i + 1]);
      return rev;
    }
  }
  return pts;
}

// ------------------------------------------------------------------ drawing

interface Board {
  o: Out;
  names: Map<number, string>;
  holes: number[][];
}

function layerOf(b: Board, id: number): string {
  const name = b.names.get(id) ?? defaultLayerName(id);
  if (!b.o.layers.has(name)) addLayer(b.o, name, layerColor(id, name), SHOWN.test(name));
  return name;
}

/** A pad's outline on one layer: round / oval, rectangle, octagon, rounded rectangle. */
function padOutline(x: number, y: number, w: number, h: number, shape: number, rot: number, radiusPct: number, alt: number): number[] {
  let local: number[];
  if (shape === 1 && alt !== 9) {
    if (Math.abs(w - h) < 1e-6) local = circlePts(0, 0, w / 2, 32);
    else {
      const r = Math.min(w, h) / 2;
      local = w > h ? capsule(-(w / 2 - r), 0, w / 2 - r, 0, 2 * r) : capsule(0, -(h / 2 - r), 0, h / 2 - r, 2 * r);
    }
  } else if (shape === 3) {
    const c = Math.min(w, h) / 4;
    const a = w / 2;
    const bb = h / 2;
    local = [-a + c, -bb, a - c, -bb, a, -bb + c, a, bb - c, a - c, bb, -a + c, bb, -a, bb - c, -a, -bb + c];
  } else if (alt === 9 || (shape === 1 && alt === 9)) {
    const r = (Math.min(w, h) / 2) * Math.min(100, radiusPct || 50) / 100;
    const a = w / 2 - r;
    const bb = h / 2 - r;
    local = [];
    for (const [cx, cy, s] of [[a, bb, 0], [-a, bb, 90], [-a, -bb, 180], [a, -bb, 270]] as const)
      for (let i = 0; i <= 6; i++) {
        const t = ((s + (i * 90) / 6) * Math.PI) / 180;
        local.push(cx + r * Math.cos(t), cy + r * Math.sin(t));
      }
  } else local = [-w / 2, -h / 2, w / 2, -h / 2, w / 2, h / 2, -w / 2, h / 2];
  const c = Math.cos((rot * Math.PI) / 180);
  const s = Math.sin((rot * Math.PI) / 180);
  const out: number[] = [];
  for (let i = 0; i < local.length; i += 2) out.push(x + local[i] * c - local[i + 1] * s, y + local[i] * s + local[i + 1] * c);
  return out;
}

function drawPrim(b: Board, p: Prim, r: Reader | null, extendedRegions: boolean) {
  const o = b.o;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each record kind has its own fields
  const q = p.rec as Record<string, any>;
  switch (p.type) {
    case 4: {
      const name = layerOf(b, p.layer);
      const col = o.layers.get(name)!.color;
      stroke(o, [q.x0, q.y0, q.x1, q.y1], q.width, col, name);
      break;
    }
    case 1: {
      const name = layerOf(b, p.layer);
      const col = o.layers.get(name)!.color;
      const pts = Math.abs(q.a1 - q.a0) % 360 === 0 ? [...circlePts(q.cx, q.cy, q.radius, 64), 0, 0].slice(0, -2) : arcPts(q.cx, q.cy, q.radius, q.a0, q.a1);
      if (Math.abs(q.a1 - q.a0) % 360 === 0) pts.push(pts[0], pts[1]);
      stroke(o, pts, q.width, col, name);
      break;
    }
    case 6: {
      const name = layerOf(b, p.layer);
      const col = o.layers.get(name)!.color;
      const cx = (q.x0 + q.x1) / 2;
      const cy = (q.y0 + q.y1) / 2;
      const w = Math.abs(q.x1 - q.x0);
      const h = Math.abs(q.y1 - q.y0);
      area(o, padOutline(cx, cy, w, h, 2, q.rot, 0, 0), col, name, name === 'Keep-Out Layer' ? 2 : 4);
      break;
    }
    case 2: {
      const top = q.top as unknown as number[];
      const bot = q.bot as unknown as number[];
      const shapes = q.shapes as unknown as number[];
      const sides: Array<[number, number[], number]> =
        p.layer === MULTI ? [[COPPER_BOTTOM, bot, shapes[2]], [COPPER_TOP, top, shapes[0]]] : [[p.layer, top, shapes[0]]];
      for (const [lid, size, shape] of sides) {
        if (!(size[0] > 0 && size[1] > 0)) continue;
        const name = layerOf(b, lid);
        area(o, padOutline(q.x, q.y, size[0], size[1], shape, q.rot, q.radiusPct, lid === COPPER_TOP || p.layer !== MULTI ? q.altTop : 0), o.layers.get(name)!.color, name);
      }
      if (q.hole > 0) {
        if (q.holeShape === 2 && q.slot > q.hole) b.holes.push(padOutline(q.x, q.y, q.slot, q.hole, 1, q.rot + q.slotRot, 0, 0));
        else if (q.holeShape === 1) b.holes.push(padOutline(q.x, q.y, q.hole, q.hole, 2, q.rot, 0, 0));
        else b.holes.push(circlePts(q.x, q.y, q.hole / 2, 24));
      }
      const label = String(q.name ?? '');
      const sz = Math.min(top[0] || 0, top[1] || 0);
      if (label && sz > 0.2) {
        addLayer(o, 'Pad numbers', -1, true);
        const h = Math.min(sz * 0.5, 1.2, (Math.max(top[0], top[1]) / Math.max(1, label.length)) * 1.1);
        const turn = top[1] > top[0] * 1.2 ? ((q.rot + 90) % 180) : q.rot % 180;
        text(o, { x: q.x, y: q.y, height: h, rotation: ((((turn + 90) % 180) - 90) * Math.PI) / 180, text: label, align: 'center', baseline: 'middle', color: -1, layer: 'Pad numbers' });
      }
      break;
    }
    case 3: {
      addLayer(o, 'Vias', 0xb0b0b0, true);
      area(o, circlePts(q.x, q.y, q.d / 2, 20), 0xb0b0b0, 'Vias');
      if (q.hole > 0) b.holes.push(circlePts(q.x, q.y, q.hole / 2, 16));
      break;
    }
    case 5: {
      const name = layerOf(b, p.layer);
      const col = o.layers.get(name)!.color;
      // Special strings: ".Layer_Name" shows the layer's name (others are left as written).
      const s = String(q.text ?? '').replace(/^'?\.?Layer_Name'?$/i, name);
      if (!s.trim()) break;
      const lines = s.split('\n');
      const rot = (q.rot * Math.PI) / 180;
      const h = q.height;
      // Altium places a text by its bottom-left corner; mirrored text (bottom side) reads right to left.
      lines.forEach((ln, i) => {
        const off = (lines.length - 1 - i) * h * 1.3;
        text(o, { x: q.x - Math.sin(rot) * off, y: q.y + Math.cos(rot) * off, height: h, rotation: rot, text: ln, align: q.mirrored ? 'right' : 'left', baseline: 'bottom', color: col, layer: name });
      });
      break;
    }
    case 11: {
      if (!r) break;
      const props = q.props as unknown as Rec;
      const kind = parseInt(props.KIND ?? '0', 10);
      const cutout = props.ISBOARDCUTOUT === 'TRUE' || props.ISBOARDCUTOUT === 'T';
      const { outline, holes } = readRegionShape(r, extendedRegions, q.holeCount);
      if (kind !== 0) break; // polygon cut-outs, dashed outlines, cavities
      if (cutout) {
        addLayer(o, 'Board outline', 0xd0d0d0, true);
        line(o, outline, 0xd0d0d0, 'Board outline', true);
        break;
      }
      let lid = p.layer;
      if (props.V7_LAYER) {
        const m = /^MID(\d+)$/.exec(props.V7_LAYER);
        lid = props.V7_LAYER === 'TOP' ? 1 : props.V7_LAYER === 'BOTTOM' ? 32 : m ? 1 + +m[1] : lid;
      }
      const name = layerOf(b, lid);
      const col = o.layers.get(name)!.color;
      if (name === 'Keep-Out Layer' || /^Mechanical/.test(name)) area(o, outline, col, name, 2);
      else if (!holes.length) area(o, outline, col, name);
      else {
        // One path, the holes joined in: drawn even-odd, so they stay open.
        const pts = [...outline, outline[0], outline[1]];
        for (const hp of holes) pts.push(...hp, hp[0], hp[1], outline[0], outline[1]);
        area(o, pts, col, name, 1);
      }
      break;
    }
  }
}

/** Reads every record of a stream of board primitives. */
function eachPrim(b: Board, data: Uint8Array | null, strings: Map<number, string>, extendedRegions = false) {
  if (!data) return;
  const r = new Reader(data);
  while (r.left >= 5) {
    const at = r.p;
    const p = readPrim(r, strings);
    if (!p) {
      skip(b.o, `record type ${data[at]}`);
      break;
    }
    b.o.count++;
    if (p.type === 11) {
      const end = r.end;
      // What's left after the properties is the outline; ShapeBasedRegions use the extended form.
      try {
        drawPrim(b, p, r, extendedRegions);
      } catch {
        skip(b.o, 'region');
      }
      r.p = end;
      r.end = end;
    } else if (p.type !== 12) drawPrim(b, p, null, extendedRegions);
  }
}

function wideStrings(data: Uint8Array | null): Map<number, string> {
  const m = new Map<number, string>();
  if (!data) return m;
  const r = new Reader(data);
  while (r.left >= 8) {
    const i = r.u32();
    const n = r.u32();
    if (n > r.left) break;
    m.set(i, n <= 2 ? '' : utf16.decode(r.b.subarray(r.p, r.p + n - 2)));
    r.p += n;
  }
  return m;
}

/** The board outline from Board6's VX/VY points (straight edges and arcs). */
function boardOutline(b: Board, props: Rec) {
  const mil = (k: string) => parseFloat(props[k] ?? '0') * 0.0254;
  const pts: number[] = [];
  for (let i = 0; `VX${i}` in props; i++) {
    const x = mil(`VX${i}`);
    const y = mil(`VY${i}`);
    if (props[`KIND${i}`] && props[`KIND${i}`] !== '0') {
      const arc = arcPts(mil(`CX${i}`), mil(`CY${i}`), mil(`R${i}`), parseFloat(props[`SA${i}`] ?? '0'), parseFloat(props[`EA${i}`] ?? '0'), x, y);
      pts.push(...arc);
    } else pts.push(x, y);
  }
  if (pts.length >= 6) {
    addLayer(b.o, 'Board outline', 0xd0d0d0, true);
    line(b.o, pts, 0xd0d0d0, 'Board outline', true);
  }
}

function finishBoard(b: Board): Built {
  for (const h of b.holes) area(b.o, h, 0, 'Holes', 3);
  if (b.holes.length) addLayer(b.o, 'Holes', 0, true);
  // Bottom layers first, so the top side is drawn over them.
  const order = [...b.o.layers.keys()].sort((x, y) => rank(x) - rank(y));
  const pos = new Map(order.map((n, i) => [n, i]));
  b.o.prims.sort((p, q) => (pos.get(p.layer) ?? 0) - (pos.get(q.layer) ?? 0));
  b.o.layers = new Map(order.map((n) => [n, b.o.layers.get(n)!]));
  return finish(b.o, 'board');
}

export function buildAltiumPcb(doc: Ole, kind: AltiumKind): Built {
  const o = newOut();
  const b: Board = { o, names: new Map(), holes: [] };
  if (kind === 'pcbdoc') {
    const board = readRecords(streamOf(doc, 'Board6/Data') ?? new Uint8Array())[0] ?? {};
    for (const [k, v] of Object.entries(board)) {
      const m = /^LAYER(\d+)NAME$/.exec(k);
      if (m && v) b.names.set(+m[1], v);
    }
    boardOutline(b, board);
    // Components that hide their designator (NAMEON) or show their comment (COMMENTON).
    const names = new Set<number>();
    const comments = new Set<number>();
    readRecords(streamOf(doc, 'Components6/Data') ?? new Uint8Array()).forEach((c, i) => {
      if (c.NAMEON === 'FALSE' || c.NAMEON === 'F') names.add(i);
      if (!(c.COMMENTON === 'TRUE' || c.COMMENTON === 'T')) comments.add(i);
    });
    const strings = wideStrings(streamOf(doc, 'WideStrings6/Data'));
    eachPrim(b, streamOf(doc, 'ShapeBasedRegions6/Data'), strings, true);
    eachPrim(b, streamOf(doc, 'Regions6/Data'), strings, false);
    eachPrim(b, streamOf(doc, 'Fills6/Data'), strings);
    eachPrim(b, streamOf(doc, 'Tracks6/Data'), strings);
    eachPrim(b, streamOf(doc, 'Arcs6/Data'), strings);
    eachPrim(b, streamOf(doc, 'Pads6/Data'), strings);
    eachPrim(b, streamOf(doc, 'Vias6/Data'), strings);
    // Texts: a designator follows NAMEON, a comment COMMENTON.
    const data = streamOf(doc, 'Texts6/Data');
    if (data) {
      const r = new Reader(data);
      while (r.left >= 5) {
        const p = readPrim(r, strings);
        if (!p) break;
        o.count++;
        const q = p.rec as { isDesignator: boolean; isComment: boolean };
        if (q.isDesignator && names.has(p.component)) continue;
        if (q.isComment && comments.has(p.component)) continue;
        drawPrim(b, p, null, false);
      }
    }
    if (streamOf(doc, 'Dimensions6/Data')?.length) skip(o, 'dimension');
    return finishBoard(b);
  }

  // A footprint library: every footprint, side by side, its name above it.
  const dirs = doc.paths.filter((p) => /^Root Entry\/[^/]+\/Data$/i.test(p))
    .map((p) => p.slice(11, -5))
    .filter((d) => !/^(Library|FileVersionInfo|Models|Textures)$/i.test(d));
  const cols = Math.max(1, Math.ceil(Math.sqrt(dirs.length)));
  let cx = 0;
  let cy = 0;
  let rowH = 0;
  dirs.forEach((dir, k) => {
    const sub: Board = { o: newOut(), names: b.names, holes: [] };
    const data = streamOf(doc, dir + '/Data');
    if (!data) return;
    const r = new Reader(data);
    r.sub();
    r.toEnd();
    eachPrim(sub, data.subarray(r.p), new Map());
    const params = readRecords(streamOf(doc, dir + '/Parameters') ?? new Uint8Array())[0] ?? {};
    for (const h of sub.holes) sub.o.prims.push({ kind: 'poly', pts: h, closed: true, color: 0, layer: 'Holes', fill: 3 });
    if (sub.holes.length) addLayer(sub.o, 'Holes', 0, true);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of sub.o.prims) {
      const xs = p.kind === 'poly' ? p.pts : [p.x, p.y];
      for (let i = 0; i < xs.length; i += 2) (minX = Math.min(minX, xs[i])), (maxX = Math.max(maxX, xs[i])), (minY = Math.min(minY, xs[i + 1])), (maxY = Math.max(maxY, xs[i + 1]));
    }
    if (!Number.isFinite(minX)) (minX = minY = 0), (maxX = maxY = 1);
    const dx = cx - minX;
    const dy = cy - maxY;
    for (const p of sub.o.prims) {
      if (p.kind === 'poly') for (let i = 0; i < p.pts.length; i += 2) (p.pts[i] += dx), (p.pts[i + 1] += dy);
      else (p.x += dx), (p.y += dy);
      o.prims.push(p);
    }
    for (const [n, l] of sub.o.layers) if (!o.layers.has(n)) o.layers.set(n, l);
    for (const [n, c] of sub.o.skipped) o.skipped.set(n, (o.skipped.get(n) ?? 0) + c);
    o.count += sub.o.count;
    const w = maxX - minX;
    const h = maxY - minY;
    const title = params.PATTERN || dir;
    const th = Math.min(2, Math.max(0.8, w * 0.06));
    addLayer(o, 'Footprint names', 0x808080, true);
    text(o, { x: cx, y: cy + th * 0.6, height: th, rotation: 0, text: title, align: 'left', baseline: 'bottom', color: 0x808080, layer: 'Footprint names' });
    rowH = Math.max(rowH, h + th * 2);
    cx += Math.max(w, title.length * th * 0.62) + Math.max(3, w * 0.3);
    if ((k + 1) % cols === 0) {
      cx = 0;
      cy -= rowH + Math.max(4, rowH * 0.3);
      rowH = 0;
    }
  });
  return finishBoard({ ...b, holes: [] });
}
