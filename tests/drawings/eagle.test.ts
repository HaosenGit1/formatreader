/**
 * EAGLE / Fusion 360 Electronics: boards, schematics and libraries (XML), from the
 * samples/drawings/sensor-board.* files made by scripts/make-eagle-samples.mjs.
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildEagle, eagleKind } from '../../src/categories/drawings/dxf/eagle';
import { parseXml } from '../../src/categories/drawings/dxf/xml-lite';
import type { Built, Label, Poly } from '../../src/categories/drawings/dxf/build';

const sample = (ext: string) => new Uint8Array(readFileSync(new URL(`../../samples/drawings/sensor-board.${ext}`, import.meta.url)));
const texts = (b: Built, layer?: string) => b.prims.filter((p): p is Label => p.kind === 'text' && (!layer || p.layer === layer)).map((p) => p.text);
const polys = (b: Built, layer: string) => b.prims.filter((p): p is Poly => p.kind === 'poly' && p.layer === layer);
const near = (a: number, b: number, eps = 0.01) => Math.abs(a - b) < eps;

describe('xml-lite', () => {
  test('elements, attributes, text, entities, comments, CDATA, DOCTYPE', () => {
    const doc = parseXml('<?xml version="1.0"?>\n<!DOCTYPE eagle SYSTEM "eagle.dtd" [ <!ENTITY x "y"> ]>\n<!-- c --><a k="1 &amp; 2" q=\'>\'><b/>t&lt;x&gt;<![CDATA[<raw>]]><c n="&#x4e2d;"></c></a>');
    const a = doc.children[0];
    expect(a.name).toBe('a');
    expect(a.attrs).toEqual({ k: '1 & 2', q: '>' });
    expect(a.children.map((c) => c.name)).toEqual(['b', 'c']);
    expect(a.text).toBe('t<x><raw>');
    expect(a.children[1].attrs.n).toBe('中');
  });
});

describe('EAGLE', () => {
  test('kind from the first lines', () => {
    expect(eagleKind('<?xml version="1.0"?><eagle version="9.6"><drawing><layers/><board>')).toBe('board');
    expect(eagleKind('<eagle version="7.7"><drawing><schematic>')).toBe('schematic');
    expect(eagleKind('<eagle><drawing><library name="x">')).toBe('library');
    expect(eagleKind('<?xml version="1.0"?><svg/>')).toBeNull();
  });

  test('board: copper, pads, vias, holes, silkscreen, names and values', () => {
    const b = buildEagle(sample('brd'));
    const layers = [...b.layers.keys()];
    expect(layers).toEqual(expect.arrayContaining(['Top', 'Bottom', 'Pads', 'Vias', 'Dimension', 'tPlace', 'tNames', 'tValues', 'Holes', 'Pad numbers']));
    expect(layers.indexOf('Bottom')).toBeLessThan(layers.indexOf('Top'));
    expect(layers.at(-1)).toBe('Holes');
    // 6 + 2 + 2 SMD pads on Top; 3 through-hole pads; 4 vias; 3 pad drills + 4 via drills + 2 mounting holes.
    expect(polys(b, 'Pads').length).toBe(3);
    expect(polys(b, 'Vias').length).toBe(4);
    expect(polys(b, 'Holes').length).toBe(9);
    // >NAME and >VALUE filled in; the smashed J1 uses its own attribute positions.
    expect(texts(b, 'tNames').sort()).toEqual(['C1', 'J1', 'R1', 'U1']);
    expect(texts(b, 'tValues').sort()).toEqual(['100nF', '4.7k', 'Header 3', 'TMP102']);
    const j1 = b.prims.find((p): p is Label => p.kind === 'text' && p.text === 'J1')!;
    expect(near(j1.x, 24.7) && near(j1.y, 14.4)).toBe(true);
    // The bottom pour (EAGLE keeps only its outline) is a tint.
    expect(polys(b, 'Bottom').some((p) => p.fill === 2)).toBe(true);
    // R1 is turned 90°: pad 1 at (17, 13 - 0.8) is 0.9 wide, 0.8 tall.
    const r1 = polys(b, 'Top').find((p) => p.pts.length === 8 && near(Math.min(...p.pts.filter((_, i) => i % 2 === 1)), 12.2 - 0.4));
    expect(r1).toBeTruthy();
    expect(b.bounds).toEqual({ minX: expect.closeTo(0, 0), minY: expect.closeTo(0, 0), maxX: expect.closeTo(30, 0), maxY: expect.closeTo(20, 0) });
  });

  test('schematic: symbols, pins with pad numbers, nets, junctions, labels, frame', () => {
    const b = buildEagle(sample('sch'), 'sensor-board.sch');
    expect(texts(b, 'Names')).toEqual(expect.arrayContaining(['U1', 'R1', 'C1', 'J1', 'V+', 'SDA', 'SCL', 'ALERT', 'GND']));
    expect(texts(b, 'Values')).toEqual(expect.arrayContaining(['TMP102', '4.7k', '100nF', 'Header 3', '3V3']));
    // Pad numbers come from the device's pin → pad connections.
    expect(texts(b, 'Symbols')).toEqual(expect.arrayContaining(['5', '2', '6', '1', '3']));
    expect(polys(b, 'Nets').filter((p) => p.fill === 1).length).toBe(3); // junctions
    // Every pin's connection point is on a net wire (the frame and labels are on other layers).
    const ends = new Set<string>();
    for (const w of polys(b, 'Nets')) for (let i = 0; i < w.pts.length; i += 2) ends.add(`${w.pts[i].toFixed(2)},${w.pts[i + 1].toFixed(2)}`);
    const pins = polys(b, 'Symbols').filter((p) => p.pts.length === 4 && near(Math.hypot(p.pts[2] - p.pts[0], p.pts[3] - p.pts[1]), 2.54));
    const connected = pins.filter((p) => ends.has(`${p.pts[0].toFixed(2)},${p.pts[1].toFixed(2)}`));
    expect(connected.length).toBeGreaterThanOrEqual(13);
    expect(texts(b, 'Info')).toEqual(expect.arrayContaining(['1', 'A', 'Temperature sensor board (I2C address 0x48)']));
  });

  test('library: symbols and packages, each named', () => {
    const b = buildEagle(sample('lbr'));
    expect(texts(b, 'Item names')).toEqual(['TMP102', 'R', 'C', 'HDR3', 'VCC', 'GND', 'SOT-563', '0603', 'HDR1X3']);
    expect([...b.layers.values()].every((l) => l.visible)).toBe(true);
  });

  test('an EAGLE file from before version 6 (binary) gets a clear message', () => {
    expect(() => buildEagle(new Uint8Array([0x10, 0x80, 0, 0, 0, 0]))).toThrow(/before version 6/);
  });
});

describe('shared extensions go to the right viewer', async () => {
  const { allViewers } = await import('../../src/categories');
  const { infoEntry } = await import('../../src/core/info-entry');
  const { pickViewer } = await import('../../src/core/registry');
  const { detectFormat, extOf } = await import('../../src/core/detect-format');
  const { cadKind } = await import('../../src/categories/drawings/cadinfo/formats');
  const viewers = [...allViewers, infoEntry];
  const pick = async (name: string, bytes: Uint8Array) => pickViewer(viewers, { format: await detectFormat(new Blob([bytes as BlobPart]), name), name, ext: extOf(name), head: bytes.subarray(0, 8192) })?.id;
  const allegro = new Uint8Array([0x00, 0x14, 0x13, 0x00, 0x03, 0x00, 0, 0, 0x41, 0x6c, 0x6c, 0x65, 0x67, 0x72, 0x6f, 0, 1, 2, 3]);
  const oldEagle = new Uint8Array([0x10, 0x80, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x02]);
  const kicad5 = new TextEncoder().encode('EESchema Schematic File Version 4\nEELAYER 30 0\n');

  test('EAGLE XML is drawn; Allegro, old EAGLE and KiCad 5 get the "how to open" page', async () => {
    expect(await pick('board.brd', sample('brd'))).toBe('drawings/dxf');
    expect(await pick('sheet.sch', sample('sch'))).toBe('drawings/dxf');
    expect(await pick('board.brd', allegro)).toBe('drawings/cadinfo');
    expect(await pick('board.brd', oldEagle)).toBe('drawings/cadinfo');
    expect(await pick('old.sch', kicad5)).toBe('drawings/cadinfo');
    expect(await pick('design.dsn', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Uint8Array(504)]))).toBe('drawings/cadinfo');
    // A Specctra .dsn is text: shown as text.
    expect(await pick('route.dsn', new TextEncoder().encode('(pcb "board.dsn"\n  (parser (string_quote ")))\n'))).not.toBe('drawings/cadinfo');
  });

  test('the page names the program that made it', () => {
    expect(cadKind('brd', allegro)?.name).toMatch(/Allegro/);
    expect(cadKind('brd', oldEagle)?.name).toMatch(/EAGLE file from before version 6/);
    expect(cadKind('sch', kicad5)?.name).toMatch(/KiCad schematic, old format/);
    expect(cadKind('pcb', new Uint8Array(8))?.name).toBe('PADS Layout board');
  });
});
