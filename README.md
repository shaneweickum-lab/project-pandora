# Project Pandora

Intelligence. Decisions. Consequences. A mobile-first, browser-based AI behavioral simulation laboratory.

Status: Phase 1 simulation foundation plus a results dashboard. Experiments currently run with a clearly
labeled **mock-policy** adapter; local model inference (Phase 3) is not built. See `docs/ROADMAP.txt` and
`docs/ARCHITECTURE.txt`.

```
npm install
npm run dev          # app
npm test             # engine, AI-layer and persistence tests
npm run build && npm run lan   # serve on your Wi-Fi and exchange reports between devices
```
