/**
 * "Print / PDF" asks first: a watermark or none (the visitor's own words and size, with a
 * preview), and for a PDF whether to take out the watermarks it already has. Remembered on
 * this device. Nothing is changed in the file: the choices only affect what goes to paper.
 */
import { h } from './dom';
import { strings } from './i18n';
import { cleanWatermarkText, loadPrintSettings, savePrintSettings, SIZE_MAX, SIZE_MIN, watermarkTile, type PrintOptions } from './watermark';

const s = strings({
  kicker: { en: 'Print / PDF', zh: 'Print / PDF' },
  title: { en: 'Print, or save as PDF', zh: '打印，或另存为 PDF' },
  wm: { en: 'Watermark', zh: '水印' },
  none: { en: 'No watermark', zh: '不加水印' },
  add: { en: 'Add a watermark', zh: '加水印' },
  words: { en: 'Words', zh: '内容' },
  wordsHint: { en: 'e.g. For reference only', zh: '例如：仅供参考' },
  size: { en: 'Size', zh: '字号' },
  preview: { en: 'Preview of one page', zh: '一页的预览' },
  remove: { en: 'Remove the watermarks already in this PDF', zh: '去除这个 PDF 里原有的水印' },
  removeNote: {
    en: 'Takes out watermarks added by Word, WPS, Acrobat and most PDF tools. One that is part of the page itself (a scan, or plain text) stays.',
    zh: '可以去掉 Word、WPS、Acrobat 等常见软件添加的水印。印在页面里的（扫描件、普通文字）去不掉。',
  },
  needWords: { en: 'Write the words for the watermark first.', zh: '请先填写水印内容。' },
  working: { en: 'Preparing the pages…', zh: '正在准备页面…' },
  cancel: { en: 'Cancel', zh: '取消' },
  go: { en: 'Print…', zh: '打印…' },
  close: { en: 'Close', zh: '关闭' },
});

/** A4 width in points; the preview shows the pattern on a page this wide. */
const PAGE_W = 595;
const PAGE_H = 842;

/**
 * Shows the panel. `run` prints with the chosen options; while it works the panel says so,
 * and an error it throws is shown in the panel.
 */
export function openPrintOptions(opts: { canRemove: boolean; run: (o: PrintOptions) => void | Promise<void> }): void {
  document.querySelector('.print-panel')?.remove();
  const saved = loadPrintSettings();
  const group = `fr-wm-${Math.random().toString(36).slice(2)}`;

  const noneRadio = h('input', { type: 'radio', name: group, checked: !saved.on }) as HTMLInputElement;
  const addRadio = h('input', { type: 'radio', name: group, checked: saved.on }) as HTMLInputElement;
  const words = h('input', { class: 'fb-input pp-words', type: 'text', maxlength: 60, value: saved.text, placeholder: s('wordsHint'), 'aria-label': s('words') }) as HTMLInputElement;
  const size = h('input', { class: 'pp-size', type: 'range', min: SIZE_MIN, max: SIZE_MAX, step: 1, value: saved.size, 'aria-label': s('size') }) as HTMLInputElement;
  const sizeOut = h('output', { class: 'pp-size-out' });
  const paper = h('div', { class: 'pp-paper', role: 'img', 'aria-label': s('preview') });
  const remove = h('input', { type: 'checkbox', checked: saved.remove }) as HTMLInputElement;
  const status = h('p', { class: 'fb-status', role: 'status' });
  const go = h('button', { type: 'submit', class: 'ad-btn ad-primary' }, s('go')) as HTMLButtonElement;

  const settings = () => ({ on: addRadio.checked, text: cleanWatermarkText(words.value), size: Number(size.value), remove: opts.canRemove ? remove.checked : saved.remove });

  // The preview: a page drawn to scale, with the pattern as it will be on paper.
  let timer = 0;
  const draw = () => {
    const v = settings();
    sizeOut.textContent = `${v.size} pt`;
    wmBox.classList.toggle('pp-off', !v.on);
    words.disabled = size.disabled = !v.on;
    const tile = v.on && v.text ? watermarkTile(v.text, v.size) : null;
    const k = (paper.clientWidth || 150) / PAGE_W;
    paper.style.backgroundImage = tile ? `url("${tile.png}")` : '';
    paper.style.backgroundSize = tile ? `${tile.width * k}px ${tile.height * k}px` : '';
  };
  const later = () => {
    clearTimeout(timer);
    timer = window.setTimeout(draw, 60);
  };
  for (const el of [noneRadio, addRadio]) el.addEventListener('change', () => (draw(), addRadio.checked && words.focus()));
  words.addEventListener('input', later);
  size.addEventListener('input', later);

  const wmBox = h(
    'div',
    { class: 'pp-wm' },
    h('label', { class: 'pp-row' }, h('span', { class: 'pp-label' }, s('words')), words),
    h('label', { class: 'pp-row' }, h('span', { class: 'pp-label' }, s('size')), size, sizeOut),
  );

  const close = () => {
    clearTimeout(timer);
    panel.remove();
    removeEventListener('keydown', esc);
  };
  const esc = (e: KeyboardEvent) => e.key === 'Escape' && !go.disabled && close();

  const form = h(
    'form',
    { class: 'ad-card fb-card pp-card', novalidate: true },
    h('button', { type: 'button', class: 'ad-x', 'aria-label': s('close'), onclick: close }, '×'),
    h('p', { class: 'ad-kicker' }, s('kicker')),
    h('h2', {}, s('title')),
    h(
      'fieldset',
      { class: 'pp-set' },
      h('legend', {}, s('wm')),
      h('div', { class: 'pp-choices' }, h('label', {}, noneRadio, ' ', s('none')), h('label', {}, addRadio, ' ', s('add'))),
      h('div', { class: 'pp-body' }, wmBox, h('div', { class: 'pp-paper-wrap' }, paper)),
    ),
    opts.canRemove ? h('label', { class: 'pp-remove' }, remove, h('span', {}, s('remove'), h('small', {}, s('removeNote')))) : null,
    status,
    h('div', { class: 'ad-actions' }, h('button', { type: 'button', class: 'ad-btn', onclick: close }, s('cancel')), go),
  ) as HTMLFormElement;
  paper.style.aspectRatio = `${PAGE_W} / ${PAGE_H}`;

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = settings();
    if (v.on && !v.text) {
      status.textContent = s('needWords');
      words.focus();
      return;
    }
    savePrintSettings(v);
    const o: PrintOptions = { watermark: v.on ? v.text : null, size: v.size, removeOriginal: opts.canRemove && v.remove };
    go.disabled = true;
    status.textContent = s('working');
    try {
      const done = opts.run(o);
      // Let the panel close before the print window opens (it would be printed too).
      if (!(done instanceof Promise)) return close();
      await done;
      close();
    } catch (err) {
      console.error('Print failed', err);
      status.textContent = err instanceof Error && err.message ? err.message : String(err);
      go.disabled = false;
    }
  });

  const panel: HTMLElement = h('div', { class: 'ad-panel print-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': s('title'), onclick: (ev: Event) => ev.target === panel && !go.disabled && close() }, form);
  document.body.append(panel);
  addEventListener('keydown', esc);
  draw();
  requestAnimationFrame(draw); // once the preview has its size
  go.focus();
}
