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
 *   newLink(id: string, seconds: number): Promise<boolean>,
 *   fillLink(id: string, uid: string, wrapped: string, seconds: number): Promise<boolean>,
 *   getLink(id: string): Promise<{ uid?: string, wrapped?: string } | null>,
 *   takeLink(id: string): Promise<{ uid?: string, wrapped?: string } | null>,
 *   peek(key: string): Promise<number>,
 *   getPass(uid: string): Promise<{ name?: string, salt: string, auth?: string, wrapped: string } | null>,
 *   putPass(uid: string, p: { name: string, salt: string, auth: string, wrapped: string }): Promise<void>,
 *   getName(name: string): Promise<string | null>,
 *   claimName(name: string, uid: string): Promise<boolean>,
 *   releaseName(name: string, uid: string): Promise<void>,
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
    async newLink(id, seconds) {
      if (live(`LINK#${id}`)) return false;
      put(`LINK#${id}`, {}, seconds);
      return true;
    },
    async fillLink(id, uid, wrapped, seconds) {
      const it = live(`LINK#${id}`);
      if (it && it.value.uid && it.value.uid !== uid) return false;
      items.set(`LINK#${id}`, { value: { uid, wrapped }, until: it?.until || now() + seconds * 1000 });
      return true;
    },
    async getLink(id) {
      const v = get(`LINK#${id}`);
      return v ? { ...v } : null;
    },
    async takeLink(id) {
      const v = get(`LINK#${id}`);
      items.delete(`LINK#${id}`);
      return v;
    },
    async peek(key) {
      return get(key) ?? 0;
    },
    async getPass(uid) {
      const v = get(`USER#${uid}#PASS`);
      return v ? { ...v } : null;
    },
    async putPass(uid, p) {
      put(`USER#${uid}#PASS`, { ...p });
    },
    async getName(name) {
      return get(`NAME#${name}`);
    },
    async claimName(name, uid) {
      const cur = get(`NAME#${name}`);
      if (cur && cur !== uid) return false;
      put(`NAME#${name}`, uid);
      return true;
    },
    async releaseName(name, uid) {
      if (get(`NAME#${name}`) === uid) items.delete(`NAME#${name}`);
    },
    async deleteUser(uid) {
      const pass = get(`USER#${uid}#PASS`);
      if (pass?.name && get(`NAME#${pass.name}`) === uid) items.delete(`NAME#${pass.name}`);
      for (const k of [...items.keys()]) {
        if (k.startsWith(`USER#${uid}#CRED#`)) items.delete(`CRED#${k.slice(`USER#${uid}#CRED#`.length)}`);
        if (k.startsWith(`USER#${uid}#`)) items.delete(k);
      }
    },
  };
}
