/**
 * Notes sync: the account is a passkey (Face ID / Touch ID / Windows Hello), and
 * the notes are encrypted in the browser before they leave it.
 *
 *   notes key  — random AES-256 key made on the first device, kept in this
 *                browser (IndexedDB). The server never has it.
 *   PRF wrap   — the notes key encrypted with a secret the passkey itself
 *                produces (WebAuthn PRF). The same passkey on another device
 *                (iCloud Keychain, Google Password Manager…) produces the same
 *                secret, so that device can open the notes after signing in.
 *   link code  — for a device whose passkey has no PRF: a signed-in device shows a
 *                one-time code; typing it on the new device hands over the key.
 *
 * This is the notes page's only network code (formatreader.com/api/notes). It never
 * touches files opened in FormatReader. See docs/NOTES.md.
 */
import { clean, merge, sameNotes, type Note } from './store';

const API = '/api/notes';
const ACCOUNT = 'fr.notes.account';
const PRF_SALT_TEXT = 'formatreader-notes-prf-v1';

export interface Account {
  uid: string;
  cred: string;
}
export type Status = 'off' | 'locked' | 'syncing' | 'synced' | 'offline' | 'error' | 'needs-code';

export class SyncError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

// ------------------------------------------------------------------ bytes

type Bytes = Uint8Array<ArrayBuffer>;
const enc = new TextEncoder();
const b64u = (buf: ArrayBuffer | Bytes) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const unb64u = (s: string) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};
const sha256 = async (data: Bytes | string) => new Uint8Array(await crypto.subtle.digest('SHA-256', typeof data === 'string' ? enc.encode(data) : data));
const hex = (b: Bytes) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

// ------------------------------------------------------------------ encryption

async function aesKey(raw: Bytes) {
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
/** A 32-byte secret (PRF output, link code) → an AES key for wrapping, separated by purpose. */
async function derived(secret: Bytes, purpose: string) {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('formatreader-notes'), info: enc.encode(purpose) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function seal(key: CryptoKey, plain: Bytes): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return b64u(out);
}
export async function unseal(key: CryptoKey, text: string): Promise<Bytes> {
  const all = unb64u(text);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, key, all.slice(12)));
}
export const wrapWith = async (secret: Bytes, purpose: string, dk: Bytes) => seal(await derived(secret, purpose), dk);
export const unwrapWith = async (secret: Bytes, purpose: string, wrapped: string) => unseal(await derived(secret, purpose), wrapped);

// ------------------------------------------------------------------ the notes key, in IndexedDB

function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('fr-notes', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('keys', mode);
      const req = fn(tx.objectStore('keys'));
      tx.oncomplete = () => (open.result.close(), resolve(req.result as T));
      tx.onerror = () => (open.result.close(), reject(tx.error));
    };
  });
}
const getKey = () => idb<Bytes | undefined>('readonly', (s) => s.get('dk'));
const setKey = (dk: Bytes) => idb('readwrite', (s) => s.put(dk, 'dk'));
const dropKey = () => idb('readwrite', (s) => s.delete('dk'));

// ------------------------------------------------------------------ link codes (80 bits, easy to type)

const CODE_ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32: no I, L, O, U
export function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += CODE_ABC[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out.match(/.{4}/g)!.join('-');
}
export const normalCode = (code: string) =>
  code
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/U/g, 'V');
const codeId = async (code: string) => b64u(await sha256(`id|${normalCode(code)}`)).slice(0, 22);
const codeSecret = async (code: string) => sha256(`key|${normalCode(code)}`);

// ------------------------------------------------------------------ passkeys

export const passkeysAvailable = () => typeof window !== 'undefined' && !!window.PublicKeyCredential && !!navigator.credentials;

type Json = Record<string, unknown>;
const prfSalt = () => sha256(PRF_SALT_TEXT);
const prfOut = (cred: PublicKeyCredential): Bytes | null => {
  const r = (cred.getClientExtensionResults() as { prf?: { results?: { first?: ArrayBuffer } } }).prf?.results?.first;
  return r ? new Uint8Array(r) : null;
};
const prfEnabled = (cred: PublicKeyCredential) => !!(cred.getClientExtensionResults() as { prf?: { enabled?: boolean } }).prf?.enabled;

function credentialJson(cred: PublicKeyCredential): Json {
  const r = cred.response as AuthenticatorAttestationResponse & AuthenticatorAssertionResponse;
  const response: Json = { clientDataJSON: b64u(r.clientDataJSON) };
  if ('attestationObject' in r && r.attestationObject) {
    response.attestationObject = b64u(r.attestationObject);
    response.transports = r.getTransports?.() ?? [];
  } else {
    response.authenticatorData = b64u(r.authenticatorData);
    response.signature = b64u(r.signature);
    if (r.userHandle) response.userHandle = b64u(r.userHandle);
  }
  return { id: cred.id, rawId: b64u(cred.rawId), type: cred.type, response, clientExtensionResults: {}, authenticatorAttachment: cred.authenticatorAttachment ?? undefined };
}

const cancelled = (e: unknown) => e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'AbortError');

// ------------------------------------------------------------------ the API

let token: string | null = typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem('fr.notes.session');

async function call<T = Json>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, body?: Json): Promise<T> {
  const text = body ? JSON.stringify(body) : '';
  const headers: Record<string, string> = {};
  if (body) {
    headers['content-type'] = 'application/json';
    // CloudFront signs the request for the Lambda function URL and needs the body's hash.
    headers['x-amz-content-sha256'] = hex(await sha256(text));
  }
  if (token) headers['x-session'] = token;
  let res: Response;
  try {
    res = await fetch(API + path, { method, headers, body: body ? text : undefined, cache: 'no-store', credentials: 'omit' });
  } catch {
    throw new SyncError('offline');
  }
  const type = res.headers.get('content-type') ?? '';
  // Not the API (e.g. the site's page when the API is missing): treat as unreachable.
  if (!type.includes('application/json')) throw new SyncError('offline');
  const data = (await res.json()) as Json;
  if (!res.ok) {
    if (res.status === 401 && path === '/data') setToken(null);
    throw new SyncError(String(data.error ?? res.status));
  }
  return data as T;
}
function setToken(t: string | null) {
  token = t;
  if (t) sessionStorage.setItem('fr.notes.session', t);
  else sessionStorage.removeItem('fr.notes.session');
}

// ------------------------------------------------------------------ account

export function account(): Account | null {
  try {
    const a = JSON.parse(localStorage.getItem(ACCOUNT) ?? 'null');
    return a && typeof a.uid === 'string' && typeof a.cred === 'string' ? a : null;
  } catch {
    return null;
  }
}
const setAccount = (a: Account | null) => (a ? localStorage.setItem(ACCOUNT, JSON.stringify(a)) : localStorage.removeItem(ACCOUNT));
const wrapped = (a: Account) => localStorage.getItem(`fr.notes.wrapped.${a.cred}`) === '1';
const markWrapped = (a: Account) => localStorage.setItem(`fr.notes.wrapped.${a.cred}`, '1');

async function uploadWrap(a: Account, prf: Bytes) {
  const dk = await getKey();
  if (!dk) return;
  await call('PUT', '/wrap', { cred: a.cred, wrapped: await wrapWith(prf, 'prf-wrap', dk) });
  markWrapped(a);
}

/** One passkey prompt for this account; returns the PRF secret if the passkey has one. */
async function assert(allow: string[] | null): Promise<{ cred: PublicKeyCredential; prf: Bytes | null; finish: () => Promise<{ token: string; uid: string; cred: string }> | null }> {
  let start: { options: Json; state: string } | null = null;
  try {
    start = await call<{ options: Json; state: string }>('POST', '/login/start', {});
  } catch (e) {
    if (!(e instanceof SyncError && e.code === 'offline') || !allow) throw e;
  }
  // Offline: still ask for the passkey (the lock), but there is nothing to check it against.
  const challenge = start ? unb64u(String(start.options.challenge)) : crypto.getRandomValues(new Uint8Array(32));
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge,
      rpId: location.hostname,
      userVerification: 'required',
      timeout: 120000,
      allowCredentials: allow?.map((id) => ({ id: unb64u(id), type: 'public-key' as const })) ?? [],
      extensions: { prf: { eval: { first: await prfSalt() } } } as AuthenticationExtensionsClientInputs,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new SyncError('cancelled');
  return {
    cred,
    prf: prfOut(cred),
    finish: () => (start ? call<{ token: string; uid: string; cred: string }>('POST', '/login/finish', { state: start.state, response: credentialJson(cred) }) : null),
  };
}

/** First device: make a passkey (the account) and a notes key. */
export async function createAccount(): Promise<Account> {
  if (!passkeysAvailable()) throw new SyncError('no-passkey');
  const { options, state } = await call<{ options: Json; state: string }>('POST', '/register/start', {});
  const user = options.user as Json;
  let cred: PublicKeyCredential | null;
  try {
    cred = (await navigator.credentials.create({
      publicKey: {
        challenge: unb64u(String(options.challenge)),
        rp: { id: location.hostname, name: 'FormatReader' },
        user: { id: unb64u(String(user.id)), name: String(user.name), displayName: String(user.displayName) },
        pubKeyCredParams: (options.pubKeyCredParams as PublicKeyCredentialParameters[]) ?? [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        attestation: 'none',
        timeout: 120000,
        extensions: { prf: { eval: { first: await prfSalt() } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;
  } catch (e) {
    throw new SyncError(cancelled(e) ? 'cancelled' : 'no-passkey');
  }
  if (!cred) throw new SyncError('cancelled');
  const done = await call<{ token: string; uid: string; cred: string }>('POST', '/register/finish', { state, response: credentialJson(cred) });
  setToken(done.token);
  const a = { uid: done.uid, cred: done.cred };
  setAccount(a);
  if (!(await getKey())) await setKey(crypto.getRandomValues(new Uint8Array(32)));
  // Store the key for this passkey's other devices. Some browsers give the PRF secret only
  // when the passkey is used, not when it is made: then it is stored at the first unlock.
  const prf = prfOut(cred);
  if (prf) await uploadWrap(a, prf).catch(() => {});
  else if (prfEnabled(cred)) localStorage.setItem('fr.notes.prfLater', '1');
  return a;
}

/** A device with the passkey already (synced, or a phone nearby): sign in to the account. */
export async function signIn(): Promise<{ account: Account; hasKey: boolean }> {
  if (!passkeysAvailable()) throw new SyncError('no-passkey');
  let got;
  try {
    got = await assert(null);
  } catch (e) {
    throw e instanceof SyncError ? e : new SyncError(cancelled(e) ? 'cancelled' : 'no-passkey');
  }
  const done = await got.finish()!;
  setToken(done.token);
  const before = account();
  const a = { uid: done.uid, cred: done.cred };
  // Another account's key must not be reused.
  if (before && before.uid !== a.uid) await dropKey();
  setAccount(a);
  let hasKey = !!(await getKey());
  if (!hasKey && got.prf) {
    const { wraps } = await call<{ wraps: Record<string, string> }>('GET', '/data');
    if (wraps[a.cred]) {
      try {
        await setKey(await unwrapWith(got.prf, 'prf-wrap', wraps[a.cred]));
        markWrapped(a);
        hasKey = true;
      } catch {
        /* a different secret: needs a code */
      }
    }
  }
  if (hasKey && got.prf && !wrapped(a)) await uploadWrap(a, got.prf).catch(() => {});
  return { account: a, hasKey };
}

/** Opening the page: the passkey unlocks it (and signs in again when online). */
export async function unlock(): Promise<void> {
  const a = account();
  if (!a) return;
  let got;
  try {
    got = await assert([a.cred]);
  } catch (e) {
    throw e instanceof SyncError ? e : new SyncError(cancelled(e) ? 'cancelled' : 'no-passkey');
  }
  try {
    const done = await got.finish();
    if (done) setToken(done.token);
  } catch (e) {
    if (e instanceof SyncError && e.code === 'unknown-passkey') throw e;
    // The server is unreachable or busy: the lock itself still worked.
  }
  if (got.prf && token && !wrapped(a)) await uploadWrap(a, got.prf).catch(() => {});
  localStorage.removeItem('fr.notes.prfLater');
}

export const hasKey = async () => !!(await getKey());
export const signedIn = () => !!token;

/** Shows a one-time code for a new device (valid 10 minutes). */
export async function addDevice(): Promise<string> {
  const dk = await getKey();
  if (!dk) throw new SyncError('no-key');
  const code = newCode();
  await call('PUT', '/link', { id: await codeId(code), wrapped: await wrapWith(await codeSecret(code), 'link', dk) });
  return code;
}

/** The new device types the code: it receives the notes key. */
export async function enterCode(code: string): Promise<void> {
  const { wrapped: w } = await call<{ wrapped: string }>('POST', '/link/take', { id: await codeId(code) });
  try {
    await setKey(await unwrapWith(await codeSecret(code), 'link', w));
  } catch {
    throw new SyncError('no-link');
  }
}

export async function signOut() {
  const a = account();
  if (a) localStorage.removeItem(`fr.notes.wrapped.${a.cred}`);
  setAccount(null);
  setToken(null);
  await dropKey();
}

export async function deleteAccount() {
  await call('DELETE', '/account');
  await signOut();
}

/**
 * Merges this device's notes with the synced copy and stores the result there.
 * Returns the merged notes (or the local ones when nothing changed).
 */
export async function syncNotes(local: Note[]): Promise<Note[]> {
  const dk = await getKey();
  if (!account() || !dk) throw new SyncError('no-key');
  if (!token) throw new SyncError('locked');
  const key = await aesKey(dk);
  for (let attempt = 0; attempt < 4; attempt++) {
    const { ver, blob } = await call<{ ver: number; blob: string | null }>('GET', '/data');
    let remote: Note[] = [];
    if (blob) {
      try {
        remote = clean(JSON.parse(new TextDecoder().decode(await unseal(key, blob))).notes);
      } catch {
        throw new SyncError('wrong-key');
      }
    }
    const merged = merge(local, remote);
    if (blob && sameNotes(merged, remote)) return merged;
    try {
      await call('PUT', '/data', { ver, blob: await seal(key, enc.encode(JSON.stringify({ v: 1, notes: merged }))) });
      return merged;
    } catch (e) {
      if (!(e instanceof SyncError && e.code === 'conflict')) throw e;
      local = merged; // someone else wrote first: merge again with theirs
    }
  }
  throw new SyncError('conflict');
}

export const needsPrfLater = () => localStorage.getItem('fr.notes.prfLater') === '1';
