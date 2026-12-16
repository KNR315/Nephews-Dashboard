NDash (Nephews Dynasty Command Center) - how to look after it
=============================================================

What this folder is
-------------------
index.html is the whole app. The dashboard inside it is locked with a password, so the
page can sit on a public website: anyone can download it, but only the password opens it.
The other files help it work as a phone app and offline:
  sw.js                 lets NDash open without an internet connection
  manifest.webmanifest  the app name (NDash) and icon for "Add to Home Screen"
  icons/                the Nephews icons
  tools/                the helper that locks (encrypts) the dashboard
Nothing else needs changing by hand.

What you need once
------------------
- Node.js version 20 or newer (free from nodejs.org). Check with:  node --version
- A terminal (Terminal on a Mac, PowerShell on Windows) opened in this folder.
- The commands below are typed exactly as shown, then Enter. When asked for a password
  nothing appears on screen while you type; that is normal.

Using the app
-------------
1. Open the website address where the folder is published.
2. Type the password and press Unlock. "Show" reveals what you typed; a note appears if
   Caps Lock is on.
3. On a phone: Share (or the browser menu) > Add to Home Screen. It appears as NDash.
4. After 15 minutes with no tap, key press or scroll (time with the app in the background
   counts too), it locks itself and asks for the password again.
5. After one visit with a connection, NDash opens and unlocks offline too.


1. Update the dashboard content
-------------------------------
1. Save the new, unlocked dashboard page in this folder with the exact name
   dashboard.html
2. Run:   node tools/encrypt-dashboard.mjs dashboard.html
   Type the password, then type it again. This locks the new content into index.html and
   updates sw.js so phones know there is a new version.
3. Check it (see section 2).
4. Publish (see section 4). Send both index.html and sw.js.
5. Delete dashboard.html. It is the unlocked dashboard: never email, upload or share it.
   (It is set up so git will not pick it up, but deleting it is safest.)

2. Check the password
---------------------
Run:   node tools/encrypt-dashboard.mjs --check
Type the password. You see "OK: that password unlocks index.html" if it is right, or
"That password does not unlock index.html" if not. This never changes anything, so use it
whenever you are unsure, for example before telling someone the password.

3. Change the password
----------------------
If you still have the latest dashboard.html, skip step 1.
1. Run:   node tools/encrypt-dashboard.mjs --decrypt dashboard.html
   Type the CURRENT password. This recreates the unlocked dashboard as dashboard.html.
   It will not overwrite an existing file. Treat that file like the password itself.
2. Run:   node tools/encrypt-dashboard.mjs dashboard.html
   Type the NEW password twice. Use a long passphrase: 4 or more unrelated words, or at
   least 12 characters.
3. Run:   node tools/encrypt-dashboard.mjs --check
   once with the new password (should say OK) and once with the old one (should fail).
4. Publish (section 4), then delete dashboard.html.
Good to know: anyone who already saved a copy of the old page can still open that copy
with the old password. Changing the password protects future copies only.

4. Publish
----------
The folder is a plain website, so any static host works (GitHub Pages, Netlify, Vercel).
It must be served over https for offline use to work.
- With GitHub: commit the changed index.html and sw.js and push (or merge the pull request)
  to the branch the site is published from. The site updates within a few minutes.
- With Netlify, Vercel or another host: upload the whole folder (or let it rebuild from
  GitHub). Do not upload dashboard.html or any file ending in .plain.html.
Then open the site in a private/incognito window and unlock it to confirm.

5. Troubleshooting: "the app shows the old version"
---------------------------------------------------
NDash always asks the website for the newest version when it has a connection, and keeps
a copy for offline use. So an old version usually means one of these:
1. The phone was offline or on a weak connection. Connect to Wi-Fi, then close NDash
   completely (swipe it away) and open it again while online.
2. The website has not updated yet. Open the address in a private/incognito window. If
   that also shows the old version, the publish step did not finish: check the host
   (on GitHub, the Actions tab or Settings > Pages), and make sure index.html AND sw.js
   were both published.
3. sw.js was not updated. If you changed icons or the manifest, or edited index.html by
   hand instead of with the tool, run:   node tools/encrypt-dashboard.mjs --stamp
   then publish sw.js again. (The automatic checks on GitHub fail with a message saying
   exactly this if it was forgotten.)
4. Still stuck on one device: remove the NDash icon from the home screen, clear the site's
   data in the browser settings (Safari: Settings > Safari > Advanced > Website Data;
   Chrome: Settings > Site settings > All sites), then open the address and add it to the
   home screen again.

Other problems
--------------
- "Incorrect password": check Caps Lock and use Show. Run --check (section 2) to test the
  password on the computer.
- "node: command not found": install Node.js (see "What you need once").
- A tool message says a file "already exists": an unlocked dashboard.html is already here.
  Use it, or delete it and try again.


For developers
--------------
npm test             unit tests, including a check that sw.js's CACHE_VERSION matches
                     index.html, the manifest and the icons (fix with --stamp)
npm run test:e2e     browser test (run npm install and npx playwright install chromium
                     once; set CHROME_PATH to use an installed Chrome instead). It works on
                     a temporary copy with a dummy dashboard and password; the real
                     index.html and sw.js are never touched.
AUTO_LOCK_MS in index.html sets the auto-lock time.

Security note
-------------
The dashboard is encrypted in the browser with AES-256-GCM, using a key made from the
password with PBKDF2 (600,000 rounds). This keeps casual viewers out, but it is not the
same as real user accounts: anyone can download index.html and try passwords offline, so a
long password is the only real protection, everyone with the password sees everything,
and changing the password does not take back copies people already saved.
