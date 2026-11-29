# Dev plan: core switcher

## Goal

Query and open through Obsidian's built-in Quick Switcher instead of Quick Switcher++, chosen with `--switcher core` or `$QSP_SWITCHER=core` (library: the `switcher` option). Output keeps the same shape (FR-2, FR-14, FR-15), even though the core switcher has no headings, symbols or commands.

Done when:
- the library's `switcher` option takes `"plus" | "core"`, defaulting to `$QSP_SWITCHER`, then `"plus"`; any other value is a `RangeError`
- the CLI's `--switcher <plus|core>` overrides `$QSP_SWITCHER`; an invalid value is a usage error (exit 1)
- with `core`, QS++ doesn't need to be installed and isn't touched
- the QS++-missing error (exit 3) points to `--switcher core`
- all tests pass, and NFR-1 holds for both switchers

## Why

qsp is useless in a vault without Quick Switcher++. The core switcher's matching and ranking still beat anything qsp could reimplement, so it makes a reasonable fallback. It stays an explicit choice: silently switching would change results without the caller knowing, and FR-8's hard failure stays the default.

## Approach

- **Hidden core modal.** Construct the core switcher's `QuickSwitcherModal` directly: `new M(app, switcherPlugin.instance.options)`. This needs no command and no `prototype.open` override, and it works even when the core Quick Switcher plugin is disabled (verified on Obsidian 1.15.1). Cache it on `window.__obsidianQuickswitcherCli` under its own key, and recreate it if the class changes.
- **Same query path.** Set `inputEl.value`, call `updateSuggestions()`, filter the `[null]` placeholder, render each suggestion into a detached element, and open with `onChooseSuggestion`. Only the QS++-specific calls (`exMode.onOpen()`, flushing the debounce) are skipped.
- **Result shape unchanged.** `type` is the core suggestion type (`file`, `alias`, `unresolved`, `bookmark`), and `level` is always `null`. The type labels pass these through as they are.
- **Same layout as QS++.** The core switcher puts a nested file's folder in its title (`Daily/2026-11-12`), while QS++ shows `2026-11-12` with `Daily/` as the note. When a core result's title is exactly the file's path without its extension, it's split the same way: the file name as the title, the folder plus `/` as the note. That way callers that display title and note (the CLI columns, launchers) look the same whichever switcher is used. Other titles stay as rendered.
- **Bridge.** One payload with a `SWITCHER` placeholder, so injection safety and the stateless open stay shared.

## Requirements changes

- FR-8: QS++ is required only with the `plus` switcher.
- New FR-20 for the switcher choice; FR-13 and FR-18 get the flag and the option.

## Steps

1. [x] Fake Obsidian: separate the core modal from a QS++ subclass that has `exMode`
2. [x] Bridge: `core` switcher
3. [x] Library: `switcher` option and `$QSP_SWITCHER`
4. [x] CLI: `--switcher` flag, and a hint in the QS++-missing message
5. [x] Measure: core switcher row
6. [ ] Requirements, design and README updated; plan removed
