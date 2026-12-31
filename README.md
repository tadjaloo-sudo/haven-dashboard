# Haven dashboard page

The owner's private dashboard (decisions D56 and D57). Without signing in, it shows only a sign-in screen.

- Static files only. No personal data, no secret keys, no third-party scripts, fonts or analytics.
- `config.mjs` holds the project's address and its publishable key. Both are made to be public and open nothing without signing in. In the private Haven repo it is empty, and the page shows a made-up day.

Published from the public repo `haven-dashboard` with GitHub Pages. The copy in the private Haven repo (`dashboard/`) is the source; copy every file across except `config.mjs` and `demo.json`. `sw.js` shows nudges and opens the page without internet (D84): after changing a file here, run `npm run offline:build`; `manifest.webmanifest` makes it a home-screen app.
