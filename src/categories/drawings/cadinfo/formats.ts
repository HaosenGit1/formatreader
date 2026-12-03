/**
 * Files from CAD and design programs whose geometry can't be read without the maker's
 * software. FormatReader shows the preview picture saved inside them, what they are,
 * and which free viewer opens them.
 */
export interface CadKind {
  name: string;
  maker: string;
  /** Free (or included) ways to open it, in English / Chinese. */
  open: [string, string];
}

export const CAD_KINDS: Record<string, CadKind> = {
  skp: { name: 'SketchUp model', maker: 'Trimble SketchUp', open: ['SketchUp Viewer (free, Windows/Mac), SketchUp Free in a browser (app.sketchup.com)', 'SketchUp Viewer（免费，Windows/Mac），或浏览器中的 SketchUp Free（app.sketchup.com）'] },
  sldprt: { name: 'SolidWorks part', maker: 'Dassault Systèmes SolidWorks', open: ['eDrawings Viewer (free, Windows/Mac/phone)', 'eDrawings Viewer（免费，Windows/Mac/手机）'] },
  sldasm: { name: 'SolidWorks assembly', maker: 'Dassault Systèmes SolidWorks', open: ['eDrawings Viewer (free, Windows/Mac/phone)', 'eDrawings Viewer（免费，Windows/Mac/手机）'] },
  slddrw: { name: 'SolidWorks drawing', maker: 'Dassault Systèmes SolidWorks', open: ['eDrawings Viewer (free, Windows/Mac/phone)', 'eDrawings Viewer（免费，Windows/Mac/手机）'] },
  ipt: { name: 'Inventor part', maker: 'Autodesk Inventor', open: ['Autodesk Inventor View (free, Windows), Autodesk Viewer (viewer.autodesk.com)', 'Autodesk Inventor View（免费，Windows），Autodesk Viewer（viewer.autodesk.com）'] },
  iam: { name: 'Inventor assembly', maker: 'Autodesk Inventor', open: ['Autodesk Inventor View (free, Windows), Autodesk Viewer (viewer.autodesk.com)', 'Autodesk Inventor View（免费，Windows），Autodesk Viewer（viewer.autodesk.com）'] },
  idw: { name: 'Inventor drawing', maker: 'Autodesk Inventor', open: ['Autodesk Inventor View (free, Windows), Autodesk Viewer (viewer.autodesk.com)', 'Autodesk Inventor View（免费，Windows），Autodesk Viewer（viewer.autodesk.com）'] },
  ipn: { name: 'Inventor presentation', maker: 'Autodesk Inventor', open: ['Autodesk Inventor View (free, Windows)', 'Autodesk Inventor View（免费，Windows）'] },
  rvt: { name: 'Revit project', maker: 'Autodesk Revit', open: ['Autodesk Viewer (viewer.autodesk.com), Revit in viewer mode (free)', 'Autodesk Viewer（viewer.autodesk.com），Revit 查看模式（免费）'] },
  rfa: { name: 'Revit family', maker: 'Autodesk Revit', open: ['Autodesk Viewer (viewer.autodesk.com), Revit in viewer mode (free)', 'Autodesk Viewer（viewer.autodesk.com），Revit 查看模式（免费）'] },
  rte: { name: 'Revit template', maker: 'Autodesk Revit', open: ['Revit in viewer mode (free)', 'Revit 查看模式（免费）'] },
  rft: { name: 'Revit family template', maker: 'Autodesk Revit', open: ['Revit in viewer mode (free)', 'Revit 查看模式（免费）'] },
  '3dm': { name: 'Rhino model', maker: 'Robert McNeel & Associates', open: ['Rhino (free 90-day trial), Rhino 3dm viewers; export to STEP/OBJ to open here', 'Rhino（90 天免费试用）、3dm 查看器；导出为 STEP/OBJ 即可在这里打开'] },
  dgn: { name: 'MicroStation design', maker: 'Bentley MicroStation', open: ['Bentley View (free, Windows); export to DWG/DXF to open here', 'Bentley View（免费，Windows）；导出为 DWG/DXF 即可在这里打开'] },
  catpart: { name: 'CATIA part', maker: 'Dassault Systèmes CATIA', open: ['eDrawings (free) for some versions, 3DEXPERIENCE; export to STEP to open here', '部分版本可用 eDrawings（免费）、3DEXPERIENCE；导出为 STEP 即可在这里打开'] },
  catproduct: { name: 'CATIA assembly', maker: 'Dassault Systèmes CATIA', open: ['3DEXPERIENCE; export to STEP to open here', '3DEXPERIENCE；导出为 STEP 即可在这里打开'] },
  catdrawing: { name: 'CATIA drawing', maker: 'Dassault Systèmes CATIA', open: ['CATIA; export to PDF or DXF', 'CATIA；导出为 PDF 或 DXF'] },
  max: { name: '3ds Max scene', maker: 'Autodesk 3ds Max', open: ['Autodesk 3ds Max; export to FBX/OBJ to open here', 'Autodesk 3ds Max；导出为 FBX/OBJ 即可在这里打开'] },
  dwf: { name: 'DWF drawing (Autodesk Design Web Format)', maker: 'Autodesk — published from AutoCAD, Revit, Inventor', open: ['Autodesk Design Review (free, Windows), Autodesk Viewer (viewer.autodesk.com)', 'Autodesk Design Review（免费，Windows），Autodesk Viewer（viewer.autodesk.com）'] },
  // Electronics (closed formats)
  dsn: { name: 'OrCAD Capture schematic', maker: 'Cadence OrCAD', open: ['OrCAD Capture (OrCAD Free Viewer, Windows); KiCad (free) imports OrCAD designs saved as EDIF or via its importer; print to PDF to share', 'OrCAD Capture（有免费查看器，Windows）；KiCad（免费）可导入；要分享就打印成 PDF'] },
  olb: { name: 'OrCAD Capture symbol library', maker: 'Cadence OrCAD', open: ['OrCAD Capture (OrCAD Free Viewer, Windows)', 'OrCAD Capture（有免费查看器，Windows）'] },
  opj: { name: 'OrCAD Capture project', maker: 'Cadence OrCAD', open: ['OrCAD Capture; the drawings are in the .dsn file it lists', 'OrCAD Capture；图纸在它列出的 .dsn 文件里'] },
  brd: { name: 'Allegro / OrCAD PCB board', maker: 'Cadence Allegro / OrCAD PCB Designer', open: ['Allegro Free Physical Viewer (Windows); export Gerber, ODB++ or IPC-2581 to view elsewhere — Gerber opens here', 'Allegro Free Physical Viewer（免费，Windows）；导出 Gerber、ODB++ 或 IPC-2581 即可在别处查看——Gerber 可以在这里打开'] },
  dra: { name: 'Allegro footprint drawing', maker: 'Cadence Allegro / OrCAD PCB Designer', open: ['Allegro Free Physical Viewer (Windows)', 'Allegro Free Physical Viewer（免费，Windows）'] },
  psm: { name: 'Allegro package symbol', maker: 'Cadence Allegro / OrCAD PCB Designer', open: ['Allegro Free Physical Viewer (Windows)', 'Allegro Free Physical Viewer（免费，Windows）'] },
  mcm: { name: 'Allegro package / module design', maker: 'Cadence Allegro Package Designer', open: ['Allegro Free Physical Viewer (Windows)', 'Allegro Free Physical Viewer（免费，Windows）'] },
  pcb: { name: 'PADS Layout board', maker: 'Siemens PADS', open: ['PADS Viewer (free, Windows); export Gerber or ODB++ — Gerber opens here; File → Export → ASCII gives a text version', 'PADS Viewer（免费，Windows）；导出 Gerber 或 ODB++（Gerber 可以在这里打开）；“文件 → 导出 → ASCII”可得到文本版本'] },
  sch: { name: 'PADS Logic schematic', maker: 'Siemens PADS', open: ['PADS Viewer (free, Windows); print to PDF to share', 'PADS Viewer（免费，Windows）；要分享就打印成 PDF'] },
  vsd: { name: 'Visio 2003–2010 drawing', maker: 'Microsoft Visio', open: ['Visio, Visio Viewer (free, Windows), LibreOffice Draw (free); save as VSDX to open here', 'Visio、Visio Viewer（免费，Windows）、LibreOffice Draw（免费）；另存为 VSDX 即可在这里打开'] },
};

/** Extensions several programs use: the first bytes say whose file it is. */
export function cadKind(ext: string, head: Uint8Array): CadKind | undefined {
  const t = new TextDecoder('latin1').decode(head.subarray(0, 64));
  const oldEagle: CadKind = { name: 'EAGLE file from before version 6 (binary)', maker: 'CadSoft / Autodesk EAGLE', open: ['EAGLE 6 or later opens it and saves the XML form, which opens here (and in KiCad)', '用 EAGLE 6 或更新版本打开再保存，得到 XML 格式，就能在这里（以及 KiCad 里）打开'] };
  if ((ext === 'brd' || ext === 'sch' || ext === 'lbr') && head[0] === 0x10 && (head[1] === 0x80 || head[1] === 0x00)) return oldEagle;
  if (ext === 'sch' && /^EESchema Schematic File/.test(t)) return { name: 'KiCad schematic, old format (KiCad 5 or earlier)', maker: 'KiCad', open: ['KiCad 6 or later (free) opens it and saves a .kicad_sch, which opens here', 'KiCad 6 及以后（免费）可以打开并另存为 .kicad_sch，就能在这里打开'] };
  return CAD_KINDS[ext];
}
