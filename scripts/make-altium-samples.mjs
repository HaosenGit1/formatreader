// Writes samples/drawings/sensor-board.SchDoc / .SchLib / .PcbDoc / .PcbLib: a small temperature
// sensor board (sensor U1, pull-up R1, capacitor C1, connector J1) in Altium Designer's own file
// layout — OLE compound files whose streams hold "|KEY=VALUE|" records (schematics, board
// settings, components) and binary records (tracks, pads, vias, texts, copper regions).
// Written from scratch for FormatReader (same design as the KiCad samples).
import { writeFileSync } from 'node:fs';
import CFB from 'cfb';

const out = new URL('../samples/drawings/', import.meta.url);

// ------------------------------------------------------------------ record writers

const props = (o) => '|' + Object.entries(o).map(([k, v]) => `${k}=${v}`).join('|');
/** A text record: 4-byte length (with the closing 0), the text, a 0. */
function textRec(o) {
  const body = Buffer.concat([Buffer.from(typeof o === 'string' ? o : props(o), 'latin1'), Buffer.from([0])]);
  const len = Buffer.alloc(4);
  len.writeUInt32LE(body.length);
  return Buffer.concat([len, body]);
}
/** A binary record (top byte of the length set), as libraries store pins. */
function binRec(body) {
  const len = Buffer.alloc(4);
  len.writeUInt32LE((body.length | 0x01000000) >>> 0);
  return Buffer.concat([len, body]);
}
class W {
  parts = [];
  u8(v) { const b = Buffer.alloc(1); b.writeUInt8(v & 255); this.parts.push(b); return this; }
  u16(v) { const b = Buffer.alloc(2); b.writeUInt16LE(v & 0xffff); this.parts.push(b); return this; }
  i16(v) { const b = Buffer.alloc(2); b.writeInt16LE(v); this.parts.push(b); return this; }
  i32(v) { const b = Buffer.alloc(4); b.writeInt32LE(Math.round(v)); this.parts.push(b); return this; }
  u32(v) { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); this.parts.push(b); return this; }
  f64(v) { const b = Buffer.alloc(8); b.writeDoubleLE(v); this.parts.push(b); return this; }
  zero(n) { this.parts.push(Buffer.alloc(n)); return this; }
  bytes(b) { this.parts.push(Buffer.from(b)); return this; }
  str8(s) { const b = Buffer.from(s, 'latin1'); return this.u8(b.length).bytes(b); }
  get buf() { return Buffer.concat(this.parts); }
}
/** A sub-record: 4-byte length, then the bytes. */
const sub = (w) => { const b = w.buf; const len = Buffer.alloc(4); len.writeUInt32LE(b.length); return Buffer.concat([len, b]); };

// ------------------------------------------------------------------ schematic

// Units: 10 mil. The sheet is A4 (1150 × 760).
const sch = [];
const add = (o) => (sch.push(o), sch.length - 1);
add({ RECORD: 31, FONTIDCOUNT: 2, SIZE1: 10, FONTNAME1: 'Times New Roman', SIZE2: 14, FONTNAME2: 'Arial', SHEETSTYLE: 0, BORDERON: 'T', TITLEBLOCKON: 'T', AREACOLOR: 16317695, SNAPGRIDSIZE: 10 });
add({ RECORD: 41, NAME: 'Title', TEXT: 'Temperature sensor board', OWNERPARTID: -1 });
add({ RECORD: 41, NAME: 'Revision', TEXT: 'A', OWNERPARTID: -1 });
add({ RECORD: 41, NAME: 'DrawnBy', TEXT: 'FormatReader sample', OWNERPARTID: -1 });

const BODY = { COLOR: 128, AREACOLOR: 11599871, ISSOLID: 'T', LINEWIDTH: 1 };
/** A pin: body end (x, y), pointing 0 right / 1 up / 2 left / 3 down, length 20 (or 10). */
const pin = (owner, x, y, orient, num, name, extra = {}) =>
  add({ RECORD: 2, OWNERINDEX: owner, OWNERPARTID: 1, 'LOCATION.X': x, 'LOCATION.Y': y, PINLENGTH: extra.len ?? 20, PINCONGLOMERATE: orient | (extra.hideName ? 0 : 8 | 16), DESIGNATOR: num, NAME: name, ELECTRICAL: extra.el ?? 4, ...(extra.dot ? { SYMBOL_OUTEREDGE: 1 } : {}) });

// U1: the sensor (body 400…460 × 360…420)
const u1 = add({ RECORD: 1, LIBREFERENCE: 'TMP102', COMPONENTDESCRIPTION: 'Digital temperature sensor, I2C', 'LOCATION.X': 400, 'LOCATION.Y': 420, CURRENTPARTID: 1, PARTCOUNT: 2, DISPLAYMODECOUNT: 1, OWNERPARTID: -1, SOURCELIBRARYNAME: 'sensor-board.SchLib' });
add({ RECORD: 14, OWNERINDEX: u1, OWNERPARTID: 1, 'LOCATION.X': 400, 'LOCATION.Y': 360, 'CORNER.X': 460, 'CORNER.Y': 420, ...BODY });
pin(u1, 400, 410, 2, '5', 'V+', { el: 7 });
pin(u1, 400, 370, 2, '2', 'GND', { el: 7 });
pin(u1, 460, 410, 0, '6', 'SDA', { el: 1 });
pin(u1, 460, 390, 0, '1', 'SCL', { el: 0 });
pin(u1, 460, 370, 0, '3', 'ALERT', { el: 2, dot: true });
add({ RECORD: 34, OWNERINDEX: u1, OWNERPARTID: -1, NAME: 'Designator', TEXT: 'U1', 'LOCATION.X': 400, 'LOCATION.Y': 424, COLOR: 8388608, FONTID: 1 });
add({ RECORD: 41, OWNERINDEX: u1, OWNERPARTID: -1, NAME: 'Comment', TEXT: 'TMP102', 'LOCATION.X': 400, 'LOCATION.Y': 348, COLOR: 8388608, FONTID: 1 });

// R1: the SDA pull-up, upright at x = 520 (body 515…525 × 420…440)
const r1 = add({ RECORD: 1, LIBREFERENCE: 'RES', COMPONENTDESCRIPTION: 'Resistor', 'LOCATION.X': 520, 'LOCATION.Y': 430, ORIENTATION: 1, CURRENTPARTID: 1, PARTCOUNT: 2, DISPLAYMODECOUNT: 1, OWNERPARTID: -1 });
add({ RECORD: 6, OWNERINDEX: r1, OWNERPARTID: 1, LOCATIONCOUNT: 8, X1: 520, Y1: 440, X2: 524, Y2: 437, X3: 516, Y3: 433, X4: 524, Y4: 429, X5: 516, Y5: 425, X6: 524, Y6: 421, X7: 520, Y7: 420, X8: 520, Y8: 420, COLOR: 128, LINEWIDTH: 1 });
pin(r1, 520, 440, 1, '1', '1', { len: 10, hideName: true });
pin(r1, 520, 420, 3, '2', '2', { len: 10, hideName: true });
add({ RECORD: 34, OWNERINDEX: r1, OWNERPARTID: -1, NAME: 'Designator', TEXT: 'R1', 'LOCATION.X': 530, 'LOCATION.Y': 434, COLOR: 8388608, FONTID: 1 });
add({ RECORD: 41, OWNERINDEX: r1, OWNERPARTID: -1, NAME: 'Comment', TEXT: '4.7k', 'LOCATION.X': 530, 'LOCATION.Y': 422, COLOR: 8388608, FONTID: 1 });

// C1: decoupling, upright at x = 300 (plates at y = 392 and 388)
const c1 = add({ RECORD: 1, LIBREFERENCE: 'CAP', COMPONENTDESCRIPTION: 'Capacitor', 'LOCATION.X': 300, 'LOCATION.Y': 390, ORIENTATION: 1, CURRENTPARTID: 1, PARTCOUNT: 2, DISPLAYMODECOUNT: 1, OWNERPARTID: -1 });
add({ RECORD: 13, OWNERINDEX: c1, OWNERPARTID: 1, 'LOCATION.X': 292, 'LOCATION.Y': 392, 'CORNER.X': 308, 'CORNER.Y': 392, COLOR: 128, LINEWIDTH: 2 });
add({ RECORD: 13, OWNERINDEX: c1, OWNERPARTID: 1, 'LOCATION.X': 292, 'LOCATION.Y': 388, 'CORNER.X': 308, 'CORNER.Y': 388, COLOR: 128, LINEWIDTH: 2 });
pin(c1, 300, 392, 1, '1', '1', { len: 18, hideName: true });
pin(c1, 300, 388, 3, '2', '2', { len: 18, hideName: true });
add({ RECORD: 34, OWNERINDEX: c1, OWNERPARTID: -1, NAME: 'Designator', TEXT: 'C1', 'LOCATION.X': 312, 'LOCATION.Y': 394, COLOR: 8388608, FONTID: 1 });
add({ RECORD: 41, OWNERINDEX: c1, OWNERPARTID: -1, NAME: 'Comment', TEXT: '100nF', 'LOCATION.X': 312, 'LOCATION.Y': 380, COLOR: 8388608, FONTID: 1 });

// J1: the 3-pin connector (body 660…690 × 360…420)
const j1 = add({ RECORD: 1, LIBREFERENCE: 'HEADER-3', COMPONENTDESCRIPTION: 'Header, 3 pins, 2.54 mm', 'LOCATION.X': 660, 'LOCATION.Y': 420, CURRENTPARTID: 1, PARTCOUNT: 2, DISPLAYMODECOUNT: 1, OWNERPARTID: -1 });
add({ RECORD: 14, OWNERINDEX: j1, OWNERPARTID: 1, 'LOCATION.X': 660, 'LOCATION.Y': 360, 'CORNER.X': 690, 'CORNER.Y': 420, ...BODY });
pin(j1, 660, 410, 2, '1', 'SDA', { len: 20 });
pin(j1, 660, 390, 2, '2', 'SCL', { len: 20 });
pin(j1, 660, 370, 2, '3', 'GND', { len: 20 });
add({ RECORD: 34, OWNERINDEX: j1, OWNERPARTID: -1, NAME: 'Designator', TEXT: 'J1', 'LOCATION.X': 660, 'LOCATION.Y': 424, COLOR: 8388608, FONTID: 1 });
add({ RECORD: 41, OWNERINDEX: j1, OWNERPARTID: -1, NAME: 'Comment', TEXT: 'Header 3', 'LOCATION.X': 660, 'LOCATION.Y': 348, COLOR: 8388608, FONTID: 1 });

// Wires, power ports, net labels, a junction, a no-ERC mark, a note.
const wire = (...xy) => add({ RECORD: 27, LOCATIONCOUNT: xy.length / 2, ...Object.fromEntries(xy.flatMap((v, i) => [[`${i % 2 ? 'Y' : 'X'}${(i >> 1) + 1}`, v]])), COLOR: 8388608, LINEWIDTH: 1 });
wire(380, 410, 340, 410, 340, 460);
wire(300, 410, 300, 430, 340, 430);
wire(380, 370, 340, 370, 340, 340);
wire(300, 370, 300, 350, 340, 350);
wire(520, 450, 520, 460);
wire(480, 410, 640, 410);
wire(480, 390, 640, 390);
wire(520, 410, 520, 410);
wire(640, 370, 620, 370, 620, 340);
wire(480, 370, 500, 370);
add({ RECORD: 29, 'LOCATION.X': 520, 'LOCATION.Y': 410, COLOR: 8388608 });
add({ RECORD: 29, 'LOCATION.X': 340, 'LOCATION.Y': 430, COLOR: 8388608 });
add({ RECORD: 29, 'LOCATION.X': 340, 'LOCATION.Y': 350, COLOR: 8388608 });
add({ RECORD: 22, 'LOCATION.X': 500, 'LOCATION.Y': 370, COLOR: 255 });
add({ RECORD: 17, 'LOCATION.X': 340, 'LOCATION.Y': 460, ORIENTATION: 1, STYLE: 2, TEXT: '3V3', SHOWNETNAME: 'T', COLOR: 128 });
add({ RECORD: 17, 'LOCATION.X': 520, 'LOCATION.Y': 460, ORIENTATION: 1, STYLE: 2, TEXT: '3V3', SHOWNETNAME: 'T', COLOR: 128 });
add({ RECORD: 17, 'LOCATION.X': 340, 'LOCATION.Y': 340, ORIENTATION: 3, STYLE: 4, TEXT: 'GND', SHOWNETNAME: 'T', COLOR: 128 });
add({ RECORD: 17, 'LOCATION.X': 620, 'LOCATION.Y': 340, ORIENTATION: 3, STYLE: 4, TEXT: 'GND', SHOWNETNAME: 'T', COLOR: 128 });
add({ RECORD: 25, 'LOCATION.X': 560, 'LOCATION.Y': 411, TEXT: 'SDA', COLOR: 128, FONTID: 1 });
add({ RECORD: 25, 'LOCATION.X': 560, 'LOCATION.Y': 391, TEXT: 'SCL', COLOR: 128, FONTID: 1 });
add({ RECORD: 4, 'LOCATION.X': 300, 'LOCATION.Y': 520, TEXT: 'Temperature sensor board (I2C address 0x48)', COLOR: 8388608, FONTID: 2 });

const header = textRec({ HEADER: 'Protel for Windows - Schematic Capture Binary File Version 5.0', WEIGHT: sch.length });
function compound(streams) {
  const doc = CFB.utils.cfb_new();
  for (const [path, data] of Object.entries(streams)) CFB.utils.cfb_add(doc, path, data);
  CFB.utils.cfb_del(doc, '\u0001Sh33tJ5');
  return CFB.write(doc, { type: 'buffer' });
}
writeFileSync(new URL('sensor-board.SchDoc', out), compound({ FileHeader: Buffer.concat([header, ...sch.map(textRec)]), Storage: textRec({ HEADER: 'Icon storage' }) }));

// ------------------------------------------------------------------ symbol library

/** A library pin, the binary way newer Altium stores them. */
function binPin(x, y, orient, num, name, len = 20, shown = 8 | 16) {
  const w = new W().i32(2).u8(0).i16(1).u8(0).u8(0).u8(0).u8(0).u8(0).str8('').u8(0).u8(4).u8(orient | shown).i16(len).i16(x).i16(y).i32(0).str8(name).str8(num).str8('');
  return binRec(w.buf);
}
const libComp = (ref, desc) => textRec({ RECORD: 1, LibReference: ref, ComponentDescription: desc, PartCount: 2, DisplayModeCount: 1, CurrentPartId: 1, OwnerPartId: -1 });
const tmp102 = Buffer.concat([
  libComp('TMP102', 'Digital temperature sensor, I2C'),
  textRec({ RECORD: 14, OwnerPartId: 1, 'Location.X': 0, 'Location.Y': -60, 'Corner.X': 60, 'Corner.Y': 0, Color: 128, AreaColor: 11599871, IsSolid: 'T', LineWidth: 1 }),
  binPin(0, -10, 2, '5', 'V+'),
  binPin(0, -50, 2, '2', 'GND'),
  binPin(60, -10, 0, '6', 'SDA'),
  binPin(60, -30, 0, '1', 'SCL'),
  binPin(60, -50, 0, '3', 'ALERT'),
  textRec({ RECORD: 34, OwnerPartId: -1, Name: 'Designator', Text: 'U?', 'Location.X': 0, 'Location.Y': 4 }),
]);
const res = Buffer.concat([
  libComp('RES', 'Resistor'),
  textRec({ RECORD: 14, OwnerPartId: 1, 'Location.X': -4, 'Location.Y': -10, 'Corner.X': 4, 'Corner.Y': 10, Color: 128, AreaColor: 11599871, IsSolid: 'T', LineWidth: 1 }),
  binPin(0, 10, 1, '1', '1', 10, 0),
  binPin(0, -10, 3, '2', '2', 10, 0),
]);
const libHeader = textRec({ HEADER: 'Protel for Windows - Schematic Library Editor Binary File Version 5.0', Weight: 20, FontIdCount: 1, Size1: 10, FontName1: 'Times New Roman', CompCount: 2, LibRef0: 'TMP102', CompDescr0: 'Digital temperature sensor, I2C', PartCount0: 2, LibRef1: 'RES', CompDescr1: 'Resistor', PartCount1: 2 });
writeFileSync(new URL('sensor-board.SchLib', out), compound({ FileHeader: libHeader, 'TMP102/Data': tmp102, 'RES/Data': res, Storage: textRec({ HEADER: 'Icon storage' }) }));

// ------------------------------------------------------------------ board

const U = (mm) => mm / 0.00000254; // mm → 1/10000 mil
const mil = (mm) => `${(mm / 0.0254).toFixed(4)}mil`;
const L = { top: 1, bottom: 32, topOverlay: 33, bottomOverlay: 34, topSolder: 37, keepout: 56, mech1: 57, multi: 74 };
const NONE = 0xffff;

function track(layer, x0, y0, x1, y1, width, net = 0, comp = NONE) {
  const w = new W().u8(layer).u8(4).u8(0).u16(net).u16(NONE).u16(comp).zero(4).i32(U(x0)).i32(U(y0)).i32(U(x1)).i32(U(y1)).i32(U(width)).u16(0).u8(0);
  return Buffer.concat([Buffer.from([4]), sub(w)]);
}
function arc(layer, cx, cy, r, a0, a1, width, comp = NONE) {
  const w = new W().u8(layer).u8(4).u8(0).u16(0).u16(NONE).u16(comp).zero(4).i32(U(cx)).i32(U(cy)).i32(U(r)).f64(a0).f64(a1).i32(U(width)).u16(0);
  return Buffer.concat([Buffer.from([1]), sub(w)]);
}
/** A pad: shape 1 round / oval, 2 rectangle, 3 octagon; round = rounded-corner percentage (sub-record 6). */
function pad(name, layer, x, y, w, h, shape, { hole = 0, rot = 0, net = 0, comp = NONE, round = 0 } = {}) {
  const s5 = new W().u8(layer).u8(4).u8(0).u16(net).zero(2).u16(comp).zero(4).i32(U(x)).i32(U(y));
  for (let i = 0; i < 3; i++) s5.i32(U(w)).i32(U(h));
  s5.i32(U(hole)).u8(shape).u8(shape).u8(shape).f64(rot).u8(hole ? 1 : 0).u8(0).u8(0).zero(23).i32(0).i32(0).zero(7).u8(0).u8(0).zero(3).i32(0);
  const s6 = new W();
  if (round) {
    s6.zero(29 * 4 * 2 + 29 + 1).u8(0).i32(0).f64(0).zero(32 * 4 * 2 + 1);
    const alt = Buffer.alloc(32, 9);
    const rad = Buffer.alloc(32, round);
    s6.bytes(alt).bytes(rad);
  }
  return Buffer.concat([Buffer.from([2]), sub(new W().str8(name)), sub(new W()), sub(new W()), sub(new W()), sub(s5), sub(s6)]);
}
function via(x, y, d, hole, net = 0) {
  const w = new W().u8(0).u8(4).u8(0).u16(net).zero(2).u16(NONE).zero(4).i32(U(x)).i32(U(y)).i32(U(d)).i32(U(hole)).u8(1).u8(32);
  return Buffer.concat([Buffer.from([3]), sub(w)]);
}
const wide = [];
function textRecPcb(layer, x, y, height, s, { rot = 0, comp = NONE, designator = false, comment = false, mirrored = false } = {}) {
  const idx = wide.length;
  wide.push(s);
  const w = new W().u8(layer).zero(6).u16(comp).zero(4).i32(U(x)).i32(U(y)).i32(U(height)).u16(0).f64(rot).u8(mirrored ? 1 : 0).i32(U(height / 8));
  w.u8(comment ? 1 : 0).u8(designator ? 1 : 0).u8(0).u8(0).u8(0).u8(0);
  const font = Buffer.alloc(64);
  font.write('Arial', 'utf16le');
  w.bytes(font).u8(0).i32(0).u32(idx).zero(4).u8(0).i32(0).i32(0).u8(0).i32(0);
  return Buffer.concat([Buffer.from([5]), sub(w), sub(new W().str8(s))]);
}
function fill(layer, x0, y0, x1, y1, rot = 0) {
  const w = new W().u8(layer).u8(4).u8(0).u16(0).zero(2).u16(NONE).zero(4).i32(U(x0)).i32(U(y0)).i32(U(x1)).i32(U(y1)).f64(rot);
  return Buffer.concat([Buffer.from([6]), sub(w)]);
}
/** A copper region with arcs allowed in its outline (ShapeBasedRegions6), and holes. */
function region(layer, outline, holes, net = 0) {
  const p = Buffer.concat([Buffer.from(props({ V7_LAYER: layer === L.bottom ? 'BOTTOM' : 'TOP', KIND: 0, NAME: 'GND pour', ISSHAPEBASED: 'TRUE' }), 'latin1'), Buffer.from([0])]);
  const w = new W().u8(layer).u8(4).u8(0).u16(net).u16(0).u16(NONE).zero(5).u16(holes.length).zero(2).u32(p.length).bytes(p).u32(outline.length);
  for (const [x, y] of [...outline, outline[0]]) w.u8(0).i32(U(x)).i32(U(y)).i32(0).i32(0).i32(0).f64(0).f64(0);
  for (const h of holes) {
    w.u32(h.length);
    for (const [x, y] of h) w.f64(U(x)).f64(U(y));
  }
  return Buffer.concat([Buffer.from([11]), sub(w)]);
}

// Board 30 × 20 mm, origin at its bottom-left corner (Altium boards sit inside a big work area).
const OX = 100;
const OY = 80;
const P = (x, y) => [OX + x, OY + y];
const board = textRec({ ORIGINX: mil(OX), ORIGINY: mil(OY), KIND0: 0, VX0: mil(OX), VY0: mil(OY), KIND1: 0, VX1: mil(OX + 30), VY1: mil(OY), KIND2: 0, VX2: mil(OX + 30), VY2: mil(OY + 20), KIND3: 0, VX3: mil(OX), VY3: mil(OY + 20), KIND4: 0, VX4: mil(OX), VY4: mil(OY), LAYER1NAME: 'Top Layer', LAYER32NAME: 'Bottom Layer', LAYER33NAME: 'Top Overlay', LAYER57NAME: 'Mechanical 1', LAYERSETSCOUNT: 1 });
const comps = [
  { PATTERN: 'SOT-563', SOURCEDESIGNATOR: 'U1', X: mil(OX + 10), Y: mil(OY + 10), ROTATION: '0.000', LAYER: 'TOP', NAMEON: 'TRUE', COMMENTON: 'FALSE' },
  { PATTERN: '0603', SOURCEDESIGNATOR: 'R1', X: mil(OX + 17), Y: mil(OY + 13), ROTATION: '90.000', LAYER: 'TOP', NAMEON: 'TRUE', COMMENTON: 'FALSE' },
  { PATTERN: '0603', SOURCEDESIGNATOR: 'C1', X: mil(OX + 5), Y: mil(OY + 10), ROTATION: '90.000', LAYER: 'TOP', NAMEON: 'TRUE', COMMENTON: 'FALSE' },
  { PATTERN: 'HDR1X3', SOURCEDESIGNATOR: 'J1', X: mil(OX + 26), Y: mil(OY + 10), ROTATION: '90.000', LAYER: 'TOP', NAMEON: 'TRUE', COMMENTON: 'TRUE' },
].map(textRec);
const [GND, V33, SDA, SCL] = [1, 2, 3, 4];
const pads = [
  // U1 (SOT-563): 3 pads each side, 0.5 mm pitch
  ...[['1', -0.8, 0.5, SCL], ['2', -0.8, 0, GND], ['3', -0.8, -0.5, 0], ['4', 0.8, -0.5, 0], ['5', 0.8, 0, V33], ['6', 0.8, 0.5, SDA]].map(([n, dx, dy, net]) => pad(n, L.top, ...P(10 + dx, 10 + dy), 0.6, 0.3, 2, { net, comp: 0, round: 30 })),
  // R1, C1 (0603), turned 90°
  pad('1', L.top, ...P(17, 13.8), 0.9, 0.8, 2, { rot: 90, net: V33, comp: 1 }),
  pad('2', L.top, ...P(17, 12.2), 0.9, 0.8, 2, { rot: 90, net: SDA, comp: 1 }),
  pad('1', L.top, ...P(5, 10.8), 0.9, 0.8, 2, { rot: 90, net: V33, comp: 2 }),
  pad('2', L.top, ...P(5, 9.2), 0.9, 0.8, 2, { rot: 90, net: GND, comp: 2 }),
  // J1: through-hole header, square pin 1
  pad('1', L.multi, ...P(26, 12.54), 1.7, 1.7, 2, { hole: 1.0, net: SDA, comp: 3 }),
  pad('2', L.multi, ...P(26, 10), 1.7, 1.7, 1, { hole: 1.0, net: SCL, comp: 3 }),
  pad('3', L.multi, ...P(26, 7.46), 1.7, 1.7, 1, { hole: 1.0, net: GND, comp: 3 }),
  // Mounting holes (unplated, octagonal ring on the overlay is drawn as an arc below)
  pad('', L.multi, ...P(2.5, 17.5), 3.2, 3.2, 1, { hole: 3.2 }),
  pad('', L.multi, ...P(27.5, 2.5), 3.2, 3.2, 1, { hole: 3.2 }),
];
const tracks = [
  // board outline on Mechanical 1
  track(L.mech1, ...P(0, 0), ...P(30, 0), 0.1), track(L.mech1, ...P(30, 0), ...P(30, 20), 0.1), track(L.mech1, ...P(30, 20), ...P(0, 20), 0.1), track(L.mech1, ...P(0, 20), ...P(0, 0), 0.1),
  // SDA: U1.6 → R1.2 → J1.1
  track(L.top, ...P(10.8, 10.5), ...P(12, 12.2), 0.25, SDA), track(L.top, ...P(12, 12.2), ...P(17, 12.2), 0.25, SDA), track(L.top, ...P(17, 12.2), ...P(20, 12.54), 0.25, SDA), track(L.top, ...P(20, 12.54), ...P(26, 12.54), 0.25, SDA),
  // SCL: U1.1 → via → bottom → via → J1.2
  track(L.top, ...P(9.2, 10.5), ...P(8.5, 11.5), 0.25, SCL), track(L.top, ...P(8.5, 11.5), ...P(8.5, 15), 0.25, SCL), track(L.bottom, ...P(8.5, 15), ...P(22, 15), 0.25, SCL), track(L.bottom, ...P(22, 15), ...P(22, 10), 0.25, SCL), track(L.bottom, ...P(22, 10), ...P(26, 10), 0.25, SCL),
  // 3V3: U1.5 → R1.1 and C1.1
  track(L.top, ...P(10.8, 10), ...P(13, 10), 0.4, V33), track(L.top, ...P(13, 10), ...P(14, 13.8), 0.4, V33), track(L.top, ...P(14, 13.8), ...P(17, 13.8), 0.4, V33), track(L.top, ...P(5, 10.8), ...P(5, 16), 0.4, V33), track(L.top, ...P(5, 16), ...P(14, 16), 0.4, V33), track(L.top, ...P(14, 16), ...P(14, 13.8), 0.4, V33),
  // GND: U1.2 → via to the bottom pour; C1.2 → via
  track(L.top, ...P(9.2, 10), ...P(7.5, 8), 0.4, GND), track(L.top, ...P(5, 9.2), ...P(5, 7), 0.4, GND),
  // silkscreen
  track(L.topOverlay, ...P(8.9, 11.1), ...P(11.1, 11.1), 0.15, 0, 0), track(L.topOverlay, ...P(8.9, 8.9), ...P(11.1, 8.9), 0.15, 0, 0),
  track(L.topOverlay, ...P(24.7, 6.2), ...P(27.3, 6.2), 0.15, 0, 3), track(L.topOverlay, ...P(27.3, 6.2), ...P(27.3, 13.8), 0.15, 0, 3), track(L.topOverlay, ...P(27.3, 13.8), ...P(24.7, 13.8), 0.15, 0, 3), track(L.topOverlay, ...P(24.7, 13.8), ...P(24.7, 6.2), 0.15, 0, 3),
];
const arcs = [arc(L.topOverlay, ...P(8.6, 11.4), 0.15, 0, 360, 0.2, 0), arc(L.topOverlay, ...P(2.5, 17.5), 2.2, 0, 360, 0.15), arc(L.topOverlay, ...P(27.5, 2.5), 2.2, 0, 360, 0.15)];
const vias = [via(...P(7.5, 8), 0.6, 0.3, GND), via(...P(5, 7), 0.6, 0.3, GND), via(...P(8.5, 15), 0.6, 0.3, SCL), via(...P(22, 15), 0.6, 0.3, SCL), via(...P(22, 10), 0.6, 0.3, SCL)];
const texts = [
  textRecPcb(L.topOverlay, ...P(9, 11.6), 0.8, 'U1', { comp: 0, designator: true }),
  textRecPcb(L.topOverlay, ...P(18, 12.5), 0.8, 'R1', { comp: 1, designator: true }),
  textRecPcb(L.topOverlay, ...P(4.3, 11.6), 0.8, 'C1', { comp: 2, designator: true }),
  textRecPcb(L.topOverlay, ...P(24.5, 14.4), 0.8, 'J1', { comp: 3, designator: true }),
  textRecPcb(L.topOverlay, ...P(24.5, 4.8), 0.6, 'Header 3', { comp: 3, comment: true }),
  textRecPcb(L.topOverlay, ...P(9, 7.6), 0.6, 'TMP102', { comp: 0, comment: true }),
  textRecPcb(L.topOverlay, ...P(2, 1.5), 1.0, 'SENSOR BOARD rev A'),
  textRecPcb(L.bottomOverlay, ...P(24, 1.2), 1.0, 'FormatReader', { mirrored: true }),
];
const fills = [fill(L.topSolder, ...P(1, 4), ...P(3, 6))];
const pour = region(L.bottom, [P(0.5, 0.5), P(29.5, 0.5), P(29.5, 19.5), P(0.5, 19.5)], [[P(7.6, 14.4), P(22.6, 14.4), P(22.6, 15.6), P(7.6, 15.6)], [P(21.4, 9.4), P(26.9, 9.4), P(26.9, 15.6), P(21.4, 15.6)]], GND);
const wideStrings = Buffer.concat(wide.map((s, i) => { const b = Buffer.from(s + '\0', 'utf16le'); return Buffer.concat([new W().u32(i).u32(b.length).buf, b]); }));
const nets = ['', 'GND', '3V3', 'SDA', 'SCL'].slice(1).map((n) => textRec({ NAME: n }));
writeFileSync(
  new URL('sensor-board.PcbDoc', out),
  compound({
    FileHeader: new W().u32(28).bytes(Buffer.from('PCB 6.0 Binary File', 'latin1')).zero(9).buf,
    'Board6/Data': board,
    'Components6/Data': Buffer.concat(comps),
    'Nets6/Data': Buffer.concat(nets),
    'Pads6/Data': Buffer.concat(pads),
    'Tracks6/Data': Buffer.concat(tracks),
    'Arcs6/Data': Buffer.concat(arcs),
    'Vias6/Data': Buffer.concat(vias),
    'Texts6/Data': Buffer.concat(texts),
    'Fills6/Data': Buffer.concat(fills),
    'ShapeBasedRegions6/Data': pour,
    'WideStrings6/Data': wideStrings,
  }),
);

// ------------------------------------------------------------------ footprint library

/** Footprint data: its name, then its primitives (pads, tracks, arcs) around (0, 0). */
const fpData = (name, prims) => Buffer.concat([sub(new W().str8(name)), ...prims]);
const sot = fpData('SOT-563', [
  ...[['1', -0.8, 0.5], ['2', -0.8, 0], ['3', -0.8, -0.5], ['4', 0.8, -0.5], ['5', 0.8, 0], ['6', 0.8, 0.5]].map(([n, x, y]) => pad(n, L.top, x, y, 0.6, 0.3, 2, { round: 30 })),
  track(L.topOverlay, -1.1, 1.1, 1.1, 1.1, 0.15), track(L.topOverlay, -1.1, -1.1, 1.1, -1.1, 0.15), arc(L.topOverlay, -1.4, 1.4, 0.15, 0, 360, 0.2),
]);
const hdr = fpData('HDR1X3', [
  pad('1', L.multi, 0, 2.54, 1.7, 1.7, 2, { hole: 1.0 }), pad('2', L.multi, 0, 0, 1.7, 1.7, 1, { hole: 1.0 }), pad('3', L.multi, 0, -2.54, 1.7, 1.7, 3, { hole: 1.0 }),
  track(L.topOverlay, -1.3, -3.8, 1.3, -3.8, 0.15), track(L.topOverlay, 1.3, -3.8, 1.3, 3.8, 0.15), track(L.topOverlay, 1.3, 3.8, -1.3, 3.8, 0.15), track(L.topOverlay, -1.3, 3.8, -1.3, -3.8, 0.15),
]);
writeFileSync(
  new URL('sensor-board.PcbLib', out),
  compound({
    FileHeader: new W().u32(28).bytes(Buffer.from('PCB 6.0 Binary Library File', 'latin1')).buf,
    'Library/Data': textRec({ HEADER: 'Protel for Windows - PCB Library', COMPCOUNT: 2 }),
    'SOT-563/Data': sot,
    'SOT-563/Parameters': textRec({ PATTERN: 'SOT-563', DESCRIPTION: 'SOT-563, 6 pins, 0.5 mm pitch' }),
    'HDR1X3/Data': hdr,
    'HDR1X3/Parameters': textRec({ PATTERN: 'HDR1X3', DESCRIPTION: 'Header, 3 pins, 2.54 mm' }),
  }),
);
console.log('wrote sensor-board.SchDoc / .SchLib / .PcbDoc / .PcbLib');
