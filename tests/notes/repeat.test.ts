import { describe, expect, test } from 'vitest';
import { detectRepeat, nextDate, nextOpen, occurrences, repeatLabel, type Repeat } from '../../src/notes/repeat';
import { clean } from '../../src/notes/store';

// Thursday 10 December 2026
const NOW = new Date(2026, 11, 10, 9, 0);
const r = (text: string) => detectRepeat(text, NOW);

describe('repeats in what people write or say', () => {
  test.each([
    ['每天吃药', { f: 'day', n: 1 }, '2026-12-10'],
    ['天天锻炼', { f: 'day', n: 1 }, '2026-12-10'],
    ['每周三开例会', { f: 'week', n: 1 }, '2026-12-16'],
    ['每周四交周报', { f: 'week', n: 1 }, '2026-12-10'],
    ['每两周五发工资', { f: 'week', n: 2 }, '2026-12-11'],
    ['隔周一打扫', { f: 'week', n: 2 }, '2026-12-14'],
    ['工作日打卡', { f: 'weekday', n: 1 }, '2026-12-10'],
    ['每月15号还信用卡', { f: 'month', n: 1, d: 15 }, '2026-12-15'],
    ['每个月5号交房租', { f: 'month', n: 1, d: 5 }, '2027-01-05'],
    ['每月底对账', { f: 'month', n: 1, d: 0 }, '2026-12-31'],
    ['每季度报税', { f: 'month', n: 3, d: 10 }, '2026-12-10'],
    ['每年3月5日交保险', { f: 'year', n: 1 }, '2027-03-05'],
    ['每隔3天浇花', { f: 'day', n: 3 }, '2026-12-10'],
    ['water plants every day', { f: 'day', n: 1 }, '2026-12-10'],
    ['team meeting every monday', { f: 'week', n: 1 }, '2026-12-14'],
    ['gym every other friday', { f: 'week', n: 2 }, '2026-12-11'],
    ['standup on weekdays', { f: 'weekday', n: 1 }, '2026-12-10'],
    ['rent every month on the 1st', { f: 'month', n: 1, d: 1 }, '2027-01-01'],
    ['review weekly', { f: 'week', n: 1 }, '2026-12-10'],
  ])('%s', (text, repeat, due) => expect(r(text)).toEqual({ repeat, due }));

  test.each(['下周三开会', '明天吃药', '周末大扫除', 'mondays are hard', 'call mum tomorrow', '每次都这样'])('%s → no repeat', (text) => expect(r(text)).toBeNull());
});

describe('the next time', () => {
  const day: Repeat = { f: 'day', n: 1 };
  test('daily, weekly, every two weeks', () => {
    expect(nextDate('2026-12-31', day)).toBe('2027-01-01');
    expect(nextDate('2026-12-10', { f: 'week', n: 1 })).toBe('2026-12-17');
    expect(nextDate('2026-12-10', { f: 'week', n: 2 })).toBe('2026-12-24');
  });
  test('weekdays skip the weekend', () => expect(nextDate('2026-12-11', { f: 'weekday', n: 1 })).toBe('2026-12-14'));
  test('monthly on the 31st keeps the 31st', () => {
    const m: Repeat = { f: 'month', n: 1, d: 31 };
    expect(nextDate('2027-01-31', m)).toBe('2027-02-28');
    expect(nextDate('2027-02-28', m)).toBe('2027-03-31');
  });
  test('last day of the month', () => expect(nextDate('2027-01-31', { f: 'month', n: 1, d: 0 })).toBe('2027-02-28'));
  test('yearly on 29 February', () => expect(nextDate('2028-02-29', { f: 'year', n: 1 })).toBe('2029-02-28'));
  test('finishing a late one jumps to today or later', () => {
    expect(nextOpen('2026-12-01', day, '2026-12-10')).toBe('2026-12-10');
    expect(nextOpen('2026-12-03', { f: 'week', n: 1 }, '2026-12-10')).toBe('2026-12-10');
    expect(nextOpen('2026-12-10', { f: 'week', n: 1 }, '2026-12-10')).toBe('2026-12-17');
  });
  test('dates in a month, for the calendar', () => {
    expect(occurrences('2026-12-16', { f: 'week', n: 1 }, '2026-12-01', '2026-12-31')).toEqual(['2026-12-16', '2026-12-23', '2026-12-30']);
  });
});

describe('labels', () => {
  test('Chinese and English', () => {
    expect(repeatLabel({ f: 'week', n: 1 }, '2026-12-16', 'zh')).toBe('每周三');
    expect(repeatLabel({ f: 'week', n: 2 }, '2026-12-11', 'zh')).toBe('每两周 · 周五');
    expect(repeatLabel({ f: 'month', n: 1, d: 15 }, '2026-12-15', 'zh')).toBe('每月15日');
    expect(repeatLabel({ f: 'month', n: 1, d: 0 }, '2026-12-31', 'zh')).toBe('每月最后一天');
    expect(repeatLabel({ f: 'month', n: 1, d: 1 }, '2027-01-01', 'en')).toBe('Monthly, on the 1st');
    expect(repeatLabel({ f: 'week', n: 1 }, '2026-12-14', 'en')).toBe('Every Mon');
  });
  test('repeats survive storage and sync; broken ones are dropped', () => {
    const [a, b] = clean([
      { id: 'a', text: 'x', created: 1, due: '2026-12-16', repeat: { f: 'week', n: 1 } },
      { id: 'b', text: 'y', created: 1, due: '2026-12-16', repeat: { f: 'hourly', n: 1 } },
    ]);
    expect(a.repeat).toEqual({ f: 'week', n: 1 });
    expect(b.repeat).toBeUndefined();
  });
});

describe('Spanish repeats', () => {
  test.each([
    ['tomar la medicina todos los días', { f: 'day', n: 1 }, '2026-12-10'],
    ['cada día revisar alarmas', { f: 'day', n: 1 }, '2026-12-10'],
    ['reunión cada miércoles', { f: 'week', n: 1 }, '2026-12-16'],
    ['todos los lunes informe', { f: 'week', n: 1 }, '2026-12-14'],
    ['cada dos viernes', { f: 'week', n: 2 }, '2026-12-11'],
    ['fichar en días laborables', { f: 'weekday', n: 1 }, '2026-12-10'],
    ['pagar la tarjeta el día 15 de cada mes', { f: 'month', n: 1, d: 15 }, '2026-12-15'],
    ['revisar cuentas a fin de cada mes', { f: 'month', n: 1, d: 0 }, '2026-12-31'],
    ['regar cada 3 días', { f: 'day', n: 3 }, '2026-12-10'],
    ['limpieza quincenal', { f: 'week', n: 2 }, '2026-12-10'],
    ['informe semanal', { f: 'week', n: 1 }, '2026-12-10'],
    ['cuota mensual', { f: 'month', n: 1, d: 10 }, '2026-12-10'],
    ['seguro cada año', { f: 'year', n: 1 }, '2026-12-10'],
  ])('%s', (text, repeat, due) => expect(r(text)).toEqual({ repeat, due }));
  test('labels', () => {
    expect(repeatLabel({ f: 'week', n: 1 }, '2026-12-16', 'es')).toBe('Cada miércoles');
    expect(repeatLabel({ f: 'month', n: 1, d: 15 }, '2026-12-15', 'es')).toBe('Cada mes, día 15');
  });
});
