// Writes the small temperature sensor board (sensor U1, pull-up R1, capacitor C1, connector J1)
// in EasyEDA's formats, written from scratch for FormatReader (the same design as the KiCad,
// Altium and EAGLE samples):
//   samples/drawings/sensor-board-easyeda.json      EasyEDA Standard schematic (two sheets)
//   samples/drawings/sensor-board-easyeda-pcb.json  EasyEDA Standard board
//   samples/drawings/sensor-board.epro              EasyEDA Pro project (sheet, board, symbols, footprints)
import { writeFileSync } from 'node:fs';
import { strToU8, zipSync } from 'fflate';

const out = new URL('../samples/drawings/', import.meta.url);
let gid = 1;
const id = () => `gge${gid++}`;

// ------------------------------------------------------------------ Standard: schematic
// Units of 10 mil, y down. Shapes are stored where they are drawn.

const T = (mark, x, y, text, anchor = 'start', size = '') => `T~${mark}~${x}~${y}~0~#000080~Arial~${size}~~~~comment~${text}~1~${anchor}~${id()}~0~pinpart`;
/** A pin from (x, y) (the connection point) along dx/dy for 10 units, with its name inside the body. */
function pin(num, name, x, y, dx, dy, showName = name !== String(num)) {
  const ex = x + dx * 10;
  const ey = y + dy * 10;
  const path = dx ? `M ${ex} ${ey} h ${-dx * 10}` : `M ${ex} ${ey} v ${-dy * 10}`;
  const nameAt = [ex + dx * 3, ey + dy * 3 + (dx ? 3 : 0)];
  const numAt = [x + dx * 5, y + dy * 5 - 1];
  const rot = dx > 0 ? 180 : dx < 0 ? 0 : dy > 0 ? 270 : 90;
  return `P~show~0~${num}~${x}~${y}~${rot}~${id()}~0^^${x}~${y}^^${path}~#880000^^${showName ? 1 : 0}~${nameAt[0]}~${nameAt[1]}~0~${name}~${dx < 0 ? 'end' : 'start'}~~~#0000FF^^1~${numAt[0]}~${numAt[1]}~0~${num}~${dx < 0 ? 'start' : 'end'}~~~#0000FF^^0~${x}~${y}^^0~M ${x} ${y}`;
}
const lib = (x, y, pkg, pre, shapes) => [`LIB~${x}~${y}~package\`${pkg}\`spicePre\`${pre}\`~0~0~${id()}~~~0~${id()}~yes~yes~~~`, ...shapes].join('#@$');
const rect = (x, y, w, h) => `R~${x}~${y}~~~${w}~${h}~#880000~1~0~#FFFFFF~${id()}~0~`;
const wire = (...p) => `W~${p.join(' ')}~#008800~1~0~none~${id()}~0`;
const junction = (x, y) => `J~${x}~${y}~2.5~#CC0000~${id()}~0`;
const netLabel = (x, y, name) => `N~${x}~${y}~0~#000080~${name}~${id()}~start~${x + 2}~${y - 2}~Times New Roman~7pt~0`;
const flag = (type, x, y, name, shapes, tx, ty) => `F~${type}~${x}~${y}~0~${id()}~~0^^${x}~${y}^^${name}~#000000~${tx}~${ty}~0~start~1~Times New Roman~9pt~flag_${id()}^^${shapes.join('^^')}`;
const gnd = (x, y) => flag('part_netLabel_gnD', x, y, 'GND', [`PL~${x} ${y} ${x} ${y + 10}~#000000~1~0~transparent~${id()}~0`, `PL~${x - 9} ${y + 10} ${x + 9} ${y + 10}~#000000~1~0~transparent~${id()}~0`, `PL~${x - 6} ${y + 12} ${x + 6} ${y + 12}~#000000~1~0~transparent~${id()}~0`, `PL~${x - 3} ${y + 14} ${x + 3} ${y + 14}~#000000~1~0~transparent~${id()}~0`], x - 8, y + 26);
const vcc = (x, y) => flag('part_netLabel_VCC', x, y, '3V3', [`PL~${x} ${y} ${x} ${y - 10}~#000000~1~0~transparent~${id()}~0`, `PL~${x - 5} ${y - 10} ${x + 5} ${y - 10}~#000000~1~0~transparent~${id()}~0`], x - 8, y - 13);

const sheet1 = [
  // U1: the sensor. Left: V+ 5, SDA 6, SCL 1; right: GND 2, ALERT 3, ADD0 4.
  lib(430, 300, 'SOT-563', 'U', [T('P', 400, 278, 'U1'), T('N', 440, 278, 'TMP102'), rect(400, 280, 60, 40), pin(5, 'V+', 380, 290, 1, 0), pin(6, 'SDA', 380, 300, 1, 0), pin(1, 'SCL', 380, 310, 1, 0), pin(2, 'GND', 480, 290, -1, 0), pin(3, 'ALERT', 480, 300, -1, 0), pin(4, 'ADD0', 480, 310, -1, 0)]),
  // R1: pull-up from 3V3 to SDA (vertical).
  lib(320, 280, '0603', 'R', [T('P', 328, 278, 'R1'), T('N', 328, 288, '4.7k'), rect(316, 270, 8, 20), pin(1, '1', 320, 260, 0, 1), pin(2, '2', 320, 300, 0, -1)]),
  // C1: decoupling from V+ to GND (vertical).
  lib(360, 310, '0603', 'C', [T('P', 366, 308, 'C1'), T('N', 366, 318, '100nF'), `PL~354 308 366 308~#880000~1~0~none~${id()}~0`, `PL~354 312 366 312~#880000~1~0~none~${id()}~0`, pin(1, '1', 360, 290, 0, 1), pin(2, '2', 360, 330, 0, -1)]),
  // J1: the connector.
  lib(230, 305, 'HDR1X3', 'J', [T('P', 220, 288, 'J1'), T('N', 220, 340, 'Header 3'), rect(220, 292, 20, 36), pin(1, '1', 260, 300, -1, 0), pin(2, '2', 260, 310, -1, 0), pin(3, '3', 260, 320, -1, 0)]),
  vcc(340, 250),
  wire(340, 250, 340, 290, 380, 290),
  wire(320, 260, 340, 260),
  junction(340, 260),
  wire(260, 300, 380, 300),
  junction(320, 300),
  wire(260, 310, 380, 310),
  junction(360, 290),
  gnd(360, 330),
  wire(480, 290, 500, 290, 500, 330),
  wire(480, 310, 500, 310),
  junction(500, 310),
  gnd(500, 330),
  wire(260, 320, 270, 320, 270, 340),
  gnd(270, 340),
  `O~480~300~${id()}~M 476 296 L 484 304 M 484 296 L 476 304~#FF0000~0`,
  netLabel(275, 300, 'SDA'),
  netLabel(275, 310, 'SCL'),
  T('L', 220, 380, 'Temperature sensor board (I2C address 0x48)', 'start', '9pt'),
];
const sheet2 = [T('L', 220, 260, 'Assembly notes', 'start', '12pt'), T('L', 220, 280, 'Fit C1 close to U1 pin 5.', 'start', '9pt'), vcc(260, 320), gnd(300, 320)];
const doc = (shape) => ({ head: { docType: '1', editorVersion: '6.5.40', c_para: {}, x: '0', y: '0' }, canvas: 'CA~1000~1000~#FFFFFF~yes~#CCCCCC~5~1000~1000~line~5~pixel~5~0~0', shape, BBox: { x: 200, y: 240, width: 320, height: 160 }, colors: {} });
const sch = { editorVersion: '6.5.40', docType: '5', title: 'Sensor board', description: '', colors: {}, schematics: [{ docType: '1', title: 'Main', description: '', dataStr: doc(sheet1) }, { docType: '1', title: 'Notes', description: '', dataStr: doc(sheet2) }] };
writeFileSync(new URL('sensor-board-easyeda.json', out), JSON.stringify(sch, null, 1));

// ------------------------------------------------------------------ Standard: board
// Units of 10 mil, y down; the board's origin at (4000, 3000). 30 × 20 mm.

const X0 = 4000;
const Y0 = 3000;
const mm = (v) => +(v / 0.254).toFixed(4);
const P = (x, y) => [+(X0 + mm(x)).toFixed(4), +(Y0 + mm(20 - y)).toFixed(4)];
const track = (w, layer, net, ...pts) => `TRACK~${mm(w)}~${layer}~${net}~${pts.map(([x, y]) => P(x, y).join(' ')).join(' ')}~${id()}~0`;
function smd(num, x, y, w, h, net, layer = 1) {
  const [cx, cy] = P(x, y);
  const hw = mm(w) / 2;
  const hh = mm(h) / 2;
  const pts = [cx - hw, cy - hh, cx + hw, cy - hh, cx + hw, cy + hh, cx - hw, cy + hh].map((v) => +v.toFixed(4)).join(' ');
  return `PAD~RECT~${cx}~${cy}~${mm(w)}~${mm(h)}~${layer}~${net}~${num}~0~${pts}~0~${id()}~0~~Y~0~0~0.4~${cx},${cy}`;
}
function th(num, x, y, d, drill, net, square = false) {
  const [cx, cy] = P(x, y);
  const r = mm(d) / 2;
  const pts = square ? [cx - r, cy - r, cx + r, cy - r, cx + r, cy + r, cx - r, cy + r].map((v) => +v.toFixed(4)).join(' ') : '';
  return `PAD~${square ? 'RECT' : 'ELLIPSE'}~${cx}~${cy}~${mm(d)}~${mm(d)}~11~${net}~${num}~${mm(drill) / 2}~${pts}~0~${id()}~0~~Y~0~0~0.2~${cx},${cy}`;
}
/** A board text with its own stroke outline (EasyEDA stores the letters as a path). */
function boardText(mark, x, y, str, layer, h = 1) {
  const [tx, ty] = P(x, y);
  // A simple stroke font: each character a box-ish glyph, enough to show a stroked text.
  const w = mm(h) * 0.7;
  let path = '';
  [...str].forEach((_, i) => {
    const x0 = +(tx + i * w * 1.3).toFixed(4);
    path += `M ${x0} ${ty} L ${x0} ${+(ty - mm(h)).toFixed(4)} L ${+(x0 + w).toFixed(4)} ${+(ty - mm(h)).toFixed(4)} L ${+(x0 + w).toFixed(4)} ${ty} `;
  });
  return `TEXT~${mark}~${tx}~${ty}~${mm(0.15)}~0~0~${layer}~~${mm(h)}~${str}~${path.trim()}~~${id()}~~0~pinpart`;
}
const fp = (x, y, pkg, shapes) => [`LIB~${P(x, y).join('~')}~package\`${pkg}\`~0~~${id()}~1~${id()}~0~0~~yes~~`, ...shapes].join('#@$');
const board = {
  head: { docType: '3', editorVersion: '6.5.40', newgId: true, c_para: {}, x: X0, y: Y0, hasIdFlag: true, importFlag: 0, transformList: '' },
  canvas: 'CA~1000~1000~#000000~yes~#FFFFFF~10~1000~1000~line~0.5~mil~1~45~visible~0.5~4000~3000~0~yes',
  shape: [
    track(0.15, 10, '', [0, 0], [30, 0], [30, 20], [0, 20], [0, 0]),
    fp(14, 12, 'SOT-563', [smd(1, 13.2, 12.5, 0.6, 0.3, 'SCL'), smd(2, 13.2, 12, 0.6, 0.3, 'GND'), smd(3, 13.2, 11.5, 0.6, 0.3, ''), smd(4, 14.8, 11.5, 0.6, 0.3, 'GND'), smd(5, 14.8, 12, 0.6, 0.3, '3V3'), smd(6, 14.8, 12.5, 0.6, 0.3, 'SDA'), track(0.15, 3, '', [12.9, 13.1], [15.1, 13.1]), track(0.15, 3, '', [12.9, 10.9], [15.1, 10.9]), boardText('P', 12.9, 13.4, 'U1', 3)]),
    fp(17, 12, '0603', [smd(1, 17, 12.8, 0.9, 0.8, '3V3'), smd(2, 17, 11.2, 0.9, 0.8, 'SDA'), boardText('P', 17.8, 12.4, 'R1', 3)]),
    fp(11, 12, '0603', [smd(1, 11, 12.8, 0.9, 0.8, '3V3'), smd(2, 11, 11.2, 0.9, 0.8, 'GND'), boardText('P', 9.2, 12.4, 'C1', 3)]),
    fp(5, 10, 'HDR1X3', [th(1, 5, 12.54, 1.7, 1, 'SDA', true), th(2, 5, 10, 1.7, 1, 'SCL'), th(3, 5, 7.46, 1.7, 1, 'GND'), track(0.15, 3, '', [3.8, 14], [6.2, 14], [6.2, 6], [3.8, 6], [3.8, 14]), boardText('P', 3.8, 14.4, 'J1', 3)]),
    track(0.25, 1, 'SDA', [5, 12.54], [8, 15], [17, 15], [17, 11.2]),
    track(0.25, 1, 'SCL', [5, 10], [8, 10], [12, 12.5], [13.2, 12.5]),
    track(0.25, 1, '3V3', [14.8, 12], [16, 12.8], [17, 12.8]),
    track(0.25, 2, '3V3', [20, 12.8], [20, 16], [11, 16], [11, 14]),
    `VIA~${P(20, 12.8).join('~')}~${mm(0.6)}~3V3~${mm(0.3) / 2}~${id()}~0`,
    `VIA~${P(11, 14).join('~')}~${mm(0.6)}~3V3~${mm(0.3) / 2}~${id()}~0`,
    `HOLE~${P(2.5, 2.5).join("~")}~${mm(0.8)}~${id()}~0`,
    `HOLE~${P(27.5, 17.5).join("~")}~${mm(0.8)}~${id()}~0`,
    // A ground pour on the bottom with a cut-out around the via, its fill stored with it.
    (() => {
      const r = (x0, y0, x1, y1) => `M ${P(x0, y0).join(' ')} L ${P(x1, y0).join(' ')} L ${P(x1, y1).join(' ')} L ${P(x0, y1).join(' ')} Z`;
      const fill = JSON.stringify([[r(1, 1, 29, 19), r(19, 11.8, 21, 13.8)]]);
      return `COPPERAREA~${mm(0.25)}~2~GND~${r(1, 1, 29, 19)}~${mm(0.3)}~solid~${id()}~spoke~none~${fill}~0~${id()}~1~1~2~1~yes~0`;
    })(),
    `TEXT~L~${P(20, 3).join('~')}~${mm(0.15)}~0~0~3~~${mm(1.2)}~SENSOR v1~~~${id()}~~0~`,
  ],
  layers: ['1~TopLayer~#FF0000~true~true~true~', '2~BottomLayer~#0000FF~true~false~true~', '3~TopSilkLayer~#FFCC00~true~false~true~', '4~BottomSilkLayer~#66CC33~true~false~true~', '10~BoardOutLine~#FF00FF~true~false~true~', '11~Multi-Layer~#C0C0C0~true~false~true~', '12~Document~#FFFFFF~true~false~true~'],
  objects: [],
  BBox: { x: X0, y: Y0, width: mm(30), height: mm(20) },
  preference: { hideFootprints: '', hideNets: '' },
  DRCRULE: {},
  netColors: {},
};
writeFileSync(new URL('sensor-board-easyeda-pcb.json', out), JSON.stringify(board));

// ------------------------------------------------------------------ Pro project
// Schematic in units of 10 mil, board in mil, both y up. JSON lines.

const lines = (rows) => rows.map((r) => JSON.stringify(r)).join('\n') + '\n';
let e = 1;
const eid = () => `e${e++}`;

const symPin = (num, name, x, y, rot) => {
  const p = eid();
  return [['PIN', p, 1, 1, x, y, 10, rot, null, 0, 0, 1], ['ATTR', eid(), p, 'NAME', name, false, name !== String(num), x, y, 0, 'st1', 0], ['ATTR', eid(), p, 'NUMBER', String(num), false, true, x, y, 0, 'st1', 0]];
};
const symbol = (type, part, body, pins) => lines([['DOCTYPE', 'SYMBOL', '1.1'], ['HEAD', { symbolType: type, originX: 0, originY: 0, version: '2.2' }], ['LINESTYLE', 'st2', null, '#880000', null, null], ['FONTSTYLE', 'st1', null, null, null, null, null, null, null, null, null, 0], ['PART', part, { BBOX: [-30, -30, 30, 30] }], ...body, ...pins.flat()]);
const SYM_U = symbol(2, 'TMP102.1', [['RECT', eid(), -20, 15, 20, -15, 0, 0, 0, 'st2', 0]], [symPin(5, 'V+', -30, 10, 0), symPin(6, 'SDA', -30, 0, 0), symPin(1, 'SCL', -30, -10, 0), symPin(2, 'GND', 30, 10, 180), symPin(3, 'ALERT', 30, 0, 180), symPin(4, 'ADD0', 30, -10, 180)]);
const SYM_R = symbol(2, 'R.1', [['RECT', eid(), -4, 10, 4, -10, 0, 0, 0, 'st2', 0]], [symPin(1, '1', 0, 20, 270), symPin(2, '2', 0, -20, 90)]);
const SYM_GND = symbol(18, 'GND.1', [['POLY', eid(), [0, 0, 0, -10], false, 'st2', 0], ['POLY', eid(), [-9, -10, 9, -10], false, 'st2', 0], ['POLY', eid(), [-5, -13, 5, -13], false, 'st2', 0]], [[['PIN', 'p1', 1, 1, 0, 0, 0, 270, null, 0, 0, 1]]]);

const comp = (cid, part, x, y, rot, attrs) => [['COMPONENT', cid, part, x, y, rot, 0, {}, 0], ...attrs.map(([k, v, vis, ax, ay]) => ['ATTR', eid(), cid, k, v, false, vis, ax ?? null, ay ?? null, 0, 'st1', 0])];
const SHEET = lines([
  ['DOCTYPE', 'SCH', '1.1'],
  ['HEAD', { originX: 0, originY: 0, version: '2.2', maxId: 100 }],
  ['FONTSTYLE', 'st1', null, null, null, null, null, null, null, null, 2, 0],
  ['LINESTYLE', 'st3', null, '#008800', null, null],
  ...comp('c1', 'TMP102.1', 100, 0, 0, [['Device', 'dev-u'], ['Designator', 'U1', true, 80, 20], ['Name', 'TMP102', true, 80, -25]]),
  ...comp('c2', 'R.1', 40, 30, 0, [['Device', 'dev-r'], ['Designator', 'R1', true, 47, 32], ['Name', '4.7k', true, 47, 24]]),
  ...comp('c3', 'GND.1', 150, -20, 0, [['Device', 'dev-gnd'], ['Global Net Name', 'GND', true, 145, -40]]),
  ['WIRE', 'w1', [[70, 0, 40, 0], [40, 0, 0, 0]], 'st3', 0],
  ['ATTR', eid(), 'w1', 'NET', 'SDA', false, true, 5, 2, 0, 'st1', 0],
  ['WIRE', 'w2', [[40, 0, 40, 10]], 'st3', 0],
  ['WIRE', 'w3', [[130, 10, 150, 10, 150, -20]], 'st3', 0],
  ['TEXT', eid(), 0, -50, 0, 'Temperature sensor board (I2C address 0x48)', 'st1', 0],
]);

/** A footprint: pads (number, x, y, w, h) on the top copper and a silkscreen outline. */
const footprint = (pads, outline) => lines([['DOCTYPE', 'FOOTPRINT', '1.3'], ['CANVAS', 0, 0, 'mil', 5, 5], ...pads.map(([num, x, y, w, h, hole]) => ['PAD', eid(), 0, '', hole ? 12 : 1, String(num), x, y, 0, hole ? ['ROUND', hole, hole] : null, [hole ? 'ELLIPSE' : 'RECT', w, h, 0], [], 0, 0, 0, 1, 0, 2, 2, 0, 0, 0]), ['POLY', eid(), 0, '', 3, 6, outline, 0]]);
const FP_SOT = footprint([[1, -31.5, 19.7, 23.6, 11.8], [2, -31.5, 0, 23.6, 11.8], [3, -31.5, -19.7, 23.6, 11.8], [4, 31.5, -19.7, 23.6, 11.8], [5, 31.5, 0, 23.6, 11.8], [6, 31.5, 19.7, 23.6, 11.8]], ['R', -43, 43, 86, 86, 0, 0]);
const FP_0603 = footprint([[1, -31.5, 0, 31.5, 35.4], [2, 31.5, 0, 31.5, 35.4]], [-12, 24, 'L', 12, 24]);

const MILS = (v) => +(v / 0.0254).toFixed(2);
const PCB = lines([
  ['DOCTYPE', 'PCB', '1.6'],
  ['CANVAS', 0, 0, 'mil', 1, 1, 1, 1, 0.1, 0.1, 1],
  ['LAYER', 1, 'TOP', 'Top Layer', 3, '#ff0000', 1, '#7f0000', 1],
  ['LAYER', 2, 'BOTTOM', 'Bottom Layer', 3, '#0000ff', 1, '#00007f', 1],
  ['LAYER', 3, 'TOP_SILK', 'Top Silkscreen Layer', 3, '#ffcc00', 1, '#7f6600', 1],
  ['LAYER', 4, 'BOT_SILK', 'Bottom Silkscreen Layer', 3, '#66cc33', 1, '#336619', 1],
  ['LAYER', 11, 'OUTLINE', 'Board Outline Layer', 3, '#ff00ff', 1, '#7f007f', 1],
  ['LAYER', 12, 'MULTI', 'Multi-Layer', 3, '#c0c0c0', 1, '#606060', 1],
  ['POLY', eid(), 0, '', 11, 6, ['R', 0, MILS(20), MILS(30), MILS(20), 0, MILS(1)], 0],
  ['LINE', eid(), 0, 'SDA', 1, MILS(10), MILS(12), MILS(17), MILS(12), 10, 0],
  ['ARC', eid(), 0, 'SCL', 1, MILS(10), MILS(8), MILS(14), MILS(8), 90, 10, 0],
  ['VIA', eid(), 0, '3V3', '', MILS(20), MILS(14), 12, 24, 0, -1000, -1000, 0],
  ['POUR', 'pour1', 0, 'GND', 2, 10, 'POUR1', 0, [['R', MILS(1), MILS(19), MILS(28), MILS(18), 0, 0]], ['SOLID', 6], 0, 0],
  ['POURED', 'pd1', 'pour1', 0, true, [[MILS(1) / 10, MILS(1) / 10, 'L', MILS(29) / 10, MILS(1) / 10, MILS(29) / 10, MILS(19) / 10, MILS(1) / 10, MILS(19) / 10], [MILS(19) / 10, MILS(13) / 10, 'L', MILS(21) / 10, MILS(13) / 10, MILS(21) / 10, MILS(15) / 10, MILS(19) / 10, MILS(15) / 10]]],
  ['STRING', eid(), 0, 3, MILS(20), MILS(3), 'SENSOR v1', 'default', 47, 6, 0, 0, 1, 0, 0, 0, 0, 0],
  ['STRING', eid(), 0, 4, MILS(20), MILS(17), 'BOTTOM', 'default', 47, 6, 0, 0, 1, 0, 0, 0, 0, 0],
  ['COMPONENT', 'u1', 0, 1, MILS(14), MILS(12), 0, {}, 0],
  ['ATTR', eid(), 0, 'u1', 3, null, null, 'Device', 'dev-u', 0, 0, 'default', 40, 6, 0, 0, 3, 0, 0, 0, 0, 0],
  ['ATTR', eid(), 0, 'u1', 3, MILS(12.5), MILS(14), 'Designator', 'U1', 0, 1, 'default', 40, 6, 0, 0, 1, 0, 0, 0, 0, 0],
  ['COMPONENT', 'r1', 0, 1, MILS(17), MILS(10), 90, {}, 0],
  ['ATTR', eid(), 0, 'r1', 3, null, null, 'Device', 'dev-r', 0, 0, 'default', 40, 6, 0, 0, 3, 0, 0, 0, 0, 0],
  ['ATTR', eid(), 0, 'r1', 3, MILS(18), MILS(10), 'Designator', 'R1', 0, 1, 'default', 40, 6, 0, 0, 2, 0, 0, 0, 0, 0],
  // C1 is on the bottom side: its pads land on the bottom copper.
  ['COMPONENT', 'c1', 0, 2, MILS(24), MILS(10), 0, {}, 0],
  ['ATTR', eid(), 0, 'c1', 4, null, null, 'Device', 'dev-r', 0, 0, 'default', 40, 6, 0, 0, 3, 0, 0, 0, 0, 0],
  ['ATTR', eid(), 0, 'c1', 4, MILS(24), MILS(8), 'Designator', 'C1', 0, 1, 'default', 40, 6, 0, 0, 5, 0, 0, 0, 0, 0],
]);

const project = {
  schematics: { s1: { name: 'Sensor', sheets: [{ name: 'Main', id: 1, uuid: 'sh1' }] } },
  pcbs: { b1: 'Sensor board' },
  panels: {},
  symbols: { 'sym-u': { title: 'TMP102', type: 2 }, 'sym-r': { title: 'R', type: 2 }, 'sym-gnd': { title: 'GND', type: 18 } },
  footprints: { 'fp-sot': { title: 'SOT-563', type: 4 }, 'fp-0603': { title: '0603', type: 4 } },
  devices: {
    'dev-u': { title: 'TMP102', attributes: { Symbol: 'sym-u', Footprint: 'fp-sot', Designator: 'U?', Name: 'TMP102' } },
    'dev-r': { title: '4.7k', attributes: { Symbol: 'sym-r', Footprint: 'fp-0603', Designator: 'R?', Name: '4.7k' } },
    'dev-gnd': { title: 'GND', attributes: { Symbol: 'sym-gnd', 'Global Net Name': 'GND' } },
  },
  boards: { Main: { schematic: 's1', pcb: 'b1' } },
  config: { title: 'Sensor board' },
};
const files = {
  'project.json': strToU8(JSON.stringify(project, null, 2)),
  'SHEET/s1/1.esch': strToU8(SHEET),
  'SYMBOL/sym-u.esym': strToU8(SYM_U),
  'SYMBOL/sym-r.esym': strToU8(SYM_R),
  'SYMBOL/sym-gnd.esym': strToU8(SYM_GND),
  'FOOTPRINT/fp-sot.efoo': strToU8(FP_SOT),
  'FOOTPRINT/fp-0603.efoo': strToU8(FP_0603),
  'PCB/b1.epcb': strToU8(PCB),
};
writeFileSync(new URL('sensor-board.epro', out), zipSync(files, { level: 9, mtime: new Date('2026-12-04T00:00:00Z') }));
console.log('wrote sensor-board-easyeda.json, sensor-board-easyeda-pcb.json, sensor-board.epro');
