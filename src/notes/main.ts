/**
 * notes.html — FormatReader Notes: write or speak a note, the day it mentions is
 * picked up, notes are grouped by day (earlier / yesterday / today / later) with a
 * calendar and a watch, summaries for a week, a month or any dates, and optional
 * sync with a passkey (end-to-end encrypted, see sync.ts). Works offline.
 */
import '../style.css';
import './notes.css';
import { startAnalytics } from '../core/analytics';
import { h } from '../core/dom';
import { registerOffline } from '../offline/register';
import { exportNotes, readNotesFile } from './backup';
import { addDays, dayStart, daysFrom, detectDate, festival, fromYmd, lunar, pad, ymd } from './dates';
import { L, LANGS, s, setLang, type NoteLang } from './strings';
import { dayOf, detectPri, loadLocal, merge, ORDER, saveLocal, sorted, tone, uid, visible, type Note } from './store';
import * as sync from './sync';
import { STOP_ALONE, STOP_END } from './voice-words';
import { listenOffline, loadOffline, forgetOffline, MODEL_MB, offlineReady, type Listening } from './offline-voice';
import { detectRepeat, nextOpen, occurrences, PRESETS, presetLabel, repeatLabel, withDay, type Repeat } from './repeat';

const zh = L === 'zh';
const es = L === 'es';
const LOCALE = zh ? 'zh-CN' : es ? 'es' : 'en';
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
/** "December 2026" / "2026年12月" / "Diciembre de 2026" */
const monthTitle = (d: Date) => (zh ? `${d.getFullYear()}年${d.getMonth() + 1}月` : cap(d.toLocaleDateString(LOCALE, { month: 'long', year: 'numeric' })));
/** Monday-first weekday letters for calendars. */
const WEEK_HEADS = zh ? [...'一二三四五六日'] : es ? ['L', 'M', 'X', 'J', 'V', 'S', 'D'] : ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const WEEK_ES = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MONTHS_ES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const fill = (text: string, n: number | string) => text.replace('{n}', String(n));
const WEEK_ZH = '日一二三四五六';
const WEEK_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthDay = (d: string) => {
  const x = fromYmd(d);
  return zh ? `${x.getMonth() + 1}月${x.getDate()}日` : es ? `${x.getDate()} ${MONTHS_ES[x.getMonth()]}` : `${MONTHS_EN[x.getMonth()]} ${x.getDate()}`;
};
const weekday = (d: string) => (zh ? `周${WEEK_ZH[fromYmd(d).getDay()]}` : (es ? WEEK_ES : WEEK_EN)[fromYmd(d).getDay()]);
const COLON = zh ? '：' : ': ';
const fullDate = (d: Date) => (zh ? `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 星期${WEEK_ZH[d.getDay()]}` : cap(d.toLocaleDateString(LOCALE, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })));

document.documentElement.lang = zh ? 'zh-CN' : es ? 'es' : 'en';
document.title = `${s('title')} — FormatReader`;

// ------------------------------------------------------------------ state

let notes: Note[] = [];
let locked = !!sync.account() && localStorage.getItem('fr.notes.locked') === '1';
let selectedDay: string | null = null;
let view: Date | null = null;
let calOpen = localStorage.getItem('fr.notes.cal') !== '0';
let showDone = localStorage.getItem('fr.notes.showDone') !== '0';
const folded = new Set<string>(JSON.parse(localStorage.getItem('fr.notes.fold') ?? '[]'));
let status: sync.Status = 'off';
let lastSync = 0;

const live = () => visible(notes);
function save(changed = true) {
  if (locked) return;
  saveLocal(notes);
  if (changed) scheduleSync();
}
function addNote(text: string, extra: Partial<Note> = {}) {
  text = text.trim();
  if (!text) return;
  const now = Date.now();
  notes.push({ id: uid(), text, created: now, updated: now, due: null, done: false, ...extra });
  save();
  render();
}
function update(id: string, fields: Partial<Note>) {
  const n = notes.find((x) => x.id === id);
  if (!n) return;
  Object.assign(n, fields, { updated: Date.now() });
  save();
  render();
}
function remove(id: string) {
  update(id, { gone: true });
}

// ------------------------------------------------------------------ small UI helpers

let toastTimer = 0;
function toast(text: string, undo?: () => void) {
  const t = $('toast');
  t.replaceChildren(text);
  if (undo) {
    const b = h('button', { type: 'button', class: 'nt-undo' }, s('undo'));
    b.onclick = () => (undo(), t.classList.remove('on'));
    t.append(b);
  }
  t.classList.toggle('nt-tap', !!undo);
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove('on'), 4000);
}
function dueText(due: string) {
  const d = daysFrom(due);
  if (d < 0) return fill(s('overdue'), -d);
  if (d === 0) return s('today');
  if (d === 1) return `${s('tomorrow')} · ${weekday(due)}`;
  if (d === 2) return `${s('dayAfter')} · ${weekday(due)}`;
  return `${monthDay(due)} ${weekday(due)}`;
}
const timeText = (ms: number) => {
  const d = new Date(ms);
  return daysFrom(ymd(d)) === 0 ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : monthDay(ymd(d));
};
const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
/**
 * A small calendar under a button, in the page's language (the browser's own date picker
 * follows the system's language instead, which can differ). onPick(null) = "no date".
 */
function pickDate(anchor: HTMLElement, current: string | null, onPick: (d: string | null) => void, allowClear = true) {
  document.querySelectorAll('.nt-pop, .nt-datepop').forEach((x) => x.remove());
  const today = dayStart();
  const start = current ? fromYmd(current) : today;
  let month = new Date(start.getFullYear(), start.getMonth(), 1);
  const box = h('div', { class: 'nt-datepop', role: 'dialog' });
  box.addEventListener('click', (e) => e.stopPropagation());
  const close = () => {
    box.remove();
    document.removeEventListener('click', close);
  };
  const choose = (d: string | null) => {
    close();
    onPick(d);
  };
  const draw = () => {
    const title = monthTitle(month);
    const nav = (k: number) => {
      const b = h('button', { type: 'button', class: 'nt-dp-nav', 'aria-label': k < 0 ? s('prevMonth') : s('nextMonth') }, k < 0 ? '‹' : '›');
      b.onclick = () => ((month = new Date(month.getFullYear(), month.getMonth() + k, 1)), draw());
      return b;
    };
    const lead = (month.getDay() + 6) % 7;
    const first = addDays(month, -lead);
    const days = Math.ceil((lead + new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()) / 7) * 7;
    const heads = WEEK_HEADS;
    const grid = h('div', { class: 'nt-cal-grid' }, ...heads.map((w) => h('div', { class: 'nt-wd' }, w)));
    for (let i = 0; i < days; i++) {
      const d = addDays(first, i);
      const ds = ymd(d);
      const b = h('button', { type: 'button', class: ['nt-day', d.getMonth() !== month.getMonth() && 'other', ds === ymd(today) && 'today', ds === current && 'sel', (d.getDay() === 0 || d.getDay() === 6) && 'weekend'].filter(Boolean).join(' ') }, h('span', { class: 'n' }, String(d.getDate())));
      b.onclick = () => choose(ds);
      grid.append(b);
    }
    const todayBtn = h('button', { type: 'button', class: 'btn' }, s('today'));
    todayBtn.onclick = () => choose(ymd(today));
    const clearBtn = allowClear && current ? h('button', { type: 'button', class: 'btn' }, s('noDate')) : null;
    if (clearBtn) clearBtn.onclick = () => choose(null);
    box.replaceChildren(h('div', { class: 'nt-dp-head' }, h('span', { class: 'nt-cal-title' }, title), nav(-1), nav(1)), grid, h('div', { class: 'nt-dp-foot' }, todayBtn, clearBtn));
  };
  draw();
  document.body.append(box);
  const r = anchor.getBoundingClientRect();
  box.style.left = `${Math.max(8, Math.min(r.left + scrollX, scrollX + innerWidth - box.offsetWidth - 8))}px`;
  box.style.top = `${r.bottom + scrollY + 6}px`;
  setTimeout(() => document.addEventListener('click', close));
}

/** A small menu under a button: [label, action, ticked?]. Closes on any other click. */
function popMenu(anchor: HTMLElement, items: Array<[string, () => void, boolean?]>) {
  document.querySelector('.nt-pop')?.remove();
  const box = h('div', { class: 'nt-pop', role: 'menu' });
  for (const [label, fn, on] of items) {
    const b = h('button', { type: 'button', role: 'menuitemradio', 'aria-checked': String(!!on), class: on ? 'on' : '' }, label);
    b.onclick = (e) => {
      e.stopPropagation();
      box.remove();
      fn();
    };
    box.append(b);
  }
  document.body.append(box);
  const r = anchor.getBoundingClientRect();
  box.style.left = `${Math.min(r.left + scrollX, scrollX + innerWidth - box.offsetWidth - 8)}px`;
  box.style.top = `${r.bottom + scrollY + 6}px`;
  setTimeout(() => document.addEventListener('click', () => box.remove(), { once: true }));
}
const sameRepeat = (a: Repeat | null | undefined, b: Repeat | null | undefined) => (!a && !b) || (!!a && !!b && a.f === b.f && a.n === b.n);
function repeatItems(current: Repeat | null | undefined, pick: (r: Repeat | null) => void): Array<[string, () => void, boolean?]> {
  return PRESETS.map(({ key, r }) => [presetLabel(key, L), () => pick(r), sameRepeat(current, r)]);
}

// Importance: ☆ none, ★ 重要, ★★ 很重要 — click to step through.
type Pri = 0 | 1 | 2;
const priLabel = (p: Pri) => (p === 2 ? `★★ ${s('veryImportant')}` : p === 1 ? `★ ${s('important')}` : '☆');
const nextPri = (p: Pri): Pri => ((p + 1) % 3) as Pri;

/** Ticking a repeating note: this round is kept as done (summaries count it), the note moves to its next date. */
function finishRound(n: Note) {
  const now = Date.now();
  // This round keeps its 完成情况; the next round starts blank.
  const round: Note = { id: uid(), text: n.text, created: now, updated: now, due: n.due, done: true, doneAt: now, of: n.id, ...(n.remark ? { remark: n.remark } : {}) };
  const remarkBefore = n.remark;
  const before = n.due;
  notes.push(round);
  Object.assign(n, { due: nextOpen(n.due!, n.repeat!), updated: now, remark: undefined });
  save();
  render();
  toast(`${s('doneNext')} ${monthDay(n.due!)} ${weekday(n.due!)}`, () => {
    Object.assign(round, { gone: true, updated: Date.now() });
    update(n.id, { due: before, remark: remarkBefore });
  });
}

// ------------------------------------------------------------------ one note

function row(n: Note): HTMLElement {
  const t = tone(n);
  const li = h('li', { class: `nt-item t-${t}${n.done ? ' done' : ''}${n.pri === 2 && !n.done ? ' pri2' : ''}`, 'data-id': n.id });
  const check = h('button', { class: 'nt-check', type: 'button', title: n.done ? s('markOpen') : s('markDone') });
  check.innerHTML = CHECK;
  check.onclick = () => {
    li.classList.add('leaving');
    setTimeout(() => (n.repeat && n.due && !n.done ? finishRound(n) : update(n.id, { done: !n.done, doneAt: n.done ? null : Date.now() })), 200);
  };
  const text = h('p', { class: 'nt-text', title: s('edit') }, n.text);
  const pri: Pri = n.pri ?? 0;
  const star = n.done && !pri ? null : h('button', { type: 'button', class: `nt-star p${pri}`, title: s('importance'), 'aria-label': s('importance') }, priLabel(pri));
  if (star && !n.done) star.onclick = () => update(n.id, { pri: nextPri(pri) });
  // 完成情况: a line under the note, in another typeface.
  const remark = h('p', { class: 'nt-remark', title: s('remark') }, n.remark ?? '');
  remark.hidden = !n.remark;
  remark.onclick = () => editRemark(remark, n);
  const addRemark = n.remark ? null : h('button', { type: 'button', class: 'nt-add-remark' }, `+ ${s('remark')}`);
  if (addRemark)
    addRemark.onclick = () => {
      remark.hidden = false;
      editRemark(remark, n);
    };
  text.onclick = () => edit(text, n);
  const badge = h('button', { type: 'button', class: `nt-badge${n.due ? '' : ' empty'}`, title: s('changeDate') }, n.due ? dueText(n.due) : `+ ${s('date')}`);
  badge.onclick = (e) => {
    e.stopPropagation();
    pickDate(badge, n.due, (d) => update(n.id, { due: d, dueAuto: false, ...(d ? {} : { repeat: undefined }) }));
  };
  const rep = n.repeat && !n.done ? h('button', { type: 'button', class: 'nt-rep', title: s('repeat') }, `↻ ${repeatLabel(n.repeat, n.due, L)}`) : null;
  if (rep)
    rep.onclick = (e) => {
      e.stopPropagation();
      popMenu(rep, repeatItems(n.repeat, (r) => update(n.id, { repeat: r && n.due ? withDay(r, n.due) : undefined })));
    };
  const meta = h(
    'div',
    { class: 'nt-meta' },
    n.due ? badge : null,
    rep,
    star,
    h('span', {}, n.done && n.doneAt ? `✓ ${timeText(n.doneAt)}` : timeText(n.created)),
    !n.due && !n.done ? badge : null,
    addRemark,
  );
  const del = h('button', { class: 'nt-del', type: 'button', title: s('delete'), 'aria-label': s('delete') }, '×');
  del.onclick = () => {
    remove(n.id);
    toast(s('deleted'), () => update(n.id, { gone: false }));
  };
  li.append(check, h('div', { class: 'nt-body' }, text, remark, meta), del);
  return li;
}

function editRemark(p: HTMLElement, n: Note) {
  if (p.isContentEditable) return;
  p.contentEditable = 'true';
  p.dataset.placeholder = s('remarkHint');
  p.focus();
  getSelection()?.selectAllChildren(p);
  getSelection()?.collapseToEnd();
  const finish = (keep: boolean) => {
    p.contentEditable = 'false';
    const value = p.innerText.trim();
    if (keep && value !== (n.remark ?? '')) update(n.id, { remark: value || undefined });
    else render();
  };
  p.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      finish(true);
    }
    if (e.key === 'Escape') finish(false);
  };
  p.onblur = () => finish(true);
}

function edit(p: HTMLElement, n: Note) {
  if (p.isContentEditable) return;
  p.contentEditable = 'true';
  p.focus();
  getSelection()?.selectAllChildren(p);
  getSelection()?.collapseToEnd();
  const finish = (keep: boolean) => {
    p.contentEditable = 'false';
    const value = p.innerText.trim();
    if (keep && value && value !== n.text) {
      const d = detectDate(value);
      const rr = !n.repeat ? detectRepeat(value) : null;
      if (rr) update(n.id, { text: value, due: rr.due, dueAuto: true, repeat: withDay(rr.repeat, rr.due) });
      else update(n.id, d && d !== n.due && (n.dueAuto || !n.due) ? { text: value, due: d, dueAuto: true } : { text: value });
    } else render();
  };
  p.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      finish(true);
    }
    if (e.key === 'Escape') finish(false);
  };
  p.onblur = () => finish(true);
}

// ------------------------------------------------------------------ the list, by day

interface Group {
  key: string;
  title: string;
  sub: string;
  items: Note[];
  /** Done on this day: they stay in the day, struck through. */
  doneItems?: Note[];
  /** Later rounds of repeating notes that fall on this day (shown light, as a preview). */
  ghosts?: Note[];
  always?: boolean;
  today?: boolean;
}

/** A later round of a repeating note: one light line; a click shows the note itself. */
function ghostRow(n: Note): HTMLElement {
  const li = h(
    'li',
    { class: 'nt-ghost', title: `${s('nextRound')} · ${repeatLabel(n.repeat!, n.due, L)}` },
    h('span', { class: 'nt-ghost-mark' }, '↻'),
    h('span', { class: 'nt-ghost-text' }, n.text),
    h('span', { class: 'nt-ghost-rep' }, repeatLabel(n.repeat!, n.due, L)),
  );
  li.onclick = () => {
    const real = document.querySelector<HTMLElement>(`.nt-item[data-id="${CSS.escape(n.id)}"]`);
    if (!real) return;
    real.scrollIntoView({ behavior: 'smooth', block: 'center' });
    real.classList.remove('nt-flash');
    void real.offsetWidth;
    real.classList.add('nt-flash');
  };
  return li;
}
/** Repeating notes' later rounds that fall on these days: day → notes. */
function laterRounds(open: Note[], from: string, to: string) {
  const out: Record<string, Note[]> = {};
  for (const n of open) if (n.repeat && n.due) for (const d of occurrences(n.due, n.repeat, from, to)) if (d !== n.due) (out[d] ??= []).push(n);
  return out;
}
function groupBox(g: Group) {
  const shut = folded.has(g.key);
  const head = h(
    'button',
    { type: 'button', class: `nt-sec${g.today ? ' today' : ''}`, 'aria-expanded': String(!shut) },
    h('span', { class: 'nt-chev' }, '›'),
    h('h2', {}, g.title),
    h('span', { class: 'nt-sub' }, g.sub),
    h('span', { class: 'nt-cnt' }, g.items.length ? String(g.items.length) : ''),
  );
  head.onclick = () => {
    if (shut) folded.delete(g.key);
    else folded.add(g.key);
    localStorage.setItem('fr.notes.fold', JSON.stringify([...folded]));
    render();
  };
  const ghosts = g.ghosts ?? [];
  const body = shut ? null : h('ul', { class: 'nt-list' }, ...(g.items.length ? g.items.map(row) : ghosts.length ? [] : [h('li', { class: 'nt-empty' }, s('none'))]), ...ghosts.map(ghostRow));
  return h('section', { class: `nt-group${shut ? ' collapsed' : ''}` }, head, body);
}

const STRIP_DAYS = 32; // yesterday + a month ahead

/** One day of the strip: its notes, then light lines for repeating notes that come back that day. */
function dayBox(g: Group) {
  const ghosts = g.ghosts ?? [];
  const head = h('div', { class: `nt-sec nt-dayhead${g.today ? ' today' : ''}` }, h('h2', {}, g.title), h('span', { class: 'nt-sub' }, g.sub), h('span', { class: 'nt-cnt' }, g.items.length ? String(g.items.length) : ''));
  const doneHere = g.doneItems ?? [];
  const empty = !g.items.length && !ghosts.length && !doneHere.length;
  const body = h('ul', { class: 'nt-list' }, ...g.items.map(row), ...(empty ? [h('li', { class: 'nt-empty' }, s('none'))] : []), ...doneHere.map(row), ...ghosts.map(ghostRow));
  return h('section', { class: `nt-group nt-daycol${g.today ? ' today' : ''}`, 'data-day': g.key }, head, body);
}
let firstFocus = true;
let focusedDay = ''; // the day raised in the middle, kept across redraws
let popNext = false; // the next change of middle day pops (after Today / a calendar jump)
let stripDone = new Set<string>();
const narrow = () => (document.querySelector('.nt-main')?.clientWidth ?? 800) < 640;
/** Shows a day of the strip: in the middle, with the day before and after (one day per screen on phones). */
function scrollToDay(d: string, smooth = true) {
  const strip = document.querySelector<HTMLElement>('.nt-days');
  const col = strip?.querySelector<HTMLElement>(`[data-day="${d}"]`);
  if (!strip || !col) return false;
  // Wide screens: the day in the middle, the day before and after beside it. Phones: that day.
  const left = narrow() ? col.offsetLeft - strip.offsetLeft : col.offsetLeft - strip.offsetLeft - (strip.clientWidth - col.offsetWidth) / 2;
  if (smooth) popNext = true;
  strip.scrollTo({ left: Math.max(0, left), behavior: smooth ? 'smooth' : 'auto' });
  if (smooth) {
    col.classList.remove('nt-flash-col');
    void col.offsetWidth;
    col.classList.add('nt-flash-col');
  }
  return true;
}
/** The strip with its ‹ Today › buttons (swipe, trackpad, or the buttons). */
function stripBox(strip: HTMLElement) {
  const step = (k: number) => {
    const col = strip.querySelector<HTMLElement>('.nt-daycol:not(.today)');
    strip.scrollBy({ left: k * ((col?.offsetWidth ?? 240) + 22), behavior: 'smooth' });
  };
  const prev = h('button', { type: 'button', class: 'nt-strip-btn', 'aria-label': s('earlierDays') }, '‹');
  const next = h('button', { type: 'button', class: 'nt-strip-btn', 'aria-label': s('laterDays') }, '›');
  const back = h('button', { type: 'button', class: 'nt-strip-btn nt-strip-today' }, s('today'));
  prev.onclick = () => step(-1);
  next.onclick = () => step(1);
  back.onclick = () => scrollToDay(ymd(dayStart()));
  // The day nearest the middle is raised; when it changes, it pops.
  let settle = 0;
  const focus = (animate: boolean) => {
    const mid = strip.scrollLeft + strip.clientWidth / (narrow() ? 4 : 2);
    let best: HTMLElement | null = null;
    let dist = Infinity;
    for (const c of strip.querySelectorAll<HTMLElement>('.nt-daycol')) {
      const d = Math.abs(c.offsetLeft - strip.offsetLeft + c.offsetWidth / 2 - mid);
      if (d < dist) [best, dist] = [c, d];
    }
    if (!best || best.classList.contains('focus')) return;
    strip.querySelectorAll('.nt-daycol.focus').forEach((c) => c.classList.remove('focus', 'pop'));
    best.classList.add('focus');
    const moved = best.dataset.day !== focusedDay;
    focusedDay = best.dataset.day ?? '';
    if (animate && moved) {
      best.classList.add('pop');
      best.addEventListener('animationend', () => best!.classList.remove('pop'), { once: true });
    }
  };
  // Swiping only raises the middle day (smoothly); the pop is kept for opening the page,
  // "Today" and jumps from the calendar (popNext), so it does not fire all the time.
  strip.addEventListener('scroll', () => {
    clearTimeout(settle);
    settle = window.setTimeout(() => {
      focus(popNext);
      popNext = false;
    }, 90);
  }, { passive: true });
  requestAnimationFrame(() => requestAnimationFrame(() => {
    focus(firstFocus);
    firstFocus = false;
  }));
  const sync = () => {
    const todayCol = strip.querySelector<HTMLElement>('.nt-daycol.today');
    const home = todayCol ? Math.max(0, narrow() ? todayCol.offsetLeft - strip.offsetLeft : todayCol.offsetLeft - strip.offsetLeft - (strip.clientWidth - todayCol.offsetWidth) / 2) : 0;
    back.hidden = Math.abs(strip.scrollLeft - home) < 30;
    prev.toggleAttribute('disabled', strip.scrollLeft < 5);
    next.toggleAttribute('disabled', strip.scrollLeft + strip.clientWidth > strip.scrollWidth - 5);
  };
  strip.addEventListener('scroll', sync, { passive: true });
  requestAnimationFrame(sync);
  return h('div', { class: 'nt-strip' }, h('div', { class: 'nt-strip-bar' }, back, prev, next), strip);
}

function render() {
  const all = live();
  const inDay = (n: Note) => !selectedDay || dayOf(n) === selectedDay;
  const allOpen = all.filter((n) => !n.done);
  const open = sorted(allOpen.filter(inDay));
  let done = all.filter((n) => n.done && inDay(n)).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
  const todayS = ymd(dayStart());
  const yestS = ymd(addDays(dayStart(), -1));
  const nice = (d: string) => `${monthDay(d)} · ${weekday(d)}`;
  const list = $('list');
  if (selectedDay) {
    const title = selectedDay === todayS ? s('today') : selectedDay === yestS ? s('yesterday') : monthDay(selectedDay);
    list.replaceChildren(groupBox({ key: 'day', title, sub: nice(selectedDay), items: open, ghosts: laterRounds(allOpen, selectedDay, selectedDay)[selectedDay] ?? [], always: true }));
  } else {
    // A strip of days to swipe through: yesterday, today, tomorrow … a month ahead.
    // Today is wider; the strip moves on at midnight (tick()). Repeating notes also show,
    // lightly, on the days they come back on.
    const days = Array.from({ length: STRIP_DAYS }, (_, i) => ymd(addDays(dayStart(), i - 2)));
    const firstS = days[0];
    const lastS = days[days.length - 1];
    const earlier: Group = { key: 'earlier', title: s('earlier'), sub: '', items: [] };
    const later: Group = { key: 'later', title: s('later'), sub: '', items: [] };
    const byDay: Record<string, Note[]> = {};
    for (const n of open) {
      const d = dayOf(n);
      if (d < firstS) earlier.items.push(n);
      else if (d > lastS) later.items.push(n);
      else (byDay[d] ??= []).push(n);
    }
    const doneByDay: Record<string, Note[]> = {};
    for (const n of done) {
      const d = dayOf(n);
      if (d >= firstS && d <= lastS) (doneByDay[d] ??= []).push(n);
    }
    stripDone = new Set(Object.values(doneByDay).flat().map((n) => n.id));
    const rounds = laterRounds(allOpen, firstS, lastS);
    const tomS = ymd(addDays(dayStart(), 1));
    const dayTitle = (d: string) => (d === yestS ? s('yesterday') : d === todayS ? s('today') : d === tomS ? s('tomorrow') : monthDay(d));
    const daySub = (d: string) => (d === yestS || d === todayS || d === tomS ? nice(d) : weekday(d));
    const strip = h('div', { class: 'nt-days' }, ...days.map((d) => dayBox({ key: d, title: dayTitle(d), sub: daySub(d), items: byDay[d] ?? [], doneItems: doneByDay[d] ?? [], ghosts: rounds[d] ?? [], today: d === todayS })));
    const old = document.querySelector<HTMLElement>('.nt-days');
    const keep = old ? old.scrollLeft : null;
    list.replaceChildren(...[earlier.items.length ? groupBox(earlier) : null, stripBox(strip), later.items.length ? groupBox(later) : null].filter((x): x is HTMLElement => !!x));
    if (keep !== null) strip.scrollLeft = keep;
    else requestAnimationFrame(() => scrollToDay(todayS, false));
  }
  const filter = $('filter');
  filter.hidden = !selectedDay;
  if (selectedDay) {
    const b = h('button', { type: 'button' }, s('showAll'));
    b.onclick = () => selectDay(null);
    filter.replaceChildren(b);
  }
  const box = $('doneBox');
  // Done notes of the days in the strip are shown there (struck through); this list keeps the older ones.
  if (!selectedDay) done = done.filter((n) => !stripDone.has(n.id));
  if (done.length) {
    const toggle = h('button', { type: 'button' }, `${showDone ? '▾' : '▸'} ${s('done')} ${done.length}`);
    toggle.onclick = () => {
      showDone = !showDone;
      localStorage.setItem('fr.notes.showDone', showDone ? '1' : '0');
      render();
    };
    const clear = h('button', { type: 'button', class: 'nt-clear' }, s('clear'));
    clear.onclick = () => {
      if (!confirm(fill(s('clearAsk'), done.length))) return;
      const now = Date.now();
      for (const n of done) Object.assign(n, { gone: true, updated: now });
      save();
      render();
    };
    box.replaceChildren(h('div', { class: 'nt-done-head' }, toggle, clear), showDone ? h('ul', { class: 'nt-list' }, ...done.map(row)) : '');
  } else box.replaceChildren();
  const overdue = allOpen.filter((n) => tone(n) === 'overdue').length;
  $('summary').replaceChildren(`${s('toDo')} ${allOpen.length}`, overdue ? ' · ' : '', overdue ? h('b', {}, `${s('overdueShort')} ${overdue}`) : '');
  renderCalendar();
  renderAccount();
}

// ------------------------------------------------------------------ calendar and watch

function renderCalendar() {
  $('panel').hidden = !calOpen;
  document.body.classList.toggle('nt-nocal', !calOpen);
  $('calToggle').textContent = calOpen ? s('hide') : s('calendar');
  if (!calOpen) return;
  const today = dayStart();
  const todayS = ymd(today);
  const first = view ?? new Date(today.getFullYear(), today.getMonth(), 1);
  $('calTitle').textContent = monthTitle(first);
  ($('calToday') as HTMLButtonElement).disabled = !view;
  const byDay: Record<string, Note[]> = {};
  for (const n of live()) if (!n.done) (byDay[dayOf(n)] ??= []).push(n);
  const gridFrom = ymd(addDays(first, -((first.getDay() + 6) % 7)));
  const gridTo = ymd(addDays(first, 42));
  const later: Record<string, number> = {}; // later rounds of repeating notes
  for (const n of live()) if (n.repeat && n.due && !n.done) for (const d of occurrences(n.due, n.repeat, gridFrom, gridTo).slice(1)) later[d] = (later[d] ?? 0) + 1;
  const lead = (first.getDay() + 6) % 7; // weeks start on Monday
  const inMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const start = addDays(first, -lead);
  const heads = WEEK_HEADS;
  const cells: HTMLElement[] = heads.map((w) => h('div', { class: 'nt-wd' }, w));
  for (let i = 0; i < Math.ceil((lead + inMonth) / 7) * 7; i++) {
    const d = addDays(start, i);
    const ds = ymd(d);
    const lu = zh ? lunar(d) : null;
    const fest = zh ? festival(d, lu) : null;
    const small = fest ?? (lu ? (lu.day === 1 ? lu.month : lu.dayName) : '');
    const due = byDay[ds] ?? [];
    const worst = due.map(tone).sort((a, b) => ORDER[a] - ORDER[b])[0];
    const cls = ['nt-day', d.getMonth() !== first.getMonth() && 'other', ds === todayS && 'today', (d.getDay() === 0 || d.getDay() === 6) && 'weekend', ds === selectedDay && 'sel', zh && 'lunar'].filter(Boolean).join(' ');
    const b = h(
      'button',
      { type: 'button', class: cls, title: [`${monthDay(ds)} ${weekday(ds)}`, lu && `农历${lu.month}${lu.dayName}`, fest, due.length && `${s('toDo')} ${due.length}`].filter(Boolean).join(' · ') },
      h('span', { class: 'n' }, String(d.getDate())),
      small ? h('span', { class: `l${fest ? ' fest' : ''}` }, small) : null,
      worst ? h('span', { class: `mark t-${worst === 'none' ? 'soon' : worst}` }) : later[ds] ? h('span', { class: 'mark rep' }) : null,
    );
    b.onclick = () => (!selectedDay && ds >= ymd(addDays(dayStart(), -2)) && ds <= ymd(addDays(dayStart(), STRIP_DAYS - 3)) ? scrollToDay(ds) : selectDay(ds === selectedDay ? null : ds));
    cells.push(b);
  }
  $('calGrid').replaceChildren(...cells);
}
function selectDay(d: string | null) {
  selectedDay = d;
  if (d) {
    const x = fromYmd(d);
    view = new Date(x.getFullYear(), x.getMonth(), 1);
  }
  const t = dayStart();
  if (view && view.getFullYear() === t.getFullYear() && view.getMonth() === t.getMonth()) view = null;
  render();
  refreshComposer();
}
const moveMonth = (k: number) => {
  const t = dayStart();
  const f = view ?? new Date(t.getFullYear(), t.getMonth(), 1);
  view = new Date(f.getFullYear(), f.getMonth() + k, 1);
  renderCalendar();
};

function buildDial() {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = (tag: string, attrs: Record<string, string | number>) => {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, String(attrs[k]));
    return e;
  };
  const marks = $('dialMarks');
  marks.append(svg('circle', { class: 'rail', r: 86.5 }));
  for (let i = 0; i < 60; i++) {
    const five = i % 5 === 0;
    marks.append(svg('line', { class: `tk${five ? ' five' : ''}`, x1: 0, y1: five ? -82 : -84, x2: 0, y2: -86.5, transform: `rotate(${i * 6})` }));
  }
  for (let hr = 0; hr < 12; hr++) {
    if (hr === 3) continue; // the date window
    const g = svg('g', { transform: `rotate(${hr * 30})` });
    const bar = (x: number, w: number) => svg('rect', { class: 'idx', x: x - w / 2, y: -78, width: w, height: hr % 3 === 0 ? 20 : 15, rx: 0.8 });
    if (hr === 0) g.append(bar(-3.6, 4.4), bar(3.6, 4.4));
    else g.append(bar(0, hr % 3 === 0 ? 5 : 3.8));
    marks.append(g);
  }
  const brand = svg('text', { class: 'f', y: -32 });
  brand.textContent = 'F';
  const win = svg('rect', { class: 'win', x: 50, y: -8, width: 18, height: 16, rx: 2 });
  const date = svg('text', { class: 'wt', id: 'dialDate', x: 59, y: 0.5 });
  marks.append(brand, win, date);
}
function sweep() {
  const now = new Date();
  const sec = now.getSeconds() + now.getMilliseconds() / 1000;
  const min = now.getMinutes() + sec / 60;
  const hr = (now.getHours() % 12) + min / 60;
  $('handH').setAttribute('transform', `rotate(${hr * 30})`);
  $('handM').setAttribute('transform', `rotate(${min * 6})`);
  $('handS').setAttribute('transform', `rotate(${sec * 6})`);
  requestAnimationFrame(sweep);
}
let shownDay = ymd(new Date());
function tick() {
  const now = new Date();
  $('dial').setAttribute('aria-label', `${pad(now.getHours())}:${pad(now.getMinutes())}`);
  $('dialDate').textContent = String(now.getDate());
  $('clockDate').textContent = fullDate(now);
  if (zh) {
    const lu = lunar(now);
    const fest = festival(dayStart(now), lu);
    $('clockLunar').replaceChildren(lu ? `农历${lu.month}${lu.dayName}` : '', fest ? h('span', { class: 'fest' }, `${lu ? ' · ' : ''}${fest}`) : '');
  }
  if (ymd(now) !== shownDay) {
    shownDay = ymd(now);
    render();
    refreshComposer();
    monthEnd();
  }
  setTimeout(tick, 1000 - now.getMilliseconds());
}

// ------------------------------------------------------------------ writing a note

const input = $('input') as HTMLTextAreaElement;
let chosenDate: string | null = null; // '' = "no date", picked by hand
let detected: string | null = null;
let chosenRepeat: Repeat | null | undefined; // undefined: from the words; null: "does not repeat"
let detectedRepeat: { repeat: Repeat; due: string } | null = null;
let chosenPri: Pri | undefined; // undefined: from the words
const composerPri = (): Pri => chosenPri ?? detectPri(input.value);
const composerRepeat = () => (chosenRepeat === undefined ? (detectedRepeat?.repeat ?? null) : chosenRepeat);
const composerDue = () => {
  if (chosenDate === '') return composerRepeat() ? ymd(dayStart()) : null;
  return chosenDate ?? (chosenRepeat === undefined ? detectedRepeat?.due : null) ?? detected ?? selectedDay ?? (composerRepeat() ? ymd(dayStart()) : null);
};
function grow() {
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 220) + 'px';
}
function refreshComposer() {
  detected = detectDate(input.value);
  detectedRepeat = detectRepeat(input.value);
  const due = composerDue();
  const repeat = composerRepeat();
  const rc = $('repChip');
  rc.className = `nt-chip nt-repchip${repeat ? ' set' : ''}`;
  rc.textContent = repeat ? `↻ ${repeatLabel(repeat, due, L)}` : `↻ ${s('repeat')}`;
  const chip = $('chip');
  chip.classList.toggle('set', !!due);
  const label = $('chipText');
  label.replaceChildren(due ? dueText(due) : s('date'));
  if (due) {
    const x = h('button', { class: 'x', type: 'button', title: s('noDate'), 'aria-label': s('noDate') }, '×');
    x.onclick = (e) => {
      e.stopPropagation();
      chosenDate = '';
      refreshComposer();
    };
    label.append(x);
  }
  chip.className = `nt-chip${due ? ` set t-${tone({ text: input.value, due, done: false, pri: composerPri() })}` : ''}`;
  const pc = $('priChip');
  pc.className = `nt-chip nt-prichip p${composerPri()}${composerPri() ? ' set' : ''}`;
  pc.textContent = composerPri() ? priLabel(composerPri()) : `☆ ${s('important')}`;
  ($('add') as HTMLButtonElement).disabled = !input.value.trim();
  grow();
}
function submit() {
  if (listening) stopListening();
  if (!input.value.trim()) return;
  const due = composerDue();
  const repeat = composerRepeat();
  const pri = composerPri();
  addNote(input.value, { due, dueAuto: !chosenDate && !!(detected || detectedRepeat), ...(repeat && due ? { repeat: withDay(repeat, due) } : {}), ...(pri ? { pri } : chosenPri === 0 ? { pri: 0 as const } : {}) });
  toast(due && due !== ymd(dayStart()) ? `${s('added')} → ${monthDay(due)} ${weekday(due)}` : s('added'));
  input.value = '';
  chosenDate = null;
  chosenRepeat = undefined;
  chosenPri = undefined;
  refreshComposer();
  input.focus();
}

// ------------------------------------------------------------------ voice

type Recog = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
};
const Recognition = (window as unknown as { SpeechRecognition?: new () => Recog; webkitSpeechRecognition?: new () => Recog }).SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: new () => Recog }).webkitSpeechRecognition;
let recognizer: Recog | null = null;
let listening = false;
let voiceLang = localStorage.getItem('fr.notes.lang') || (zh ? 'zh-CN' : es ? 'es-ES' : 'en-US');
let base = '';
const MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>';
function hint(text: string, bad = false) {
  const el = $('hint');
  el.textContent = text;
  el.classList.toggle('bad', bad);
}
function setMic(on: boolean) {
  listening = on;
  $('mic').classList.toggle('on', on);
  $('mic').innerHTML = on ? s('listening') : MIC + s('speak');
}
// Offline voice (Whisper in the page) when turned on, or when this device is offline / has no online voice.
const OFFLINE_ON = 'fr.notes.offlineVoice';
let offlineSession: Listening | null = null;
const useOffline = () => offlineReady() && (localStorage.getItem(OFFLINE_ON) === 'on' || !navigator.onLine || !Recognition);
/** What was said, without a closing phrase ("说完了", "I'm done"…) at its end. */
const withoutStop = (t: string) => (STOP_ALONE.test(t) ? '' : t.replace(STOP_END, '')).replace(/[\s，,、]+$/, '');
async function startOffline() {
  base = input.value && !/\s$/.test(input.value) && !voiceLang.startsWith('zh') ? input.value + ' ' : input.value;
  setMic(true);
  hint(s('sayPause'));
  offlineSession = await listenOffline(voiceLang.slice(0, 2), {
    state: (st) => {
      if (st === 'thinking') {
        $('mic').innerHTML = `${s('thinking')}`;
        hint('');
      }
    },
    text: (t) => {
      offlineSession = null;
      setMic(false);
      const said = withoutStop(t);
      input.value = base + said;
      refreshComposer();
      if (said.trim() && !locked) submit();
    },
    error: (code) => {
      offlineSession = null;
      setMic(false);
      hint(code === 'no-mic' ? s('micAllow') : code === 'no-speech' ? s('noSpeech') : s('offlineFailed'), code !== 'no-speech');
    },
  });
}
/** Offline voice: download (first time), turn on or off, or remove from this device. */
function offlineVoiceDialog() {
  if (offlineReady()) {
    const on = localStorage.getItem(OFFLINE_ON) === 'on';
    return dialog(
      s('offlineVoice'),
      line(on ? s('offlineIsOn') : s('offlineIsOff'), 'nt-code-lead'),
      button(on ? s('offlineTurnOff') : s('offlineTurnOn'), () => {
        localStorage.setItem(OFFLINE_ON, on ? 'off' : 'on');
        closeDialog();
        toast(on ? s('offlineIsOff') : s('offlineIsOn'));
      }, true),
      button(s('offlineRemove'), () => void forgetOffline().then(() => (localStorage.removeItem(OFFLINE_ON), closeDialog(), toast(s('offlineRemoved'))))),
    );
  }
  const bar = h('div', { class: 'nt-bar' }, h('i', { style: 'width:0%' }));
  const msg = line('');
  const go = button(fill(s('offlineDownload'), MODEL_MB), () => {
    go.setAttribute('disabled', '');
    bar.hidden = false;
    msg.textContent = s('downloading');
    loadOffline((f) => {
      (bar.firstChild as HTMLElement).style.width = `${Math.round(f * 100)}%`;
      msg.textContent = `${s('downloading')} ${Math.round(f * 100)}%`;
    }).then(
      () => {
        localStorage.setItem(OFFLINE_ON, 'on');
        dialog(s('offlineVoice'), line(s('offlineDone'), 'nt-code-lead'), button(s('close'), closeDialog, true));
      },
      () => {
        go.removeAttribute('disabled');
        msg.textContent = s('offlineFailed');
        msg.classList.add('bad');
      },
    );
  }, true);
  bar.hidden = true;
  dialog(s('offlineVoice'), line(fill(s('offlineWhy'), MODEL_MB), 'nt-code-lead'), go, bar, msg);
}

function startListening() {
  if (useOffline()) return void startOffline();
  if (!Recognition) {
    hint(s('noVoice'), true);
    return offlineVoiceDialog();
  }
  if (!navigator.onLine) return offlineVoiceDialog();
  const r = new Recognition();
  recognizer = r;
  r.lang = voiceLang;
  r.continuous = true;
  r.interimResults = true;
  base = input.value && !/\s$/.test(input.value) && voiceLang.startsWith('en') ? input.value + ' ' : input.value;
  let spoke = false;
  r.onresult = (e) => {
    let said = '';
    for (let i = 0; i < e.results.length; i++) said += e.results[i][0].transcript;
    input.value = base + said;
    if (said.trim()) spoke = true;
    refreshComposer();
    input.scrollTop = input.scrollHeight;
    const last = e.results[e.results.length - 1];
    if (last?.isFinal) {
      const seg = last[0].transcript;
      const alone = STOP_ALONE.test(seg);
      if (alone || STOP_END.test(seg)) {
        const full = base + said;
        input.value = (alone ? full.slice(0, full.length - seg.length) : full.replace(STOP_END, '')).replace(/[\s，,、]+$/, '');
        refreshComposer();
        r.onresult = null;
        stopListening(); // the note is added when listening ends (below)
      }
    }
  };
  r.onerror = (e) => {
    const why = ({ 'not-allowed': s('micAllow'), 'service-not-allowed': s('micAllow'), network: s('voiceNet'), 'no-speech': s('noSpeech'), 'audio-capture': s('noMic'), 'language-not-supported': s('voiceLang') } as Record<string, string>)[e.error];
    if (why) hint(why, e.error !== 'no-speech');
    if (e.error === 'network' && !offlineReady()) offlineVoiceDialog();
  };
  // Listening ended (said "说完了", tapped stop, or a long silence): what was said is added — no tap on Add.
  r.onend = () => {
    if (recognizer !== r) return; // replaced (language switched)
    setMic(false);
    if (!$('hint').classList.contains('bad')) hint('');
    if (spoke && !locked && input.value.trim()) submit();
  };
  try {
    r.start();
    setMic(true);
    hint(s('sayDone'));
  } catch {
    hint(s('voiceRetry'), true);
  }
  input.focus();
}
function stopListening() {
  if (offlineSession) {
    offlineSession.stop(); // what was said is still turned into text
    offlineSession = null;
    return;
  }
  try {
    recognizer?.stop();
  } catch {
    /* already stopped */
  }
  setMic(false);
}

// ------------------------------------------------------------------ summary (week, month, any dates)

let rpKind = 'week';
let rpFrom = '';
let rpTo = '';
function showRange() {
  $('rpFrom').textContent = rpFrom ? monthDay(rpFrom) + (fromYmd(rpFrom).getFullYear() !== dayStart().getFullYear() ? ` ${fromYmd(rpFrom).getFullYear()}` : '') : '—';
  $('rpTo').textContent = rpTo ? monthDay(rpTo) + (fromYmd(rpTo).getFullYear() !== dayStart().getFullYear() ? ` ${fromYmd(rpTo).getFullYear()}` : '') : '—';
}
function presetRange(kind: string): [Date, Date] | null {
  const t = dayStart();
  const y = t.getFullYear();
  const m = t.getMonth();
  const mon = addDays(t, -((t.getDay() + 6) % 7));
  if (kind === 'week') return [mon, addDays(mon, 6)];
  if (kind === 'lastWeek') return [addDays(mon, -7), addDays(mon, -1)];
  if (kind === 'month') return [new Date(y, m, 1), new Date(y, m + 1, 0)];
  if (kind === 'lastMonth') return [new Date(y, m - 1, 1), new Date(y, m, 0)];
  return null;
}
function reportData() {
  const label = rpKind === 'custom' ? '' : `${s(rpKind as 'week')}${COLON}`;
  return summaryData(rpFrom, rpTo, label);
}
function summaryData(from: string, to: string, label = '') {
  if (!from || !to) return null;
  if (from > to) [from, to] = [to, from];
  const inRange = live().filter((n) => {
    const d = dayOf(n);
    return d >= from && d <= to;
  });
  const order = (a: Note, b: Note) => (b.pri ?? 0) - (a.pri ?? 0) || a.created - b.created;
  const done = inRange.filter((n) => n.done);
  const open = inRange.filter((n) => !n.done);
  // Day by day: what was done, what was not.
  const days = [...new Set(inRange.map(dayOf))].sort().map((d) => ({
    day: d,
    done: done.filter((n) => dayOf(n) === d).sort(order),
    open: open.filter((n) => dayOf(n) === d).sort(order),
  }));
  const rate = inRange.length ? Math.round((done.length / inRange.length) * 100) : 0;
  return { done, open, days, total: inRange.length, rate, title: `${label}${monthDay(from)} – ${monthDay(to)}` };
}
const openStatus = (n: Note): [string, boolean] => {
  if (!n.due) return [s('open'), false];
  const d = daysFrom(n.due);
  return d < 0 ? [fill(s('overdue'), -d), true] : [s('open'), false];
};
const doneStatus = (n: Note) => (n.doneAt ? `✓ ${monthDay(ymd(new Date(n.doneAt)))}${ymd(new Date(n.doneAt)) === dayOf(n) ? '' : ''}` : '✓');
const stars = (n: Note) => (n.pri === 2 ? '★★ ' : n.pri === 1 ? '★ ' : '');

/** The summary: totals, then each day — done (✓) and not done (○) — and how each went. Editable before copying or printing. */
let reportEdited = false;
function renderReport() {
  for (const b of $('rpSeg').children) b.classList.toggle('on', (b as HTMLElement).dataset.r === rpKind);
  const r = reportData();
  const body = $('rpBody');
  reportEdited = false;
  if (!r) return body.replaceChildren(h('p', { class: 'nt-none' }, s('pickDates')));
  const row = (n: Note, isDone: boolean) => {
    const [st, bad] = isDone ? [doneStatus(n), false] : openStatus(n);
    return h(
      'div',
      { class: `nt-rp-row${isDone ? ' done' : ' open'}${bad ? ' late' : ''}` },
      h('span', { class: 'mk', contenteditable: 'false' }, isDone ? '✓' : '○'),
      h('span', { class: 'tx' }, n.pri ? h('span', { class: `nt-rp-star p${n.pri}` }, stars(n)) : null, n.text, n.remark ? h('span', { class: 'nt-remark nt-rp-remark' }, n.remark) : null),
      h('span', { class: `st${bad ? ' bad' : ''}` }, st),
    );
  };
  const stat = (num: string | number, word: string, cls = '') => h('div', { class: `nt-stat ${cls}` }, h('b', {}, String(num)), h('span', {}, word));
  const day = (d: (typeof r.days)[number]) =>
    h(
      'section',
      { class: 'nt-rp-day' },
      h('h3', {}, `${monthDay(d.day)} ${weekday(d.day)}`, h('small', {}, `${s('done')} ${d.done.length} · ${s('open')} ${d.open.length}`)),
      ...d.done.map((n) => row(n, true)),
      ...d.open.map((n) => row(n, false)),
    );
  body.replaceChildren(
    h('p', { class: 'nt-rp-title' }, r.title),
    h('div', { class: 'nt-stats', contenteditable: 'false' }, stat(r.total, s('total')), stat(r.done.length, s('done'), 'good'), stat(r.open.length, s('open'), r.open.length ? 'bad' : ''), stat(`${r.rate}%`, s('rate'))),
    h('div', { class: 'nt-bar', contenteditable: 'false' }, h('i', { style: `width:${r.rate}%` })),
    ...(r.days.length ? r.days.map(day) : [h('p', { class: 'nt-none' }, s('none'))]),
  );
  // Edit freely: changes stay in this summary (copy and print use them); the notes are not changed.
  body.contentEditable = 'true';
  body.spellcheck = false;
  body.oninput = () => (reportEdited = true);
}
/** Plain text of a summary from the notes (month-end mail, copy when not edited). */
function reportText(r = reportData()) {
  if (!r) return '';
  const line = (n: Note, isDone: boolean) => {
    const st = isDone ? doneStatus(n) : openStatus(n)[0];
    return `  ${isDone ? '✓' : '○'} ${stars(n)}${n.text}  (${st})${n.remark ? `\n      ${s('remark')}${COLON}${n.remark}` : ''}`;
  };
  return [
    `${s('summary')} ${r.title}`,
    `${s('total')} ${r.total} · ${s('done')} ${r.done.length} · ${s('open')} ${r.open.length} · ${r.rate}%`,
    ...r.days.flatMap((d) => ['', `${monthDay(d.day)} ${weekday(d.day)}  —  ${s('done')} ${d.done.length} · ${s('open')} ${d.open.length}`, ...d.done.map((n) => line(n, true)), ...d.open.map((n) => line(n, false))]),
  ].join('\n');
}
/** Plain text of the summary as it is on screen (with the visitor's edits). */
function shownText() {
  const body = $('rpBody');
  const out: string[] = [];
  for (const el of body.children) {
    if (el.classList.contains('nt-stats') || el.classList.contains('nt-bar')) continue;
    if (el.classList.contains('nt-rp-day')) {
      for (const part of el.children) {
        if (part.tagName === 'H3') out.push('', (part as HTMLElement).innerText.replace(/\s*\n\s*/g, '  —  '));
        else {
          const mk = part.querySelector('.mk')?.textContent ?? '';
          const remark = part.querySelector('.nt-rp-remark')?.textContent ?? '';
          const tx = (part.querySelector('.tx')?.textContent ?? '').replace(remark, '').trim();
          const st = part.querySelector('.st')?.textContent ?? '';
          if (tx || remark) out.push(`  ${mk} ${tx}${st ? `  (${st})` : ''}${remark ? `\n      ${s('remark')}${COLON}${remark}` : ''}`);
        }
      }
    } else out.push((el as HTMLElement).innerText.trim());
  }
  const r = reportData();
  if (r) out.splice(1, 0, `${s('total')} ${r.total} · ${s('done')} ${r.done.length} · ${s('open')} ${r.open.length} · ${r.rate}%`);
  return `${s('summary')} ${out.join('\n')}`;
}
function setRange(kind: string) {
  if (reportEdited && $('report').hasAttribute('open') && !confirm(s('dropEdits'))) return;
  rpKind = kind;
  const range = presetRange(kind);
  if (range) {
    rpFrom = ymd(range[0]);
    rpTo = ymd(range[1]);
  }
  showRange();
  renderReport();
}

// ------------------------------------------------------------------ sync: Face ID + a chosen day

let syncTimer = 0;
let syncing: Promise<void> | null = null;
function scheduleSync(ms = 1200) {
  if (!sync.account() || locked) return;
  clearTimeout(syncTimer);
  syncTimer = window.setTimeout(() => void syncNow(), ms);
}
async function syncNow() {
  if (!sync.account() || locked || syncing) return;
  if (!(await sync.hasKey())) return setStatus('needs-link');
  if (!sync.signedIn()) return setStatus('locked');
  setStatus('syncing');
  syncing = (async () => {
    try {
      const before = JSON.stringify(notes);
      const merged = await sync.syncNotes(notes);
      // Keep edits made while the sync was running.
      notes = JSON.stringify(notes) === before ? merged : merge(notes, merged);
      saveLocal(notes);
      lastSync = Date.now();
      setStatus('synced');
      render();
    } catch (e) {
      const code = e instanceof sync.SyncError ? e.code : '';
      setStatus(code === 'offline' ? 'offline' : code === 'locked' ? 'locked' : code === 'no-key' ? 'needs-link' : 'error');
    }
  })();
  await syncing;
  syncing = null;
}
function setStatus(next: sync.Status) {
  status = next;
  renderAccount();
}
function errorText(e: unknown) {
  const code = e instanceof sync.SyncError ? e.code : '';
  return (
    {
      cancelled: s('cancelled'),
      'no-passkey': s('noPasskey'),
      offline: s('offline'),
      'too-many': s('tooMany'),
      'unknown-passkey': s('unknownPasskey'),
      'no-link': s('linkExpired'),
      'wrong-secret': s('wrongSecret'),
      'no-secret': s('noSecret'),
      'no-name': s('noName'),
      'name-taken': s('nameTaken'),
      'bad-name': s('badName'),
      'bad-day': s('badDay'),
      'need-both': s('needBoth'),
      'bad-email': s('badEmail'),
    } as Record<string, string>
  )[code] ?? s('syncFailed');
}

/** The server no longer knows this device's account: sign out here (the notes stay) and offer to start again. */
function accountGone(e: unknown): boolean {
  if (!(e instanceof sync.SyncError && e.code === 'unknown-passkey')) return false;
  void sync.signOut().then(() => {
    setStatus('off');
    render();
    dialog(s('accountGone'), line(s('accountGoneText'), 'nt-code-lead'), button(s('newSync'), () => birthdaysForm('new'), true));
  });
  return true;
}
const fail = (e: unknown) => accountGone(e) || toast(errorText(e));

const FACE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><path d="M9 10v1M15 10v1M12 10v3.5h-1M9.5 16a3.5 3.5 0 0 0 5 0"/></svg>';
const SYNC_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 0 0-14.3-4.9M4 5v4h4M4 13a8 8 0 0 0 14.3 4.9M20 19v-4h-4"/></svg>';
function renderAccount() {
  const a = sync.account();
  const btn = $('syncBtn');
  btn.className = `btn nt-sync s-${a ? status : 'off'}`;
  const word = !a ? s('sync') : { off: s('sync'), locked: s('unlock'), syncing: s('syncing'), synced: s('synced'), offline: s('offline'), error: s('syncFailed'), 'needs-link': s('finishSync') }[status];
  btn.innerHTML = `${a ? SYNC_ICON : FACE}<span></span><i class="dot"></i>${a ? '<b class="caret">▾</b>' : ''}`;
  btn.querySelector('span')!.textContent = word;
  btn.title = lastSync && status === 'synced' ? new Date(lastSync).toLocaleTimeString() : '';
}
// What this device verifies with: iPhone/iPad Face ID, a Mac Touch ID, others either.
const ua = navigator.userAgent;
const bioKind = /iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'face' : /Macintosh/.test(ua) ? 'finger' : 'either';
const bio = () => (zh ? { face: '刷脸', finger: '指纹', either: '刷脸或指纹' } : es ? { face: 'Face ID', finger: 'Touch ID', either: 'Face ID o huella' } : { face: 'Face ID', finger: 'Touch ID', either: 'Face ID / fingerprint' })[bioKind];
const bioSync = () => (zh ? `${bio()}同步` : es ? `Sincronizar con ${bio()}` : `Sync with ${bio()}`);
const bioUnlock = () => (zh ? `${bio()}解锁` : es ? `Desbloquear con ${bio()}` : `Unlock with ${bio()}`);
const bioJoin = () => (zh ? `${bio()}加入` : es ? `Unirse con ${bio()}` : `Join with ${bio()}`);
let faceIdHere = false; // this device has Face ID / Touch ID / Windows Hello
void (async () => {
  try {
    faceIdHere = sync.passkeysAvailable() && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch {
    faceIdHere = false;
  }
})();
function menuItems(): HTMLElement[] {
  const a = sync.account();
  const item = (text: string, fn: () => void, cls = '') => {
    const b = h('button', { type: 'button', role: 'menuitem', class: cls }, text);
    b.onclick = () => {
      $('syncMenu').hidden = true;
      fn();
    };
    return b;
  };
  const note = h('div', { class: 'nt-menu-note' }, s('syncNote'), h('br'), h('b', {}, s('scope')));
  const backup = [item(s('export'), () => exportNotes(notes)), item(s('import'), () => $('importFile').click()), item(s('offlineVoice'), () => offlineVoiceDialog()), item(s('emailSetting'), () => askEmail()), item(s('clearAll'), () => askClear(), 'warn')];
  const out: Array<HTMLElement | null> = !a
    ? [note, faceIdHere ? item(bioSync(), () => void faceSync(), 'primary') : null, item(s('nameSignIn'), () => nameSignIn(), faceIdHere ? '' : 'primary'), h('hr'), ...backup]
    : [
        note,
        a.name ? h('div', { class: 'nt-menu-note' }, `${s('name')}: ${a.name}`) : null,
        status === 'locked' && a.cred ? item(s('unlock'), () => void sync.unlock().then(() => syncNow(), (err) => toast(errorText(err))), 'primary') : null,
        status === 'locked' && !a.cred ? item(s('nameSignIn'), () => nameSignIn(), 'primary') : null,
        status === 'needs-link' ? item(s('finishSync'), () => askBirthdays(), 'primary') : null,
        item(a.name ? s('changeBirthdays') : s('setBirthdays'), () => birthdaysForm('change')),
        item(s('addDevice'), () => void offerQr()),
        a.cred ? item(s('lock'), () => lockNow()) : null,
        h('hr'),
        ...backup,
        h('hr'),
        item(s('signOut'), () => void signOut()),
        item(s('deleteAccount'), () => void deleteAccount(), 'warn'),
      ];
  return out.filter((x): x is HTMLElement => !!x);
}

// One dialog for every step: a title, some lines, buttons.
const dlg = () => $('codeDlg') as HTMLDialogElement;
function dialog(title: string, ...body: (Node | string | null)[]) {
  $('codeTitle').textContent = title;
  $('codeBody').replaceChildren(...body.filter((x): x is Node | string => x !== null));
  if (!dlg().open) dlg().showModal();
}
const closeDialog = () => dlg().open && dlg().close();
const button = (text: string, fn: () => void, primary = false) => {
  const b = h('button', { type: 'button', class: `btn${primary ? ' btn-primary' : ''}` }, text);
  b.onclick = fn;
  return b;
};
const line = (text: string, cls = 'nt-code-hint') => h('p', { class: cls }, text);
const busy = async (el: HTMLElement, fn: () => Promise<void>) => {
  el.querySelectorAll('button').forEach((b) => ((b as HTMLButtonElement).disabled = true));
  try {
    await fn();
  } finally {
    el.querySelectorAll('button').forEach((b) => ((b as HTMLButtonElement).disabled = false));
  }
};

/** A form value: a text input, or a birthday made of three lists. */
interface Field {
  input: { value: string; focus(): void; addEventListener(type: 'keydown', fn: (e: KeyboardEvent) => void): void };
  el: HTMLElement;
  optional?: boolean;
}
/** Year / month / day lists in the page's language (easier than a calendar for a birthday decades ago). */
const dateField = (label: string, optional = false): Field => {
  const opt = (value: string, text: string) => h('option', { value }, text);
  const thisYear = new Date().getFullYear();
  const y = h('select', { class: 'nt-input', 'aria-label': `${label} · ${s('year')}` }, opt('', s('year')), ...Array.from({ length: thisYear - 1899 }, (_, i) => opt(String(thisYear - i), String(thisYear - i)))) as HTMLSelectElement;
  const m = h('select', { class: 'nt-input', 'aria-label': `${label} · ${s('monthWord')}` }, opt('', s('monthWord')), ...Array.from({ length: 12 }, (_, i) => opt(pad(i + 1), zh ? `${i + 1}月` : cap(new Date(2000, i, 1).toLocaleDateString(LOCALE, { month: 'long' }))))) as HTMLSelectElement;
  const d = h('select', { class: 'nt-input', 'aria-label': `${label} · ${s('dayWord')}` }, opt('', s('dayWord')), ...Array.from({ length: 31 }, (_, i) => opt(pad(i + 1), zh ? `${i + 1}日` : String(i + 1)))) as HTMLSelectElement;
  const value = () => {
    if (!y.value || !m.value || !d.value) return '';
    const ds = `${y.value}-${m.value}-${d.value}`;
    return ymd(fromYmd(ds)) === ds ? ds : ''; // 31 February is no day
  };
  const parts = zh ? [y, m, d] : es ? [d, m, y] : [m, d, y];
  return {
    input: {
      get value() {
        return value();
      },
      set value(v: string) {
        const [yy = '', mm = '', dd = ''] = v.split('-');
        y.value = yy;
        m.value = mm;
        d.value = dd;
      },
      focus: () => (parts.find((p) => !p.value) ?? parts[0]).focus(),
      addEventListener: (type, fn) => parts.forEach((p) => p.addEventListener(type, fn)),
    },
    optional,
    el: h('div', { class: 'nt-field' }, h('span', {}, label), h('div', { class: 'nt-ymd' }, ...parts)),
  };
};
const nameField = (value = '') => {
  const input = h('input', { type: 'text', class: 'nt-input', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', maxlength: 30, 'aria-label': s('name') }) as HTMLInputElement;
  input.value = value;
  return { input, el: h('label', { class: 'nt-field' }, h('span', {}, s('name')), input) };
};
/** A form: fields, a main button, a message line, extra buttons. The main action gets the fields' values. */
function form(title: string, lead: string | null, fields: Field[], go: string, act: () => Promise<void>, ...extra: (HTMLElement | null)[]) {
  const msg = line('');
  const run = () =>
    void busy($('codeBody'), async () => {
      const empty = fields.find((f) => !f.optional && !f.input.value.trim());
      if (empty) return void empty.input.focus();
      msg.textContent = s('checking');
      msg.classList.remove('bad');
      try {
        await act();
      } catch (e) {
        if (accountGone(e)) return;
        msg.textContent = errorText(e);
        msg.classList.add('bad');
      }
    });
  for (const f of fields) f.input.addEventListener('keydown', (e) => e.key === 'Enter' && run());
  dialog(title, lead ? line(lead, 'nt-code-lead') : null, ...fields.map((f) => f.el), button(go, run, true), msg, ...extra);
  fields[0]?.input.focus();
}
const lovesYou = () => dateField(s('lovesYou'));
const youLove = () => dateField(s('youLove'));
const done = async () => {
  closeDialog();
  render();
  await syncNow();
};

/** "刷脸同步": this device's Face ID signs in; or sync starts here; or the birthdays open the notes. */
async function faceSync() {
  try {
    const r = await sync.faceSync();
    if (r === 'synced') return void done();
    if (r === 'needs-link') return askBirthdays();
    dialog(
      bioSync(),
      line(s('noAccountHere')),
      button(s('newSync'), () => birthdaysForm('new'), true),
      button(s('nameSignIn'), () => nameSignIn()),
      button(s('orScan'), () => void askQr()),
    );
  } catch (e) {
    fail(e);
  }
}
/** New sync (Face ID if this device has it) or changing the birthdays: a name + two birthdays. */
function birthdaysForm(kind: 'new' | 'change') {
  const n = nameField(sync.account()?.name ?? '');
  const a = lovesYou();
  const b = youLove();
  form(kind === 'new' ? s('newSync') : s('changeBirthdays'), s('birthdaysWhy'), [n, a, b], kind === 'new' ? s('turnOn') : s('save'), async () => {
    if (kind === 'new') {
      if (await sync.nameExists(n.input.value)) {
        // The name is in use. Name + both birthdays (3 of the 4) prove it is yours: sign in.
        try {
          await sync.signInWithSecret(n.input.value, a.input.value, b.input.value);
        } catch (e) {
          throw e instanceof sync.SyncError && e.code === 'wrong-secret' ? new sync.SyncError('name-taken') : e;
        }
        if (faceIdHere) await sync.attachPasskey().catch(() => {});
        toast(s('welcomeBack'));
      } else {
        if (faceIdHere) {
          await sync.createAccount();
          await sync.setSecret(n.input.value, a.input.value, b.input.value);
        } else await sync.registerWithSecret(n.input.value, a.input.value, b.input.value);
        toast(s('scope'));
      }
    } else {
      if (!sync.signedIn() && sync.account()?.cred) await sync.unlock();
      await sync.setSecret(n.input.value, a.input.value, b.input.value);
      toast(s('saved'));
    }
    await done();
  });
}
/** No Face ID here (or not set up): name + two birthdays. */
function nameSignIn() {
  const n = nameField();
  const a = lovesYou();
  const b = youLove();
  form(s('nameSignIn'), null, [n, a, b], s('signIn'), async () => {
    await sync.signInWithSecret(n.input.value, a.input.value, b.input.value);
    // This device has Touch ID / Face ID: add it, so next time it is enough.
    if (faceIdHere && !sync.account()?.cred) await sync.attachPasskey().catch(() => {});
    await done();
  }, button(s('newSync'), () => birthdaysForm('new')));
}
/** Signed in with Face ID on a new device: the two birthdays open the notes. */
function askBirthdays() {
  const a = dateField(s('lovesYou'), true);
  const b = dateField(s('youLove'), true);
  form(s('finishSync'), s('oneIsEnough'), [a, b], s('openNotes'), async () => {
    if (!a.input.value && !b.input.value) return void a.input.focus();
    await sync.openWithSecret(a.input.value, b.input.value);
    await done();
  }, button(s('orScan'), () => void askQr()));
}

// QR codes: shown on this screen, scanned with a phone's own camera.
async function qrSvg(url: string) {
  const { default: qrcode } = await import('qrcode-generator');
  const q = qrcode(0, 'M');
  q.addData(url);
  q.make();
  const box = h('div', { class: 'nt-qr' });
  box.innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  return box;
}
/** A synced device shows a code; the device that scans it joins. */
async function offerQr() {
  try {
    if (!sync.signedIn()) await sync.unlock();
    const url = await sync.offerLink();
    dialog(s('addDevice'), await qrSvg(url), line(s('scanToJoin')));
  } catch (e) {
    fail(e);
  }
}
/** This device shows a code; a synced phone scans it and allows it. */
async function askQr() {
  try {
    const { url, link } = await sync.askLink();
    const msg = line(s('waiting'));
    dialog(s('haveSync'), await qrSvg(url), line(s('scanFromSynced')), msg);
    const until = Date.now() + 15 * 60 * 1000;
    while (dlg().open && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 2500));
      if (!dlg().open) return;
      let ready = false;
      try {
        ready = await sync.linkReady(link);
      } catch (e) {
        if (e instanceof sync.SyncError && e.code === 'no-link') break;
      }
      if (ready) {
        // Creating a passkey needs a tap (browsers ask for one).
        return dialog(s('haveSync'), line(s('allowed'), 'nt-code-lead'), button(s('finish'), () => void join(link), true));
      }
    }
    if (dlg().open) msg.textContent = s('linkExpired');
  } catch (e) {
    fail(e);
  }
}
async function join(link: sync.Link) {
  try {
    await sync.joinWithLink(link);
    closeDialog();
    await syncNow();
  } catch (e) {
    fail(e);
  }
}
/** Opened from a scanned QR code (#join=… or #approve=…). */
function fromQr() {
  const got = sync.readLink(location.hash);
  if (!got) return;
  history.replaceState(null, '', location.pathname + location.search);
  if (got.kind === 'join') return dialog(s('joinTitle'), button(bioJoin(), () => void join(got.link), true));
  // approve: this (synced) device lets the other one in
  if (!sync.account()) return dialog(s('haveSync'), line(s('notSyncedHere')));
  dialog(
    s('approveTitle'),
    button(
      s('allow'),
      () =>
        void busy($('codeBody'), async () => {
          try {
            if (!(await sync.hasKey())) throw new sync.SyncError('no-key');
            if (!sync.signedIn()) await sync.unlock();
            await sync.approveLink(got.link);
            dialog(s('approveTitle'), line(s('approved'), 'nt-code-lead'));
          } catch (e) {
            fail(e);
          }
        }),
      true,
    ),
  );
}

async function signOut() {
  await sync.signOut();
  setStatus('off');
  render();
}
async function deleteAccount() {
  if (!confirm(s('deleteAsk'))) return;
  try {
    if (!sync.signedIn()) await sync.unlock();
    await sync.deleteAccount();
    setStatus('off');
    render();
  } catch (e) {
    fail(e);
  }
}

// The page opens straight away (the device stays signed in). "锁定" locks it until Face ID.
function showLock() {
  locked = true;
  notes = [];
  document.body.classList.add('nt-locked');
  $('lock').hidden = false;
  $('lockTitle').textContent = s('title');
  $('lockBtn').innerHTML = `${FACE}<span></span>`;
  $('lockBtn').querySelector('span')!.textContent = bioUnlock();
  $('lockFoot').textContent = s('syncNote');
  $('lockScope').textContent = s('scope');
  $('lockMsg').textContent = '';
  render();
}
function lockNow() {
  if (listening) stopListening();
  localStorage.setItem('fr.notes.locked', '1');
  showLock();
}
async function tryUnlock() {
  $('lockMsg').textContent = '';
  try {
    await sync.unlock();
    localStorage.removeItem('fr.notes.locked');
    locked = false;
    notes = loadLocal();
    document.body.classList.remove('nt-locked');
    $('lock').hidden = true;
    render();
    refreshComposer();
    input.focus();
    await syncNow();
  } catch (e) {
    if (accountGone(e)) {
      localStorage.removeItem('fr.notes.locked');
      locked = false;
      notes = loadLocal();
      document.body.classList.remove('nt-locked');
      $('lock').hidden = true;
      return;
    }
    $('lockMsg').textContent = errorText(e);
  }
}

// ------------------------------------------------------------------ month-end copy, e-mail, clearing

const EMAIL = 'fr.notes.email';
const MONTHLY = 'fr.notes.monthly'; // the last month downloaded, YYYY-MM
const monthName = (y: number, m: number) => monthTitle(new Date(y, m, 1));
const fileFor = (label: string) => `${zh ? '记事本' : es ? 'Notas' : 'Notes'}-${label}.json`;

/** Opens the visitor's own mail app with the text filled in (nothing goes through this site). */
function mailTo(subject: string, body: string) {
  const to = localStorage.getItem(EMAIL) ?? '';
  const max = 6000; // some mail apps cut long links
  const text = body.length > max ? body.slice(0, max) + `\n\n${s('mailCut')}` : body;
  location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
}
function askEmail(then?: () => void) {
  const input = h('input', { type: 'email', class: 'nt-input', autocomplete: 'email', 'aria-label': s('emailSetting') }) as HTMLInputElement;
  input.value = localStorage.getItem(EMAIL) ?? '';
  form(s('emailSetting'), s('emailWhy'), [{ input, el: h('label', { class: 'nt-field' }, h('span', {}, s('email')), input) }], s('save'), async () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.value.trim())) throw new sync.SyncError('bad-email');
    localStorage.setItem(EMAIL, input.value.trim());
    closeDialog();
    toast(s('saved'));
    then?.();
  });
}

/** On the last day of a month (or the first visit after it): download that month's copy once, then offer to mail it. */
function monthEnd() {
  if (locked) return;
  const now = dayStart();
  const last = addDays(now, 1).getDate() === 1; // today is the month's last day
  const m = last ? new Date(now.getFullYear(), now.getMonth(), 1) : new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const key = `${m.getFullYear()}-${pad(m.getMonth() + 1)}`;
  const done = localStorage.getItem(MONTHLY);
  if (!done) return void localStorage.setItem(MONTHLY, key); // first use: start from here, no copy of the past
  if (done >= key || !live().length) return;
  localStorage.setItem(MONTHLY, key);
  const name = monthName(m.getFullYear(), m.getMonth());
  exportNotes(notes, fileFor(name));
  const from = ymd(m);
  const to = ymd(new Date(m.getFullYear(), m.getMonth() + 1, 0));
  const send = () => mailTo(`${s('title')} · ${name}`, reportText(summaryData(from, to, `${name}${COLON}`)));
  dialog(
    s('monthSaved').replace('{m}', name),
    line(s('monthSavedText'), 'nt-code-lead'),
    button(s('sendEmail'), () => (localStorage.getItem(EMAIL) ? (send(), closeDialog()) : askEmail(send)), true),
    button(s('notNow'), closeDialog),
  );
}

/** Clear every note (here and, when synced, on every device) — after saving a copy if wanted. */
function askClear() {
  const all = live();
  if (!all.length) return toast(s('nothingToClear'));
  const days = all.map(dayOf).sort();
  const everything = () => summaryData(days[0], days[days.length - 1], `${s('allNotes')}${COLON}`);
  const clear = () => {
    const now = Date.now();
    for (const n of notes) if (!n.gone) Object.assign(n, { gone: true, updated: now });
    save();
    render();
    closeDialog();
    toast(s('cleared'));
  };
  const afterMail = () =>
    dialog(s('clearAll'), line(s('sentAsk'), 'nt-code-lead'), button(s('sentYes'), clear, true), button(s('cancel'), closeDialog));
  dialog(
    s('clearAll'),
    line(s('clearFirst'), 'nt-code-lead'),
    sync.account() ? line(s('clearSynced')) : null,
    button(s('downloadThenClear'), () => (exportNotes(notes, fileFor(ymd(new Date()))), clear()), true),
    button(s('emailThenClear'), () => {
      const go = () => (mailTo(`${s('title')} · ${s('allNotes')}`, reportText(everything())), afterMail());
      return localStorage.getItem(EMAIL) ? go() : askEmail(go);
    }),
    button(s('clearNow'), () => confirm(s('clearSure')) && clear()),
    button(s('cancel'), closeDialog),
  );
}

// ------------------------------------------------------------------ wiring

function wire() {
  input.placeholder = s('placeholder');
  for (const b of document.querySelectorAll<HTMLButtonElement>('.nt-lang button')) b.textContent = { 'zh-CN': s('langZh'), 'en-US': s('langEn'), 'es-ES': s('langEs') }[b.dataset.lang!] ?? '';
  // The page's language bar: each language in its own words, so anyone can find theirs.
  const bar = $('uiLang') as HTMLSelectElement;
  bar.setAttribute('aria-label', s('language'));
  bar.replaceChildren(...LANGS.map((l) => h('option', { value: l }, { zh: '中文', en: 'English', es: 'Español' }[l])));
  bar.value = L;
  bar.onchange = () => {
    setLang(bar.value as NoteLang);
    // Voice follows the page's language when it changes.
    localStorage.setItem('fr.notes.lang', { zh: 'zh-CN', en: 'en-US', es: 'es-ES' }[bar.value as NoteLang]);
    location.reload();
  };
  $('pageScope').textContent = s('scope');
  $('add').textContent = s('add');
  $('reportBtn').textContent = s('summary');
  $('calToday').textContent = s('today');
  $('calPrev').title = s('prevMonth');
  $('calNext').title = s('nextMonth');
  $('dropText').textContent = s('dropHere');
  $('rpTitle').textContent = s('summary');
  $('rpTo-label').textContent = s('to');
  $('rpCopy').textContent = s('copy');
  $('rpHint').textContent = s('editHint');
  $('rpPrint').textContent = s('print');
  $('rpClose').title = $('codeClose').title = s('close');
  setMic(false);
  if (!zh) $('clockLunar').hidden = true;

  input.addEventListener('input', refreshComposer);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit();
    }
  });
  $('add').onclick = submit;
  const openChip = (e: Event) => {
    e.stopPropagation();
    pickDate($('chip'), composerDue(), (d) => {
      chosenDate = d ?? '';
      refreshComposer();
    });
  };
  $('chip').onclick = openChip;
  $('chip').onkeydown = (e) => (e.key === 'Enter' || e.key === ' ') && openChip(e);
  $('priChip').onclick = () => {
    chosenPri = nextPri(composerPri());
    refreshComposer();
  };
  $('repChip').onclick = (e) => {
    e.stopPropagation();
    popMenu($('repChip'), repeatItems(composerRepeat(), (r) => ((chosenRepeat = r), refreshComposer())));
  };

  $('mic').onclick = () => (listening ? stopListening() : startListening());
  for (const b of document.querySelectorAll<HTMLButtonElement>('.nt-lang button')) {
    b.classList.toggle('on', b.dataset.lang === voiceLang);
    b.onclick = () => {
      voiceLang = b.dataset.lang!;
      localStorage.setItem('fr.notes.lang', voiceLang);
      for (const x of document.querySelectorAll('.nt-lang button')) x.classList.toggle('on', x === b);
      if (listening) {
        stopListening();
        startListening();
      }
    };
  }

  $('calPrev').onclick = () => moveMonth(-1);
  $('calNext').onclick = () => moveMonth(1);
  $('calToday').onclick = () => ((view = null), renderCalendar());
  $('calToggle').onclick = () => {
    calOpen = !calOpen;
    localStorage.setItem('fr.notes.cal', calOpen ? '1' : '0');
    renderCalendar();
  };

  // Summary
  const seg = $('rpSeg');
  for (const k of ['week', 'lastWeek', 'month', 'lastMonth', 'custom']) {
    const b = h('button', { type: 'button', 'data-r': k }, s(k as 'week'));
    b.onclick = () => (k === 'custom' ? ((rpKind = 'custom'), renderReport(), $('rpFrom').click()) : setRange(k));
    seg.append(b);
  }
  for (const which of ['rpFrom', 'rpTo'] as const)
    $(which).onclick = (e) => {
      e.stopPropagation();
      pickDate($(which), which === 'rpFrom' ? rpFrom : rpTo, (d) => {
        if (!d) return;
        if (which === 'rpFrom') rpFrom = d;
        else rpTo = d;
        rpKind = 'custom';
        showRange();
        renderReport();
      }, false);
    };
  const report = $('report') as HTMLDialogElement;
  $('reportBtn').onclick = () => {
    setRange(rpKind === 'custom' && rpFrom ? 'custom' : rpKind);
    report.showModal();
    $('rpBody').focus();
  };
  $('rpClose').onclick = () => report.close();
  report.addEventListener('click', (e) => e.target === report && report.close());
  $('rpCopy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(reportEdited ? shownText() : reportText());
      toast(s('copied'));
    } catch {
      /* clipboard refused */
    }
  };
  $('rpPrint').onclick = () => {
    $('printArea').replaceChildren(h('h2', {}, `${s('summary')} — FormatReader`), ...[...$('rpBody').childNodes].map((x) => x.cloneNode(true)));
    $('printArea').querySelectorAll('[contenteditable]').forEach((x) => x.removeAttribute('contenteditable'));
    report.close();
    setTimeout(() => print(), 50);
  };
  addEventListener('afterprint', () => $('printArea').replaceChildren());

  // Account menu
  const menu = $('syncMenu');
  $('syncBtn').onclick = (e) => {
    e.stopPropagation();
    if (locked) return;
    menu.replaceChildren(...menuItems());
    menu.hidden = !menu.hidden;
  };
  document.addEventListener('click', (e) => !(e.target as Element).closest('.nt-acct') && (menu.hidden = true));
  document.addEventListener('keydown', (e) => e.key === 'Escape' && (menu.hidden = true));
  $('codeClose').onclick = () => ($('codeDlg') as HTMLDialogElement).close();
  $('lockBtn').onclick = () => void tryUnlock();

  // Import a notes file
  const file = $('importFile') as HTMLInputElement;
  file.onchange = async () => {
    const f = file.files?.[0];
    file.value = '';
    if (!f) return;
    try {
      const incoming = await readNotesFile(f);
      const have = new Set(notes.map((n) => n.id));
      const added = incoming.filter((n) => !have.has(n.id));
      notes = merge(notes, incoming);
      save();
      render();
      toast(fill(s('imported'), added.length));
    } catch {
      toast(s('notBackup'));
    }
  };

  // A dropped file becomes one line, "处理：<file name>". Only the name is read: never the file, its size or type.
  let depth = 0;
  const hasFiles = (e: DragEvent) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  addEventListener('dragenter', (e) => {
    if (!hasFiles(e) || locked) return;
    e.preventDefault();
    depth++;
    $('drop').classList.add('on');
  });
  addEventListener('dragover', (e) => hasFiles(e) && e.preventDefault());
  addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (!depth) $('drop').classList.remove('on');
  });
  addEventListener('drop', (e) => {
    if (!hasFiles(e) || locked) return;
    e.preventDefault();
    depth = 0;
    $('drop').classList.remove('on');
    const files = [...(e.dataTransfer?.files ?? [])];
    const now = Date.now();
    files.forEach((f, i) => notes.push({ id: uid(), text: s('toHandle') + f.name, created: now + i, updated: now + i, due: null, done: false }));
    if (files.length) {
      save();
      render();
      toast(fill(s('filesAdded'), files.length));
    }
  });

  // Another tab changed the notes; coming back to the page; going online.
  addEventListener('storage', (e) => {
    if (e.key === 'fr.notes' && !locked) {
      notes = loadLocal();
      render();
    }
  });
  document.addEventListener('visibilitychange', () => !document.hidden && scheduleSync(300));
  addEventListener('online', () => scheduleSync(300));
  setInterval(() => !document.hidden && scheduleSync(0), 30_000);
}

// ------------------------------------------------------------------ start

wire();
buildDial();
if (locked) showLock();
else {
  notes = loadLocal();
  // Notes from the old single-file 语音记事本 (same browser, same site) are not reachable here;
  // they come in through Import.
  render();
}
refreshComposer();
tick();
sweep();
if (!locked) input.focus();
fromQr();
scheduleSync(0);
setTimeout(monthEnd, 1500);
try {
  localStorage.setItem('fr.notes.seen', '1'); // the front page's "New" badge has done its job
} catch {
  /* private mode */
}
registerOffline();
startAnalytics(`${s('title')} — FormatReader`);
