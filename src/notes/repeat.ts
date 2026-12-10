/**
 * Repeating notes ("每周三开例会", "every month on the 15th"): how often, the next
 * date after one is done, the dates in a range (for the calendar), and spotting
 * the repeat in what people write or say.
 */
import { addDays, dayStart, detectDate, fromYmd, ymd } from './dates';

export type Freq = 'day' | 'weekday' | 'week' | 'month' | 'year';
export interface Repeat {
  f: Freq;
  /** every n days / weeks / months / years */
  n: number;
  /** monthly: day of the month (31 = last day of shorter months too); 0 = always the last day */
  d?: number;
}

export const PRESETS: Array<{ key: string; r: Repeat | null }> = [
  { key: 'none', r: null },
  { key: 'day', r: { f: 'day', n: 1 } },
  { key: 'weekday', r: { f: 'weekday', n: 1 } },
  { key: 'week', r: { f: 'week', n: 1 } },
  { key: 'week2', r: { f: 'week', n: 2 } },
  { key: 'month', r: { f: 'month', n: 1 } },
  { key: 'year', r: { f: 'year', n: 1 } },
];

export function cleanRepeat(r: unknown): Repeat | undefined {
  if (!r || typeof r !== 'object') return undefined;
  const { f, n, d } = r as Record<string, unknown>;
  if (!['day', 'weekday', 'week', 'month', 'year'].includes(f as string)) return undefined;
  const out: Repeat = { f: f as Freq, n: Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 99 ? (n as number) : 1 };
  if (out.f === 'month' && Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 31) out.d = d as number;
  return out;
}

const lastOfMonth = (y: number, m: number) => new Date(y, m + 1, 0).getDate();
function monthDay(y: number, m: number, day: number) {
  const last = lastOfMonth(y, m);
  return new Date(y, m, day === 0 ? last : Math.min(day, last));
}

/** The date after `due` (YYYY-MM-DD) for this repeat. */
export function nextDate(due: string, r: Repeat): string {
  const d = fromYmd(due);
  switch (r.f) {
    case 'day':
      return ymd(addDays(d, r.n));
    case 'weekday': {
      let x = addDays(d, 1);
      while (x.getDay() === 0 || x.getDay() === 6) x = addDays(x, 1);
      return ymd(x);
    }
    case 'week':
      return ymd(addDays(d, 7 * r.n));
    case 'month':
      return ymd(monthDay(d.getFullYear(), d.getMonth() + r.n, r.d ?? d.getDate()));
    case 'year':
      return ymd(monthDay(d.getFullYear() + r.n, d.getMonth(), d.getDate()));
  }
}

/** After finishing the one due on `due`: the next date that is today or later (missed ones are skipped). */
export function nextOpen(due: string, r: Repeat, today = ymd(dayStart())): string {
  let next = nextDate(due, r);
  for (let i = 0; next < today && i < 5000; i++) next = nextDate(next, r);
  return next;
}

/** Dates of a repeating note from its due date, within [from, to] (for the calendar). */
export function occurrences(due: string, r: Repeat, from: string, to: string, max = 62): string[] {
  const out: string[] = [];
  let d = due;
  for (let i = 0; d <= to && out.length < max && i < 5000; i++) {
    if (d >= from) out.push(d);
    d = nextDate(d, r);
  }
  return out;
}

const WEEK_ZH = '日一二三四五六';
const WEEK_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ord = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

const WEEK_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MONTH_ES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
type Lang = 'zh' | 'en' | 'es';

/** "每周三", "Every 2 weeks · Wed", "Cada miércoles"… (the due date gives the day). */
export function repeatLabel(r: Repeat, due: string | null, lang: Lang): string {
  const d = due ? fromYmd(due) : dayStart();
  const two = r.n === 2;
  const zh = lang === 'zh';
  const es = lang === 'es';
  switch (r.f) {
    case 'day':
      return zh ? (r.n === 1 ? '每天' : `每${r.n}天`) : es ? (r.n === 1 ? 'Cada día' : `Cada ${r.n} días`) : r.n === 1 ? 'Every day' : `Every ${r.n} days`;
    case 'weekday':
      return zh ? '工作日' : es ? 'Días laborables' : 'Weekdays';
    case 'week':
      if (zh) return `${r.n === 1 ? '每' : two ? '每两周 · ' : `每${r.n}周 · `}周${WEEK_ZH[d.getDay()]}`;
      if (es) return r.n === 1 ? `Cada ${WEEK_ES[d.getDay()]}` : `Cada ${r.n} semanas · ${WEEK_ES[d.getDay()]}`;
      return `${r.n === 1 ? 'Every' : `Every ${r.n} weeks ·`} ${WEEK_EN[d.getDay()]}`;
    case 'month': {
      const day = r.d ?? d.getDate();
      if (zh) return `${r.n === 1 ? '每月' : `每${r.n}个月`}${day === 0 ? '最后一天' : `${day}日`}`;
      if (es) return `${r.n === 1 ? 'Cada mes' : `Cada ${r.n} meses`}, ${day === 0 ? 'último día' : `día ${day}`}`;
      return `${r.n === 1 ? 'Monthly' : `Every ${r.n} months`}, ${day === 0 ? 'last day' : `on the ${ord(day)}`}`;
    }
    case 'year':
      return zh ? `每年${d.getMonth() + 1}月${d.getDate()}日` : es ? `Cada año, ${d.getDate()} ${MONTH_ES[d.getMonth()]}` : `Yearly, ${MONTH_EN[d.getMonth()]} ${d.getDate()}`;
  }
}

/** The menu's names for the presets. */
export function presetLabel(key: string, lang: Lang): string {
  const names: Record<string, [string, string, string]> = {
    none: ['不重复', 'Does not repeat', 'No se repite'],
    day: ['每天', 'Every day', 'Cada día'],
    weekday: ['工作日', 'Weekdays', 'Días laborables'],
    week: ['每周', 'Every week', 'Cada semana'],
    week2: ['每两周', 'Every 2 weeks', 'Cada 2 semanas'],
    month: ['每月', 'Every month', 'Cada mes'],
    year: ['每年', 'Every year', 'Cada año'],
  };
  return names[key][lang === 'zh' ? 0 : lang === 'es' ? 2 : 1];
}

const CN: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
function num(s: string): number {
  if (/^\d+$/.test(s)) return Number(s);
  if (s === '十') return 10;
  const i = s.indexOf('十');
  if (i < 0) return CN[s] ?? 1;
  return (i === 0 ? 1 : (CN[s[0]] ?? 0)) * 10 + (s.slice(i + 1) ? (CN[s.slice(i + 1)] ?? 0) : 0);
}
const NUM = '(\\d{1,2}|[一二两三四五六七八九十]{1,3})';
const WD: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 0 };
const EN_DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** The coming `weekday` (0 = Sunday), today included. */
const coming = (today: Date, weekday: number) => addDays(today, (weekday - today.getDay() + 7) % 7);

/** A repeat mentioned in the text, with its first date; null if none. */
export function detectRepeat(text: string, now = new Date()): { repeat: Repeat; due: string } | null {
  const t = text.toLowerCase();
  const today = dayStart(now);
  const said = () => detectDate(text, now) ?? ymd(today);
  let m: RegExpMatchArray | null;

  // weekly on a day: 每周三, 每两周五, 隔周一, every (other) monday
  if ((m = t.match(/(?:每|隔)\s*(?:隔\s*)?(两|二|2)?\s*个?\s*(?:周|星期|礼拜)\s*([一二三四五六日天1-7])/))) {
    const n = m[1] || /隔/.test(m[0]) ? 2 : 1;
    return { repeat: { f: 'week', n }, due: ymd(coming(today, WD[m[2]])) };
  }
  if ((m = t.match(new RegExp(`\\bevery\\s+(other\\s+)?(${EN_DAYS.join('|')})s?\\b`)))) {
    return { repeat: { f: 'week', n: m[1] ? 2 : 1 }, due: ymd(coming(today, EN_DAYS.indexOf(m[2]))) };
  }
  if ((m = t.match(new RegExp(`\\bon\\s+(${EN_DAYS.join('|')})s\\b`)))) return { repeat: { f: 'week', n: 1 }, due: ymd(coming(today, EN_DAYS.indexOf(m[1]))) };
  // workdays
  if (/工作日|周一到周五|周一至周五|\bweekdays\b|\bevery weekday\b|\bmonday to friday\b/.test(t)) {
    let x = today;
    while (x.getDay() === 0 || x.getDay() === 6) x = addDays(x, 1);
    return { repeat: { f: 'weekday', n: 1 }, due: ymd(x) };
  }
  // monthly on a day / the last day
  if ((m = t.match(new RegExp(`每\\s*(两|二|2|三|3|六|6)?\\s*个?\\s*月\\s*(?:的)?\\s*${NUM}\\s*[号日]`)))) {
    const day = num(m[2]);
    if (day >= 1 && day <= 31) {
      const n = m[1] ? num(m[1]) : 1;
      let x = monthDay(today.getFullYear(), today.getMonth(), day);
      if (x < today) x = monthDay(today.getFullYear(), today.getMonth() + 1, day);
      return { repeat: { f: 'month', n, d: day }, due: ymd(x) };
    }
  }
  if (/每\s*个?\s*月\s*(?:的)?\s*(?:底|最后一天|月底)|\bend of (?:every|each) month\b|\blast day of (?:every|each) month\b/.test(t)) {
    return { repeat: { f: 'month', n: 1, d: 0 }, due: ymd(monthDay(today.getFullYear(), today.getMonth(), 0)) };
  }
  if ((m = t.match(/\bevery month on the (\d{1,2})(?:st|nd|rd|th)?\b|\bon the (\d{1,2})(?:st|nd|rd|th)? of (?:every|each) month\b/))) {
    const day = Number(m[1] ?? m[2]);
    if (day >= 1 && day <= 31) {
      let x = monthDay(today.getFullYear(), today.getMonth(), day);
      if (x < today) x = monthDay(today.getFullYear(), today.getMonth() + 1, day);
      return { repeat: { f: 'month', n: 1, d: day }, due: ymd(x) };
    }
  }
  // Spanish: cada / todos los (lunes…); días laborables; el día 15 de cada mes; fin de cada mes; cada N días
  const ES_DAYS_RE = ['domingo', 'lunes', 'martes', 'mi[eé]rcoles', 'jueves', 'viernes', 's[aá]bado'];
  if ((m = t.match(new RegExp(`\\b(?:cada|todos\\s+los)\\s+(dos\\s+|2\\s+)?(${ES_DAYS_RE.join('|')})s?\\b`)))) {
    const w = ES_DAYS_RE.findIndex((d) => new RegExp(`^${d}s?$`).test(m![2]));
    return { repeat: { f: 'week', n: m[1] ? 2 : 1 }, due: ymd(coming(today, w)) };
  }
  if (/d[ií]as\s+(?:laborables|h[aá]biles)|de\s+lunes\s+a\s+viernes|entre\s+semana/.test(t)) {
    let x = today;
    while (x.getDay() === 0 || x.getDay() === 6) x = addDays(x, 1);
    return { repeat: { f: 'weekday', n: 1 }, due: ymd(x) };
  }
  if ((m = t.match(/(?:el\s+)?d[ií]a\s+(\d{1,2})\s+de\s+cada\s+mes|cada\s+mes\s+el\s+(?:d[ií]a\s+)?(\d{1,2})|todos\s+los\s+(?:d[ií]as\s+)?(\d{1,2})(?:\s+de\s+cada\s+mes)?\b/))) {
    const day = Number(m[1] ?? m[2] ?? m[3]);
    if (day >= 1 && day <= 31) {
      let x = monthDay(today.getFullYear(), today.getMonth(), day);
      if (x < today) x = monthDay(today.getFullYear(), today.getMonth() + 1, day);
      return { repeat: { f: 'month', n: 1, d: day }, due: ymd(x) };
    }
  }
  if (/(?:a\s+)?(?:fin|final)\s+de\s+cada\s+mes|[uú]ltimo\s+d[ií]a\s+de\s+cada\s+mes/.test(t)) return { repeat: { f: 'month', n: 1, d: 0 }, due: ymd(monthDay(today.getFullYear(), today.getMonth(), 0)) };
  if ((m = t.match(/cada\s+(\d{1,2}|dos|tres|cuatro|cinco|seis|siete|diez|quince)\s+d[ií]as/))) {
    const words: Record<string, number> = { dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, diez: 10, quince: 15 };
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : words[m[1]];
    if (n === 15) return { repeat: { f: 'week', n: 2 }, due: said() };
    if (n >= 2) return { repeat: { f: 'day', n }, due: said() };
  }
  if (/cada\s+d[ií]a|todos\s+los\s+d[ií]as|diari(?:o|a|amente)\b|todas\s+las\s+(?:ma[ñn]anas|tardes|noches)|cada\s+(?:ma[ñn]ana|noche)/.test(t)) return { repeat: { f: 'day', n: 1 }, due: said() };
  if (/cada\s+(?:dos|2)\s+semanas|quincenal(?:mente)?/.test(t)) return { repeat: { f: 'week', n: 2 }, due: said() };
  if (/cada\s+semana|todas\s+las\s+semanas|semanal(?:mente)?/.test(t)) return { repeat: { f: 'week', n: 1 }, due: said() };
  if (/cada\s+(?:tres|3)\s+meses|trimestral(?:mente)?|cada\s+trimestre/.test(t)) {
    const due = said();
    return { repeat: { f: 'month', n: 3, d: fromYmd(due).getDate() }, due };
  }
  if (/cada\s+mes|todos\s+los\s+meses|mensual(?:mente)?/.test(t)) {
    const due = said();
    return { repeat: { f: 'month', n: 1, d: fromYmd(due).getDate() }, due };
  }
  if (/cada\s+a[ñn]o|todos\s+los\s+a[ñn]os|anual(?:mente)?/.test(t)) return { repeat: { f: 'year', n: 1 }, due: said() };

  // every N days
  if ((m = t.match(new RegExp(`每\\s*(?:隔\\s*)?${NUM}\\s*天`))) || (m = t.match(/\bevery\s+(\d{1,2})\s+days\b/))) {
    const n = num(m[1]);
    if (n >= 2) return { repeat: { f: 'day', n }, due: said() };
  }
  // plain frequencies
  if (/每天|天天|每日|每晚|每早|每天早上|\bevery ?day\b|\bdaily\b|\bevery (?:morning|night|evening)\b/.test(t)) return { repeat: { f: 'day', n: 1 }, due: said() };
  if (/(每|隔)\s*(两|二|2)\s*(周|星期|礼拜)|隔周|\bevery (?:other|two|2) weeks?\b|\bbiweekly\b|\bfortnightly\b/.test(t)) return { repeat: { f: 'week', n: 2 }, due: said() };
  if (/每\s*个?\s*(周|星期|礼拜)|\bevery week\b|\bweekly\b/.test(t)) return { repeat: { f: 'week', n: 1 }, due: said() };
  if (/每\s*(季度|三个月)|\bquarterly\b|\bevery (?:three|3) months\b/.test(t)) {
    const due = said();
    return { repeat: { f: 'month', n: 3, d: fromYmd(due).getDate() }, due };
  }
  if (/每\s*个?\s*月|\bevery month\b|\bmonthly\b/.test(t)) {
    const due = said();
    return { repeat: { f: 'month', n: 1, d: fromYmd(due).getDate() }, due };
  }
  if (/每\s*年|\bevery year\b|\byearly\b|\bannually\b/.test(t)) return { repeat: { f: 'year', n: 1 }, due: said() };
  return null;
}

/** A preset applied to a date: the monthly day comes from that date. */
export function withDay(r: Repeat, due: string): Repeat {
  return r.f === 'month' && r.d === undefined ? { ...r, d: fromYmd(due).getDate() } : r;
}
