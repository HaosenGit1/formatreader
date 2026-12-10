/**
 * Days for the notes page (local time, by day, as YYYY-MM-DD strings), the day a
 * note mentions ("下周三", "12月20日", "next Friday", "in 3 days"…), and the
 * Chinese lunar date with festivals (from the browser's own calendar data).
 */
export const pad = (n: number) => String(n).padStart(2, '0');
export const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const dayStart = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const fromYmd = (s: string) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const daysFrom = (s: string, today = dayStart()) => Math.round((fromYmd(s).getTime() - today.getTime()) / 86400000);

const CN: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
function num(s: string): number {
  if (/^\d+$/.test(s)) return Number(s);
  const en = EN_NUM.indexOf(s.toLowerCase());
  if (en >= 0) return en;
  if (s === '十') return 10;
  const i = s.indexOf('十');
  if (i < 0) return [...s].reduce((n, c) => n * 10 + (CN[c] ?? 0), 0);
  const tens = i === 0 ? 1 : (CN[s[0]] ?? 0);
  const rest = s.slice(i + 1);
  return tens * 10 + (rest ? (CN[rest] ?? 0) : 0);
}
const NUM = '(\\d{1,2}|[一二两三四五六七八九十]{1,3})';
const EN_NUM = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const EN_DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const EN_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const P = `(\\d{1,2}|${EN_NUM.join('|')}|a)`;
// Spanish
const ES_NUM: Record<string, number> = { un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, quince: 15, veinte: 20, treinta: 30 };
const ES_N = `(\\d{1,2}|${Object.keys(ES_NUM).join('|')})`;
const esNum = (s: string) => (/^\d+$/.test(s) ? Number(s) : (ES_NUM[s] ?? 1));
/** Spanish day names, Sunday first, accents optional. */
export const ES_DAYS = ['domingo', 'lunes', 'martes', 'mi[eé]rcoles', 'jueves', 'viernes', 's[aá]bado'];
const ES_MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const esDay = (word: string) => ES_DAYS.findIndex((d) => new RegExp(`^${d}s?$`).test(word));

/** The day a note mentions, as YYYY-MM-DD, or null. */
export function detectDate(text: string, now = new Date()): string | null {
  const t = text.toLowerCase();
  const today = dayStart(now);
  const valid = (y: number, m: number, d: number) => {
    const x = new Date(y, m - 1, d);
    return x.getMonth() === m - 1 && x.getDate() === d ? x : null;
  };
  const upcoming = (m: number, d: number) => {
    let x = valid(today.getFullYear(), m, d);
    if (x && x < today) x = valid(today.getFullYear() + 1, m, d);
    return x;
  };
  const monthStart = (k: number) => new Date(today.getFullYear(), today.getMonth() + k, 1);
  const monday = addDays(today, 1 - (today.getDay() || 7));
  const n = (s: string) => (s === 'a' ? 1 : num(s));
  let m: RegExpMatchArray | null;

  // Full dates and month + day
  if ((m = t.match(/(\d{4})\s*[年/.-]\s*(\d{1,2})\s*[月/.-]\s*(\d{1,2})/))) {
    const x = valid(+m[1], +m[2], +m[3]);
    if (x) return ymd(x);
  }
  if ((m = t.match(new RegExp(`${NUM}\\s*月\\s*${NUM}\\s*[日号]?`)))) {
    const x = upcoming(num(m[1]), num(m[2]));
    if (x) return ymd(x);
  }
  if ((m = t.match(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?![\d/])/))) {
    const x = upcoming(+m[1], +m[2]);
    if (x) return ymd(x);
  }
  if ((m = t.match(new RegExp(`\\b(${EN_MONTHS.join('|')})[a-z]*\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`)))) {
    const x = upcoming(EN_MONTHS.indexOf(m[1]) + 1, +m[2]);
    if (x) return ymd(x);
  }
  if ((m = t.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${EN_MONTHS.join('|')})[a-z]*\\b`)))) {
    const x = upcoming(EN_MONTHS.indexOf(m[2]) + 1, +m[1]);
    if (x) return ymd(x);
  }

  if ((m = t.match(new RegExp(`\\b(\\d{1,2})\\s+de\\s+(${ES_MONTHS.join('|')})[a-zé]*\\b`)))) {
    const x = upcoming(ES_MONTHS.indexOf(m[2]) + 1, +m[1]);
    if (x) return ymd(x);
  }

  // Weekends, ends of month and year
  const sat = addDays(today, 6 - (today.getDay() || 7)); // Sunday: this weekend is today
  if ((m = t.match(/(下下|下个?|这个?|本)?\s*(?:周末|礼拜末|星期末)/))) {
    if (m[1]?.startsWith('下下')) return ymd(addDays(sat, 14));
    if (m[1]?.startsWith('下')) return ymd(addDays(sat, 7));
    return ymd(sat < today ? today : sat);
  }
  if ((m = t.match(/\b(next|this)?\s*weekend\b/))) return ymd(m[1] === 'next' ? addDays(sat, 7) : sat < today ? today : sat);
  if ((m = t.match(/(下个?|这个?|本)?\s*月\s*底/))) {
    const f = monthStart(m[1]?.startsWith('下') ? 1 : 0);
    return ymd(new Date(f.getFullYear(), f.getMonth() + 1, 0));
  }
  if ((m = t.match(/\bend of (?:the )?(next|this)?\s*month\b/))) {
    const f = monthStart(m[1] === 'next' ? 1 : 0);
    return ymd(new Date(f.getFullYear(), f.getMonth() + 1, 0));
  }
  // Spanish: (el próximo) fin de semana, fin de mes (que viene), fin de año, año nuevo
  if ((m = t.match(/(pr[oó]ximo\s+)?fin\s+de\s+semana(\s+que\s+viene)?/))) return ymd(m[1] || m[2] ? addDays(sat, 7) : sat < today ? today : sat);
  if ((m = t.match(/(?:fin|final)\s+de(?:l)?\s+mes(\s+que\s+viene|\s+pr[oó]ximo)?/))) {
    const f = monthStart(m[1] ? 1 : 0);
    return ymd(new Date(f.getFullYear(), f.getMonth() + 1, 0));
  }
  if (/年\s*底|\bend of (?:the )?year\b|(?:fin|final)\s+de(?:l)?\s+a[ñn]o/.test(t)) return ymd(new Date(today.getFullYear(), 11, 31));
  if (/元旦|new year'?s day|a[ñn]o\s+nuevo/.test(t)) return ymd(new Date(today.getFullYear() + 1, 0, 1));
  if ((m = t.match(new RegExp(`(下下个?|下个?|这个?|本)\\s*月\\s*${NUM}\\s*[号日]`)))) {
    const f = monthStart(m[1].startsWith('下下') ? 2 : m[1].startsWith('下') ? 1 : 0);
    const x = valid(f.getFullYear(), f.getMonth() + 1, num(m[2]));
    if (x) return ymd(x);
  }

  // N weeks / months / days from now
  if ((m = t.match(new RegExp(`${NUM}\\s*个?\\s*(?:周|星期|礼拜)\\s*(?:之|以)?后`)))) return ymd(addDays(today, 7 * num(m[1])));
  if ((m = t.match(new RegExp(`\\bin\\s+${P}\\s+weeks?\\b`)))) return ymd(addDays(today, 7 * n(m[1])));
  const monthsLater = (k: number) => {
    const x = new Date(today.getFullYear(), today.getMonth() + k, today.getDate());
    return ymd(x.getDate() === today.getDate() ? x : new Date(today.getFullYear(), today.getMonth() + k + 1, 0));
  };
  if ((m = t.match(new RegExp(`${NUM}\\s*个\\s*月\\s*(?:之|以)?后`)))) return monthsLater(num(m[1]));
  if ((m = t.match(new RegExp(`\\bin\\s+${P}\\s+months?\\b`)))) return monthsLater(n(m[1]));

  if ((m = t.match(new RegExp(`\\b(?:en|dentro\\s+de)\\s+${ES_N}\\s+semanas?\\b`)))) return ymd(addDays(today, 7 * esNum(m[1])));
  if ((m = t.match(new RegExp(`\\b(?:en|dentro\\s+de)\\s+${ES_N}\\s+(?:mes|meses)\\b`)))) return monthsLater(esNum(m[1]));

  // Weeks without a day: next Monday
  if ((m = t.match(/(下下|下个?)\s*(?:周|星期|礼拜)(?![一二三四五六日天1-7末])/))) return ymd(addDays(monday, m[1].startsWith('下下') ? 14 : 7));
  if (/\bnext week\b|(?:la\s+)?semana\s+(?:que\s+viene|pr[oó]xima)|pr[oó]xima\s+semana/.test(t)) return ymd(addDays(monday, 7));

  // Days of the week
  if ((m = t.match(/(下下|下个?|这个?|本)?\s*(?:周|星期|礼拜)([一二三四五六日天1-7])/))) {
    const w = '一二三四五六日天'.includes(m[2]) ? ({ 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 } as Record<string, number>)[m[2]] : +m[2];
    const c = today.getDay() || 7;
    let k = w - c;
    if (m[1]?.startsWith('下下')) k += 14;
    else if (m[1]?.startsWith('下')) k += 7;
    else if (k < 0) k += 7;
    return ymd(addDays(today, k));
  }
  if ((m = t.match(new RegExp(`\\b(next\\s+|this\\s+)?(${EN_DAYS.join('|')})\\b`)))) {
    let k = EN_DAYS.indexOf(m[2]) - today.getDay();
    if (k < 0 || (k === 0 && m[1]?.startsWith('next'))) k += 7; // "Friday" and "next Friday" both mean the coming one
    return ymd(addDays(today, k));
  }

  if ((m = t.match(new RegExp(`\\b(pr[oó]ximo\\s+|este\\s+)?(${ES_DAYS.join('|')})(\\s+que\\s+viene|\\s+pr[oó]ximo)?\\b`)))) {
    let k = esDay(m[2]) - today.getDay();
    const next = (m[1] && !m[1].startsWith('este')) || !!m[3];
    if (k < 0 || (k === 0 && next)) k += 7;
    return ymd(addDays(today, k));
  }

  // Days from now, tomorrow, today
  if ((m = t.match(new RegExp(`${NUM}\\s*天\\s*(?:之|以)?后`)))) return ymd(addDays(today, num(m[1])));
  if ((m = t.match(new RegExp(`\\bin\\s+${P}\\s+days?\\b`)))) return ymd(addDays(today, n(m[1])));
  if ((m = t.match(new RegExp(`\\b(?:en|dentro\\s+de)\\s+${ES_N}\\s+d[ií]as?\\b`)))) return ymd(addDays(today, esNum(m[1])));
  if (/pasado\s+ma[ñn]ana/.test(t)) return ymd(addDays(today, 2));
  // "mañana" is tomorrow — but "esta mañana" is this morning, "por/de la mañana" just "in the morning".
  if (/(?<!(?:esta|la|las|cada|toda|todas)\s)\bma[ñn]ana\b/.test(t)) return ymd(addDays(today, 1));
  if (/\bhoy\b|esta\s+(?:ma[ñn]ana|tarde|noche)/.test(t)) return ymd(today);
  if ((m = t.match(new RegExp(`\\bel\\s+d[ií]a\\s+${ES_N}\\b`)))) {
    const d = esNum(m[1]);
    let x = valid(today.getFullYear(), today.getMonth() + 1, d);
    if (x && x < today) {
      const nx = monthStart(1);
      x = valid(nx.getFullYear(), nx.getMonth() + 1, d);
    }
    if (x) return ymd(x);
  }
  if (/大后天/.test(t)) return ymd(addDays(today, 3));
  if (/后天|day after tomorrow/.test(t)) return ymd(addDays(today, 2));
  if (/明天|明早|明晚|明日|明儿|\btomorrow\b/.test(t)) return ymd(addDays(today, 1));
  if (/今天|今晚|今日|今早|\btoday\b|\btonight\b/.test(t)) return ymd(today);
  if ((m = t.match(new RegExp(`(?<![月\\d])${NUM}\\s*[号日](?![楼室])`)))) {
    const d = num(m[1]);
    let x = valid(today.getFullYear(), today.getMonth() + 1, d);
    if (x && x < today) {
      const next = monthStart(1);
      x = valid(next.getFullYear(), next.getMonth() + 1, d);
    }
    if (x) return ymd(x);
  }
  return null;
}

// ------------------------------------------------------------------ lunar calendar

let lunarFmt: Intl.DateTimeFormat | null | undefined;
const lunarDayName = (d: number) => (d === 10 ? '初十' : d === 20 ? '二十' : d === 30 ? '三十' : '初十廿三'[Math.floor(d / 10)] + '一二三四五六七八九'[(d % 10) - 1]);

export interface Lunar {
  month: string;
  day: number;
  dayName: string;
}

export function lunar(date: Date): Lunar | null {
  if (lunarFmt === undefined) {
    try {
      lunarFmt = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' });
    } catch {
      lunarFmt = null;
    }
  }
  if (!lunarFmt) return null;
  try {
    const p = Object.fromEntries(lunarFmt.formatToParts(date).map((x) => [x.type, x.value]));
    const day = Number(p.day);
    if (!p.month || !day) return null;
    return { month: p.month, day, dayName: lunarDayName(day) };
  } catch {
    return null;
  }
}

const SOLAR_FEST: Record<string, string> = { '1-1': '元旦', '2-14': '情人节', '3-8': '妇女节', '5-1': '劳动节', '6-1': '儿童节', '10-1': '国庆节', '12-24': '平安夜', '12-25': '圣诞节' };
const LUNAR_FEST: Record<string, string> = { '正月-1': '春节', '正月-15': '元宵', '二月-2': '龙抬头', '五月-5': '端午', '七月-7': '七夕', '八月-15': '中秋', '九月-9': '重阳', '腊月-8': '腊八' };

export function festival(date: Date, lu: Lunar | null): string | null {
  if (lu) {
    const f = LUNAR_FEST[`${lu.month}-${lu.day}`];
    if (f) return f;
    if (lu.month === '腊月') {
      const next = lunar(addDays(date, 1));
      if (next?.month === '正月' && next.day === 1) return '除夕';
    }
  }
  return SOLAR_FEST[`${date.getMonth() + 1}-${date.getDate()}`] ?? null;
}
