// Bundles the notes API into one file for AWS Lambda: api/notes/dist/index.mjs.
// The AWS SDK is left out (Lambda's Node.js runtime has it).
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { build } from 'vite';

const outDir = resolve('api/notes/dist');
rmSync(outDir, { recursive: true, force: true });
await build({
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: resolve('api/notes/index.mjs'),
    outDir,
    target: 'node22',
    minify: false,
    rollupOptions: { external: [/^@aws-sdk\//, /^node:/], output: { format: 'es', entryFileNames: 'index.mjs', codeSplitting: false } },
  },
});
console.log('notes api → api/notes/dist/index.mjs');
