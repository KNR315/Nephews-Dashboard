Nephews Dynasty Command Center — Encrypted Web App

App name for mobile home screen: NDash

How to use:
1. Upload this folder to a static web host such as Netlify, Vercel, GitHub Pages, or your own website.
2. Open index.html in the browser.
3. Enter the password. Use "Show" to check what you typed; a hint appears if Caps Lock is on.
4. On mobile, use Share > Add to Home Screen. The app appears as NDash with the Nephews icon.

Offline use:
When served over HTTPS, a service worker (sw.js) caches the lock screen, manifest and icons.
After one online visit, NDash opens and unlocks without a connection. Online visits always
fetch the newest index.html first, so updates still arrive.

Auto-lock:
After 15 minutes without a tap, key press or scroll, or 15 minutes in the background, the
dashboard reloads to the lock screen. Change AUTO_LOCK_MS in index.html to adjust.

Updating the dashboard content:
1. Save the plain dashboard as dashboard.html in this folder. It is git-ignored; never commit it.
2. Run: node tools/encrypt-dashboard.mjs dashboard.html
   (Node 20 or newer. You are asked for the password twice, or set NDASH_PASSWORD.)
   This writes a new encrypted package into index.html with a fresh salt and IV and
   600,000 PBKDF2 iterations.
3. Run: node tools/encrypt-dashboard.mjs --check
   and enter the password again. It confirms the password unlocks index.html and changes nothing.
4. In sw.js, bump CACHE_VERSION (for example ndash-v1 to ndash-v2) so installed copies refresh.
5. Commit index.html and sw.js, then delete dashboard.html.

Checking a password before sharing it:
Run: node tools/encrypt-dashboard.mjs --check
It prints OK if the password unlocks the current index.html, or an error if not. index.html
is never changed.

Changing the password:
Re-encrypting needs the plain dashboard. If you no longer have dashboard.html:
1. Run: node tools/encrypt-dashboard.mjs --decrypt dashboard.html
   and enter the CURRENT password. This writes the UNENCRYPTED dashboard to dashboard.html
   (readable only by you, never overwriting an existing file) and leaves index.html alone.
   Treat that file like the password itself: do not commit, upload, email or sync it.
   Only dashboard.html and *.plain.html are git-ignored, so keep one of those names.
2. Run: node tools/encrypt-dashboard.mjs dashboard.html
   and enter the NEW password twice.
3. Run: node tools/encrypt-dashboard.mjs --check
   with the new password, and once more with the old one to see that it is rejected.
4. Bump CACHE_VERSION in sw.js, commit index.html and sw.js, and publish.
5. Delete dashboard.html.
Anyone who saved the old index.html can still open that copy with the old password, and phones
that used NDash keep the old copy until they next open it online.

Checks:
npm test runs the unit tests. npm run test:e2e runs the browser test (needs npm install and
npx playwright install chromium once; set CHROME_PATH to use an installed Chrome instead). It
encrypts a dummy dashboard with a dummy password in a temporary copy, so index.html is never touched.

Security note:
This uses client-side AES-GCM encryption with PBKDF2 key derivation. It protects the dashboard content from casual viewing, but it is not a replacement for server-side user accounts or business-grade access control.
Anyone can download index.html and try passwords offline, so the password is the only real protection.
Use a long passphrase (at least 12 characters, ideally 4 or more unrelated words). Everyone who has the
password sees everything, and changing it does not revoke copies someone already saved.
