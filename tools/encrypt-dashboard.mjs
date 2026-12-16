#!/usr/bin/env node
// Re-encrypts the NDash dashboard into index.html.
//
// Usage:
//   node tools/encrypt-dashboard.mjs path/to/dashboard.html
//
// The password is read from the NDASH_PASSWORD environment variable, or
// prompted for (input hidden) when that variable is not set. A fresh random
// salt and IV are generated on every run. Never commit the plaintext file:
// `dashboard.html` and `*.plain.html` are listed in .gitignore.

import { webcrypto as crypto } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import readline from 'node:readline';

// OWASP's 2023 guidance for PBKDF2-HMAC-SHA256. The page reads the count from
// the package, so older packages (250,000) still unlock.
export const ITERATIONS = 600_000;
const PACKAGE_LINE = /^([ \t]*)const encryptedPackage = \{.*\};[ \t]*$/m;

const toB64 = bytes => Buffer.from(bytes).toString('base64');

export async function encryptHtml(html, password, iterations = ITERATIONS) {
  if (!password) throw new Error('Password must not be empty.');
  const enc = new TextEncoder();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(password), { name: 'PBKDF2' }, false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    baseKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']
  );
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(html)));
  return {
    version: 1, kdf: 'PBKDF2-SHA256', cipher: 'AES-256-GCM', iterations,
    salt: toB64(salt), iv: toB64(iv), ciphertext: toB64(ciphertext)
  };
}

export function injectPackage(indexHtml, pkg) {
  if (!PACKAGE_LINE.test(indexHtml)) throw new Error('Could not find the `const encryptedPackage = {...};` line in index.html.');
  return indexHtml.replace(PACKAGE_LINE, (_, indent) => `${indent}const encryptedPackage = ${JSON.stringify(pkg)};`);
}

function promptHidden(question) {
  return new Promise(resolve => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = s => { if (s.includes(question)) rl.output.write(s); };
    rl.question(question, answer => { rl.close(); process.stdout.write('\n'); resolve(answer); });
  });
}

async function main() {
  const source = process.argv[2];
  if (!source) {
    console.error('Usage: node tools/encrypt-dashboard.mjs path/to/dashboard.html');
    process.exit(1);
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const indexPath = path.join(root, 'index.html');
  let password = process.env.NDASH_PASSWORD;
  if (!password) {
    password = await promptHidden('Dashboard password: ');
    const again = await promptHidden('Repeat password: ');
    if (password !== again) { console.error('Passwords do not match.'); process.exit(1); }
  }
  if (password.length < 12) console.warn('Warning: anyone can download the encrypted page, so a password under 12 characters is easy to guess offline.');
  const html = await readFile(source, 'utf8');
  const pkg = await encryptHtml(html, password);
  await writeFile(indexPath, injectPackage(await readFile(indexPath, 'utf8'), pkg));
  console.log(`Encrypted ${source} into index.html (${ITERATIONS.toLocaleString()} PBKDF2 iterations). Bump CACHE_VERSION in sw.js before publishing.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => { console.error(err.message); process.exit(1); });
}
