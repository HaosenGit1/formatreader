/**
 * Drawing helpers shared by the electronics readers (KiCad, Altium, …): everything ends up as
 * lines, filled outlines and texts in millimetres, y up, on named layers.
 */
import type { Built, Label, Poly, Prim } from './build';

export type Bounds = { minX: number; minY: number; maxX: number; maxY: number };
export interface Out {
  prims: Prim[];
  layers: Built['layers'];
  skipped: Map<string, number>;
  count: number;
}
export const newOut = (): Out => ({ prims: [], layers: new Map(), skipped: new Map(), count: 0 });
export const skip = (o: Out, what: string) => o.skipped.set(what, (o.skipped.get(what) ?? 0) + 1);

export function circlePts(cx: number, cy: number, r: number, seg = 32): number[] {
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
export function capsule(x0: number, y0: number, x1: number, y1: number, w: number): number[] {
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

export function addLayer(o: Out, name: string, color: number, visible = true) {
  if (!o.layers.has(name)) o.layers.set(name, { color, visible });
}
export const line = (o: Out, pts: number[], color: number, layer: string, closed = false) => {
  if (pts.length >= 4) o.prims.push({ kind: 'poly', pts, closed, color, layer });
};
/** Counter-clockwise copy: overlapping copper (merged with the non-zero rule) must all turn the same way, or overlaps cancel out. */
export function ccw(pts: number[]): number[] {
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
export const area = (o: Out, pts: number[], color: number, layer: string, fill: Poly['fill'] = 4) => {
  if (pts.length >= 6) o.prims.push({ kind: 'poly', pts: fill === 4 ? ccw(pts) : pts, closed: true, color, layer, fill });
};
/** A thick line: the outline, filled (copper, buses). Thin lines are drawn as plain lines. */
export function stroke(o: Out, pts: number[], w: number, color: number, layer: string) {
  if (w <= 0.0001) return line(o, pts, color, layer);
  for (let i = 0; i + 3 < pts.length; i += 2) area(o, capsule(pts[i], pts[i + 1], pts[i + 2], pts[i + 3], w), color, layer);
}
export function text(o: Out, t: Omit<Label, 'kind'>) {
  if (!t.text.trim() || !(t.height > 0)) return;
  o.prims.push({ kind: 'text', ...t });
}

export function boundsOf(prims: Prim[], layers?: Built['layers'], skipLayers: string[] = []): Bounds | null {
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

/** The finished drawing: bounds from what is shown (a board's hidden layers don't count). */
export function finish(o: Out, kind: 'schematic' | 'board'): Built {
  const bounds = boundsOf(o.prims, kind === 'board' ? o.layers : undefined);
  return { prims: o.prims, layouts: [], units: 4, layers: o.layers, bounds, entityCount: o.count, skipped: o.skipped };
}
