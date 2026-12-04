// @vitest-environment happy-dom
/**
 * Looking at a picture, ← → step to the file open before / after it (as the ‹ › buttons do).
 * Other kinds of file keep their own arrow keys; typing and the tab strip keep theirs too.
 */
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { startApp } from '../../src/core/shell';
import type { ViewerEntry } from '../../src/core/viewer';

const viewer = (id: string, category: ViewerEntry['category'], ext: string): ViewerEntry => ({
  id,
  category,
  accepts: (c) => c.ext === ext,
  priority: 1000,
  load: async () => ({
    open: async (file: File, ctx) => {
      const p = document.createElement('p');
      p.className = 'test-view';
      p.textContent = file.name;
      ctx.mount.append(p, Object.assign(document.createElement('input'), { className: 'test-input' }));
      return {};
    },
  }),
});

const app = () => document.getElementById('app')!;
const file = (name: string) => new File([name], name, { type: 'application/octet-stream', lastModified: 1 });
const drop = (files: File[]) => {
  const e = new Event('drop', { bubbles: true, cancelable: true }) as Event & { dataTransfer: unknown };
  Object.defineProperty(e, 'dataTransfer', { value: { files, items: [], types: ['Files'] } });
  window.dispatchEvent(e);
};
const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 5));
};
const shown = () => app().querySelector('.test-view')?.textContent;
const press = async (key: string, target: Element = document.body, extra: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra });
  target.dispatchEvent(e);
  await settle();
  return e;
};

describe('arrow keys between open pictures', () => {
  beforeAll(async () => {
    document.body.innerHTML = '<div id="app"></div>';
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    startApp([viewer('images/test', 'images', 'png'), viewer('words/test', 'words', 'txt')]);
    drop([file('a.png'), file('b.png'), file('c.txt')]);
    await settle();
  });

  test('→ and ← step between pictures, and stop at the ends', async () => {
    expect(shown()).toBe('a.png');
    const e = await press('ArrowRight');
    expect(shown()).toBe('b.png');
    expect(e.defaultPrevented).toBe(true);
    await press('ArrowLeft');
    expect(shown()).toBe('a.png');
    const end = await press('ArrowLeft');
    expect(shown()).toBe('a.png');
    expect(end.defaultPrevented).toBe(false);
  });

  test('with a modifier, or while typing, the keys are left alone', async () => {
    await press('ArrowRight', document.body, { shiftKey: true });
    await press('ArrowRight', document.body, { metaKey: true });
    await press('ArrowRight', app().querySelector('.test-input')!);
    expect(shown()).toBe('a.png');
  });

  test('a picture viewer that uses the key itself keeps it', async () => {
    const e = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    e.preventDefault();
    document.body.dispatchEvent(e);
    await settle();
    expect(shown()).toBe('a.png');
  });

  test('another kind of file keeps its own arrow keys', async () => {
    await press('ArrowRight');
    await press('ArrowRight');
    expect(shown()).toBe('c.txt');
    await press('ArrowLeft');
    expect(shown()).toBe('c.txt');
  });
});
