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
 *   QR link    — any other device: a QR code (on either device) is scanned once with
 *                the phone's camera; the secret in it never reaches the server (it is in
 *                the URL's #fragment) and opens the notes key; the server lets the new
 *                device add its own passkey to the account. After that: Face ID only.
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
  /** this device's passkey (Face ID); absent for name + birthdays accounts */
  cred?: string;
  name?: string;
}
export type Status = 'off' | 'locked' | 'syncing' | 'synced' | 'offline' | 'error' | 'needs-link';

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

// ------------------------------------------------------------------ QR links

/** A link: id (the server's) + secret (only in the QR code's #fragment), both random. */
export interface Link {
  id: string;
  secret: string;
}
export const newLink = (): Link => ({ id: b64u(crypto.getRandomValues(new Uint8Array(16))), secret: b64u(crypto.getRandomValues(new Uint8Array(16))) });
export const linkUrl = (kind: 'join' | 'approve', l: Link) => `${location.origin}${location.pathname}#${kind}=${l.id}.${l.secret}`;
export function readLink(hash: string): { kind: 'join' | 'approve'; link: Link } | null {
  const m = /^#(join|approve)=([A-Za-z0-9_-]{10,64})\.([A-Za-z0-9_-]{10,64})$/.exec(hash);
  return m ? { kind: m[1] as 'join' | 'approve', link: { id: m[2], secret: m[3] } } : null;
}
const linkKey = (l: Link) => unb64u(l.secret);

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
const asSyncError = (e: unknown) => (e instanceof SyncError ? e : new SyncError(cancelled(e) ? 'cancelled' : 'no-passkey'));

// ------------------------------------------------------------------ the API

// The session stays on this device (30 days, renewed by every sync): no sign-in each visit.
const store = typeof localStorage === 'undefined' ? null : localStorage;
let token: string | null = store?.getItem('fr.notes.session') ?? null;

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
  // Not the API (e.g. the site's page when the API is missing): treat as unreachable.
  if (!(res.headers.get('content-type') ?? '').includes('application/json')) throw new SyncError('offline');
  const data = (await res.json()) as Json;
  if (!res.ok) {
    if (res.status === 401 && path === '/data') setToken(null);
    throw new SyncError(String(data.error ?? res.status));
  }
  return data as T;
}
function setToken(t: string | null) {
  token = t;
  if (t) store?.setItem('fr.notes.session', t);
  else store?.removeItem('fr.notes.session');
}

// ------------------------------------------------------------------ account

export function account(): Account | null {
  try {
    const a = JSON.parse(store?.getItem(ACCOUNT) ?? 'null');
    return a && typeof a.uid === 'string' ? a : null;
  } catch {
    return null;
  }
}
const setAccount = (a: Account | null) => (a ? store?.setItem(ACCOUNT, JSON.stringify(a)) : store?.removeItem(ACCOUNT));
const wrapped = (a: Account) => !a.cred || store?.getItem(`fr.notes.wrapped.${a.cred}`) === '1';
const markWrapped = (a: Account) => a.cred && store?.setItem(`fr.notes.wrapped.${a.cred}`, '1');

async function uploadWrap(a: Account, prf: Bytes) {
  const dk = await getKey();
  if (!dk || !a.cred) return;
  await call('PUT', '/wrap', { cred: a.cred, wrapped: await wrapWith(prf, 'prf-wrap', dk) });
  markWrapped(a);
}

// Prefer this device's own Face ID / Touch ID / Windows Hello: no "use a phone" QR dialog.
const HINTS = { hints: ['client-device'] } as Record<string, unknown>;

/** One passkey prompt; returns the PRF secret if the passkey has one. */
async function assert(allow: string[] | null): Promise<{ prf: Bytes | null; finish: () => Promise<{ token: string; uid: string; cred: string }> | null }> {
  let start: { options: Json; state: string } | null = null;
  try {
    start = await call<{ options: Json; state: string }>('POST', '/login/start', {});
  } catch (e) {
    if (!(e instanceof SyncError && e.code === 'offline') || !allow) throw e;
  }
  // Offline: still ask for the passkey (the lock), but there is nothing to check it against.
  const challenge = start ? unb64u(String(start.options.challenge)) : crypto.getRandomValues(new Uint8Array(32));
  let cred: PublicKeyCredential | null;
  try {
    cred = (await navigator.credentials.get({
      publicKey: {
        challenge,
        rpId: location.hostname,
        userVerification: 'required',
        timeout: 120000,
        allowCredentials: allow?.map((id) => ({ id: unb64u(id), type: 'public-key' as const })) ?? [],
        extensions: { prf: { eval: { first: await prfSalt() } } } as AuthenticationExtensionsClientInputs,
        ...HINTS,
      },
    })) as PublicKeyCredential | null;
  } catch (e) {
    throw asSyncError(e);
  }
  if (!cred) throw new SyncError('cancelled');
  const c = cred;
  return {
    prf: prfOut(c),
    finish: () => (start ? call<{ token: string; uid: string; cred: string }>('POST', '/login/finish', { state: start.state, response: credentialJson(c) }) : null),
  };
}

/** Makes a passkey on this device: a new account, or (with a link) one more device of an account. */
async function register(link?: Link, attach = false): Promise<{ account: Account; prf: Bytes | null; prfLater: boolean; wrapped?: string }> {
  if (!passkeysAvailable()) throw new SyncError('no-passkey');
  const { options, state } = await call<{ options: Json; state: string }>('POST', '/register/start', link ? { link: link.id } : attach ? { attach: true } : {});
  const user = options.user as Json;
  let cred: PublicKeyCredential | null;
  try {
    cred = (await navigator.credentials.create({
      publicKey: {
        challenge: unb64u(String(options.challenge)),
        rp: { id: location.hostname, name: 'FormatReader' },
        user: { id: unb64u(String(user.id)), name: String(user.name), displayName: String(user.displayName) },
        pubKeyCredParams: (options.pubKeyCredParams as PublicKeyCredentialParameters[]) ?? [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        attestation: 'none',
        timeout: 120000,
        extensions: { prf: { eval: { first: await prfSalt() } } } as AuthenticationExtensionsClientInputs,
        ...HINTS,
      },
    })) as PublicKeyCredential | null;
  } catch (e) {
    throw asSyncError(e);
  }
  if (!cred) throw new SyncError('cancelled');
  const done = await call<{ token: string; uid: string; cred: string; wrapped?: string }>('POST', '/register/finish', { state, response: credentialJson(cred) });
  setToken(done.token);
  const a: Account = { ...(attach ? account() : null), uid: done.uid, cred: done.cred };
  setAccount(a);
  const prf = prfOut(cred);
  return { account: a, prf, prfLater: !prf && prfEnabled(cred), wrapped: done.wrapped };
}

/** Some browsers give the PRF secret only when a passkey is used: use it once now, so other devices can open the notes. */
async function storeWrap(a: Account, prf: Bytes | null, later: boolean) {
  try {
    if (prf) return await uploadWrap(a, prf);
    if (!later) return;
    if (!a.cred) return;
    const got = await assert([a.cred]);
    const done = await got.finish();
    if (done) setToken(done.token);
    if (got.prf) await uploadWrap(a, got.prf);
  } catch {
    /* not essential: QR links still work */
  }
}

/** First device: a passkey (the account) and a notes key. */
export async function createAccount(): Promise<Account> {
  if (store?.getItem(ACCOUNT)) await signOut(); // a fresh account never reuses an old key
  const r = await register();
  if (!(await getKey())) await setKey(crypto.getRandomValues(new Uint8Array(32)));
  await storeWrap(r.account, r.prf, r.prfLater);
  return r.account;
}

/**
 * "刷脸同步": this device's passkey signs in to its account. 'synced' when the notes key
 * came with it (same passkey via iCloud Keychain / Google), 'needs-link' when this device
 * needs one QR scan, 'none' when this device has no passkey yet.
 */
export async function faceSync(): Promise<'synced' | 'needs-link' | 'none'> {
  if (!passkeysAvailable()) throw new SyncError('no-passkey');
  let got;
  try {
    got = await assert(null);
  } catch (e) {
    if (e instanceof SyncError && e.code === 'cancelled') return 'none';
    throw e;
  }
  let done;
  try {
    done = await got.finish()!;
  } catch (e) {
    if (e instanceof SyncError && e.code === 'unknown-passkey') return 'none';
    throw e;
  }
  setToken(done.token);
  const before = account();
  const a = { uid: done.uid, cred: done.cred };
  if (before && before.uid !== a.uid) await dropKey(); // another account's key must not be reused
  setAccount(a);
  let has = !!(await getKey());
  if (!has && got.prf) {
    const { wraps } = await call<{ wraps: Record<string, string> }>('GET', '/data');
    if (wraps[done.cred]) {
      try {
        await setKey(await unwrapWith(got.prf, 'prf-wrap', wraps[done.cred]));
        markWrapped(a);
        has = true;
      } catch {
        /* another secret: needs a QR scan */
      }
    }
  }
  if (has && got.prf && !wrapped(a)) await uploadWrap(a, got.prf).catch(() => {});
  return has ? 'synced' : 'needs-link';
}

/** After a manual lock: Face ID opens the page again (and signs in again when online). */
export async function unlock(): Promise<void> {
  const a = account();
  if (!a?.cred) throw new SyncError('no-passkey');
  const got = await assert([a.cred]);
  try {
    const done = await got.finish();
    if (done) setToken(done.token);
  } catch (e) {
    if (e instanceof SyncError && e.code === 'unknown-passkey') throw e;
    // The server is unreachable or busy: the lock itself still worked.
  }
  if (got.prf && token && !wrapped(a)) await uploadWrap(a, got.prf).catch(() => {});
}

export const hasKey = async () => !!(await getKey());
export const signedIn = () => !!token;

/** A synced device shows a QR code; the device that scans it joins ("#join=…"). */
export async function offerLink(): Promise<string> {
  const dk = await getKey();
  if (!dk) throw new SyncError('no-key');
  const l = newLink();
  await call('PUT', '/link', { id: l.id, wrapped: await wrapWith(linkKey(l), 'link', dk) });
  return linkUrl('join', l);
}

/** A device that needs the notes shows a QR code; a synced phone scans it and allows it ("#approve=…"). */
export async function askLink(): Promise<{ url: string; link: Link }> {
  const l = newLink();
  await call('POST', '/link/new', { id: l.id });
  return { url: linkUrl('approve', l), link: l };
}
export const linkReady = async (l: Link) => (await call<{ ready: boolean }>('POST', '/link/check', { id: l.id })).ready;

/** The synced phone, after scanning "#approve=…": hands the notes key to the waiting device. */
export async function approveLink(l: Link) {
  const dk = await getKey();
  if (!dk) throw new SyncError('no-key');
  await call('PUT', '/link', { id: l.id, wrapped: await wrapWith(linkKey(l), 'link', dk) });
}

/** The joining device: takes the notes key from the link (adding its own passkey if it has none for this account). */
export async function joinWithLink(l: Link): Promise<void> {
  let w: string | undefined;
  if (account() && token) {
    try {
      w = (await call<{ wrapped: string }>('POST', '/link/take', { id: l.id })).wrapped;
    } catch (e) {
      if (!(e instanceof SyncError && e.code === 'no-link')) throw e;
    }
  }
  let reg: Awaited<ReturnType<typeof register>> | null = null;
  if (!w) {
    if (account()) {
      setAccount(null);
      setToken(null);
      await dropKey();
    }
    reg = await register(l);
    w = reg.wrapped;
  }
  if (!w) throw new SyncError('no-link');
  try {
    await setKey(await unwrapWith(linkKey(l), 'link', w));
  } catch {
    throw new SyncError('no-link');
  }
  if (reg) await storeWrap(reg.account, reg.prf, false);
}

// ------------------------------------------------------------------ a name + two birthdays

/** Same rule as the server: 2–30 letters (any language), digits, _ . - ; not case-sensitive. */
export const normalName = (s: string) => (/^[\p{L}\p{N}_.-]{2,30}$/u.test(s.trim()) ? s.trim().toLowerCase() : null);
const validDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day);

/**
 * The two birthdays (the person who loves you most, the person you love most) → two keys,
 * through PBKDF2 (600,000 rounds, slow to guess): one opens the notes key and never leaves
 * this browser; the other (`auth`) proves who you are to the server, which keeps only its hash.
 */
export async function birthdayKeys(name: string, lovesYou: string, youLove: string, salt: Bytes) {
  const base = await crypto.subtle.importKey('raw', enc.encode(`formatreader-notes|${name}|${lovesYou}|${youLove}`), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600_000 }, base, 512));
  return { key: await aesKey(bits.slice(0, 32)), auth: b64u(bits.slice(32)) };
}
function checkInput(name: string | null, a: string, b: string): asserts name is string {
  if (!name) throw new SyncError('bad-name');
  if (!validDay(a) || !validDay(b)) throw new SyncError('bad-day');
}
/** Name + ONE birthday → a key (for Face ID + name + one birthday: 3 of the 4). */
export async function oneBirthdayKey(name: string, which: 'A' | 'B', day: string, salt: Bytes) {
  const base = await crypto.subtle.importKey('raw', enc.encode(`formatreader-notes-one|${which}|${name}|${day}`), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600_000 }, base, 256));
  return aesKey(bits);
}
async function secretBody(name: string, a: string, b: string, dk: Bytes) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const [{ key, auth }, ka, kb] = await Promise.all([birthdayKeys(name, a, b, salt), oneBirthdayKey(name, 'A', a, salt), oneBirthdayKey(name, 'B', b, salt)]);
  return { name, salt: b64u(salt), auth, wrapped: await seal(key, dk), wrappedA: await seal(ka, dk), wrappedB: await seal(kb, dk) };
}

/** A signed-in account (Face ID) sets or changes its name and birthdays. */
export async function setSecret(nameIn: string, a: string, b: string) {
  const name = normalName(nameIn);
  checkInput(name, a, b);
  const dk = await getKey();
  if (!dk) throw new SyncError('no-key');
  await call('PUT', '/secret', await secretBody(name, a, b, dk));
  const acc = account();
  if (acc) setAccount({ ...acc, name });
}

/** No Face ID on this device: a new account with a name and two birthdays only. */
export async function registerWithSecret(nameIn: string, a: string, b: string): Promise<Account> {
  const name = normalName(nameIn);
  checkInput(name, a, b);
  if (store?.getItem(ACCOUNT)) await signOut();
  const dk = (await getKey()) ?? crypto.getRandomValues(new Uint8Array(32));
  const done = await call<{ token: string; uid: string; name: string }>('POST', '/secret/register', await secretBody(name, a, b, dk));
  await setKey(dk);
  setToken(done.token);
  const acc = { uid: done.uid, name: done.name };
  setAccount(acc);
  return acc;
}

/** Any device: the name and the two birthdays sign in and open the notes. */
export async function signInWithSecret(nameIn: string, a: string, b: string): Promise<Account> {
  const name = normalName(nameIn);
  checkInput(name, a, b);
  const { salt } = await call<{ salt: string }>('POST', '/secret/start', { name });
  const { key, auth } = await birthdayKeys(name, a, b, unb64u(salt));
  const done = await call<{ token: string; uid: string; wrapped: string; name: string }>('POST', '/secret/login', { name, auth });
  let dk: Bytes;
  try {
    dk = await unseal(key, done.wrapped);
  } catch {
    throw new SyncError('wrong-secret');
  }
  const before = account();
  if (before && before.uid !== done.uid) await dropKey();
  await setKey(dk);
  setToken(done.token);
  // Keep this device's passkey if it belongs to the same account.
  const acc = { uid: done.uid, name: done.name, ...(before?.uid === done.uid && before.cred ? { cred: before.cred } : {}) };
  setAccount(acc);
  return acc;
}

/** Signed in with Face ID but without the notes key: the two birthdays open it. */
export async function openWithSecret(a: string, b: string) {
  if ((a && !validDay(a)) || (b && !validDay(b)) || (!a && !b)) throw new SyncError('bad-day');
  const got = await call<{ wrapped: string; salt: string; name: string; wrappedA?: string | null; wrappedB?: string | null }>('POST', '/secret/get', {});
  const salt = unb64u(got.salt);
  const name = got.name;
  try {
    if (a && b) await setKey(await unseal((await birthdayKeys(name, a, b, salt)).key, got.wrapped));
    else {
      // One birthday: only after Face ID / Touch ID (the server gives these keys to passkey sign-ins only).
      const w = a ? got.wrappedA : got.wrappedB;
      if (!w) throw new SyncError(got.wrappedA === undefined ? 'need-both' : 'wrong-secret');
      await setKey(await unseal(await oneBirthdayKey(name, a ? 'A' : 'B', a || b, salt), w));
    }
  } catch (e) {
    throw e instanceof SyncError ? e : new SyncError('wrong-secret');
  }
  const acc = account();
  if (acc) setAccount({ ...acc, name });
}

/** Is this user name in use? (Asked only after the visitor has typed it with both birthdays.) */
export async function nameExists(nameIn: string): Promise<boolean> {
  const name = normalName(nameIn);
  if (!name) throw new SyncError('bad-name');
  try {
    await call('POST', '/secret/start', { name });
    return true;
  } catch (e) {
    if (e instanceof SyncError && e.code === 'no-name') return false;
    throw e;
  }
}

/** After signing in with name + birthdays on a device with Face ID / Touch ID: add its passkey to the account. */
export async function attachPasskey() {
  const r = await register(undefined, true);
  await storeWrap(r.account, r.prf, r.prfLater);
}

export async function signOut() {
  const a = account();
  if (a) store?.removeItem(`fr.notes.wrapped.${a.cred}`);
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
 * Returns the merged notes.
 */
export async function syncNotes(local: Note[]): Promise<Note[]> {
  const dk = await getKey();
  if (!account() || !dk) throw new SyncError('no-key');
  if (!token) throw new SyncError('locked');
  const key = await aesKey(dk);
  for (let attempt = 0; attempt < 4; attempt++) {
    const { ver, blob, token: fresh } = await call<{ ver: number; blob: string | null; token?: string }>('GET', '/data');
    if (fresh) setToken(fresh);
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
