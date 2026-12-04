/**
 * EasyEDA Standard (JSON) and EasyEDA Pro (.epro) schematics and boards, from the
 * samples/drawings files made by scripts/make-easyeda-samples.mjs.
 */
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildEasyeda, easyedaKind, looksEasyeda, parseEasyeda, parsePath } from '../../src/categories/drawings/dxf/easyeda';
import { buildEasyedaPro } from '../../src/categories/drawings/dxf/easyeda-pro';
import type { Built, Label, Poly } from '../../src/categories/drawings/dxf/build';

const sample = (name: string) => new Uint8Array(readFileSync(new URL(`../../samples/drawings/${name}`, import.meta.url)));
const texts = (b: Built, layer?: string) => b.prims.filter((p): p is Label => p.kind === 'text' && (!layer || p.layer === layer)).map((p) => p.text);
const polys = (b: Built, layer: string) => b.prims.filter((p): p is Poly => p.kind === 'poly' && p.layer === layer);

describe('SVG-like paths', () => {
  test('lines, relative moves, arcs and closing', () => {
    const [a, b] = parsePath('M 0 0 L 10 0 l 0 10 Z M 20 0 h 5 v 5');
    expect(a.closed).toBe(true);
    expect(a.pts).toEqual([0, 0, 10, 0, 10, 10]);
    expect(b.pts).toEqual([20, 0, 25, 0, 25, 5]);
    const [arc] = parsePath('M 0 0 A 5 5 0 0 1 10 0');
    const ys = arc.pts.filter((_, i) => i % 2 === 1);
    // A half circle of radius 5 through (5, ±5).
    expect(Math.max(...ys.map(Math.abs))).toBeCloseTo(5, 1);
  });
});

describe('EasyEDA Standard', () => {
  test('recognised by content; kind from the document type', () => {
    const t = new TextDecoder().decode(sample('sensor-board-easyeda.json').subarray(0, 4096));
    expect(looksEasyeda(t)).toBe(true);
    expect(looksEasyeda('{"name":"x","version":"1"}')).toBe(false);
    expect(easyedaKind(parseEasyeda(sample('sensor-board-easyeda.json')))).toBe('schematic');
    expect(easyedaKind(parseEasyeda(sample('sensor-board-easyeda-pcb.json')))).toBe('board');
  });

  test('schematic: both sheets, parts, pins, nets, power flags, junctions', () => {
    const b = buildEasyeda(sample('sensor-board-easyeda.json'));
    expect(texts(b, 'Sheet names')).toEqual(['Main', 'Notes']);
    expect(texts(b, 'Names')).toEqual(expect.arrayContaining(['U1', 'R1', 'C1', 'J1']));
    expect(texts(b, 'Values')).toEqual(expect.arrayContaining(['TMP102', '4.7k', '100nF']));
    expect(texts(b, 'Pins')).toEqual(expect.arrayContaining(['V+', 'SDA', 'ALERT', '5', '6']));
    // R1's pins show only their numbers.
    expect(texts(b, 'Pins').filter((t) => t === '1').length).toBe(4);
    expect(texts(b, 'Net labels')).toEqual(['SDA', 'SCL']);
    expect(texts(b, 'Power flags').filter((t) => t === 'GND').length).toBe(4);
    expect(polys(b, 'Junctions').length).toBe(4);
    expect(texts(b, 'Notes')).toEqual(expect.arrayContaining(['Temperature sensor board (I2C address 0x48)', 'Assembly notes']));
  });

  test('board: copper, pads, vias, holes, pour with its cut-out, stroked texts', () => {
    const b = buildEasyeda(sample('sensor-board-easyeda-pcb.json'));
    const layers = [...b.layers.keys()];
    expect(layers).toEqual(expect.arrayContaining(['Board Outline', 'Top Layer', 'Bottom Layer', 'Top Silkscreen', 'Multi-Layer', 'Vias', 'Holes', 'Pad numbers']));
    expect(layers.indexOf('Bottom Layer')).toBeLessThan(layers.indexOf('Top Layer'));
    expect(layers.at(-1)).toBe('Holes');
    expect(polys(b, 'Multi-Layer').length).toBe(3);
    expect(polys(b, 'Vias').length).toBe(2);
    expect(polys(b, 'Holes').length).toBe(3 + 2 + 2);
    // The pour is stored filled: two outlines (board area and the cut-out), filled together.
    expect(polys(b, 'Bottom Layer').filter((p) => p.fill === 1).length).toBe(2);
    expect(texts(b, 'Pad numbers')).toEqual(expect.arrayContaining(['1', '6']));
    expect(texts(b, 'Top Silkscreen')).toEqual(['SENSOR v1']);
    expect(b.bounds!.maxX - b.bounds!.minX).toBeCloseTo(30, 0);
    expect(b.bounds!.maxY - b.bounds!.minY).toBeCloseTo(20, 0);
  });

  test('not EasyEDA: a clear message', () => {
    expect(() => buildEasyeda(new TextEncoder().encode('{"editorVersion":"1","docType":"99"}'))).toThrow(/not an EasyEDA/);
  });
});

describe('EasyEDA Pro', () => {
  test('sheet and board from one project', () => {
    const b = buildEasyedaPro(sample('sensor-board.epro'));
    expect(texts(b, 'Sheet names')).toEqual(['Sensor · Main', 'Sensor board · PCB']);
    expect(texts(b, 'Names')).toEqual(expect.arrayContaining(['U1', 'R1']));
    expect(texts(b, 'Values')).toEqual(expect.arrayContaining(['TMP102', '4.7k']));
    expect(texts(b, 'Pins')).toEqual(expect.arrayContaining(['V+', 'ALERT', '5']));
    expect(texts(b, 'Net labels')).toEqual(['SDA']);
    expect(texts(b, 'Power flags')).toEqual(['GND']);
    // U1 and R1 on top (6 + 2 pads), C1 flipped to the bottom (2 pads).
    expect(polys(b, 'Top Layer').filter((p) => p.fill === 4 && p.pts.length === 8).length).toBeGreaterThanOrEqual(8);
    expect(polys(b, 'Bottom Layer').filter((p) => p.fill === 4 && p.pts.length === 8).length).toBe(2);
    expect(texts(b, 'Bottom Silkscreen')).toEqual(expect.arrayContaining(['C1', 'BOTTOM']));
    // The pour's stored copper: outline and cut-out.
    expect(polys(b, 'Bottom Layer').filter((p) => p.fill === 1).length).toBe(2);
    expect(polys(b, 'Vias').length).toBe(1);
  });

  test('an EasyEDA Pro 3 project gets a clear message', async () => {
    const { zipSync, strToU8 } = await import('fflate');
    const z = zipSync({ 'project2.json': strToU8('{}'), 'x.epru': strToU8('{}') });
    expect(() => buildEasyedaPro(z)).toThrow(/EasyEDA Pro 3/);
  });
});

describe('routing', async () => {
  const { allViewers } = await import('../../src/categories');
  const { pickViewer } = await import('../../src/core/registry');
  const { detectFormat, extOf } = await import('../../src/core/detect-format');
  const pick = async (name: string, bytes: Uint8Array) => pickViewer(allViewers, { format: await detectFormat(new Blob([bytes as BlobPart]), name), name, ext: extOf(name), head: bytes.subarray(0, 8192) })?.id;
  test('EasyEDA JSON and .epro open as drawings; other JSON does not', async () => {
    expect(await pick('board.json', sample('sensor-board-easyeda-pcb.json'))).toBe('drawings/dxf');
    expect(await pick('sheet.json', sample('sensor-board-easyeda.json'))).toBe('drawings/dxf');
    expect(await pick('project.epro', sample('sensor-board.epro'))).toBe('drawings/dxf');
    expect(await pick('config.json', new TextEncoder().encode('{"name":"x","docType":"1"}'))).not.toBe('drawings/dxf');
  });
});
