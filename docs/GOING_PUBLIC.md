# Going public: checklist

The repo is private for now. Before making it public (and optionally publishing to npm):

## Personal data

- [ ] **Default vault `unbrain`** (`src/index.ts` `DEFAULT_VAULT`, README, PLAN, CLI help, `test/index.test.ts`). Remove it. Leaving out `vault=` makes the Obsidian CLI target the active vault, which is a better default. Keep `--vault` / `$QSP_VAULT`, and set `QSP_VAULT=unbrain` locally instead.
- [ ] **Real note titles as example data** (`Fleeting`, `Templates/Fleeting.md`, `fleeting notes`, `Home.md`, `sdfs`, `QuickAdd: Fleeting`) in README, PLAN and the tests/fakes. Replace them with neutral examples (`Daily notes`, `Projects/Roadmap.md` …).
- [ ] **`docs/PLAN.md`** is an internal plan: it mentions the Vicinae extension, a local path in deviation 4, and the user's setup. Either rewrite it as a neutral `docs/DESIGN.md` (protocol, bridge approach, deviations), or drop it.
- [ ] **`docs/reference-bridge.ts`** is the old prototype (`window.__vicinaeQsp`). Delete it; `src/bridge.ts` replaces it.
- [ ] **Git history** contains all of the above, plus `Claude-Session:` links to private sessions and the author email `jorritdehaan200@gmail.com` in every commit. Either accept that, or start the public repo from a squashed history (`git checkout --orphan public && git commit`) with an author email you're fine publishing (e.g. the GitHub noreply address).

## Project metadata

- [ ] Add a `LICENSE` file. `package.json` says MIT, but there's no license text.
- [ ] `package.json`: `author`, `repository`, `homepage`, `bugs`, `keywords` (obsidian, quick-switcher, cli). Check `"files": ["dist"]` still covers what should ship.
- [ ] Settle on a version (`0.1.0` → first public tag) and add a CHANGELOG, or GitHub releases.

## README for strangers

- [ ] Requirements and what was tested: Obsidian ≥1.12 with the CLI enabled (tested 1.15.1), Quick Switcher++ (tested 6.2.0), Node ≥20, **Linux only tested**. Windows (named pipe) and macOS paths exist in the code but are untested.
- [ ] A clear warning: this uses an **undocumented** Obsidian socket protocol and **Quick Switcher++ internals**, so either can break with updates. The CLI fallback covers protocol changes; plugin changes surface as errors.
- [ ] Install instructions (`npm i -g obsidian-quickswitcher-cli`, or from git) and a short "how it works".
- [ ] Credit and link Quick Switcher++ (darlal); say this project isn't affiliated with Obsidian or Quick Switcher++.

## Quality

- [ ] CI: a GitHub Actions workflow running `npm ci && npm test` on Node 20/22/24. Tests need no Obsidian.
- [ ] Decide whether running tests needs Node ≥22.18 (TS imports); document it or relax it.

## npm (optional)

- [ ] The name `obsidian-quickswitcher-cli` is free on npm (checked 2026-11-28).
- [ ] `npm publish --dry-run`: check the tarball contains only `dist/`, README, LICENSE and package.json.
- [ ] `prepare` builds on install from git, so `prepublishOnly` should run `npm test`.
