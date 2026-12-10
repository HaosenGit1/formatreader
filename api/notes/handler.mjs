/**
 * Notes sync API (formatreader.com/api/notes/*): accounts are passkeys, and the
 * server only ever stores what the browser already encrypted.
 *
 * What it keeps per account:
 *   - the passkeys' public keys (to check sign-ins),
 *   - one encrypted blob with the notes (the server has no key for it),
 *   - "wraps": the notes key encrypted by a passkey's PRF secret, so a device
 *     with the same (synced) passkey can open the notes,
 *   - short-lived "links": the notes key encrypted with a one-time code shown on
 *     another device, for devices whose passkey has no PRF.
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
  sessionSeconds: 12 * 3600,
  ceremonySeconds: 300,
  linkSeconds: 600,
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
  const session = (uid) => seal('session', { u: uid }, LIMITS.sessionSeconds);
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
    'POST /register/start': async () => {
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
      return { options, state: seal('register', { c: options.challenge, u: b64url(userID) }, LIMITS.ceremonySeconds) };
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
      await store.putCredential(id, { uid: st.u, publicKey: b64url(publicKey), counter, transports: transports ?? [] });
      return { token: session(st.u), uid: st.u, cred: id };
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
      return { token: session(cred.uid), uid: cred.uid, cred: id };
    },

    // ------------------------------------------------------------ notes
    'GET /data': async ({ headers }) => {
      const uid = user(headers);
      const [data, wraps] = await Promise.all([store.getData(uid), store.getWraps(uid)]);
      return { ver: data?.ver ?? 0, blob: data?.blob ?? null, wraps };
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
    'PUT /link': async ({ headers, body }) => {
      const uid = user(headers);
      const { id, wrapped } = body;
      if (!isId(id, 64) || typeof wrapped !== 'string' || wrapped.length > LIMITS.wrapChars) throw new ApiError(400, 'bad-link');
      await limit(`USER#${uid}#L#${day(now())}`, 50, 86400);
      await store.putLink(uid, id, wrapped, LIMITS.linkSeconds);
      return {};
    },
    'POST /link/take': async ({ headers, body }) => {
      const uid = user(headers);
      if (!isId(body.id, 64)) throw new ApiError(400, 'bad-link');
      await limit(`USER#${uid}#T#${hour(now())}`, 30, 3600); // guessing codes is pointless anyway (80-bit)
      const wrapped = await store.takeLink(uid, body.id);
      if (!wrapped) throw new ApiError(404, 'no-link');
      return { wrapped };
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
