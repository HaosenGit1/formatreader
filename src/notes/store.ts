/**
 * The notes themselves: kept in this browser (localStorage), and merged with
 * the synced copy note by note — the newest change of each note wins, and a
 * deleted note leaves a marker for a while so the deletion reaches every device.
 */
import { daysFrom, fromYmd, ymd } from './dates';
import { cleanRepeat, type Repeat } from './repeat';

export interface Note {
  id: string;
  text: string;
  created: number;
  updated: number;
  due: string | null;
  /** The date came from the words (so editing the words can move it). */
  dueAuto?: boolean;
  done: boolean;
  doneAt?: number | null;
  /** Repeats (needs a due date: the next time it is due). */
  repeat?: Repeat;
  /** Importance: 1 = 重要, 2 = 很重要 (from the words, or set by hand). */
  pri?: 0 | 1 | 2; // 0: cleared by hand (the words no longer decide)
  /** 完成情况: how it went (shown under the note in another typeface). */
  remark?: string;
  /** A finished round of a repeating note (its id). */
  of?: string;
  /** Deleted (kept as a marker until every device has seen it). */
  gone?: boolean;
}

const KEY = 'fr.notes';
const KEEP_DELETED_MS = 90 * 86400000;

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);

/** Accepts notes from storage, a backup or the synced copy; drops anything malformed. */
export function clean(list: unknown): Note[] {
  if (!Array.isArray(list)) return [];
  const out: Note[] = [];
  for (const n of list as Record<string, unknown>[]) {
    if (!n || typeof n.id !== 'string' || typeof n.text !== 'string') continue;
    const created = typeof n.created === 'number' ? n.created : Date.now();
    out.push({
      id: n.id.slice(0, 64),
      text: n.text.slice(0, 20000),
      created,
      updated: typeof n.updated === 'number' ? n.updated : created,
      due: typeof n.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(n.due) ? n.due : null,
      dueAuto: n.dueAuto === true || undefined,
      done: n.done === true,
      doneAt: typeof n.doneAt === 'number' ? n.doneAt : null,
      gone: n.gone === true || undefined,
      repeat: typeof n.due === 'string' ? cleanRepeat(n.repeat) : undefined,
      of: typeof n.of === 'string' ? n.of.slice(0, 64) : undefined,
      // Notes from before importance existed: the words decide, as they used to (紧急 → 很重要).
      pri: n.pri === 0 || n.pri === 1 || n.pri === 2 ? n.pri : detectPri(String(n.text)) || undefined,
      remark: typeof n.remark === 'string' && n.remark.trim() ? n.remark.slice(0, 4000) : undefined,
    });
  }
  return out;
}

export function loadLocal(): Note[] {
  try {
    return clean(JSON.parse(localStorage.getItem(KEY) ?? '[]'));
  } catch {
    return [];
  }
}

export function saveLocal(notes: Note[]) {
  localStorage.setItem(KEY, JSON.stringify(notes));
}

/** Two copies → one: per note, the newest change wins; old deletion markers are dropped. */
export function merge(a: Note[], b: Note[], now = Date.now()): Note[] {
  const byId = new Map<string, Note>();
  for (const n of [...a, ...b]) {
    const have = byId.get(n.id);
    if (!have || n.updated > have.updated || (n.updated === have.updated && n.gone && !have.gone)) byId.set(n.id, n);
  }
  return [...byId.values()].filter((n) => !n.gone || now - n.updated < KEEP_DELETED_MS);
}

/** Same notes, same content (ignores order). */
export function sameNotes(a: Note[], b: Note[]) {
  if (a.length !== b.length) return false;
  const key = (n: Note) => `${n.id}|${n.updated}|${n.gone ? 1 : 0}`;
  const set = new Set(a.map(key));
  return b.every((n) => set.has(key(n)));
}

export const visible = (notes: Note[]) => notes.filter((n) => !n.gone);

/** The day a note belongs to: its date, or the day it was written. */
export const dayOf = (n: Note) => n.due ?? ymd(new Date(n.created));

/** Importance said or written: 2 = 很重要 (紧急, 马上…), 1 = 重要 (尽快…), 0 = none. */
export function detectPri(text: string): 0 | 1 | 2 {
  if (/很重要|非常重要|特别重要|十分重要|极其重要|最重要|紧急|加急|很急|特急|急件|马上|立刻|立即|urgent|asap|critical|very important|top priority|muy importante|urgent[eí]|urgentísim[oa]|cuanto antes|lo antes posible|de inmediato|inmediatamente|ya mismo|prioridad (?:alta|m[aá]xima)/i.test(text)) return 2;
  if (/重要|尽快|要紧|\bimportant\b|\bpriority\b|\bsoon as possible\b|importante|prioritari[oa]/i.test(text)) return 1;
  return 0;
}
export type Tone = 'overdue' | 'today' | 'urgent' | 'soon' | 'later' | 'none' | 'done';
export function tone(n: Pick<Note, 'text' | 'due' | 'done' | 'pri'>): Tone {
  if (n.done) return 'done';
  const urgent = n.pri === 2;
  if (n.due) {
    const d = daysFrom(n.due);
    if (d < 0) return 'overdue';
    if (d === 0) return 'today';
    if (urgent) return 'urgent';
    return d <= 3 ? 'soon' : 'later';
  }
  return urgent ? 'urgent' : 'none';
}
export const ORDER: Record<Tone, number> = { overdue: 0, today: 1, urgent: 2, soon: 3, later: 4, none: 5, done: 6 };
export function sorted(list: Note[]) {
  return [...list].sort(
    // overdue / today first, then the more important, then by date
    (a, b) => ORDER[tone(a)] - ORDER[tone(b)] || (b.pri ?? 0) - (a.pri ?? 0) || (a.due ? fromYmd(a.due).getTime() : Infinity) - (b.due ? fromYmd(b.due).getTime() : Infinity) || b.created - a.created,
  );
}
