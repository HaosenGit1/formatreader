/**
 * Offline voice for Notes: Whisper (base, 8-bit) running in this worker with
 * transformers.js and the ONNX runtime (WebAssembly). The model comes from this
 * site (formatreader.com/models/whisper-base/) and is kept in the browser's Cache
 * Storage ("fr-whisper"), so after the first download it works without internet.
 * Nothing leaves the device: audio in, text out.
 *
 *   → { type: 'load' }                          ← { type: 'progress', loaded, total } … { type: 'ready' }
 *   → { type: 'run', id, audio, lang }          ← { type: 'text', id, text }
 *   ← { type: 'error', id?, message }
 */
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from '@huggingface/transformers';
// Whisper often writes Chinese in traditional characters: turn them into simplified (as the page uses).
import { Converter } from 'opencc-js/t2cn';

const toSimplified = Converter({ from: 't', to: 'cn' });

declare const __ORT_DIR__: string;

const origin = self.location.origin;
env.allowLocalModels = true;
env.allowRemoteModels = false;
// A site path, not a full URL: transformers.js only looks for local files (e.g. preprocessor_config.json) by path.
env.localModelPath = '/models/';
env.useBrowserCache = false;
env.useCustomCache = true;
if (env.backends.onnx.wasm) {
  env.backends.onnx.wasm.wasmPaths = `${origin}/${__ORT_DIR__}`;
  env.backends.onnx.wasm.numThreads = 1; // no SharedArrayBuffer on this site: one thread
  env.backends.onnx.wasm.proxy = false;
}

let asr: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
const sizes = new Map<string, { loaded: number; total: number }>();

function load() {
  asr ??= (async () => {
    env.customCache = (await caches.open('fr-whisper')) as unknown as typeof env.customCache;
    return (await pipeline('automatic-speech-recognition', 'whisper-base', {
      device: 'wasm',
      dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' },
      progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => {
        if (p.status !== 'progress' || !p.file) return;
        sizes.set(p.file, { loaded: p.loaded ?? 0, total: p.total ?? 0 });
        let loaded = 0;
        let total = 0;
        for (const s of sizes.values()) {
          loaded += s.loaded;
          total += s.total;
        }
        postMessage({ type: 'progress', loaded, total });
      },
    })) as AutomaticSpeechRecognitionPipeline;
  })();
  asr.catch(() => (asr = null));
  return asr;
}

self.onmessage = async (e: MessageEvent<{ type: 'load' } | { type: 'run'; id: number; audio: Float32Array; lang: string }>) => {
  const msg = e.data;
  try {
    if (msg.type === 'load') {
      await load();
      postMessage({ type: 'ready' });
    } else if (msg.type === 'run') {
      const run = await load();
      const out = (await run(msg.audio, { language: msg.lang, task: 'transcribe', chunk_length_s: 30, stride_length_s: 5 })) as { text: string } | { text: string }[];
      let text = (Array.isArray(out) ? out.map((o) => o.text).join(' ') : out.text).trim();
      if (msg.lang === 'zh') text = toSimplified(text);
      postMessage({ type: 'text', id: msg.id, text });
    }
  } catch (err) {
    postMessage({ type: 'error', id: 'id' in msg ? msg.id : undefined, message: String((err as Error)?.message ?? err) });
  }
};
