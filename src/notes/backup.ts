/** Export the notes as a NEW file the visitor downloads, and read such a file back. */
import { clean, type Note } from './store';
import { ymd } from './dates';

export function exportNotes(notes: Note[], fileName = `notes-${ymd(new Date())}.json`) {
  const blob = new Blob([JSON.stringify({ app: 'FormatReader Notes', version: 1, exported: new Date().toISOString(), notes }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/** Notes from an exported file (also the old single-file 语音记事本 backups); throws if it is not one. */
export async function readNotesFile(file: File): Promise<Note[]> {
  const data = JSON.parse(await file.text());
  const list = Array.isArray(data) ? data : data?.notes;
  if (!Array.isArray(list)) throw new Error('not notes');
  return clean(list);
}
