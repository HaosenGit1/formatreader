import { describe, expect, test } from 'vitest';
import { detectDate, festival, lunar } from '../../src/notes/dates';
import { STOP_ALONE, STOP_END } from '../../src/notes/voice-words';

// Thursday 10 December 2026
const NOW = new Date(2026, 11, 10, 9, 0);
const d = (text: string) => detectDate(text, NOW);

describe('dates in what people write or say', () => {
  test.each([
    ['下周三完成报价单', '2026-12-16'],
    ['下个礼拜三交材料', '2026-12-16'],
    ['这周五开会', '2026-12-11'],
    ['礼拜天去爬山', '2026-12-13'],
    ['周末大扫除', '2026-12-12'],
    ['下周末', '2026-12-19'],
    ['下周', '2026-12-14'],
    ['下下周二', '2026-12-22'],
    ['月底交报告', '2026-12-31'],
    ['下个月5号', '2027-01-05'],
    ['12号', '2026-12-12'],
    ['十五号还款', '2026-12-15'],
    ['后天下午', '2026-12-12'],
    ['大后天', '2026-12-13'],
    ['三天后', '2026-12-13'],
    ['两周后', '2026-12-24'],
    ['一个月后', '2027-01-10'],
    ['1月3日', '2027-01-03'],
    ['2027年1月5日', '2027-01-05'],
    ['明早', '2026-12-11'],
    ['下周3', '2026-12-16'],
    ['元旦', '2027-01-01'],
    ['call mum next wednesday', '2026-12-16'],
    ['report due friday', '2026-12-11'],
    ['in 3 days', '2026-12-13'],
    ['in two weeks', '2026-12-24'],
    ['in a month', '2027-01-10'],
    ['dec 20', '2026-12-20'],
    ['20th of january', '2027-01-20'],
    ['next week', '2026-12-14'],
    ['this weekend', '2026-12-12'],
    ['end of month', '2026-12-31'],
    ['tomorrow morning', '2026-12-11'],
    ['12/20', '2026-12-20'],
  ])('%s → %s', (text, want) => expect(d(text)).toBe(want));

  test.each(['下午三点开会', '3号楼开会', '买牛奶', 'buy milk', 'friendship', 'mondays are hard'])('%s → no date', (text) => expect(d(text)).toBeNull());
});

describe('stop words end dictation', () => {
  const stops = (s: string) => STOP_ALONE.test(s) || STOP_END.test(s);
  test.each(['我说完了', '明天交电费，说完了。', '关掉', '停止录音', '好了', "that's all", 'stop', '买牛奶 完毕', "I'm done", '明天给妈妈打电话，好了', '交报告。就这样', 'call mum, ok'])('%s stops', (s) => expect(stops(s)).toBe(true));
  test.each(['把灯关掉', '今天很好了', 'stop the car', '会议结束', 'done deal tomorrow', '病好了', '电脑修好了', '说好了明天见', 'book a table ok'])('%s does not', (s) => expect(stops(s)).toBe(false));
});

describe('lunar calendar', () => {
  test('10 Dec 2026 is 十一月初二', () => expect(lunar(NOW)).toMatchObject({ month: '十一月', dayName: '初二' }));
  test('Christmas', () => expect(festival(new Date(2026, 11, 25), lunar(new Date(2026, 11, 25)))).toBe('圣诞节'));
});

describe('Spanish', () => {
  test.each([
    ['llamar a mamá mañana por la tarde', '2026-12-11'],
    ['pasado mañana', '2026-12-12'],
    ['hoy pagar la luz', '2026-12-10'],
    ['esta mañana el informe', '2026-12-10'],
    ['el próximo miércoles reunión', '2026-12-16'],
    ['el miércoles que viene', '2026-12-16'],
    ['el viernes', '2026-12-11'],
    ['el jueves que viene', '2026-12-17'],
    ['la semana que viene', '2026-12-14'],
    ['el próximo fin de semana', '2026-12-19'],
    ['fin de mes', '2026-12-31'],
    ['en 3 días', '2026-12-13'],
    ['dentro de dos semanas', '2026-12-24'],
    ['en un mes', '2027-01-10'],
    ['el 20 de diciembre', '2026-12-20'],
    ['5 de enero', '2027-01-05'],
    ['el día 15', '2026-12-15'],
    ['año nuevo', '2027-01-01'],
  ])('%s → %s', (text, want) => expect(d(text)).toBe(want));
  test.each(['por la mañana correr', 'cada mañana leer', 'comprar leche', 'el informe de marzo'])('%s → no date', (text) => expect(d(text)).toBeNull());
  const stops = (s: string) => STOP_ALONE.test(s) || STOP_END.test(s);
  test.each(['ya terminé', 'comprar pan, eso es todo', 'listo', '¡Basta!', 'nada más'])('%s stops', (s) => expect(stops(s)).toBe(true));
  test.each(['listo para salir', 'ya llegó el paquete', 'para mañana'])('%s does not', (s) => expect(stops(s)).toBe(false));
});
