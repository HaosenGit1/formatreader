// Writes samples/drawings/sensor-board.brd / .sch / .lbr: the small temperature sensor board
// (sensor U1, pull-up R1, capacitor C1, connector J1) as EAGLE 9 XML. Written from scratch for
// FormatReader (the same design as the KiCad and Altium samples).
import { writeFileSync } from 'node:fs';

const out = new URL('../samples/drawings/', import.meta.url);

const LAYERS = [
  [1, 'Top', 4], [16, 'Bottom', 1], [17, 'Pads', 2], [18, 'Vias', 2], [19, 'Unrouted', 6], [20, 'Dimension', 15], [21, 'tPlace', 7], [22, 'bPlace', 7],
  [25, 'tNames', 7], [26, 'bNames', 7], [27, 'tValues', 7], [28, 'bValues', 7], [29, 'tStop', 7], [30, 'bStop', 7], [31, 'tCream', 7], [32, 'bCream', 7],
  [44, 'Drills', 7], [45, 'Holes', 7], [51, 'tDocu', 7], [52, 'bDocu', 7],
  [91, 'Nets', 2], [92, 'Busses', 1], [94, 'Symbols', 4], [95, 'Names', 7], [96, 'Values', 7], [97, 'Info', 7], [98, 'Guide', 6],
];
const layers = `<layers>\n${LAYERS.map(([n, name, c]) => `<layer number="${n}" name="${name}" color="${c}" fill="1" visible="yes" active="yes"/>`).join('\n')}\n</layers>`;

const packages = `<packages>
<package name="SOT-563">
<smd name="1" x="-0.8" y="0.5" dx="0.6" dy="0.3" layer="1" roundness="30"/>
<smd name="2" x="-0.8" y="0" dx="0.6" dy="0.3" layer="1" roundness="30"/>
<smd name="3" x="-0.8" y="-0.5" dx="0.6" dy="0.3" layer="1" roundness="30"/>
<smd name="4" x="0.8" y="-0.5" dx="0.6" dy="0.3" layer="1" roundness="30"/>
<smd name="5" x="0.8" y="0" dx="0.6" dy="0.3" layer="1" roundness="30"/>
<smd name="6" x="0.8" y="0.5" dx="0.6" dy="0.3" layer="1" roundness="30"/>
<wire x1="-1.1" y1="1.1" x2="1.1" y2="1.1" width="0.15" layer="21"/>
<wire x1="-1.1" y1="-1.1" x2="1.1" y2="-1.1" width="0.15" layer="21"/>
<circle x="-1.4" y="1.4" radius="0.1" width="0.2" layer="21"/>
<text x="-1.1" y="1.4" size="0.8" layer="25">&gt;NAME</text>
<text x="-1.1" y="-2.2" size="0.6" layer="27">&gt;VALUE</text>
</package>
<package name="0603">
<smd name="1" x="-0.8" y="0" dx="0.8" dy="0.9" layer="1"/>
<smd name="2" x="0.8" y="0" dx="0.8" dy="0.9" layer="1"/>
<wire x1="-0.3" y1="0.6" x2="0.3" y2="0.6" width="0.12" layer="21"/>
<wire x1="-0.3" y1="-0.6" x2="0.3" y2="-0.6" width="0.12" layer="21"/>
<text x="-1.2" y="0.8" size="0.8" layer="25">&gt;NAME</text>
<text x="-1.2" y="-1.6" size="0.6" layer="27">&gt;VALUE</text>
</package>
<package name="HDR1X3">
<pad name="1" x="0" y="2.54" drill="1" diameter="1.7" shape="square"/>
<pad name="2" x="0" y="0" drill="1" diameter="1.7"/>
<pad name="3" x="0" y="-2.54" drill="1" diameter="1.7" shape="octagon"/>
<wire x1="-1.3" y1="-3.8" x2="1.3" y2="-3.8" width="0.15" layer="21"/>
<wire x1="1.3" y1="-3.8" x2="1.3" y2="3.8" width="0.15" layer="21"/>
<wire x1="1.3" y1="3.8" x2="-1.3" y2="3.8" width="0.15" layer="21"/>
<wire x1="-1.3" y1="3.8" x2="-1.3" y2="-3.8" width="0.15" layer="21"/>
<text x="-1.3" y="4.2" size="0.8" layer="25">&gt;NAME</text>
<text x="-1.3" y="-5" size="0.6" layer="27">&gt;VALUE</text>
</package>
</packages>`;

const pin = (name, x, y, rot = 'R0', extra = '') => `<pin name="${name}" x="${x}" y="${y}" length="short" ${rot !== 'R0' ? `rot="${rot}" ` : ''}${extra}/>`;
const symbols = `<symbols>
<symbol name="TMP102">
<wire x1="-7.62" y1="5.08" x2="7.62" y2="5.08" width="0.254" layer="94"/>
<wire x1="7.62" y1="5.08" x2="7.62" y2="-5.08" width="0.254" layer="94"/>
<wire x1="7.62" y1="-5.08" x2="-7.62" y2="-5.08" width="0.254" layer="94"/>
<wire x1="-7.62" y1="-5.08" x2="-7.62" y2="5.08" width="0.254" layer="94"/>
${pin('V+', -10.16, 2.54, 'R0', 'direction="pwr"')}
${pin('GND', -10.16, -2.54, 'R0', 'direction="pwr"')}
${pin('SDA', 10.16, 2.54, 'R180', 'direction="io"')}
${pin('SCL', 10.16, 0, 'R180', 'direction="in"')}
${pin('ALERT', 10.16, -2.54, 'R180', 'direction="out" function="dot"')}
<text x="-7.62" y="5.842" size="1.778" layer="95">&gt;NAME</text>
<text x="-7.62" y="-7.62" size="1.778" layer="96">&gt;VALUE</text>
</symbol>
<symbol name="R">
<wire x1="-2.54" y1="-0.889" x2="2.54" y2="-0.889" width="0.254" layer="94"/>
<wire x1="2.54" y1="0.889" x2="-2.54" y2="0.889" width="0.254" layer="94"/>
<wire x1="2.54" y1="-0.889" x2="2.54" y2="0.889" width="0.254" layer="94"/>
<wire x1="-2.54" y1="-0.889" x2="-2.54" y2="0.889" width="0.254" layer="94"/>
<pin name="1" x="-5.08" y="0" visible="off" length="short" direction="pas" swaplevel="1"/>
<pin name="2" x="5.08" y="0" visible="off" length="short" direction="pas" swaplevel="1" rot="R180"/>
<text x="-3.81" y="1.4986" size="1.778" layer="95">&gt;NAME</text>
<text x="-3.81" y="-3.302" size="1.778" layer="96">&gt;VALUE</text>
</symbol>
<symbol name="C">
<wire x1="-0.635" y1="-1.524" x2="-0.635" y2="1.524" width="0.508" layer="94"/>
<wire x1="0.635" y1="-1.524" x2="0.635" y2="1.524" width="0.508" layer="94"/>
<pin name="1" x="-2.54" y="0" visible="off" length="short" direction="pas" rot="R0"/>
<pin name="2" x="2.54" y="0" visible="off" length="short" direction="pas" rot="R180"/>
<text x="-1.27" y="2.032" size="1.778" layer="95">&gt;NAME</text>
<text x="-1.27" y="-3.81" size="1.778" layer="96">&gt;VALUE</text>
</symbol>
<symbol name="HDR3">
<wire x1="-2.54" y1="5.08" x2="2.54" y2="5.08" width="0.254" layer="94"/>
<wire x1="2.54" y1="5.08" x2="2.54" y2="-5.08" width="0.254" layer="94"/>
<wire x1="2.54" y1="-5.08" x2="-2.54" y2="-5.08" width="0.254" layer="94"/>
<wire x1="-2.54" y1="-5.08" x2="-2.54" y2="5.08" width="0.254" layer="94"/>
${pin('1', -5.08, 2.54, 'R0', 'visible="pad" direction="pas"')}
${pin('2', -5.08, 0, 'R0', 'visible="pad" direction="pas"')}
${pin('3', -5.08, -2.54, 'R0', 'visible="pad" direction="pas"')}
<text x="-2.54" y="5.842" size="1.778" layer="95">&gt;NAME</text>
<text x="-2.54" y="-7.62" size="1.778" layer="96">&gt;VALUE</text>
</symbol>
<symbol name="VCC">
<wire x1="-1.27" y1="1.27" x2="1.27" y2="1.27" width="0.254" layer="94"/>
<pin name="3V3" x="0" y="0" visible="off" length="point" direction="sup" rot="R90"/>
<text x="0" y="2.032" size="1.778" layer="96" align="bottom-center">&gt;VALUE</text>
</symbol>
<symbol name="GND">
<wire x1="-1.905" y1="0" x2="1.905" y2="0" width="0.254" layer="94"/>
<wire x1="-1.27" y1="-0.635" x2="1.27" y2="-0.635" width="0.254" layer="94"/>
<wire x1="-0.635" y1="-1.27" x2="0.635" y2="-1.27" width="0.254" layer="94"/>
<pin name="GND" x="0" y="2.54" visible="off" length="short" direction="sup" rot="R270"/>
<text x="0" y="-3.81" size="1.778" layer="96" align="bottom-center">&gt;VALUE</text>
</symbol>
</symbols>`;

const dev = (name, prefix, symbol, pkg, connects, extra = '') => `<deviceset name="${name}" prefix="${prefix}"${extra}>
<gates><gate name="G$1" symbol="${symbol}" x="0" y="0"/></gates>
<devices><device name="" ${pkg ? `package="${pkg}"` : ''}>${connects ? `<connects>${connects.map(([p, pad]) => `<connect gate="G$1" pin="${p}" pad="${pad}"/>`).join('')}</connects>` : ''}<technologies><technology name=""/></technologies></device></devices>
</deviceset>`;
const devicesets = `<devicesets>
${dev('TMP102', 'U', 'TMP102', 'SOT-563', [['V+', '5'], ['GND', '2'], ['SDA', '6'], ['SCL', '1'], ['ALERT', '3']])}
${dev('R', 'R', 'R', '0603', [['1', '1'], ['2', '2']], ' uservalue="yes"')}
${dev('C', 'C', 'C', '0603', [['1', '1'], ['2', '2']], ' uservalue="yes"')}
${dev('HDR3', 'J', 'HDR3', 'HDR1X3', [['1', '1'], ['2', '2'], ['3', '3']])}
${dev('3V3', '', 'VCC', '', null)}
${dev('GND', '', 'GND', '', null)}
</devicesets>`;

const library = `<library name="sensor-board">\n<description>Parts of the sensor board sample</description>\n${packages}\n${symbols}\n${devicesets}\n</library>`;
const head = (inner) => `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE eagle SYSTEM "eagle.dtd">
<eagle version="9.6.2">
<drawing>
<settings><setting alwaysvectorfont="no"/></settings>
<grid distance="0.1" unitdist="inch" unit="inch" style="lines" multiple="1" display="no" altdistance="0.01" altunitdist="inch" altunit="inch"/>
${layers}
${inner}
</drawing>
</eagle>
`;

writeFileSync(new URL('sensor-board.lbr', out), head(library));

// ------------------------------------------------------------------ schematic

const parts = [['U1', 'TMP102', 'TMP102'], ['R1', 'R', '4.7k'], ['C1', 'C', '100nF'], ['J1', 'HDR3', 'Header 3'], ['P+1', '3V3', '3V3'], ['P+2', '3V3', '3V3'], ['GND1', 'GND', 'GND'], ['GND2', 'GND', 'GND']];
const sch = head(`<schematic>
<libraries>${library}</libraries>
<parts>
${parts.map(([n, ds, v]) => `<part name="${n}" library="sensor-board" deviceset="${ds}" device="" value="${v}"/>`).join('\n')}
</parts>
<sheets>
<sheet>
<description>Sensor</description>
<plain>
<text x="20.32" y="83.82" size="2.54" layer="97">Temperature sensor board (I2C address 0x48)</text>
<frame x1="0" y1="0" x2="180" y2="120" columns="6" rows="4" layer="97"/>
</plain>
<instances>
<instance part="U1" gate="G$1" x="60.96" y="60.96"/>
<instance part="R1" gate="G$1" x="81.28" y="71.12" rot="R90"/>
<instance part="C1" gate="G$1" x="38.1" y="60.96" rot="R90"/>
<instance part="J1" gate="G$1" x="111.76" y="60.96"/>
<instance part="P+1" gate="G$1" x="45.72" y="73.66"/>
<instance part="P+2" gate="G$1" x="81.28" y="81.28"/>
<instance part="GND1" gate="G$1" x="45.72" y="45.72"/>
<instance part="GND2" gate="G$1" x="101.6" y="48.26"/>
</instances>
<busses/>
<nets>
<net name="3V3" class="0">
<segment><pinref part="U1" gate="G$1" pin="V+"/><wire x1="50.8" y1="63.5" x2="45.72" y2="63.5" width="0.1524" layer="91"/><wire x1="45.72" y1="63.5" x2="45.72" y2="73.66" width="0.1524" layer="91"/><wire x1="38.1" y1="63.5" x2="45.72" y2="63.5" width="0.1524" layer="91"/><junction x="45.72" y="63.5"/></segment>
<segment><pinref part="R1" gate="G$1" pin="2"/><wire x1="81.28" y1="76.2" x2="81.28" y2="81.28" width="0.1524" layer="91"/></segment>
</net>
<net name="GND" class="0">
<segment><pinref part="U1" gate="G$1" pin="GND"/><wire x1="50.8" y1="58.42" x2="45.72" y2="58.42" width="0.1524" layer="91"/><wire x1="45.72" y1="58.42" x2="45.72" y2="48.26" width="0.1524" layer="91"/><wire x1="38.1" y1="58.42" x2="45.72" y2="58.42" width="0.1524" layer="91"/><junction x="45.72" y="58.42"/></segment>
<segment><pinref part="J1" gate="G$1" pin="3"/><wire x1="106.68" y1="58.42" x2="101.6" y2="58.42" width="0.1524" layer="91"/><wire x1="101.6" y1="58.42" x2="101.6" y2="50.8" width="0.1524" layer="91"/></segment>
</net>
<net name="SDA" class="0">
<segment><pinref part="U1" gate="G$1" pin="SDA"/><wire x1="71.12" y1="63.5" x2="81.28" y2="63.5" width="0.1524" layer="91"/><wire x1="81.28" y1="63.5" x2="106.68" y2="63.5" width="0.1524" layer="91"/><wire x1="81.28" y1="66.04" x2="81.28" y2="63.5" width="0.1524" layer="91"/><junction x="81.28" y="63.5"/><label x="88.9" y="63.5" size="1.778" layer="95"/></segment>
</net>
<net name="SCL" class="0">
<segment><pinref part="U1" gate="G$1" pin="SCL"/><wire x1="71.12" y1="60.96" x2="106.68" y2="60.96" width="0.1524" layer="91"/><label x="88.9" y="60.96" size="1.778" layer="95"/></segment>
</net>
</nets>
</sheet>
</sheets>
</schematic>`);
writeFileSync(new URL('sensor-board.sch', out), sch);

// ------------------------------------------------------------------ board

const brd = head(`<board>
<plain>
<wire x1="0" y1="0" x2="30" y2="0" width="0" layer="20"/>
<wire x1="30" y1="0" x2="30" y2="20" width="0" layer="20"/>
<wire x1="30" y1="20" x2="0" y2="20" width="0" layer="20"/>
<wire x1="0" y1="20" x2="0" y2="0" width="0" layer="20"/>
<text x="2" y="1.5" size="1" layer="21">SENSOR BOARD rev A</text>
<text x="24" y="1.2" size="1" layer="22" rot="MR0">FormatReader</text>
<hole x="2.5" y="17.5" drill="3.2"/>
<hole x="27.5" y="2.5" drill="3.2"/>
<circle x="2.5" y="17.5" radius="2.2" width="0.15" layer="21"/>
<circle x="27.5" y="2.5" radius="2.2" width="0.15" layer="21"/>
</plain>
<libraries>${library}</libraries>
<elements>
<element name="U1" library="sensor-board" package="SOT-563" value="TMP102" x="10" y="10"/>
<element name="R1" library="sensor-board" package="0603" value="4.7k" x="17" y="13" rot="R90"/>
<element name="C1" library="sensor-board" package="0603" value="100nF" x="5" y="10" rot="R90"/>
<element name="J1" library="sensor-board" package="HDR1X3" value="Header 3" x="26" y="10" smashed="yes">
<attribute name="NAME" x="24.7" y="14.4" size="0.8" layer="25"/>
<attribute name="VALUE" x="24.5" y="4.8" size="0.6" layer="27"/>
</element>
</elements>
<signals>
<signal name="SDA">
<contactref element="U1" pad="6"/><contactref element="R1" pad="2"/><contactref element="J1" pad="1"/>
<wire x1="10.8" y1="10.5" x2="12" y2="12.2" width="0.25" layer="1"/>
<wire x1="12" y1="12.2" x2="17" y2="12.2" width="0.25" layer="1"/>
<wire x1="17" y1="12.2" x2="20" y2="12.54" width="0.25" layer="1"/>
<wire x1="20" y1="12.54" x2="26" y2="12.54" width="0.25" layer="1"/>
</signal>
<signal name="SCL">
<contactref element="U1" pad="1"/><contactref element="J1" pad="2"/>
<wire x1="9.2" y1="10.5" x2="8.5" y2="11.5" width="0.25" layer="1"/>
<wire x1="8.5" y1="11.5" x2="8.5" y2="15" width="0.25" layer="1"/>
<via x="8.5" y="15" extent="1-16" drill="0.3" diameter="0.6"/>
<wire x1="8.5" y1="15" x2="22" y2="15" width="0.25" layer="16"/>
<wire x1="22" y1="15" x2="22" y2="10" width="0.25" layer="16" curve="-30"/>
<via x="22" y="10" extent="1-16" drill="0.3" diameter="0.6"/>
<wire x1="22" y1="10" x2="26" y2="10" width="0.25" layer="1"/>
</signal>
<signal name="3V3">
<contactref element="U1" pad="5"/><contactref element="R1" pad="1"/><contactref element="C1" pad="1"/>
<wire x1="10.8" y1="10" x2="13" y2="10" width="0.4" layer="1"/>
<wire x1="13" y1="10" x2="14" y2="13.8" width="0.4" layer="1"/>
<wire x1="14" y1="13.8" x2="17" y2="13.8" width="0.4" layer="1"/>
<wire x1="5" y1="10.8" x2="5" y2="16" width="0.4" layer="1"/>
<wire x1="5" y1="16" x2="14" y2="16" width="0.4" layer="1"/>
<wire x1="14" y1="16" x2="14" y2="13.8" width="0.4" layer="1"/>
</signal>
<signal name="GND">
<contactref element="U1" pad="2"/><contactref element="C1" pad="2"/><contactref element="J1" pad="3"/>
<wire x1="9.2" y1="10" x2="7.5" y2="8" width="0.4" layer="1"/>
<via x="7.5" y="8" extent="1-16" drill="0.3" diameter="0.6"/>
<wire x1="5" y1="9.2" x2="5" y2="7" width="0.4" layer="1"/>
<via x="5" y="7" extent="1-16" drill="0.3" diameter="0.6"/>
<polygon width="0.2" layer="16" isolate="0.3">
<vertex x="0.5" y="0.5"/><vertex x="29.5" y="0.5"/><vertex x="29.5" y="19.5"/><vertex x="0.5" y="19.5"/>
</polygon>
</signal>
</signals>
</board>`);
writeFileSync(new URL('sensor-board.brd', out), brd);
console.log('wrote sensor-board.brd / .sch / .lbr');
