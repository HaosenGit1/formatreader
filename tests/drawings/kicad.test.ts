/**
 * KiCad schematics, boards and libraries → what the CAD viewer draws.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import type { Built, Label, Poly } from '../../src/categories/drawings/dxf/build';
import { buildKicad, parseSexpr } from '../../src/categories/drawings/dxf/kicad';
import { arc3 } from '../../src/categories/drawings/dxf/eda-draw';

const sample = (name: string) => buildKicad(new Uint8Array(readFileSync(join(process.cwd(), 'samples/drawings', name))));
const fromText = (s: string) => buildKicad(new TextEncoder().encode(s));
const texts = (b: Built) => b.prims.filter((p): p is Label => p.kind === 'text');
const polys = (b: Built, layer: string) => b.prims.filter((p): p is Poly => p.kind === 'poly' && p.layer === layer);
const near = (a: number, b: number) => Math.abs(a - b) < 0.01;

describe('S-expressions', () => {
  test('strings with escapes, nested lists, bare atoms', () => {
    const n = parseSexpr('(a "x \\"y\\" \\\\ z\\nw" (b 1.5 -2) hide)');
    expect(n).toEqual(['a', 'x "y" \\ z\nw', ['b', '1.5', '-2'], 'hide']);
  });
  test('arc through three points', () => {
    const p = arc3(1, 0, 0, 1, -1, 0);
    expect(near(p[0], 1) && near(p[1], 0)).toBe(true);
    const mid = p.length / 2;
    expect(near(p[mid - (mid % 2)], 0) || p.some((v, i) => i % 2 === 1 && near(v, 1))).toBe(true);
    expect(near(p.at(-2)!, -1) && near(p.at(-1)!, 0)).toBe(true);
  });
});

describe('schematic', () => {
  const b = sample('sensor-board.kicad_sch');
  test('every drawn pin ends on a wire, a label or a no-connect mark', () => {
    const wires = polys(b, 'Wires').flatMap((w) => [[w.pts[0], w.pts[1]], [w.pts.at(-2)!, w.pts.at(-1)!]]);
    const marks = [[144.78, -92.71], [133.35, -92.71]];
    const pins = polys(b, 'Pins');
    expect(pins.length).toBe(7);
    for (const p of pins) expect([...wires, ...marks].some(([x, y]) => near(x, p.pts[0]) && near(y, p.pts[1])), `pin at ${p.pts[0]}, ${p.pts[1]}`).toBe(true);
  });
  test('a symbol turned 90°: pins left and right, fields kept readable', () => {
    const r2 = polys(b, 'Pins').filter((p) => near(p.pts[1], -92.71));
    expect(r2.map((p) => p.pts[0]).sort()).toEqual([137.16, 144.78]);
    const ref = texts(b).find((t) => t.text === 'R2')!;
    expect(ref.rotation).toBe(0);
  });
  test('names, values, labels; hidden fields stay hidden', () => {
    const all = texts(b).map((t) => t.text);
    for (const s of ['U1', 'TEMP', 'R1', '10k', 'VDD', 'GND', 'OUT', 'TEMP_OUT', 'TEST', 'Turbine nacelle temperature sensor', 'Title: Sensor board']) expect(all).toContain(s);
    expect(all).not.toContain('#PWR01');
    expect(all).not.toContain('Package_TO_SOT_SMD:SOT-23');
    expect(b.units).toBe(4);
    expect(b.bounds).toEqual({ minX: 0, minY: -210, maxX: 297, maxY: 0 }); // the A4 page
  });
});

describe('circuit board', () => {
  const b = sample('sensor-board.kicad_pcb');
  test('layers: outer copper and silkscreen shown, mask hidden', () => {
    expect(b.layers.get('F.Cu')?.visible).toBe(true);
    expect(b.layers.get('B.Cu')?.visible).toBe(true);
    expect(b.layers.get('Edge.Cuts')?.visible).toBe(true);
    expect(b.layers.get('F.Mask')?.visible).toBe(false);
    expect(b.layers.get('F.Fab')?.visible).toBe(false);
  });
  test('a footprint turned 90°: its pads land where its tracks start', () => {
    const pads = polys(b, 'F.Cu').filter((p) => p.fill === 4);
    const centre = (p: Poly) => {
      const xs = p.pts.filter((_, i) => i % 2 === 0);
      const ys = p.pts.filter((_, i) => i % 2 === 1);
      return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    };
    // pad 1 (VDD) of U1 at (114.05, 95.9375): 0.6 wide, 1.475 tall after turning.
    const pad1 = pads.find((p) => { const [x, y] = centre(p); return near(x, 114.05) && near(y, -95.9375); })!;
    expect(pad1).toBeTruthy();
    const xs = pad1.pts.filter((_, i) => i % 2 === 0);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(0.6, 2);
  });
  test('holes for through-hole pads, the mounting hole and the via; pad numbers', () => {
    expect(polys(b, 'Holes').length).toBe(5);
    expect(polys(b, 'Holes').every((p) => p.fill === 3)).toBe(true);
    const all = texts(b).map((t) => t.text);
    for (const s of ['U1', 'R1', 'J1', 'SENSOR v1', 'BOTTOM']) expect(all).toContain(s);
    expect(all).not.toContain('H1');
    expect(texts(b).filter((t) => t.layer === 'Pad numbers').map((t) => t.text).sort()).toEqual(['1', '1', '1', '2', '2', '2', '3', '3']);
  });
  test('filled zone, outline, drawn back to front (holes last)', () => {
    expect(polys(b, 'B.Cu').some((p) => p.pts.length === 8 && p.fill === 4)).toBe(true);
    expect(b.prims.at(-1)!.layer).toBe('Pad numbers');
    const firstHole = b.prims.findIndex((p) => p.layer === 'Holes');
    expect(b.prims.slice(firstHole).every((p) => p.layer === 'Holes' || p.layer === 'Pad numbers')).toBe(true);
    expect(b.bounds!.minX).toBeCloseTo(100, 1);
    expect(b.bounds!.maxY).toBeCloseTo(-85, 1);
  });
  test('KiCad 5 boards: modules, unquoted layers, (width) and centre-angle arcs', () => {
    const v5 = fromText(`(kicad_pcb (version 20171130) (host pcbnew 5.1.9)
      (layers (0 F.Cu signal) (31 B.Cu signal) (37 F.SilkS user) (44 Edge.Cuts user))
      (module R_0805 (layer F.Cu) (at 10 10 180)
        (fp_text reference R5 (at 0 -1.5 180) (layer F.SilkS) (effects (font (size 1 1) (thickness 0.15))))
        (fp_line (start -1 -0.7) (end 1 -0.7) (layer F.SilkS) (width 0.12))
        (pad 1 smd rect (at -1 0 180) (size 1 1.2) (layers F.Cu F.Paste F.Mask)))
      (gr_arc (start 0 0) (end 5 0) (angle 90) (layer Edge.Cuts) (width 0.1))
      (segment (start 0 0) (end 5 0) (width 0.25) (layer F.Cu) (net 1)))`);
    expect(texts(v5).map((t) => t.text)).toContain('R5');
    const edge = polys(v5, 'Edge.Cuts')[0];
    expect(near(edge.pts[0], 5) && near(edge.pts[1], 0)).toBe(true);
    // 90° from (5, 0) around (0, 0), y down → ends at (0, 5) → drawn at (0, −5).
    expect(near(edge.pts.at(-2)!, 0) && near(edge.pts.at(-1)!, -5)).toBe(true);
    // The pad, turned with the module: at (11, 10).
    const pad = polys(v5, 'F.Cu').find((p) => p.pts.length === 8)!;
    const xs = pad.pts.filter((_, i) => i % 2 === 0);
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(11, 5);
  });
});

describe('libraries', () => {
  test('symbol library: each symbol drawn, derived symbols borrow their base drawing', () => {
    const b = sample('sensor-board.kicad_sym');
    const names = texts(b).map((t) => t.text);
    for (const s of ['TEMP', 'TEMP_HV', 'LED', 'VDD', 'OUT']) expect(names).toContain(s);
    expect(polys(b, 'Pins').length).toBe(3 + 3 + 2);
  });
  test('footprint: pads, silkscreen, ${REFERENCE} filled in', () => {
    const b = sample('sensor-board.kicad_mod');
    expect(polys(b, 'F.Cu').length).toBe(3);
    expect(texts(b).filter((t) => t.text === 'REF**').length).toBe(2);
  });
});

test('copper outlines all turn the same way (overlaps merge instead of cancelling)', () => {
  const b = sample('sensor-board.kicad_pcb');
  for (const p of b.prims) {
    if (p.kind !== 'poly' || p.fill !== 4) continue;
    let a = 0;
    for (let i = 0; i < p.pts.length; i += 2) {
      const j = (i + 2) % p.pts.length;
      a += p.pts[i] * p.pts[j + 1] - p.pts[j] * p.pts[i + 1];
    }
    expect(a).toBeGreaterThanOrEqual(0);
  }
});
