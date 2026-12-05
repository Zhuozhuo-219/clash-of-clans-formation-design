# Codex / Agent development guide

## Current repository boundaries

- `data/catalog.json`, `src/catalog.generated.mjs`, `src/layout-contract.mjs` remain **TH18** until a separate explicit version-switching task. Preserve old examples and tests.
- `data/th19/update-2026-11-16.json` is the authoritative **TH19 research delta** within this repo; official patch applies internationally, **CN client parity unverified**.
- `data/th19/catalog.json` and `src/catalog.th19.generated.mjs` are derived artifacts. After editing TH19 delta run `npm run sync:th19`. Do not hand-edit generated modules.
- For TH19 maxed post-merge placement: walls350, air defense5, spring trap10, spiky2, firecracker2, guardian shrine1, ordinary archer tower0, scattershot0. Squad Barracks1 (available from TH8).
- Wall level20 applies to only 150 of 350 wall segments, not all walls.

## First implementation task

Read `docs/skeleton-generator-v0.1.md` and `src/skeleton/README.md`. Implement a seeded, preference-controlled **wall skeleton only**, no buildings or combat AI. Keep abstract hierarchy and wall graph in addition to final wall cells. Use seeded `src/skeleton/prng.mjs`; validate config via `src/skeleton/contracts.mjs`.

Before claiming completion run:
```bash
npm test
npm run test:all-layouts
npm run sync:th19
git diff --exit-code -- data/th19/catalog.json src/catalog.th19.generated.mjs
```
Add specific tests for generator determinism, closed/open structures, budget, bounds and locked-region edits. Do not invent unverified CN combat values or unsupported game layout import links.
