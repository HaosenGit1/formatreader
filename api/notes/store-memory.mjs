/**
 * In-memory storage for the notes API: tests and local development.
 * Same behaviour as store-dynamo.mjs (the one used on AWS).
 *
 * @typedef {{ uid: string, publicKey: string, counter: number, transports: string[] }} Credential
 * @typedef {{
 *   once(key: string, seconds: number): Promise<boolean>,
 *   count(key: string, max: number, seconds: number): Promise<boolean>,
 *   putCredential(id: string, c: Credential): Promise<void>,
 *   getCredential(id: string): Promise<Credential | null>,
 *   setCounter(id: string, n: number): Promise<void>,
 *   getData(uid: string): Promise<{ ver: number, blob: string } | null>,
 *   putData(uid: string, blob: string, expectVer: number): Promise<number>,
 *   getWraps(uid: string): Promise<Record<string, string>>,
 *   putWrap(uid: string, cred: string, wrapped: string): Promise<void>,
 *   putLink(uid: string, id: string, wrapped: string, seconds: number): Promise<void>,
 *   takeLink(uid: string, id: string): Promise<string | null>,
 *   deleteUser(uid: string): Promise<void>,
 * }} Store
 */
import { ApiError } from './handler.mjs';

/** @returns {Store} */
export function memoryStore(now = () => Date.now()) {
  const items = new Map(); // key → { value, until }
  const live = (k) => {
    const it = items.get(k);
    if (it && it.until && it.until < now()) items.delete(k);
    return items.get(k);
  };
  const put = (k, value, seconds) => items.set(k, { value, until: seconds ? now() + seconds * 1000 : 0 });
  const get = (k) => live(k)?.value ?? null;
  return {
    async once(key, seconds) {
      if (live(key)) return false;
      put(key, 1, seconds);
      return true;
    },
    async count(key, max, seconds) {
      const n = (get(key) ?? 0) + 1;
      if (n > max) return false;
      const it = live(key);
      items.set(key, { value: n, until: it?.until || now() + seconds * 1000 });
      return true;
    },
    async putCredential(id, c) {
      if (live(`CRED#${id}`)) throw new ApiError(409, 'exists');
      const mine = [...items.keys()].filter((k) => k.startsWith(`USER#${c.uid}#CRED#`)).length;
      if (mine >= 20) throw new ApiError(429, 'too-many-passkeys');
      put(`CRED#${id}`, { ...c });
      put(`USER#${c.uid}#CRED#${id}`, 1);
    },
    async getCredential(id) {
      const c = get(`CRED#${id}`);
      return c ? { ...c } : null;
    },
    async setCounter(id, n) {
      const c = get(`CRED#${id}`);
      if (c) c.counter = n;
    },
    async getData(uid) {
      return get(`USER#${uid}#DATA`);
    },
    async putData(uid, blob, expectVer) {
      const cur = get(`USER#${uid}#DATA`);
      if ((cur?.ver ?? 0) !== expectVer) throw new ApiError(409, 'conflict');
      put(`USER#${uid}#DATA`, { ver: expectVer + 1, blob });
      return expectVer + 1;
    },
    async getWraps(uid) {
      const out = {};
      for (const k of items.keys()) if (k.startsWith(`USER#${uid}#WRAP#`) && live(k)) out[k.slice(`USER#${uid}#WRAP#`.length)] = get(k);
      return out;
    },
    async putWrap(uid, cred, wrapped) {
      put(`USER#${uid}#WRAP#${cred}`, wrapped);
    },
    async putLink(uid, id, wrapped, seconds) {
      put(`USER#${uid}#LINK#${id}`, wrapped, seconds);
    },
    async takeLink(uid, id) {
      const w = get(`USER#${uid}#LINK#${id}`);
      items.delete(`USER#${uid}#LINK#${id}`);
      return w;
    },
    async deleteUser(uid) {
      for (const k of [...items.keys()]) {
        if (k.startsWith(`USER#${uid}#CRED#`)) items.delete(`CRED#${k.slice(`USER#${uid}#CRED#`.length)}`);
        if (k.startsWith(`USER#${uid}#`)) items.delete(k);
      }
    },
  };
}
