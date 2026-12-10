/**
 * Offline voice for Notes: records from the microphone, notices when the speaker
 * stops (about 1.5 s of quiet after speech), and turns the recording into text with
 * Whisper in a worker (whisper-worker.ts). Works without internet once the model
 * has been downloaded; the audio never leaves the device.
 */

const READY = 'fr.notes.whisper'; // 'ready' once the model has loaded on this device
export const MODEL_MB = 90; // model (~79 MB) + speech engine, shown to the visitor before downloading

let worker: Worker | null = null;
let nextId = 1;
const waiting = new Map<number, { ok: (t: string) => void; no: (e: Error) => void }>();
let loading: Promise<void> | null = null;

export const offlineReady = () => localStorage.getItem(READY) === 'ready';

function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./whisper-worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<{ type: string; id?: number; text?: string; message?: string; loaded?: number; total?: number }>) => {
    const m = e.data;
    if (m.type === 'text' && m.id) waiting.get(m.id)?.ok(m.text ?? '');
    if (m.type === 'error' && m.id) waiting.get(m.id)?.no(new Error(m.message));
    if (m.id) waiting.delete(m.id);
  };
  return worker;
}

/** Downloads (first time) and starts the model; progress from 0 to 1. */
export function loadOffline(progress?: (f: number) => void): Promise<void> {
  loading ??= new Promise<void>((ok, no) => {
    const w = getWorker();
    const on = (e: MessageEvent<{ type: string; loaded?: number; total?: number; message?: string; id?: number }>) => {
      const m = e.data;
      if (m.type === 'progress' && m.total) progress?.(Math.min(1, (m.loaded ?? 0) / m.total));
      if (m.type === 'ready') {
        w.removeEventListener('message', on);
        localStorage.setItem(READY, 'ready');
        ok();
      }
      if (m.type === 'error' && m.id === undefined) {
        w.removeEventListener('message', on);
        loading = null;
        no(new Error(m.message));
      }
    };
    w.addEventListener('message', on);
    w.postMessage({ type: 'load' });
  });
  return loading;
}

export function forgetOffline() {
  localStorage.removeItem(READY);
  worker?.terminate();
  worker = null;
  loading = null;
  return caches.delete('fr-whisper');
}

function transcribe(audio: Float32Array, lang: string): Promise<string> {
  const id = nextId++;
  return new Promise((ok, no) => {
    waiting.set(id, { ok, no });
    getWorker().postMessage({ type: 'run', id, audio, lang }, [audio.buffer]);
  });
}

/** Linear resampling to 16 kHz (some browsers ignore the sample rate asked for). */
function to16k(data: Float32Array, rate: number) {
  if (rate === 16000) return data;
  const out = new Float32Array(Math.round((data.length * 16000) / rate));
  const step = rate / 16000;
  for (let i = 0; i < out.length; i++) {
    const x = i * step;
    const j = Math.floor(x);
    out[i] = data[j] + ((data[j + 1] ?? data[j]) - data[j]) * (x - j);
  }
  return out;
}

export interface Listening {
  /** Stop now and turn what was said into text. */
  stop(): void;
  /** Stop and throw the recording away. */
  cancel(): void;
}

/**
 * Listens until the speaker pauses (or stop()), then gives the text.
 * onState: 'listening' → 'thinking' → done (onText or onError).
 */
export async function listenOffline(lang: string, on: { state(s: 'listening' | 'thinking'): void; text(t: string): void; error(code: 'no-mic' | 'no-speech' | 'failed'): void }): Promise<Listening> {
  // Made right away, while the tap still counts: browsers keep audio started later paused.
  const ctx = new AudioContext({ sampleRate: 16000 });
  void ctx.resume();
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch {
    void ctx.close();
    on.error('no-mic');
    return { stop() {}, cancel() {} };
  }
  if (ctx.state !== 'running') await ctx.resume().catch(() => {});
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  let floor = 1;
  let spoke = false;
  let quiet = 0;
  let total = 0;
  let finished = false;
  const block = 4096 / ctx.sampleRate; // seconds per block

  const end = async (keep: boolean) => {
    if (finished) return;
    finished = true;
    proc.disconnect();
    src.disconnect();
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close();
    if (!keep) return;
    if (!spoke) return on.error('no-speech');
    on.state('thinking');
    const all = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) {
      all.set(c, at);
      at += c.length;
    }
    try {
      on.text(await transcribe(to16k(all, ctx.sampleRate), lang));
    } catch (e) {
      console.warn('offline voice:', e);
      on.error('failed');
    }
  };

  proc.onaudioprocess = (e) => {
    if (finished) return;
    const d = e.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(d));
    let sum = 0;
    for (let i = 0; i < d.length; i++) sum += d[i] * d[i];
    const rms = Math.sqrt(sum / d.length);
    total += block;
    if (total < 0.8) floor = Math.min(floor, rms); // the room's quiet level, first moments
    const loud = rms > Math.max(0.012, floor * 3);
    if (loud) {
      spoke = true;
      quiet = 0;
    } else if (spoke) quiet += block;
    if ((spoke && quiet >= 1.5) || total >= 60 || (!spoke && total >= 8)) void end(true);
  };
  src.connect(proc);
  proc.connect(ctx.destination);
  on.state('listening');
  return { stop: () => void end(true), cancel: () => void end(false) };
}
