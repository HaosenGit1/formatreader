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

/** "每周三", "每两周 · 周三", "每月15日", "Every 2 weeks · Wed"… (the due date gives the day). */
export function repeatLabel(r: Repeat, due: string | null, zh: boolean): string {
  const d = due ? fromYmd(due) : dayStart();
  const two = r.n === 2;
  switch (r.f) {
    case 'day':
      return zh ? (r.n === 1 ? '每天' : `每${r.n}天`) : r.n === 1 ? 'Every day' : `Every ${r.n} days`;
    case 'weekday':
      return zh ? '工作日' : 'Weekdays';
    case 'week':
      return zh ? `${r.n === 1 ? '每' : two ? '每两周 · ' : `每${r.n}周 · `}周${WEEK_ZH[d.getDay()]}` : `${r.n === 1 ? 'Every' : `Every ${r.n} weeks ·`} ${WEEK_EN[d.getDay()]}`;
    case 'month': {
      const day = r.d ?? d.getDate();
      const what = day === 0 ? (zh ? '最后一天' : 'last day') : zh ? `${day}日` : `on the ${ord(day)}`;
      return zh ? `${r.n === 1 ? '每月' : `每${r.n}个月`}${what}` : `${r.n === 1 ? 'Monthly' : `Every ${r.n} months`}, ${what}`;
    }
    case 'year':
      return zh ? `每年${d.getMonth() + 1}月${d.getDate()}日` : `Yearly, ${MONTH_EN[d.getMonth()]} ${d.getDate()}`;
  }
}

/** The menu's names for the presets. */
export function presetLabel(key: string, zh: boolean): string {
  const names: Record<string, [string, string]> = {
    none: ['不重复', 'Does not repeat'],
    day: ['每天', 'Every day'],
    weekday: ['工作日', 'Weekdays'],
    week: ['每周', 'Every week'],
    week2: ['每两周', 'Every 2 weeks'],
    month: ['每月', 'Every month'],
    year: ['每年', 'Every year'],
  };
  return names[key][zh ? 0 : 1];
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
