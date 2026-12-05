# Skeleton Generator v0.1 — implementation scaffold

This directory is **not a working generator yet**. Only the seeded RNG and configuration validator are implemented and tested. Codex should implement the generator incrementally according to [docs/skeleton-generator-v0.1.md](../../docs/skeleton-generator-v0.1.md).

Proposed modules (create only when implemented):
- `grammar.mjs`: hierarchical split, wrap, merge, connect, open, extend operations on an abstract frame.
- `wall-graph.mjs`: rectilinear wall graph, shared junctions, open ends, loops, component/containment data.
- `rasterize.mjs`: normalized graph -> deduplicated integer wall cells on 44×44 grid.
- `repair.mjs`: preserve graph semantics while satisfying map boundary, wall budget and locks.
- `generator.mjs`: orchestrate deterministic stages with diagnostics and trace.
- `metrics.mjs`: closed compartments, open ends, symmetry, nesting, diversity, internal no-deploy holes.
- `edit.mjs`: local operations and locked-region repair.

Existing modules `src/topology.mjs` and `src/layout-contract.mjs` remain the geometry authority for placed objects. Keep `data/catalog.json` as the TH18 editor baseline; TH19 is under `data/th19/`.

No trained VAE, diffusion model, troops, buildings, DPS or UI integration in v0.1. Preserve the generation trace as future training data for a structural VAE.
