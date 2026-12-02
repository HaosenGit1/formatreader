/**
 * Print / PDF: taking out a PDF's own watermarks (the standard kinds), on a copy.
 */
import { describe, expect, test } from 'vitest';
import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef } from 'pdf-lib';
import { changeWatermarks, stripMarkedContent } from '../../src/categories/words/pdf/pdf-watermark';

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (a: Uint8Array) => new TextDecoder('latin1').decode(a);
const N = PDFName.of;

describe('stripMarkedContent', () => {
  const isWm = (tag: string, p: { kind: string; raw?: string }) => tag === 'Artifact' && p.kind === 'dict' && /\/Subtype\s*\/Watermark/.test(p.raw!);

  test('takes out a watermark block and keeps the rest', () => {
    const src = 'BT (Hello) Tj ET\n/Artifact <</Type /Pagination /Subtype /Watermark>> BDC q BT (DRAFT) Tj ET Q EMC\nBT (World) Tj ET';
    const r = stripMarkedContent(enc(src), isWm)!;
    expect(r.removed).toBe(1);
    expect(dec(r.bytes)).toContain('(Hello)');
    expect(dec(r.bytes)).toContain('(World)');
    expect(dec(r.bytes)).not.toContain('DRAFT');
  });

  test('nested blocks, and "EMC" inside strings, dictionaries and pictures are not operators', () => {
    const src = [
      '/Span <</ActualText (EMC)>> BDC (a) Tj EMC',
      '/Artifact <</Subtype /Watermark /X (a >> EMC) /Y <</Z 1>> >> BDC',
      '/P <</MCID 1>> BDC (in EMC) Tj EMC',
      'BI /W 2 /H 1 /BPC 8 /CS /G ID \x00EMC EI',
      'EMC',
      '(kept) Tj',
    ].join('\n');
    const r = stripMarkedContent(enc(src), isWm)!;
    expect(r.removed).toBe(1);
    const out = dec(r.bytes);
    expect(out).toContain('(a) Tj EMC');
    expect(out).toContain('(kept) Tj');
    expect(out).not.toContain('in EMC');
    expect(out).not.toContain('BI');
  });

  test('nothing to take out', () => {
    expect(stripMarkedContent(enc('/P <</MCID 0>> BDC (x) Tj EMC'), isWm)).toBeNull();
  });
});

async function pageText(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes);
  const page = doc.getPage(0);
  const c = page.node.Contents();
  const streams = c instanceof PDFArray ? c.asArray() : [page.node.get(N('Contents'))];
  const text = streams.map((r) => dec(decodePDFRawStream(doc.context.lookup(r) as PDFRawStream).decode())).join('\n');
  return { doc, page, text };
}

describe('changeWatermarks', () => {
  test('the four standard kinds are taken out; the page itself stays', async () => {
    const doc = await PDFDocument.create();
    const ctx = doc.context;
    const page = doc.addPage([300, 300]);

    // A layer named "Watermark" (Acrobat), and one of the user's own.
    const wmLayer = ctx.register(ctx.obj({ Type: 'OCG', Name: ctx.obj('Watermark') }));
    (ctx.lookup(wmLayer) as PDFDict).set(N('Name'), (await import('pdf-lib')).PDFString.of('Watermark'));
    const otherLayer = ctx.register(ctx.obj({ Type: 'OCG' }));
    (ctx.lookup(otherLayer) as PDFDict).set(N('Name'), (await import('pdf-lib')).PDFString.of('Notes'));
    doc.catalog.set(N('OCProperties'), ctx.obj({ OCGs: [wmLayer, otherLayer], D: { ON: [wmLayer, otherLayer] } }));

    // An Acrobat watermark form, and an ordinary form.
    const wmForm = ctx.register(ctx.flateStream('BT (FORMMARK) Tj ET', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 100], PieceInfo: { ADBE_CompoundType: { Private: 'Watermark' } } }));
    const logo = ctx.register(ctx.flateStream('BT (LOGO) Tj ET', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 100, 100] }));

    page.node.set(N('Resources'), ctx.obj({ Properties: { MC0: wmLayer, MC1: otherLayer }, XObject: { Fm0: wmForm, Fm1: logo } }));
    const content = [
      'BT (BODY) Tj ET',
      '/Artifact <</Subtype /Watermark /Type /Pagination>> BDC BT (WORDMARK) Tj ET EMC',
      '/OC /MC0 BDC BT (LAYERMARK) Tj ET EMC',
      '/OC /MC1 BDC BT (NOTES) Tj ET EMC',
      '/Fm0 Do /Fm1 Do',
    ].join('\n');
    // Split over two parts, the way many PDFs store page content.
    const half = content.indexOf('/OC /MC0');
    page.node.set(N('Contents'), ctx.obj([ctx.register(ctx.flateStream(content.slice(0, half))), ctx.register(ctx.flateStream(content.slice(half)))]));
    page.node.set(N('Annots'), ctx.obj([ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Watermark', Rect: [0, 0, 10, 10] })), ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [0, 0, 10, 10] }))]));

    const original = await doc.save({ useObjectStreams: true });
    const { bytes, removed } = await changeWatermarks(original, { remove: true, add: null, size: 32 });
    expect(removed).toBe(4);

    const { doc: out, page: p, text } = await pageText(bytes);
    expect(text).toContain('(BODY)');
    expect(text).toContain('(NOTES)');
    expect(text).not.toContain('WORDMARK');
    expect(text).not.toContain('LAYERMARK');
    const xo = p.node.Resources()!.lookup(N('XObject'), PDFDict);
    const form = (r: string) => out.context.lookup(xo.get(N(r)) as PDFRef) as PDFRawStream;
    expect(form('Fm0').getContentsSize()).toBe(0);
    expect(dec(decodePDFRawStream(form('Fm1')).decode())).toContain('LOGO');
    const annots = p.node.Annots()!;
    expect(annots.size()).toBe(1);
    // The watermark layer is also off.
    const d = out.catalog.lookup(N('OCProperties'), PDFDict).lookup(N('D'), PDFDict);
    expect(d.lookup(N('OFF'), PDFArray).size()).toBe(1);
    expect(d.lookup(N('ON'), PDFArray).size()).toBe(1);

    // The bytes given in are never changed.
    expect(original).toEqual(await doc.save({ useObjectStreams: true }));
  });

  test('a PDF with no watermark: nothing taken out, pages unchanged', async () => {
    const doc = await PDFDocument.create();
    doc.addPage().drawText('Plain');
    const { removed } = await changeWatermarks(await doc.save(), { remove: true, add: null, size: 32 });
    expect(removed).toBe(0);
  });
});
