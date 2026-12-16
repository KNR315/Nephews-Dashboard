import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto as crypto } from 'node:crypto';
import { execFile } from 'node:child_process';
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { cacheVersion, decryptPackage, encryptHtml, extractPackage, injectPackage, readCacheVersion } from '../tools/encrypt-dashboard.mjs';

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

test('extractPackage reads back what injectPackage wrote', async () => {
  const index = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const pkg = await encryptHtml(SAMPLE, 'pw-pw-pw-pw-pw', 1000);
  assert.deepEqual(extractPackage(injectPackage(index, pkg)), pkg);
  assert.equal(await decryptPackage(pkg, 'pw-pw-pw-pw-pw'), SAMPLE);
  await assert.rejects(decryptPackage(pkg, 'nope-nope-nope'), /does not unlock/);
});

// The CLI always works on the index.html next to its own tools/ folder, so run
// a copy in a temp dir and never touch the real index.html.
const run = promisify(execFile);
async function sandbox(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'ndash-tool-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(path.join(dir, 'tools'));
  await copyFile(new URL('../tools/encrypt-dashboard.mjs', import.meta.url), path.join(dir, 'tools/encrypt-dashboard.mjs'));
  for (const f of ['index.html', 'sw.js', 'manifest.webmanifest']) await copyFile(new URL(`../${f}`, import.meta.url), path.join(dir, f));
  await cp(new URL('../icons', import.meta.url), path.join(dir, 'icons'), { recursive: true });
  const cli = (args, password) => run(process.execPath, [path.join(dir, 'tools/encrypt-dashboard.mjs'), ...args],
    { cwd: dir, env: { ...process.env, NDASH_PASSWORD: password } })
    .then(r => ({ code: 0, ...r }), e => ({ code: e.code, stdout: e.stdout, stderr: e.stderr }));
  await writeFile(path.join(dir, 'dashboard.html'), SAMPLE);
  const enc = await cli(['dashboard.html'], 'sandbox-password-1');
  assert.equal(enc.code, 0, enc.stderr);
  await rm(path.join(dir, 'dashboard.html'));
  return { dir, cli, index: () => readFile(path.join(dir, 'index.html'), 'utf8'), sw: () => readFile(path.join(dir, 'sw.js'), 'utf8') };
}

// Installed copies only fetch new files when sw.js changes, so a stale
// CACHE_VERSION would leave phones on the old dashboard.
test('sw.js CACHE_VERSION matches the files it precaches', async () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const expected = await cacheVersion(root);
  const actual = readCacheVersion(await readFile(new URL('../sw.js', import.meta.url), 'utf8'));
  assert.equal(actual, expected,
    `sw.js CACHE_VERSION is ${actual} but index.html, the manifest or an icon changed (expected ${expected}). ` +
    'Run: node tools/encrypt-dashboard.mjs --stamp');
});

test('encrypting stamps a new CACHE_VERSION; --stamp repairs a stale one', async t => {
  const { dir, cli, sw } = await sandbox(t);
  const stamped = readCacheVersion(await sw());
  assert.equal(stamped, await cacheVersion(dir));
  assert.notEqual(stamped, readCacheVersion(await readFile(new URL('../sw.js', import.meta.url), 'utf8')));
  await writeFile(path.join(dir, 'sw.js'), (await sw()).replace(stamped, 'ndash-stale'));
  const ok = await cli(['--stamp'], '');
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(readCacheVersion(await sw()), stamped);
});

test('--check accepts the right password and changes nothing', async t => {
  const { cli, index } = await sandbox(t);
  const before = await index();
  const ok = await cli(['--check'], 'sandbox-password-1');
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(ok.stdout, /OK: that password unlocks index\.html/);
  const bad = await cli(['--check'], 'wrong-password-1');
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /does not unlock/);
  assert.equal(await index(), before);
});

test('--decrypt writes the plaintext, warns, and changes nothing else', async t => {
  const { dir, cli, index } = await sandbox(t);
  const before = await index();
  const out = path.join(dir, 'recovered.plain.html');
  const ok = await cli(['--decrypt', out], 'sandbox-password-1');
  assert.equal(ok.code, 0, ok.stderr);
  assert.equal(await readFile(out, 'utf8'), SAMPLE);
  assert.match(ok.stderr, /WARNING: .*UNENCRYPTED/);
  assert.match(ok.stderr, /listed in \.gitignore/);
  if (process.platform !== 'win32') assert.equal((await stat(out)).mode & 0o777, 0o600);

  const again = await cli(['--decrypt', out], 'sandbox-password-1');
  assert.equal(again.code, 1);
  assert.match(again.stderr, /already exists/);

  const unignored = await cli(['--decrypt', path.join(dir, 'notes.html')], 'sandbox-password-1');
  assert.match(unignored.stderr, /NOT covered by \.gitignore/);

  const bad = await cli(['--decrypt', path.join(dir, 'other.plain.html')], 'wrong-password-1');
  assert.equal(bad.code, 1);
  await assert.rejects(stat(path.join(dir, 'other.plain.html')), { code: 'ENOENT' });
  assert.equal(await index(), before);
});

test('the CLI rejects unknown arguments', async t => {
  const { cli } = await sandbox(t);
  assert.equal((await cli(['--chek'], 'x')).code, 2);
  assert.equal((await cli(['--decrypt'], 'x')).code, 2);
  assert.equal((await cli(['--check', 'extra'], 'x')).code, 2);
});
