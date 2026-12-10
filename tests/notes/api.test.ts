/**
 * The notes sync API (api/notes/handler.mjs) with in-memory storage. Passkey
 * ceremonies themselves are checked end to end in a browser (docs/NOTES.md);
 * here: who may do what, sizes, versions, links and limits.
 */
import { describe, expect, test } from 'vitest';
// @ts-expect-error plain JS module shared with the Lambda
import { createNotesApi, LIMITS } from '../../api/notes/handler.mjs';
// @ts-expect-error plain JS module shared with the Lambda
import { memoryStore } from '../../api/notes/store-memory.mjs';

type Res = { status: number; body: Record<string, unknown> };
function setup() {
  let now = Date.UTC(2026, 11, 10);
  const store = memoryStore(() => now);
  const api = createNotesApi({ store, secret: 'x'.repeat(40), rpID: 'localhost', origins: ['http://localhost:5173'], now: () => now });
  const call = (method: string, path: string, body?: object, session?: string, ip = '1.2.3.4'): Promise<Res> =>
    api({ method, path: `/api/notes${path}`, headers: session ? { 'X-Session': session } : {}, body: body ? JSON.stringify(body) : '', ip });
  return { api, store, call, later: (ms: number) => (now += ms) };
}

describe('notes API', () => {
  test('unknown routes and bad bodies', async () => {
    const { call, api } = setup();
    expect((await call('GET', '/nope')).status).toBe(404);
    expect((await api({ method: 'POST', path: '/api/notes/login/finish', headers: {}, body: '{oops', ip: 'x' })).status).toBe(400);
  });

  test('notes need a valid session', async () => {
    const { call, api } = setup();
    expect((await call('GET', '/data')).status).toBe(401);
    expect((await call('GET', '/data', undefined, 'forged.token')).status).toBe(401);
    const s = api.sessionFor('alice');
    expect((await call('GET', '/data', undefined, s)).body).toEqual({ ver: 0, blob: null, wraps: {} });
    // a session made with another secret
    const other = createNotesApi({ store: memoryStore(), secret: 'y'.repeat(40), rpID: 'localhost', origins: [] }).sessionFor('alice');
    expect((await call('GET', '/data', undefined, other)).status).toBe(401);
  });

  test('sessions expire', async () => {
    const { call, api, later } = setup();
    const s = api.sessionFor('alice');
    later(LIMITS.sessionSeconds * 1000 + 1000);
    expect((await call('GET', '/data', undefined, s)).body).toEqual({ error: 'expired' });
  });

  test('writes need the current version (no lost updates)', async () => {
    const { call, api } = setup();
    const s = api.sessionFor('alice');
    expect((await call('PUT', '/data', { ver: 0, blob: 'AAAA' }, s)).body).toEqual({ ver: 1 });
    expect((await call('PUT', '/data', { ver: 0, blob: 'BBBB' }, s)).status).toBe(409);
    expect((await call('PUT', '/data', { ver: 1, blob: 'BBBB' }, s)).body).toEqual({ ver: 2 });
    expect((await call('GET', '/data', undefined, s)).body).toMatchObject({ ver: 2, blob: 'BBBB' });
  });

  test('accounts are separate', async () => {
    const { call, api } = setup();
    await call('PUT', '/data', { ver: 0, blob: 'ALICE' }, api.sessionFor('alice'));
    expect((await call('GET', '/data', undefined, api.sessionFor('bob'))).body).toMatchObject({ ver: 0, blob: null });
  });

  test('only base64 text, and not too much of it', async () => {
    const { call, api } = setup();
    const s = api.sessionFor('alice');
    expect((await call('PUT', '/data', { ver: 0, blob: '<script>' }, s)).status).toBe(400);
    expect((await call('PUT', '/data', { ver: 0, blob: 'A'.repeat(LIMITS.blobChars + 1) }, s)).status).toBe(413);
  });

  test('daily write limit', async () => {
    const { call, api } = setup();
    const s = api.sessionFor('alice');
    for (let v = 0; v < LIMITS.writesPerUserPerDay; v++) expect((await call('PUT', '/data', { ver: v, blob: 'AA' }, s)).status).toBe(200);
    expect((await call('PUT', '/data', { ver: LIMITS.writesPerUserPerDay, blob: 'AA' }, s)).status).toBe(429);
  });

  test('a passkey wrap can only be stored for your own passkey', async () => {
    const { call, api, store } = setup();
    await store.putCredential('credA', { uid: 'alice', publicKey: 'x', counter: 0, transports: [] });
    expect((await call('PUT', '/wrap', { cred: 'credA', wrapped: 'W' }, api.sessionFor('alice'))).status).toBe(200);
    expect((await call('PUT', '/wrap', { cred: 'credA', wrapped: 'W' }, api.sessionFor('mallory'))).status).toBe(401);
    expect((await call('GET', '/data', undefined, api.sessionFor('alice'))).body).toMatchObject({ wraps: { credA: 'W' } });
  });

  test('device links: once, same account, 10 minutes', async () => {
    const { call, api, later } = setup();
    const a = api.sessionFor('alice');
    await call('PUT', '/link', { id: 'code1', wrapped: 'K' }, a);
    expect((await call('POST', '/link/take', { id: 'code1' }, api.sessionFor('bob'))).status).toBe(404);
    expect((await call('POST', '/link/take', { id: 'code1' }, a)).body).toEqual({ wrapped: 'K' });
    expect((await call('POST', '/link/take', { id: 'code1' }, a)).status).toBe(404);
    await call('PUT', '/link', { id: 'code2', wrapped: 'K' }, a);
    later(LIMITS.linkSeconds * 1000 + 1000);
    expect((await call('POST', '/link/take', { id: 'code2' }, a)).status).toBe(404);
  });

  test('sign-in steps give a challenge and a sealed state; tampering is refused', async () => {
    const { call } = setup();
    const start = await call('POST', '/register/start', {});
    expect(start.status).toBe(200);
    const { options, state } = start.body as { options: { challenge: string; rp: { id: string } }; state: string };
    expect(options.rp.id).toBe('localhost');
    expect(options.challenge.length).toBeGreaterThan(20);
    const bad = await call('POST', '/register/finish', { state: state.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')), response: {} });
    expect(bad.status).toBe(401);
    const unverified = await call('POST', '/register/finish', { state, response: { id: 'x', rawId: 'x', type: 'public-key', response: {} } });
    expect(unverified.status).toBe(400);
    const login = await call('POST', '/login/start', {});
    expect((await call('POST', '/login/finish', { state: (login.body as { state: string }).state, response: { id: 'unknown' } })).body).toEqual({ error: 'unknown-passkey' });
  });

  test('new accounts per address per day are limited', async () => {
    const { call } = setup();
    let last: Res | undefined;
    for (let i = 0; i <= LIMITS.registrationsPerIpPerDay; i++) {
      const { state } = (await call('POST', '/register/start', {})).body as { state: string };
      last = await call('POST', '/register/finish', { state, response: {} }, undefined, '9.9.9.9');
    }
    expect(last!.status).toBe(429);
  });

  test('deleting an account removes its notes and passkeys', async () => {
    const { call, api, store } = setup();
    const s = api.sessionFor('alice');
    await store.putCredential('credA', { uid: 'alice', publicKey: 'x', counter: 0, transports: [] });
    await call('PUT', '/data', { ver: 0, blob: 'AA' }, s);
    expect((await call('DELETE', '/account', undefined, s)).status).toBe(200);
    expect(await store.getCredential('credA')).toBeNull();
    expect((await call('GET', '/data', undefined, s)).body).toMatchObject({ ver: 0, blob: null });
  });
});
