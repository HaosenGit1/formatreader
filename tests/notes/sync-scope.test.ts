/**
 * Notes sync stays inside the notes page: it talks only to this site's
 * /api/notes, never reaches into FormatReader's file viewer, and encrypts
 * before sending.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { webcrypto } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { birthdayKeys, normalName, readLink, seal, unseal, unwrapWith, wrapWith } from '../../src/notes/sync';

const src = (f: string) => readFileSync(join(process.cwd(), 'src/notes', f), 'utf8');

describe('notes sync scope', () => {
  test('one fetch, to the notes API only', () => {
    const code = src('sync.ts').replace(/^\s*(\/\/|\*).*$/gm, '');
    expect(code.match(/\bfetch\s*\(/g)).toHaveLength(1);
    expect(code).toMatch(/const API = '\/api\/notes';/);
    expect(code).toMatch(/fetch\(API \+ path,/);
  });
  test('notes code never imports the file viewer', () => {
    for (const f of readdirSync(join(process.cwd(), 'src/notes'))) {
      const imports = [...src(f).matchAll(/from '([^']+)'/g)].map((m) => m[1]);
      // Besides its own files: offline voice (speech model runtime, traditional→simplified Chinese).
      for (const i of imports) expect(i, `${f} imports ${i}`).toMatch(/^\.\/|^\.\.\/(style\.css|core\/(dom|i18n|analytics)|offline\/register)$|^@huggingface\/transformers$|^opencc-js\/t2cn$/);
    }
  });
  test('what is sent is the sealed blob, never the notes', () => {
    const code = src('sync.ts');
    expect(code).toMatch(/call\('PUT', '\/data', \{ ver, blob: await seal\(key,/);
  });
  test('the notes page lets data go only to this site', () => {
    const html = readFileSync(join(process.cwd(), 'notes.html'), 'utf8');
    const csp = /Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? '';
    const directive = (name: string) => new RegExp(`(?:^|;)\\s*${name}\\s+([^;]*)`).exec(csp)?.[1].trim();
    expect(directive('connect-src')).toBe("'self'");
    expect(directive('form-action')).toBe("'none'");
  });
});

describe('notes encryption', () => {
  if (!globalThis.crypto?.subtle) (globalThis as { crypto?: unknown }).crypto = webcrypto;
  test('seal / unseal round trip, and a wrong key fails', async () => {
    const raw = crypto.getRandomValues(new Uint8Array(32));
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    const other = await crypto.subtle.importKey('raw', crypto.getRandomValues(new Uint8Array(32)), 'AES-GCM', false, ['encrypt', 'decrypt']);
    const text = new TextEncoder().encode('交电费 · pay the bill');
    const box = await seal(key, text);
    expect(box).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(new TextDecoder().decode(await unseal(key, box))).toBe('交电费 · pay the bill');
    await expect(unseal(other, box)).rejects.toThrow();
  });
  test('wraps open only with the same secret and purpose', async () => {
    const dk = crypto.getRandomValues(new Uint8Array(32));
    const secret = crypto.getRandomValues(new Uint8Array(32));
    const w = await wrapWith(secret, 'prf-wrap', dk);
    expect([...(await unwrapWith(secret, 'prf-wrap', w))]).toEqual([...dk]);
    await expect(unwrapWith(secret, 'link', w)).rejects.toThrow();
    await expect(unwrapWith(crypto.getRandomValues(new Uint8Array(32)), 'prf-wrap', w)).rejects.toThrow();
  });
  test('two birthdays → an opening key and a separate proof; one wrong digit changes both', async () => {
    const salt = new Uint8Array(16);
    const k1 = await birthdayKeys('mama', '1960-03-05', '1988-07-20', salt);
    const k2 = await birthdayKeys('mama', '1960-03-05', '1988-07-20', salt);
    const k3 = await birthdayKeys('mama', '1960-03-05', '1988-07-21', salt);
    expect(k1.auth).toBe(k2.auth);
    expect(k1.auth).not.toBe(k3.auth);
    const box = await seal(k1.key, new Uint8Array([1, 2, 3]));
    expect([...(await unseal(k2.key, box))]).toEqual([1, 2, 3]);
    await expect(unseal(k3.key, box)).rejects.toThrow();
    // swapping the two birthdays is a different secret
    expect((await birthdayKeys('mama', '1988-07-20', '1960-03-05', salt)).auth).not.toBe(k1.auth);
  }, 20000);
  test('names: any language, not case-sensitive', () => {
    expect(normalName(' Xiao_Mi ')).toBe('xiao_mi');
    expect(normalName('张老师')).toBe('张老师');
    expect(normalName('a')).toBeNull();
    expect(normalName('has space')).toBeNull();
  });
  test('QR links carry their secret only in the #fragment', () => {
    expect(readLink('#join=abcdefghijklmnop.qrstuvwxyz012345')).toEqual({ kind: 'join', link: { id: 'abcdefghijklmnop', secret: 'qrstuvwxyz012345' } });
    expect(readLink('#join=bad')).toBeNull();
  });
});
