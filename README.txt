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
   600,000 PBKDF2 iterations. Changing the password is the same command with a new password.
3. In sw.js, bump CACHE_VERSION (for example ndash-v1 to ndash-v2) so installed copies refresh.
4. Commit index.html and sw.js, then delete or move dashboard.html.
Run the checks with: npm test

Security note:
This uses client-side AES-GCM encryption with PBKDF2 key derivation. It protects the dashboard content from casual viewing, but it is not a replacement for server-side user accounts or business-grade access control.
Anyone can download index.html and try passwords offline, so the password is the only real protection.
Use a long passphrase (at least 12 characters, ideally 4 or more unrelated words). Everyone who has the
password sees everything, and changing it does not revoke copies someone already saved.
