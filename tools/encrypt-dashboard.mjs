#!/usr/bin/env node
// Re-encrypts the NDash dashboard into index.html, or checks/recovers it.
//
// Usage:
//   node tools/encrypt-dashboard.mjs path/to/dashboard.html   encrypt into index.html
//   node tools/encrypt-dashboard.mjs --check                  verify a password unlocks index.html
//   node tools/encrypt-dashboard.mjs --decrypt dashboard.html write the plaintext out (keep it private)
//   node tools/encrypt-dashboard.mjs --stamp                  update CACHE_VERSION in sw.js
//
// The password is read from the NDASH_PASSWORD environment variable, or
// prompted for (input hidden) when that variable is not set. A fresh random
// salt and IV are generated on every encryption. --check and --decrypt never
// change index.html. Never commit the plaintext file: `dashboard.html` and
// `*.plain.html` are listed in .gitignore.

import { createHash, webcrypto as crypto } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import readline from 'node:readline';

// OWASP's 2023 guidance for PBKDF2-HMAC-SHA256. The page reads the count from
// the package, so older packages (250,000) still unlock.
export const ITERATIONS = 600_000;
const PACKAGE_LINE = /^([ \t]*)const encryptedPackage = (\{.*\});[ \t]*$/m;

// Plaintext names that .gitignore already excludes.
const IGNORED_PLAINTEXT = /^(dashboard\.html|.+\.plain\.html)$/;

// sw.js's CACHE_VERSION is a hash of the files it precaches, so it changes
// exactly when one of them does and installed copies pick up the new files.
// Encrypting stamps it; `npm test` fails if it is stale.
const CACHE_VERSION_LINE = /^const CACHE_VERSION = '[^']*';$/m;
const PRECACHE_LIST = /^const PRECACHE = \[([\s\S]*?)\];$/m;

export async function cacheVersion(root) {
  const sw = await readFile(path.join(root, 'sw.js'), 'utf8');
  const list = sw.match(PRECACHE_LIST);
  if (!list) throw new Error('Could not find the PRECACHE list in sw.js.');
  const page = sw.match(/^const PAGE = '([^']+)';$/m);
  if (!page || !/\bPAGE\b/.test(list[1])) throw new Error('Could not find PAGE in the PRECACHE list in sw.js.');
  const files = [page[1], ...[...list[1].matchAll(/'([^']+)'/g)].map(m => m[1])].filter(f => f !== './').sort();
  const hash = createHash('sha256');
  for (const file of files) {
    let bytes = await readFile(path.join(root, file));
    // Ignore CRLF vs LF checkouts so the hash is the same on every OS.
    if (!file.endsWith('.png')) bytes = Buffer.from(bytes.toString('utf8').replace(/\r\n/g, '\n'));
    hash.update(file).update('\0').update(bytes).update('\0');
  }
  return `ndash-${hash.digest('hex').slice(0, 12)}`;
}

export function readCacheVersion(swJs) {
  const line = swJs.match(CACHE_VERSION_LINE);
  if (!line) throw new Error("Could not find the `const CACHE_VERSION = '...';` line in sw.js.");
  return line[0].slice("const CACHE_VERSION = '".length, -2);
}

export async function stampServiceWorker(root) {
  const swPath = path.join(root, 'sw.js');
  const sw = await readFile(swPath, 'utf8');
  readCacheVersion(sw);
  const version = await cacheVersion(root);
  await writeFile(swPath, sw.replace(CACHE_VERSION_LINE, `const CACHE_VERSION = '${version}';`));
  return version;
}

const toB64 = bytes => Buffer.from(bytes).toString('base64');
const fromB64 = s => Uint8Array.from(Buffer.from(s, 'base64'));

async function deriveKey(password, salt, iterations, usage) {
  const baseKey = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), { name: 'PBKDF2' }, false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    baseKey, { name: 'AES-GCM', length: 256 }, false, [usage]
  );
}

export async function encryptHtml(html, password, iterations = ITERATIONS) {
  if (!password) throw new Error('Password must not be empty.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, iterations, 'encrypt');
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(html)));
  return {
    version: 1, kdf: 'PBKDF2-SHA256', cipher: 'AES-256-GCM', iterations,
    salt: toB64(salt), iv: toB64(iv), ciphertext: toB64(ciphertext)
  };
}

export function injectPackage(indexHtml, pkg) {
  if (!PACKAGE_LINE.test(indexHtml)) throw new Error('Could not find the `const encryptedPackage = {...};` line in index.html.');
  return indexHtml.replace(PACKAGE_LINE, (_, indent) => `${indent}const encryptedPackage = ${JSON.stringify(pkg)};`);
}

export function extractPackage(indexHtml) {
  const match = indexHtml.match(PACKAGE_LINE);
  if (!match) throw new Error('Could not find the `const encryptedPackage = {...};` line in index.html.');
  return JSON.parse(match[2]);
}

// Same steps as unlock() in index.html. AES-GCM cannot tell a wrong password
// from a damaged package, so both give the same error.
export async function decryptPackage(pkg, password) {
  const key = await deriveKey(password, fromB64(pkg.salt), pkg.iterations, 'decrypt');
  try {
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(pkg.iv) }, key, fromB64(pkg.ciphertext));
    return new TextDecoder().decode(plain);
  } catch {
    throw new Error('That password does not unlock index.html. Nothing was changed.');
  }
}

function promptHidden(question) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = s => { if (s.includes(question)) rl.output.write(s); };
    rl.question(question, answer => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  });
}

const USAGE = `Usage:
  node tools/encrypt-dashboard.mjs path/to/dashboard.html    encrypt into index.html
  node tools/encrypt-dashboard.mjs --check                   check a password unlocks index.html
  node tools/encrypt-dashboard.mjs --decrypt dashboard.html  write the plaintext dashboard out
  node tools/encrypt-dashboard.mjs --stamp                   update CACHE_VERSION in sw.js after changing icons or the manifest`;

function usageError() {
  console.error(USAGE);
  process.exit(2);
}

async function readPassword({ confirm }) {
  if (process.env.NDASH_PASSWORD) return process.env.NDASH_PASSWORD;
  const password = await promptHidden('Dashboard password: ');
  if (confirm && password !== await promptHidden('Repeat password: ')) {
    console.error('Passwords do not match.');
    process.exit(1);
  }
  return password;
}

async function main() {
  const args = process.argv.slice(2);
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const indexPath = path.join(root, 'index.html');

  if (args[0] === '--check') {
    if (args.length !== 1) usageError();
    const pkg = extractPackage(await readFile(indexPath, 'utf8'));
    await decryptPackage(pkg, await readPassword({ confirm: false }));
    console.log(`OK: that password unlocks index.html (${pkg.iterations.toLocaleString()} PBKDF2 iterations). Nothing was changed.`);
    return;
  }

  if (args[0] === '--stamp') {
    if (args.length !== 1) usageError();
    console.log(`sw.js CACHE_VERSION is ${await stampServiceWorker(root)}.`);
    return;
  }

  if (args[0] === '--decrypt') {
    const out = args[1];
    if (args.length !== 2 || out.startsWith('-')) usageError();
    const pkg = extractPackage(await readFile(indexPath, 'utf8'));
    const html = await decryptPackage(pkg, await readPassword({ confirm: false }));
    // 'wx' refuses to overwrite an existing file; 0o600 keeps it private to this user.
    await writeFile(out, html, { flag: 'wx', mode: 0o600 }).catch(err => {
      throw err.code === 'EEXIST' ? new Error(`${out} already exists; refusing to overwrite it.`) : err;
    });
    console.warn([
      '',
      '!!! WARNING: ' + out + ' is the UNENCRYPTED dashboard. Anyone who sees it sees everything.',
      '!!! Do not commit, upload, email or sync it. Delete it as soon as you have re-encrypted.',
      IGNORED_PLAINTEXT.test(path.basename(out))
        ? '!!! Its name is listed in .gitignore, so git will not pick it up.'
        : '!!! Its name is NOT covered by .gitignore. Rename it to dashboard.html or *.plain.html.',
      ''
    ].join('\n'));
    console.log(`Decrypted index.html into ${out}. index.html was not changed.`);
    return;
  }

  if (args.length !== 1 || args[0].startsWith('-')) usageError();
  const source = args[0];
  const password = await readPassword({ confirm: true });
  if (password.length < 12) console.warn('Warning: anyone can download the encrypted page, so a password under 12 characters is easy to guess offline.');
  const html = await readFile(source, 'utf8');
  const pkg = await encryptHtml(html, password);
  await writeFile(indexPath, injectPackage(await readFile(indexPath, 'utf8'), pkg));
  const version = await stampServiceWorker(root);
  console.log(`Encrypted ${source} into index.html (${ITERATIONS.toLocaleString()} PBKDF2 iterations) and set CACHE_VERSION in sw.js to ${version}. Commit both files.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => { console.error(err.message); process.exit(1); });
}
