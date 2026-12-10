import { describe, expect, test } from 'vitest';
import { clean, detectPri, merge, sameNotes, sorted, type Note } from '../../src/notes/store';

const note = (id: string, updated: number, extra: Partial<Note> = {}): Note => ({ id, text: id, created: 1, updated, due: null, done: false, ...extra });

describe('merging two devices', () => {
  test('the newest change of each note wins', () => {
    const a = [note('x', 10, { text: 'old' }), note('y', 50)];
    const b = [note('x', 20, { text: 'new' }), note('z', 5)];
    const m = merge(a, b, 100);
    expect(m.find((n) => n.id === 'x')!.text).toBe('new');
    expect(m.map((n) => n.id).sort()).toEqual(['x', 'y', 'z']);
  });
  test('a deletion reaches the other device', () => {
    const m = merge([note('x', 10)], [note('x', 20, { gone: true })], 100);
    expect(m[0].gone).toBe(true);
  });
  test('an edit after the deletion brings it back', () => {
    const m = merge([note('x', 30, { text: 'kept' })], [note('x', 20, { gone: true })], 100);
    expect(m[0].gone).toBeUndefined();
  });
  test('old deletion markers are dropped', () => {
    expect(merge([note('x', 0, { gone: true })], [], 91 * 86400000)).toEqual([]);
  });
  test('same notes, any order', () => {
    expect(sameNotes([note('a', 1), note('b', 2)], [note('b', 2), note('a', 1)])).toBe(true);
    expect(sameNotes([note('a', 1)], [note('a', 2)])).toBe(false);
  });
});

describe('reading notes from storage, files and the synced copy', () => {
  test('keeps good notes, drops broken ones, fills missing times', () => {
    const out = clean([{ id: 'a', text: 'hi', created: 5, due: '2026-12-10' }, { id: 1, text: 'bad' }, null, { id: 'b', text: 'x', due: 'soon' }]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ id: 'a', updated: 5, due: '2026-12-10' });
    expect(out[1].due).toBeNull();
  });
  test('old 语音记事本 backups (no "updated") still import', () => {
    expect(clean([{ id: 'q', text: '交电费', created: 9, due: null, done: true, doneAt: 10 }])[0]).toMatchObject({ updated: 9, done: true, doneAt: 10 });
  });
  test('not a list → nothing', () => expect(clean({ notes: 1 })).toEqual([]));
  test('完成情况 is kept; blank ones are dropped', () => {
    const [a, b] = clean([{ id: 'a', text: 'x', created: 1, remark: '已复位' }, { id: 'b', text: 'y', created: 1, remark: '   ' }]);
    expect(a.remark).toBe('已复位');
    expect(b.remark).toBeUndefined();
  });
});

describe('importance (two levels)', () => {
  test.each([
    ['紧急：报价单发给客户', 2],
    ['很重要的会议', 2],
    ['马上回电话', 2],
    ['call the client asap', 2],
    ['重要：交保险', 1],
    ['尽快整理材料', 1],
    ['an important meeting', 1],
    ['买牛奶', 0],
    ['urgente: enviar el presupuesto', 2],
    ['muy importante la reunión', 2],
    ['importante: pagar el seguro', 1],
    ['comprar pan', 0],
  ])('%s → %s', (text, want) => expect(detectPri(text)).toBe(want));
  test('old notes get it from their words; a cleared one stays cleared', () => {
    const [a, b, c] = clean([{ id: 'a', text: '紧急 发货', created: 1 }, { id: 'b', text: '紧急 发货', created: 1, pri: 0 }, { id: 'c', text: 'x', created: 1, pri: 1 }]);
    expect([a.pri, b.pri, c.pri]).toEqual([2, 0, 1]);
  });
  test('on the same day, the more important come first', () => {
    const n = (id: string, pri?: 0 | 1 | 2): Note => ({ id, text: id, created: 1, updated: 1, due: null, done: false, pri });
    expect(sorted([n('plain'), n('one', 1), n('two', 2)]).map((x) => x.id)).toEqual(['two', 'one', 'plain']);
  });
});
