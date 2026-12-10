// Local notes API for `npm run dev` / `vite preview` and the end-to-end check:
// the real request handler with in-memory storage, on http://127.0.0.1:8791.
// Vite forwards /api/notes/* here (vite.config.ts). Passkeys work on localhost.
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { createNotesApi } from '../api/notes/handler.mjs';
import { memoryStore } from '../api/notes/store-memory.mjs';

const port = Number(process.env.NOTES_API_PORT || 8791);
const api = createNotesApi({
  store: memoryStore(),
  secret: randomBytes(32).toString('base64url'),
  rpID: 'localhost',
  origins: ['http://localhost:5173', 'http://localhost:4173', 'http://localhost:4174'],
});

createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  const out = await api({ method: req.method, path: req.url.split('?')[0], headers: req.headers, body, ip: req.socket.remoteAddress });
  res.writeHead(out.status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(out.body));
}).listen(port, '127.0.0.1', () => console.log(`notes api (memory) on http://127.0.0.1:${port}`));
