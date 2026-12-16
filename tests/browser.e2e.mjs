// End-to-end check of the lock screen in a real browser (Chromium via Playwright).
//
// Run with: npm run test:e2e
// It copies the repo to a temp dir, encrypts a dummy dashboard there with a
// dummy password (the real index.html is never touched), serves the copy on
// localhost and checks unlock, a wrong password, offline unlock through the
// service worker and auto-lock. Set CHROME_PATH to use an installed Chrome
// instead of Playwright's own Chromium.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { chromium } from 'playwright';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PASSWORD = 'dummy-e2e-password';

// Declares the same names the lock script uses, to prove its IIFE keeps them apart.
const DASHBOARD = `<!doctype html>
<html><head><meta charset="utf-8"><title>Dummy Dash</title></head>
<body>
  <h1 id="h">Dummy dashboard</h1>
  <img id="icon" src="icons/nephews-icon-192.png" alt="">
  <script>
    const form = 'dashboard form', error = 'dashboard error', button = 1, statusEl = 2;
    let encryptedPackage = null, AUTO_LOCK_MS = 0;
    function unlock() {} function deriveKey() {} function armAutoLock() {}
    document.getElementById('h').dataset.ok = 'yes';
  </script>
</body></html>`;

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png'
};

function serve(root) {
  const server = createServer(async (req, res) => {
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(root, path.normalize(rel));
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(body);
    } catch {
      res.writeHead(404).end('Not found');
    }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const sha = async file => createHash('sha256').update(await readFile(file)).digest('hex');

test('lock screen in a real browser', { timeout: 180_000 }, async t => {
  const realIndexHash = await sha(path.join(repo, 'index.html'));
  const realSwHash = await sha(path.join(repo, 'sw.js'));

  const dir = await mkdtemp(path.join(tmpdir(), 'ndash-e2e-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // Skip any local plaintext dashboard: the copy gets its own dummy one.
  await cp(repo, dir, { recursive: true,
    filter: src => !/[\\/](\.git|node_modules|dashboard\.html|[^\\/]+\.plain\.html)$/.test(src) });
  await writeFile(path.join(dir, 'dashboard.html'), DASHBOARD);
  await promisify(execFile)(process.execPath, [path.join(dir, 'tools/encrypt-dashboard.mjs'), 'dashboard.html'],
    { cwd: dir, env: { ...process.env, NDASH_PASSWORD: PASSWORD } });
  assert.notEqual(await sha(path.join(dir, 'index.html')), realIndexHash, 'the copy was re-encrypted');

  const server = await serve(dir);
  t.after(() => new Promise(resolve => server.close(resolve)));
  // localhost counts as a secure context, so the service worker and Web Crypto work over http.
  const base = `http://localhost:${server.address().port}/`;

  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
  t.after(() => browser.close());
  const context = await browser.newContext();
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  const onLockScreen = () => page.waitForSelector('#unlockForm', { timeout: 15_000 });
  async function unlockWith(password) {
    await page.fill('#password', password);
    await page.click('#unlockBtn');
  }
  async function expectDashboard() {
    await page.waitForFunction(() => document.title === 'Dummy Dash', null, { timeout: 30_000 });
    await page.waitForFunction(() => document.getElementById('icon')?.complete);
    assert.equal(await page.evaluate(() => document.getElementById('h').dataset.ok), 'yes', "dashboard's own script ran");
    assert.ok(await page.evaluate(() => document.getElementById('icon').naturalWidth) > 0, 'icon loaded');
  }

  await page.clock.install();
  await page.goto(base);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  assert.ok(await page.evaluate(() => !!navigator.serviceWorker.controller), 'service worker controls the page');

  await t.test('a wrong password shows the error and keeps the lock screen', async () => {
    await unlockWith('not-the-password');
    await page.waitForSelector('#error.show', { timeout: 30_000 });
    await page.waitForFunction(() => !document.getElementById('unlockBtn').disabled);
    assert.equal(await page.getAttribute('#password', 'aria-invalid'), 'true');
    assert.equal(await page.title(), 'NDash');
  });

  await t.test('the right password opens the dashboard', async () => {
    await unlockWith(PASSWORD);
    await expectDashboard();
  });

  await t.test('offline: the lock screen reloads and unlocks from the service worker cache', async () => {
    await context.setOffline(true);
    await page.reload();
    await onLockScreen();
    await unlockWith(PASSWORD);
    await expectDashboard();
  });

  await t.test('auto-lock after 15 idle minutes, reset by activity', async () => {
    await page.clock.fastForward('10:00');
    assert.equal(await page.title(), 'Dummy Dash', 'still open after 10 idle minutes');
    await page.mouse.click(5, 5);
    await page.clock.fastForward('10:00');
    assert.equal(await page.title(), 'Dummy Dash', 'activity restarted the 15 minutes');
    await page.clock.fastForward('06:00');
    await onLockScreen();
    assert.equal(await page.title(), 'NDash');
  });

  assert.deepEqual(pageErrors, [], 'no uncaught page errors');
  assert.equal(await sha(path.join(repo, 'index.html')), realIndexHash, 'real index.html untouched');
  assert.equal(await sha(path.join(repo, 'sw.js')), realSwHash, 'real sw.js untouched');
});
