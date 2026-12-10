/**
 * Notes sync API (formatreader.com/api/notes/*): accounts are passkeys, and the
 * server only ever stores what the browser already encrypted.
 *
 * What it keeps per account:
 *   - the passkeys' public keys (to check sign-ins),
 *   - one encrypted blob with the notes (the server has no key for it),
 *   - "wraps": the notes key encrypted by a passkey's PRF secret, so a device
 *     with the same (synced) passkey can open the notes,
 *   - short-lived "links" (QR code, 15 minutes): the notes key encrypted with a secret
 *     that is only in the QR code, plus the right to add one passkey to the account —
 *     scanning once adds a device, whatever its passkey can do.
 *
 * Pure request → response logic; the storage is passed in (DynamoDB on AWS,
 * memory in tests and local development). See docs/NOTES.md.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';

export const LIMITS = {
  blobChars: 1_000_000, // encrypted notes, base64 (≈ 700 KB of notes text)
  wrapChars: 300,
  registrationsPerIpPerDay: 10,
  signInsPerIpPerHour: 120,
  writesPerUserPerDay: 5000,
  credentialsPerUser: 20,
  sessionSeconds: 30 * 86400, // renewed on every sync, so a device in use stays signed in
  ceremonySeconds: 300,
  linkSeconds: 900,
};

export class ApiError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');
const fromB64url = (s) => new Uint8Array(Buffer.from(s, 'base64url'));
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const hour = (ms) => new Date(ms).toISOString().slice(0, 13);
/** A user name: 2–30 letters (any language), digits, _ . -; case-insensitive. */
export const normalName = (s) => (typeof s === 'string' && /^[\p{L}\p{N}_.-]{2,30}$/u.test(s.trim()) ? s.trim().toLowerCase() : null);
const isId = (s, max = 512) => typeof s === 'string' && s.length > 0 && s.length <= max && /^[A-Za-z0-9_-]+$/.test(s);

/**
 * @param {{ store: import('./store-memory.mjs').Store, secret: string, rpID: string, origins: string[], now?: () => number }} cfg
 */
export function createNotesApi({ store, secret, rpID, origins, now = () => Date.now() }) {
  if (!secret || secret.length < 32) throw new Error('notes api: secret too short');
  const sign = (text) => createHmac('sha256', secret).update(text).digest('base64url');
  const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

  /** Signed, expiring token: `payload.sig` (payload is base64url JSON). */
  const seal = (kind, data, seconds) => {
    const payload = b64url(JSON.stringify({ k: kind, e: Math.floor(now() / 1000) + seconds, ...data }));
    return `${payload}.${sign(`${kind}|${payload}`)}`;
  };
  const open = (kind, token) => {
    if (typeof token !== 'string' || token.length > 2000) throw new ApiError(401, 'bad-token');
    const [payload, sig] = token.split('.');
    if (!payload || !sig || !same(sig, sign(`${kind}|${payload}`))) throw new ApiError(401, 'bad-token');
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (data.k !== kind || data.e < Math.floor(now() / 1000)) throw new ApiError(401, 'expired');
    return data;
  };
  /** `viaPasskey`: signed in with Face ID / Touch ID (a passkey), not only name + birthdays. */
  const session = (uid, viaPasskey = false) => seal('session', { u: uid, ...(viaPasskey ? { p: 1 } : {}) }, LIMITS.sessionSeconds);
  const hashAuth = (auth) => createHash('sha256').update(`notes-auth|${auth}`).digest('base64url');
  const secretBody = (body) => {
    const name = normalName(body.name);
    const { salt, auth, wrapped, wrappedA, wrappedB } = body;
    const w = (x) => typeof x === 'string' && x.length > 0 && x.length <= LIMITS.wrapChars;
    if (!name || !isId(salt, 64) || typeof auth !== 'string' || auth.length < 20 || auth.length > 100 || !w(wrapped)) throw new ApiError(400, 'bad-secret');
    // Optional: the notes key under name + ONE birthday, for "Face ID + name + one birthday" (3 of 4).
    if ((wrappedA !== undefined && !w(wrappedA)) || (wrappedB !== undefined && !w(wrappedB))) throw new ApiError(400, 'bad-secret');
    return { name, salt, auth, wrapped, ...(wrappedA ? { wrappedA } : {}), ...(wrappedB ? { wrappedB } : {}) };
  };
  const user = (headers) => open('session', headers['x-session']).u;

  /** Each sign-in challenge works once. */
  const freshChallenge = async (challenge) => {
    if (!(await store.once(`CHAL#${challenge}`, LIMITS.ceremonySeconds))) throw new ApiError(401, 'replayed');
  };
  const limit = async (key, max, seconds, code = 'too-many') => {
    if (!(await store.count(key, max, seconds))) throw new ApiError(429, code);
  };

  const routes = {
    // ------------------------------------------------------------ passkeys
    'POST /register/start': async ({ body, headers }) => {
      // Joining through a scanned QR code: the new passkey goes to the code's account.
      const link = body.link;
      // A device signed in with name + birthdays adds its own passkey to that account.
      const attach = body.attach === true ? user(headers) : null;
      if (link !== undefined) {
        const rec = isId(link, 64) ? await store.getLink(link) : null;
        if (!rec?.uid || !rec.wrapped) throw new ApiError(404, 'no-link');
      }
      const userID = randomBytes(16);
      const options = await generateRegistrationOptions({
        rpName: 'FormatReader',
        rpID,
        userID,
        userName: `FormatReader Notes ${day(now())}`,
        userDisplayName: 'FormatReader Notes',
        attestationType: 'none',
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        supportedAlgorithmIDs: [-7, -257],
      });
      return { options, state: seal('register', { c: options.challenge, u: attach ?? b64url(userID), ...(link ? { l: link } : {}) }, LIMITS.ceremonySeconds) };
    },
    'POST /register/finish': async ({ body, ip }) => {
      const st = open('register', body.state);
      await limit(`IP#${ip}#REG#${day(now())}`, LIMITS.registrationsPerIpPerDay, 86400);
      let info;
      try {
        const v = await verifyRegistrationResponse({ response: body.response, expectedChallenge: st.c, expectedOrigin: origins, expectedRPID: rpID, requireUserVerification: true });
        if (!v.verified) throw new Error();
        info = v.registrationInfo;
      } catch {
        throw new ApiError(400, 'not-verified');
      }
      await freshChallenge(st.c);
      const { id, publicKey, counter, transports } = info.credential;
      if (!isId(id)) throw new ApiError(400, 'bad-credential');
      let uid = st.u;
      let wrapped;
      if (st.l) {
        const rec = await store.takeLink(st.l);
        if (!rec?.uid || !rec.wrapped) throw new ApiError(404, 'no-link');
        uid = rec.uid;
        wrapped = rec.wrapped;
      }
      await store.putCredential(id, { uid, publicKey: b64url(publicKey), counter, transports: transports ?? [] });
      return { token: session(uid, true), uid, cred: id, ...(wrapped ? { wrapped } : {}) };
    },
    'POST /login/start': async ({ ip }) => {
      await limit(`IP#${ip}#AUTH#${hour(now())}`, LIMITS.signInsPerIpPerHour, 3600);
      const options = await generateAuthenticationOptions({ rpID, userVerification: 'required' });
      return { options, state: seal('login', { c: options.challenge }, LIMITS.ceremonySeconds) };
    },
    'POST /login/finish': async ({ body }) => {
      const st = open('login', body.state);
      const id = body.response?.id;
      if (!isId(id)) throw new ApiError(400, 'bad-credential');
      const cred = await store.getCredential(id);
      if (!cred) throw new ApiError(401, 'unknown-passkey');
      let info;
      try {
        const v = await verifyAuthenticationResponse({
          response: body.response,
          expectedChallenge: st.c,
          expectedOrigin: origins,
          expectedRPID: rpID,
          requireUserVerification: true,
          credential: { id, publicKey: fromB64url(cred.publicKey), counter: cred.counter, transports: cred.transports },
        });
        if (!v.verified) throw new Error();
        info = v.authenticationInfo;
      } catch {
        throw new ApiError(401, 'not-verified');
      }
      await freshChallenge(st.c);
      await store.setCounter(id, info.newCounter);
      return { token: session(cred.uid, true), uid: cred.uid, cred: id };
    },

    // ------------------------------------------------------------ notes
    'GET /data': async ({ headers }) => {
      const uid = user(headers);
      const [data, wraps, pass] = await Promise.all([store.getData(uid), store.getWraps(uid), store.getPass(uid)]);
      return { ver: data?.ver ?? 0, blob: data?.blob ?? null, wraps, hasDay: !!pass, token: session(uid, open('session', headers['x-session']).p === 1) };
    },
    'PUT /data': async ({ headers, body }) => {
      const uid = user(headers);
      const { ver, blob } = body;
      if (!Number.isInteger(ver) || ver < 0 || typeof blob !== 'string' || !/^[A-Za-z0-9+/=_-]*$/.test(blob)) throw new ApiError(400, 'bad-data');
      if (blob.length > LIMITS.blobChars) throw new ApiError(413, 'too-big');
      await limit(`USER#${uid}#W#${day(now())}`, LIMITS.writesPerUserPerDay, 86400);
      const next = await store.putData(uid, blob, ver); // throws 409 if someone wrote first
      return { ver: next };
    },
    'PUT /wrap': async ({ headers, body }) => {
      const uid = user(headers);
      const { cred, wrapped } = body;
      if (!isId(cred) || typeof wrapped !== 'string' || wrapped.length > LIMITS.wrapChars) throw new ApiError(400, 'bad-wrap');
      const c = await store.getCredential(cred);
      if (!c || c.uid !== uid) throw new ApiError(401, 'not-yours');
      await store.putWrap(uid, cred, wrapped);
      return {};
    },
    // A device without the account shows a QR code: it asks for a link …
    'POST /link/new': async ({ body, ip }) => {
      if (!isId(body.id, 64)) throw new ApiError(400, 'bad-link');
      await limit(`IP#${ip}#LN#${day(now())}`, 30, 86400);
      if (!(await store.newLink(body.id, LIMITS.linkSeconds))) throw new ApiError(409, 'exists');
      return {};
    },
    // … a signed-in device (which scanned it, or shows its own QR code) fills it with the notes key …
    'PUT /link': async ({ headers, body }) => {
      const uid = user(headers);
      const { id, wrapped } = body;
      if (!isId(id, 64) || typeof wrapped !== 'string' || wrapped.length > LIMITS.wrapChars) throw new ApiError(400, 'bad-link');
      await limit(`USER#${uid}#L#${day(now())}`, 50, 86400);
      if (!(await store.fillLink(id, uid, wrapped, LIMITS.linkSeconds))) throw new ApiError(409, 'not-yours');
      return {};
    },
    // … and the waiting device sees when it is ready (then adds its passkey with /register).
    'POST /link/check': async ({ body, ip }) => {
      if (!isId(body.id, 64)) throw new ApiError(400, 'bad-link');
      await limit(`IP#${ip}#LC#${hour(now())}`, 1500, 3600);
      const rec = await store.getLink(body.id);
      if (!rec) throw new ApiError(404, 'no-link');
      return { ready: !!(rec.uid && rec.wrapped) };
    },
    // A device already signed in (its passkey synced) but without the notes key: the QR link gives it the key.
    'POST /link/take': async ({ headers, body }) => {
      const uid = user(headers);
      if (!isId(body.id, 64)) throw new ApiError(400, 'bad-link');
      const rec = await store.getLink(body.id);
      if (!rec?.wrapped || rec.uid !== uid) throw new ApiError(404, 'no-link');
      await store.takeLink(body.id);
      return { wrapped: rec.wrapped };
    },
    // ---------------------------------------------------- a name + two birthdays
    // The browser turns the two birthdays (the person who loves you most, the person you love
    // most) into two keys with slow PBKDF2: one opens the notes key (never sent), the other
    // proves who you are (`auth`, stored here only as a hash). Works without Face ID.
    'POST /secret/start': async ({ body, ip }) => {
      const name = normalName(body.name);
      await limit(`IP#${ip}#SS#${hour(now())}`, 120, 3600);
      const uid = name && (await store.getName(name));
      const pass = uid && (await store.getPass(uid));
      if (!pass) throw new ApiError(404, 'no-name');
      return { salt: pass.salt };
    },
    'POST /secret/login': async ({ body, ip }) => {
      const name = normalName(body.name);
      if (!name || typeof body.auth !== 'string' || body.auth.length > 100) throw new ApiError(400, 'bad-secret');
      await limit(`IP#${ip}#SL#${hour(now())}`, 60, 3600);
      const uid = await store.getName(name);
      const pass = uid && (await store.getPass(uid));
      if (!pass) throw new ApiError(404, 'no-name');
      // Wrong birthdays: at most 10 tries per name per day.
      const fails = `NAME#${name}#FAIL#${day(now())}`;
      if ((await store.peek(fails)) >= 10) throw new ApiError(429, 'too-many');
      if (!same(hashAuth(body.auth), pass.auth)) {
        await store.count(fails, 1e9, 86400);
        throw new ApiError(401, 'wrong-secret');
      }
      return { token: session(uid), uid, wrapped: pass.wrapped, salt: pass.salt, name };
    },
    'POST /secret/register': async ({ body, ip }) => {
      const sec = secretBody(body);
      await limit(`IP#${ip}#REG#${day(now())}`, LIMITS.registrationsPerIpPerDay, 86400);
      const uid = randomBytes(16).toString('base64url');
      if (!(await store.claimName(sec.name, uid))) throw new ApiError(409, 'name-taken');
      await store.putPass(uid, { ...sec, auth: hashAuth(sec.auth) });
      return { token: session(uid), uid, name: sec.name };
    },
    // A signed-in account (Face ID) sets or changes its name and birthdays.
    'PUT /secret': async ({ headers, body }) => {
      const uid = user(headers);
      const sec = secretBody(body);
      const old = await store.getPass(uid);
      if (!(await store.claimName(sec.name, uid))) throw new ApiError(409, 'name-taken');
      if (old?.name && old.name !== sec.name) await store.releaseName(old.name, uid);
      await store.putPass(uid, { ...sec, auth: hashAuth(sec.auth) });
      return { name: sec.name };
    },
    // A device signed in with Face ID that has no notes key yet: the birthdays open it.
    'POST /secret/get': async ({ headers }) => {
      const uid = user(headers);
      await limit(`USER#${uid}#D#${day(now())}`, 20, 86400);
      const pass = await store.getPass(uid);
      if (!pass) throw new ApiError(404, 'no-secret');
      // The one-birthday wraps go only to a passkey (Face ID / Touch ID) sign-in: the third of the 4.
      const viaPasskey = open('session', headers['x-session']).p === 1;
      return { wrapped: pass.wrapped, salt: pass.salt, name: pass.name, ...(viaPasskey ? { wrappedA: pass.wrappedA ?? null, wrappedB: pass.wrappedB ?? null } : {}) };
    },
    'DELETE /account': async ({ headers }) => {
      await store.deleteUser(user(headers));
      return {};
    },
  };

  /**
   * @param {{ method: string, path: string, headers: Record<string,string>, body: string, ip: string }} req
   * @returns {Promise<{ status: number, body: object }>}
   */
  const handle = async function handle(req) {
    const route = routes[`${req.method} ${req.path.replace(/^\/api\/notes/, '').replace(/\/$/, '')}`];
    if (!route) return { status: 404, body: { error: 'not-found' } };
    try {
      let body = {};
      if (req.body) {
        if (req.body.length > LIMITS.blobChars + 10_000) throw new ApiError(413, 'too-big');
        try {
          body = JSON.parse(req.body);
        } catch {
          throw new ApiError(400, 'bad-json');
        }
        if (!body || typeof body !== 'object') throw new ApiError(400, 'bad-json');
      }
      const headers = Object.fromEntries(Object.entries(req.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
      return { status: 200, body: await route({ headers, body, ip: req.ip || 'unknown' }) };
    } catch (e) {
      if (e instanceof ApiError) return { status: e.status, body: { error: e.code } };
      if (e instanceof SyntaxError) return { status: 401, body: { error: 'bad-token' } };
      console.error('notes api', e);
      return { status: 500, body: { error: 'server' } };
    }
  };
  /** For tests: a valid session for an account id. */
  handle.sessionFor = session;
  return handle;
}

/** A short, non-reversible id for logs and keys that should not carry the raw value. */
export const hashId = (s) => createHash('sha256').update(s).digest('base64url').slice(0, 22);
