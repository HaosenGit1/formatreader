/**
 * Notes sync stays inside the notes page: it talks only to this site's
 * /api/notes, never reaches into FormatReader's file viewer, and encrypts
 * before sending.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { webcrypto } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { newCode, normalCode, seal, unseal, unwrapWith, wrapWith } from '../../src/notes/sync';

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
      for (const i of imports) expect(i, `${f} imports ${i}`).toMatch(/^\.\/|^\.\.\/(style\.css|core\/(dom|i18n|analytics)|offline\/register)$/);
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
  test('link codes: 16 easy characters, typing mistakes forgiven', () => {
    const c = newCode();
    expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
    expect(normalCode(c.toLowerCase().replace(/-/g, ' '))).toBe(normalCode(c));
    expect(normalCode('O0-Il')).toBe('0011');
  });
});
