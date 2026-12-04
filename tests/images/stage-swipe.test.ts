// @vitest-environment happy-dom
/** A quick sideways swipe on a fitted picture goes to another file; zoomed in, the finger moves the picture. */
import { describe, expect, test, vi } from 'vitest';
import { createStage } from '../../src/categories/images/shared/stage';

function setup() {
  const swipes: number[] = [];
  // happy-dom has no layout: give the stage a real size so fitting works as in a browser.
  const rect = { x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, toJSON: () => ({}) };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(rect as DOMRect);
  const stage = createStage(document.createElement('img'), 400, 300, () => undefined, (by) => (swipes.push(by), true));
  document.body.replaceChildren(stage.element);
  stage.element.setPointerCapture = () => undefined;
  const fire = (type: string, x: number, y: number, id = 1, pointerType = 'touch') =>
    stage.element.dispatchEvent(Object.assign(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId: id, pointerType })));
  const drag = (x1: number, x2: number, opts: { y2?: number; pointerType?: string } = {}) => {
    fire('pointerdown', x1, 100, 1, opts.pointerType);
    fire('pointermove', x2, opts.y2 ?? 100, 1, opts.pointerType);
    fire('pointerup', x2, opts.y2 ?? 100, 1, opts.pointerType);
  };
  return { stage, swipes, fire, drag };
}

describe('swipe between files', () => {
  test('left swipe → next file, right swipe → previous', () => {
    const { swipes, drag } = setup();
    drag(300, 100);
    drag(100, 300);
    expect(swipes).toEqual([1, -1]);
  });

  test('short, mostly vertical, or mouse drags do not switch', () => {
    const { swipes, drag } = setup();
    drag(200, 170);
    drag(200, 100, { y2: 300 });
    drag(300, 100, { pointerType: 'mouse' });
    expect(swipes).toEqual([]);
  });

  test('zoomed in, the finger moves the picture instead', () => {
    const { stage, swipes, drag } = setup();
    stage.zoomBy(2);
    drag(300, 100);
    expect(swipes).toEqual([]);
  });

  test('two fingers (pinch) never switch', () => {
    const { swipes, fire } = setup();
    fire('pointerdown', 300, 100, 1);
    fire('pointerdown', 320, 140, 2);
    fire('pointerup', 320, 140, 2);
    fire('pointermove', 100, 100, 1);
    fire('pointerup', 100, 100, 1);
    expect(swipes).toEqual([]);
  });
});
