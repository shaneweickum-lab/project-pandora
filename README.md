# Project Pandora

Intelligence. Decisions. Consequences. A mobile-first, browser-based AI behavioral simulation laboratory.

Status: Phase 1 simulation foundation, results dashboard, and Phase 3 local inference (Model Lab, Transformers.js,
benchmark; Node-verified, not yet browser-verified). Experiments run with a clearly labeled **mock-policy**
adapter or a local model. A second scenario, emergency services coordination, is in the Dispatch tab
(docs/EMERGENCY.txt). Personalities can be written and versioned in Lab > Personalities. See `docs/ROADMAP.txt` and
`docs/ARCHITECTURE.txt`.

```
npm install
npm run dev          # app
npm test             # engine, AI-layer and persistence tests
npm run build && npm run lan   # serve on your Wi-Fi and exchange reports between devices
```

## Deploying to Netlify
`netlify.toml` is included (build `npm run build`, publish `dist`, SPA fallback, service-worker headers).
Connect the repo in Netlify (Add new site > Import from Git) and it deploys with no further settings.
Netlify serves static files only: the app, local IndexedDB storage and share-sheet transfer all work over
HTTPS, but the same-network relay (`npm run lan`) is a local tool and is not available on the hosted site.
