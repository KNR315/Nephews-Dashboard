import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto as crypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { encryptHtml, injectPackage } from '../tools/encrypt-dashboard.mjs';

// Mirrors unlock() in index.html.
async function decrypt(pkg, password) {
  const b = s => Uint8Array.from(Buffer.from(s, 'base64'));
  const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), { name: 'PBKDF2' }, false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', salt: b(pkg.salt), iterations: pkg.iterations, hash: 'SHA-256' },
    baseKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b(pkg.iv) }, key, b(pkg.ciphertext)));
}

const SAMPLE = '<!doctype html><title>Test</title><h1>Nephews ✓</h1>';

test('round-trips with the correct password', async () => {
  const pkg = await encryptHtml(SAMPLE, 'correct horse battery', 1000);
  assert.equal(await decrypt(pkg, 'correct horse battery'), SAMPLE);
});

test('rejects the wrong password', async () => {
  const pkg = await encryptHtml(SAMPLE, 'correct horse battery', 1000);
  await assert.rejects(decrypt(pkg, 'wrong password'));
});

test('uses a fresh salt and IV each run', async () => {
  const a = await encryptHtml(SAMPLE, 'pw-pw-pw-pw-pw', 1000);
  const b = await encryptHtml(SAMPLE, 'pw-pw-pw-pw-pw', 1000);
  assert.notEqual(a.salt, b.salt);
  assert.notEqual(a.iv, b.iv);
});

test('replaces the package in the real index.html and nothing else', async () => {
  const index = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const pkg = await encryptHtml(SAMPLE, 'pw-pw-pw-pw-pw', 1000);
  const out = injectPackage(index, pkg);
  assert.match(out, new RegExp(pkg.ciphertext.slice(0, 40).replace(/[+/]/g, '\\$&')));
  const strip = s => s.replace(/const encryptedPackage = \{.*\};/, '');
  assert.equal(strip(out), strip(index));
});

test('refuses an empty password', async () => {
  await assert.rejects(encryptHtml(SAMPLE, ''), /empty/);
});

test('the lock-screen script and sw.js parse', async () => {
  const { Script } = await import('node:vm');
  const index = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const scripts = [...index.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  assert.equal(scripts.length, 1);
  assert.doesNotThrow(() => new Script(scripts[0]));
  const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  assert.doesNotThrow(() => new Script(sw));
});
