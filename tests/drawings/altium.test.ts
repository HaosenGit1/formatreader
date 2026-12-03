/**
 * Altium Designer: schematics, symbol libraries, boards and footprint libraries, read from the
 * compound files' record streams (samples/drawings/sensor-board.*, made by
 * scripts/make-altium-samples.mjs in Altium's own layout).
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { altiumKind, buildAltium, buildAltiumSchematic, parseProps, readRecords, type Rec } from '../../src/categories/drawings/dxf/altium';
import type { Built, Label, Poly } from '../../src/categories/drawings/dxf/build';

const sample = (ext: string) => new Uint8Array(readFileSync(new URL(`../../samples/drawings/sensor-board.${ext}`, import.meta.url)));
const texts = (b: Built, layer?: string) => b.prims.filter((p): p is Label => p.kind === 'text' && (!layer || p.layer === layer)).map((p) => p.text);
const polys = (b: Built, layer: string) => b.prims.filter((p): p is Poly => p.kind === 'poly' && p.layer === layer);
const near = (a: number, b: number, eps = 0.01) => Math.abs(a - b) < eps;

describe('records', () => {
  test('"|KEY=VALUE|" text: keys upper-cased, UTF-8 copies preferred', () => {
    const r = parseProps('|RECORD=4|Text=caf\xc3\xa9|%UTF8%Name=\xe4\xb8\xad|Name=?');
    expect(r.RECORD).toBe('4');
    expect(r.TEXT).toBe('café');
    expect(r.NAME).toBe('中');
  });

  test('length-prefixed records; binary ones go to their own reader', () => {
    const rec = (s: string, bin = false) => {
      const body = new TextEncoder().encode(s + (bin ? '' : '\0'));
      const out = new Uint8Array(4 + body.length);
      new DataView(out.buffer).setUint32(0, body.length | (bin ? 0x01000000 : 0), true);
      out.set(body, 4);
      return out;
    };
    const bytes = new Uint8Array([...rec('|HEADER=x'), ...rec('BIN', true), ...rec('|RECORD=27|X1=1')]);
    const recs = readRecords(bytes, () => ({ RECORD: 'binary' }));
    expect(recs.map((r) => r.RECORD ?? r.HEADER)).toEqual(['x', 'binary', '27']);
  });

  test('kind from the streams', () => {
    expect(altiumKind(sample('SchDoc'))).toBe('schdoc');
    expect(altiumKind(sample('SchLib'))).toBe('schlib');
    expect(altiumKind(sample('PcbDoc'))).toBe('pcbdoc');
    expect(altiumKind(sample('PcbLib'))).toBe('pcblib');
    expect(altiumKind(new TextEncoder().encode('|HEADER=Protel for Windows - Schematic Capture Ascii File Version 5.0\r\n'))).toBe('schdoc');
    expect(altiumKind(new Uint8Array(512))).toBeNull();
  });
});

describe('schematic', () => {
  test('parts, pins, wires, power ports, labels and the title block', async () => {
    const b = await buildAltium(sample('SchDoc'));
    expect(texts(b, 'Designators').sort()).toEqual(['C1', 'J1', 'R1', 'U1']);
    expect(texts(b, 'Comments & parameters')).toEqual(expect.arrayContaining(['TMP102', '4.7k', '100nF', 'Header 3']));
    expect(texts(b, 'Pin names & numbers')).toEqual(expect.arrayContaining(['V+', 'SDA', 'SCL', 'ALERT', '5', '6']));
    expect(texts(b, 'Net labels')).toEqual(['SDA', 'SCL']);
    expect(texts(b, 'Power ports').sort()).toEqual(['3V3', '3V3', 'GND', 'GND']);
    expect(texts(b, 'Page frame')).toEqual(expect.arrayContaining(['Temperature sensor board', 'A4']));
    expect(polys(b, 'Junctions & no-ERC marks').length).toBeGreaterThanOrEqual(5);
    // A4 sheet: 1150 × 760 units of 10 mil.
    expect(b.bounds).toEqual({ minX: 0, minY: 0, maxX: expect.closeTo(292.1, 1), maxY: expect.closeTo(193.04, 1) });
    // Only layers with something on them are listed.
    expect([...b.layers.keys()]).not.toContain('Buses');
  });

  test('every pin ends on a wire (positions and pin directions read right)', async () => {
    const b = await buildAltium(sample('SchDoc'));
    const ends = new Set<string>();
    for (const w of polys(b, 'Wires')) for (let i = 0; i < w.pts.length; i += 2) ends.add(`${w.pts[i].toFixed(2)},${w.pts[i + 1].toFixed(2)}`);
    // A pin line runs from the body to the connection point (its last point).
    const pins = polys(b, 'Pins').filter((p) => p.pts.length === 4);
    expect(pins.length).toBe(12);
    const loose = pins.filter((p) => !ends.has(`${p.pts[2].toFixed(2)},${p.pts[3].toFixed(2)}`));
    expect(loose).toEqual([]);
  });

  test('a multi-part symbol shows only the part placed (and its display mode)', () => {
    const recs: Rec[] = [
      { HEADER: 'x' },
      { RECORD: '1', CURRENTPARTID: '2', PARTCOUNT: '3', 'LOCATION.X': '0', 'LOCATION.Y': '0' },
      { RECORD: '13', OWNERINDEX: '0', OWNERPARTID: '1', 'LOCATION.X': '0', 'LOCATION.Y': '0', 'CORNER.X': '10', 'CORNER.Y': '0' },
      { RECORD: '13', OWNERINDEX: '0', OWNERPARTID: '2', 'LOCATION.X': '0', 'LOCATION.Y': '50', 'CORNER.X': '10', 'CORNER.Y': '50' },
      { RECORD: '13', OWNERINDEX: '0', OWNERPARTID: '2', OWNERPARTDISPLAYMODE: '1', 'LOCATION.X': '0', 'LOCATION.Y': '90', 'CORNER.X': '10', 'CORNER.Y': '90' },
      { RECORD: '34', OWNERINDEX: '0', TEXT: 'U3', 'LOCATION.X': '0', 'LOCATION.Y': '60' },
    ];
    const b = buildAltiumSchematic(recs);
    const parts = polys(b, 'Parts');
    expect(parts.length).toBe(1);
    expect(near(parts[0].pts[1], 50 * 0.254)).toBe(true);
    // The designator gets the part's letter: U3B.
    expect(texts(b, 'Designators')).toEqual(['U3B']);
  });

  test('the ASCII form of a schematic', async () => {
    const ascii = ['|HEADER=Protel for Windows - Schematic Capture Ascii File Version 5.0', '|RECORD=31|SHEETSTYLE=5', '|RECORD=27|LOCATIONCOUNT=2|X1=10|Y1=10|X2=110|Y2=10', '|RECORD=25|LOCATION.X=20|LOCATION.Y=11|TEXT=NET1'].join('\r\n');
    const b = await buildAltium(new TextEncoder().encode(ascii));
    expect(texts(b, 'Net labels')).toEqual(['NET1']);
    expect(polys(b, 'Wires')[0].pts).toEqual([2.54, 2.54, 27.94, 2.54]);
  });

  test('symbol library: every symbol, pins read from binary records', async () => {
    const b = await buildAltium(sample('SchLib'));
    expect(texts(b, 'Page frame')).toEqual(['TMP102', 'RES']);
    expect(texts(b, 'Pin names & numbers')).toEqual(expect.arrayContaining(['V+', 'GND', 'SDA', 'SCL', 'ALERT']));
    expect(polys(b, 'Pins').length).toBe(7);
  });
});

describe('board', () => {
  test('layers, pads, vias, holes, the pour and texts', async () => {
    const b = await buildAltium(sample('PcbDoc'));
    const layers = [...b.layers.keys()];
    expect(layers).toEqual(expect.arrayContaining(['Top Layer', 'Bottom Layer', 'Top Overlay', 'Bottom Overlay', 'Top Solder', 'Mechanical 1', 'Board outline', 'Vias', 'Holes', 'Pad numbers']));
    // Bottom copper is drawn before the top side; holes last.
    expect(layers.indexOf('Bottom Layer')).toBeLessThan(layers.indexOf('Top Layer'));
    expect(layers.at(-1)).toBe('Holes');
    expect(b.layers.get('Top Solder')!.visible).toBe(false);
    // 6 + 4 SMD pads, 3 header pads on both sides, 2 mounting holes on both sides.
    expect(polys(b, 'Top Layer').filter((p) => p.fill === 4).length).toBeGreaterThanOrEqual(15);
    expect(polys(b, 'Vias').length).toBe(5);
    expect(polys(b, 'Holes').length).toBe(5 + 3 + 2);
    // The bottom pour keeps its two openings (drawn even-odd).
    const pour = polys(b, 'Bottom Layer').find((p) => p.fill === 1)!;
    expect(pour.pts.length).toBeGreaterThan(20);
    // Designators shown, comments only where COMMENTON is set (J1, not U1).
    const silk = texts(b, 'Top Overlay');
    expect(silk).toEqual(expect.arrayContaining(['U1', 'R1', 'C1', 'J1', 'Header 3', 'SENSOR BOARD rev A']));
    expect(silk).not.toContain('TMP102');
    expect(texts(b, 'Pad numbers')).toEqual(expect.arrayContaining(['1', '2', '3', '6']));
    // 30 × 20 mm board at (100, 80).
    expect(near(b.bounds!.minX, 100, 0.1) && near(b.bounds!.maxX, 130, 0.1) && near(b.bounds!.minY, 80, 0.1) && near(b.bounds!.maxY, 100, 0.1)).toBe(true);
  });

  test('pad shapes: rotated rectangles, rounded corners, round through-hole pads', async () => {
    const b = await buildAltium(sample('PcbDoc'));
    const top = polys(b, 'Top Layer').filter((p) => p.fill === 4);
    const box = (p: Poly) => {
      const xs = p.pts.filter((_, i) => i % 2 === 0);
      const ys = p.pts.filter((_, i) => i % 2 === 1);
      return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)];
    };
    // R1 pad 1: 0.9 × 0.8 turned 90° → 0.8 wide, 0.9 tall, at (117, 93.8).
    const r1 = top.find((p) => p.pts.length === 8 && near((Math.min(...p.pts.filter((_, i) => i % 2 === 0)) + Math.max(...p.pts.filter((_, i) => i % 2 === 0))) / 2, 117) && near(Math.max(...p.pts.filter((_, i) => i % 2 === 1)), 93.8 + 0.45))!;
    expect(r1).toBeTruthy();
    const [w, h] = box(r1);
    expect(near(w, 0.8) && near(h, 0.9)).toBe(true);
    // U1 pads have rounded corners (more than 4 points).
    expect(top.some((p) => p.pts.length > 8 && near(box(p)[0], 0.6) && near(box(p)[1], 0.3))).toBe(true);
  });

  test('footprint library: each footprint with its name', async () => {
    const b = await buildAltium(sample('PcbLib'));
    expect(texts(b, 'Footprint names').sort()).toEqual(['HDR1X3', 'SOT-563']);
    expect(polys(b, 'Holes').length).toBe(3);
    expect(texts(b, 'Pad numbers').length).toBe(9);
  });
});
