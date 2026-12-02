/** PDF viewer: the browser's built-in PDF viewer, fed from a local object URL. */
import './pdf.css';
import { h } from '../../../core/dom';
import { strings } from '../../../core/i18n';
import type { OpenContext, OpenedView } from '../../../core/viewer';
import type { PrintOptions } from '../../../core/watermark';

const s = strings({
  copyAdded: { en: 'Shown: the copy for printing, with your watermark.', zh: '现在显示的是打印用的副本：加了你的水印。' },
  copyRemoved: { en: 'Shown: the copy for printing, {n} watermark(s) taken out.', zh: '现在显示的是打印用的副本：去掉了 {n} 处原有水印。' },
  copyBoth: { en: 'Shown: the copy for printing, {n} watermark(s) taken out and yours added.', zh: '现在显示的是打印用的副本：去掉了 {n} 处原有水印，加了你的水印。' },
  noneFoundAdded: { en: 'No removable watermark was found in this PDF; yours was added.', zh: '这个 PDF 里没有找到可以去除的水印；已加上你的水印。' },
  unchanged: { en: 'The file itself is not changed.', zh: '原文件没有任何改动。' },
  showOriginal: { en: 'Show the original', zh: '显示原文件' },
  noneFound: {
    en: 'No removable watermark was found in this PDF. A watermark that is part of the page itself (a scan, or plain text) can’t be taken out.',
    zh: '这个 PDF 里没有找到可以去除的水印。印在页面里的水印（扫描件、普通文字）去不掉。',
  },
  locked: { en: 'This PDF is protected (password or permissions), so its pages can’t be changed for printing.', zh: '这个 PDF 有保护（密码或权限限制），不能为打印修改页面。' },
  failed: { en: 'The pages could not be prepared. You can still print without changing the watermark.', zh: '无法准备页面。可以选“不加水印”、不去水印直接打印。' },
});

export async function open(file: File, ctx: OpenContext): Promise<OpenedView> {
  // A PDF taken out of an archive (or dropped with no MIME type) has an empty
  // type, and the browser will not show an untyped blob as a PDF: label it.
  const blob = file.type === 'application/pdf' ? file : new Blob([file], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const frame = h('iframe', { class: 'pdf-frame', src: url, title: file.name }) as HTMLIFrameElement;
  ctx.mount.replaceChildren(h('div', { class: 'view view-pdf' }, frame));

  /** The printed copy shown now (watermarks changed), if any. */
  let copy: { key: string; url: string; note: string } | null = null;

  const show = (src: string) =>
    new Promise<void>((resolve) => {
      if (frame.src === src) return resolve();
      // The PDF reader inside starts up after "load"; some browsers never send it for a PDF.
      const t = setTimeout(resolve, 4000);
      frame.addEventListener('load', () => (clearTimeout(t), setTimeout(resolve, 700)), { once: true });
      frame.src = src;
    });
  const showOriginal = () => {
    if (copy) URL.revokeObjectURL(copy.url);
    copy = null;
    frame.src = url;
    ctx.refreshChrome();
  };
  const printFrame = () => {
    try {
      frame.contentWindow!.focus();
      frame.contentWindow!.print();
    } catch {
      window.print();
    }
  };

  return {
    meta: () => ['PDF'],
    removesWatermarks: true,
    notices: () => (copy ? [h('div', { class: 'notice pdf-copy-note' }, copy.note, ' ', s('unchanged'), ' ', h('button', { type: 'button', class: 'btn', onclick: showOriginal }, s('showOriginal')))] : []),
    // The PDF itself, every page as it is (not the page around it) — or a copy with the watermarks changed.
    print: async (o: PrintOptions) => {
      if (!o.watermark && !o.removeOriginal) {
        if (copy) showOriginal();
        await show(url);
        return printFrame();
      }
      const key = JSON.stringify([o.watermark, o.size, o.removeOriginal]);
      if (copy?.key !== key) {
        const { changeWatermarks, EncryptedPdfError } = await import('./pdf-watermark');
        let result;
        try {
          result = await changeWatermarks(new Uint8Array(await file.arrayBuffer()), { remove: o.removeOriginal, add: o.watermark, size: o.size });
        } catch (err) {
          console.error('PDF watermark change failed', err);
          throw new Error(err instanceof EncryptedPdfError ? s('locked') : s('failed'));
        }
        if (o.removeOriginal && !result.removed && !o.watermark) throw new Error(s('noneFound'));
        const n = String(result.removed);
        const note = !o.removeOriginal ? s('copyAdded') : !result.removed ? s('noneFoundAdded') : (o.watermark ? s('copyBoth') : s('copyRemoved')).replace('{n}', n);
        if (copy) URL.revokeObjectURL(copy.url);
        copy = { key, url: URL.createObjectURL(new Blob([result.bytes as BlobPart], { type: 'application/pdf' })), note };
        ctx.refreshChrome();
      }
      await show(copy.url);
      printFrame();
    },
    destroy: () => {
      URL.revokeObjectURL(url);
      if (copy) URL.revokeObjectURL(copy.url);
    },
  };
}
