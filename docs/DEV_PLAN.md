# Dev plan: prepare for public release

## Goal

Make the repo fit to publish: no personal data in the code or docs, product docs that describe the current state, and the metadata, license, CI and measurements a public package needs. The repo stays private, and publishing itself isn't part of this phase.

Done when:
- the tests pass on Node 20/22/24 in CI;
- `git grep` finds no personal data (vault name, note titles, local paths);
- the docs are `README.md`, `docs/REQUIREMENTS.md` and `docs/DESIGN.md`, all describing the current state;
- a measurement script reports query latency per transport.

## Why

The project was built for one machine and one vault. A public tool can't silently assume either. Its docs are a build plan with an implementation log, not product documentation.

## Decisions

- **The vault must be configured** (`--vault`, `$QSP_VAULT`, or `vault` in the library options). Without one: a usage error (exit 1) and a `RangeError` in the library. Reason: without `vault=`, Obsidian picks the vault containing the working directory, else the active vault, and **opens** a vault that isn't open yet. That's unpredictable for a CLI.
- License: MIT. Author `jorrit200`. Repository `github.com/jorrit200/obsidian_quickswitcher_cli`.
- History: squashed into one commit with a noreply author **at publish time**, not now.
- CI: GitHub Actions running `npm ci && npm test` on Node 20, 22 and 24. Tests need Node ≥22.18 (TS imports), so Node 20 runs the type check and build only, unless tests can run there.
- Measurements: a script timing `query` per transport (socket, cli) against a running Obsidian. Not part of CI.

## Steps

1. [ ] Remove `docs/GOING_PUBLIC.md` (superseded by this plan).
2. [ ] Require a vault: library, CLI, help text, tests.
3. [ ] Neutral example data in the tests and fakes.
4. [ ] Remove `docs/reference-bridge.ts`.
5. [ ] `docs/REQUIREMENTS.md`: functional and non-functional requirements, product only.
6. [ ] `docs/DESIGN.md`: transport (socket protocol, fallback), the hidden-modal bridge, known constraints.
7. [ ] Remove `docs/PLAN.md`.
8. [ ] `LICENSE` (MIT) and `package.json` metadata.
9. [ ] CI workflow.
10. [ ] Measurement script (`npm run measure`).
11. [ ] README for public users: requirements, the tested versions, an undocumented-internals warning, install, credits, no-affiliation note.
12. [ ] Remove this plan, then open a PR.
