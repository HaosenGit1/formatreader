<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE eagle SYSTEM "eagle.dtd">
<eagle version="9.6.2">
<drawing>
<settings><setting alwaysvectorfont="no"/></settings>
<grid distance="0.1" unitdist="inch" unit="inch" style="lines" multiple="1" display="no" altdistance="0.01" altunitdist="inch" altunit="inch"/>
<layers>
<layer number="1" name="Top" color="4" fill="1" visible="yes" active="yes"/>
<layer number="16" name="Bottom" color="1" fill="1" visible="yes" active="yes"/>
<layer number="17" name="Pads" color="2" fill="1" visible="yes" active="yes"/>
<layer number="18" name="Vias" color="2" fill="1" visible="yes" active="yes"/>
<layer number="19" name="Unrouted" color="6" fill="1" visible="yes" active="yes"/>
<layer number="20" name="Dimension" color="15" fill="1" visible="yes" active="yes"/>
<layer number="21" name="tPlace" color="7" fill="1" visible="yes" active="yes"/>
<layer number="22" name="bPlace" color="7" fill="1" visible="yes" active="yes"/>
<layer number="25" name="tNames" color="7" fill="1" visible="yes" active="yes"/>
<layer number="26" name="bNames" color="7" fill="1" visible="yes" active="yes"/>
<layer number="27" name="tValues" color="7" fill="1" visible="yes" active="yes"/>
<layer number="28" name="bValues" color="7" fill="1" visible="yes" active="yes"/>
<layer number="29" name="tStop" color="7" fill="1" visible="yes" active="yes"/>
<layer number="30" name="bStop" color="7" fill="1" visible="yes" active="yes"/>
<layer number="31" name="tCream" color="7" fill="1" visible="yes" active="yes"/>
<layer number="32" name="bCream" color="7" fill="1" visible="yes" active="yes"/>
<layer number="44" name="Drills" color="7" fill="1" visible="yes" active="yes"/>
<layer number="45" name="Holes" color="7" fill="1" visible="yes" active="yes"/>
<layer number="51" name="tDocu" color="7" fill="1" visible="yes" active="yes"/>
<layer number="52" name="bDocu" color="7" fill="1" visible="yes" active="yes"/>
<layer number="91" name="Nets" color="2" fill="1" visible="yes" active="yes"/>
<layer number="92" name="Busses" color="1" fill="1" visible="yes" active="yes"/>
<layer number="94" name="Symbols" color="4" fill="1" visible="yes" active="yes"/>
<layer number="95" name="Names" color="7" fill="1" visible="yes" active="yes"/>
<layer number="96" name="Values" color="7" fill="1" visible="yes" active="yes"/>
<layer number="97" name="Info" color="7" fill="1" visible="yes" active="yes"/>
<layer number="98" name="Guide" color="6" fill="1" visible="yes" active="yes"/>
</layers>
<schematic>
<libraries><library name="sensor-board">
<description>Parts of the sensor board sample</description>
<packages>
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
</packages>
<symbols>
<symbol name="TMP102">
<wire x1="-7.62" y1="5.08" x2="7.62" y2="5.08" width="0.254" layer="94"/>
<wire x1="7.62" y1="5.08" x2="7.62" y2="-5.08" width="0.254" layer="94"/>
<wire x1="7.62" y1="-5.08" x2="-7.62" y2="-5.08" width="0.254" layer="94"/>
<wire x1="-7.62" y1="-5.08" x2="-7.62" y2="5.08" width="0.254" layer="94"/>
<pin name="V+" x="-10.16" y="2.54" length="short" direction="pwr"/>
<pin name="GND" x="-10.16" y="-2.54" length="short" direction="pwr"/>
<pin name="SDA" x="10.16" y="2.54" length="short" rot="R180" direction="io"/>
<pin name="SCL" x="10.16" y="0" length="short" rot="R180" direction="in"/>
<pin name="ALERT" x="10.16" y="-2.54" length="short" rot="R180" direction="out" function="dot"/>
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
<pin name="1" x="-5.08" y="2.54" length="short" visible="pad" direction="pas"/>
<pin name="2" x="-5.08" y="0" length="short" visible="pad" direction="pas"/>
<pin name="3" x="-5.08" y="-2.54" length="short" visible="pad" direction="pas"/>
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
</symbols>
<devicesets>
<deviceset name="TMP102" prefix="U">
<gates><gate name="G$1" symbol="TMP102" x="0" y="0"/></gates>
<devices><device name="" package="SOT-563"><connects><connect gate="G$1" pin="V+" pad="5"/><connect gate="G$1" pin="GND" pad="2"/><connect gate="G$1" pin="SDA" pad="6"/><connect gate="G$1" pin="SCL" pad="1"/><connect gate="G$1" pin="ALERT" pad="3"/></connects><technologies><technology name=""/></technologies></device></devices>
</deviceset>
<deviceset name="R" prefix="R" uservalue="yes">
<gates><gate name="G$1" symbol="R" x="0" y="0"/></gates>
<devices><device name="" package="0603"><connects><connect gate="G$1" pin="1" pad="1"/><connect gate="G$1" pin="2" pad="2"/></connects><technologies><technology name=""/></technologies></device></devices>
</deviceset>
<deviceset name="C" prefix="C" uservalue="yes">
<gates><gate name="G$1" symbol="C" x="0" y="0"/></gates>
<devices><device name="" package="0603"><connects><connect gate="G$1" pin="1" pad="1"/><connect gate="G$1" pin="2" pad="2"/></connects><technologies><technology name=""/></technologies></device></devices>
</deviceset>
<deviceset name="HDR3" prefix="J">
<gates><gate name="G$1" symbol="HDR3" x="0" y="0"/></gates>
<devices><device name="" package="HDR1X3"><connects><connect gate="G$1" pin="1" pad="1"/><connect gate="G$1" pin="2" pad="2"/><connect gate="G$1" pin="3" pad="3"/></connects><technologies><technology name=""/></technologies></device></devices>
</deviceset>
<deviceset name="3V3" prefix="">
<gates><gate name="G$1" symbol="VCC" x="0" y="0"/></gates>
<devices><device name="" ><technologies><technology name=""/></technologies></device></devices>
</deviceset>
<deviceset name="GND" prefix="">
<gates><gate name="G$1" symbol="GND" x="0" y="0"/></gates>
<devices><device name="" ><technologies><technology name=""/></technologies></device></devices>
</deviceset>
</devicesets>
</library></libraries>
<parts>
<part name="U1" library="sensor-board" deviceset="TMP102" device="" value="TMP102"/>
<part name="R1" library="sensor-board" deviceset="R" device="" value="4.7k"/>
<part name="C1" library="sensor-board" deviceset="C" device="" value="100nF"/>
<part name="J1" library="sensor-board" deviceset="HDR3" device="" value="Header 3"/>
<part name="P+1" library="sensor-board" deviceset="3V3" device="" value="3V3"/>
<part name="P+2" library="sensor-board" deviceset="3V3" device="" value="3V3"/>
<part name="GND1" library="sensor-board" deviceset="GND" device="" value="GND"/>
<part name="GND2" library="sensor-board" deviceset="GND" device="" value="GND"/>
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
</schematic>
</drawing>
</eagle>
