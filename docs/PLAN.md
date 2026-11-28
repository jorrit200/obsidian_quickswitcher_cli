# Plan of record: `qsp`, the Quick Switcher++ CLI and library

## Goal

Run [Quick Switcher++](https://github.com/darlal/obsidian-switcher-plus) queries (plugin id `darlal-switcher-plus`) against a **running** Obsidian from outside the app, and open a result, with QS++'s own query syntax (`#` headings, `@` symbols, `>` commands, …) and ranking.

One TypeScript package that is both:

- **a library** (`import { query, open } from "obsidian-quickswitcher-cli"`), used by the Vicinae extension `~/projects/vicinae-extensions/obsidian-switcher` in-process with no subprocess per query;
- **a CLI** `qsp` (`bin` entry in `package.json`), run with Node.

Decision: TypeScript only. Node startup (~20 ms) is acceptable. If it ever isn't, `bun build --compile` or a Rust rewrite can come later. Both are non-goals now.

## How it talks to Obsidian

### Primary: the CLI socket (no Electron)

Obsidian ≥1.12 has a built-in CLI. `/usr/bin/obsidian` is a shell script that boots Electron (`electron43 app.asar`, ~190 ms) only to forward the call to the running app over a Unix socket. We talk to that socket directly (~3 ms round trip).

Protocol (read from `~/.config/obsidian/obsidian-1.15.1.asar`, the main-process code around `.obsidian-cli.sock`):

- Path: `${XDG_RUNTIME_DIR || homedir}/.obsidian-cli.sock` (Linux). macOS uses the homedir; Windows uses the named pipe `\\.\pipe\obsidian-cli-<username>`. Only Linux needs to work, but keep the path logic in one function.
- Connect, then write one line: `JSON.stringify({ argv, tty: false, cwd: process.cwd() }) + "\n"`. Here `argv` is what you'd pass to `obsidian`, e.g. `["vault=unbrain", "eval", "code=<js>"]`.
- Read stdout data until the server ends the connection. Output for `eval` is `=> <value>\n` on success, or `Error: <message>\n` on failure.

This protocol is **undocumented and may change** with Obsidian updates. That's why there's a fallback.

### Fallback: the `obsidian` command

If the socket is missing or the connection fails (`ENOENT`, `ECONNREFUSED`, …), run `obsidian vault=<v> eval code=<js>` (via `execFile`, no shell) and parse the same output.

- **Log every fallback** to stderr (library: through a logger hook, default `console.error`), e.g. `qsp: socket unavailable (ENOENT /run/user/1000/.obsidian-cli.sock), falling back to obsidian CLI`.
- If the fallback also fails, fail hard. A typical cause is that Obsidian isn't running.
- Make the transport injectable (`transport: "auto" | "socket" | "cli"`) so tests and users can force either one.

## What runs inside Obsidian

See `docs/reference-bridge.ts`, the working implementation from the Vicinae extension. Port it, keeping its behaviour:

1. Get the QS++ modal **without showing it**: temporarily replace `app.internalPlugins.getPluginById("switcher").instance.QuickSwitcherModal.prototype.open` with a function that captures `this`, run `app.commands.executeCommandById("darlal-switcher-plus:switcher-plus:open")`, restore `open` in `finally`. Call `modal.exMode.onOpen()` once.
2. Cache the modal on `window` and reuse it across calls.
3. Query: set `modal.inputEl.value`, call `modal.updateSuggestions()`, then `modal.exMode.debouncedGetSuggestions?.run?.()` (headings mode is debounced 250 ms). Read `modal.chooser.values`.
4. **Filter out falsy entries.** With no matches the core switcher returns `[null]` (its "create note" placeholder). No results is a normal outcome, not an error.
5. Display text: render each suggestion with `modal.renderSuggestion(v, div)` into a detached `div`, then read `.suggestion-title` / `.suggestion-note`. Also return `type`, `file.path`, and heading `level`.
6. Code is injected as a string. Insert values only with `JSON.stringify`, and use function replacers (`.replace(x, () => …)`) so `$&` in user text isn't expanded.

### Changes from the reference

- **Stateless open.** `open(query, n)` re-runs the query and chooses result `n` in the **same** eval. Don't rely on "result n of the last query" stored in Obsidian, which breaks when two clients use it.
- **Hard failure if QS++ is missing.** Before anything else, check `app.plugins.plugins["darlal-switcher-plus"]` (installed **and** enabled). If it's absent, return a distinct error (e.g. `{ error: "QSP_NOT_INSTALLED" }`). The CLI then exits with code 3 and a clear message; the library throws a typed `QspNotInstalledError`.
- `open` must not focus windows; that's the caller's job (the Vicinae extension does a Hyprland focus). Opening via `onChooseSuggestion` with a synthetic `KeyboardEvent("keydown", { key: "Enter" })` is fine.
- Results limit is configurable (default 50).

## Library API (sketch)

```ts
export type Result = { index: number; type: string; title: string; note: string; path: string; level: number | null };
export type Options = { vault?: string; transport?: "auto" | "socket" | "cli"; limit?: number; log?: (msg: string) => void; timeoutMs?: number };

export function query(q: string, opts?: Options): Promise<Result[]>;
export function open(q: string, index?: number, opts?: Options): Promise<Result>; // returns the opened item
export class QspNotInstalledError extends Error {}
export class ObsidianUnavailableError extends Error {}
```

The vault defaults to `$QSP_VAULT`, then `unbrain`.

## CLI

```
qsp [options] <query>              list results
qsp open [options] <query> [n]     open result n (default 0)

  --vault <name>      vault name (default $QSP_VAULT or "unbrain")
  --json              JSON output
  --limit <n>         max results (default 50)
  --transport <t>     auto | socket | cli (default auto)
```

Human output: one line per result, simple and aligned, e.g.

```
0  file     Fleeting                Templates/
1  heading  fleeting notes (H1)     Home.md
```

No colours when stdout isn't a TTY. `--json` prints the `Result[]` (or the opened `Result`) and nothing else. Logs and errors always go to **stderr**, so `--json` output stays parseable.

Exit codes: `0` ok (including zero results), `1` usage error, `2` Obsidian unreachable (socket and fallback both failed), `3` QS++ not installed or disabled, `4` index out of range for `open`.

## Project layout

```
package.json        name obsidian-quickswitcher-cli, "type": "module", bin { qsp }, exports, scripts build/test
tsconfig.json
src/index.ts        public API
src/transport.ts    socket + CLI fallback
src/bridge.ts       JS payload run in Obsidian
src/cli.ts          arg parsing, output formatting
test/               unit tests (node:test) for transport parsing, output formatting, injection safety
docs/PLAN.md        this file
README.md           usage
```

Build with `tsc` to `dist/`. Minimal dependencies: no CLI framework needed (`node:util` `parseArgs`).

## Testing

- Unit tests mock the transport (no Obsidian needed).
- Manual and integration checks against the real running Obsidian (vault `unbrain`) are fine for `query`: it's read-only. **Don't run `open` against the real vault during automated work beyond a single smoke test**, because it changes the user's open note.
- Verify: zero-result queries (`zzqxjv`, `#zzqxjv`) return `[]` with exit 0; queries with quotes, backslashes, `$&`, newlines; forced `--transport cli` logs the fallback; a bogus socket path triggers the fallback.

## Later (not now)

- Switch the Vicinae extension to `import { query, open } from` this package (local `file:` dependency) instead of its own `bridge.ts`.
- Optional "create note" result when there are no matches.
- Bun single binary or Rust rewrite if startup time matters.

## Deviations

Found during implementation (2026-11-28, against Obsidian 1.15.1 and Quick Switcher++ 6.2.0).

1. **Obsidian-reported errors are exit 2 and get their own class.** The protocol has outputs the plan doesn't cover. An unknown vault returns `Vault not found.` (no `=> `/`Error: ` prefix), and a value-less eval returns `(no output)`. These, plus `Error: …` from the eval, throw `ObsidianError`. The CLI exits 2 for them, like for "unreachable", since the vault can't be reached either way. `open` with a bad index throws `IndexOutOfRangeError` (exit 4).
2. **Fallback after the request was sent is limited to `query`.** Connect errors (`ENOENT`, `ECONNREFUSED`, not a socket, …) always fall back. If the socket fails *after* the request was written (timeout, reset), only `query` (read-only) falls back. `open` fails with exit 2 instead, so a slow Obsidian can't open the note twice. `--transport cli` also logs a line ("transport=cli, using obsidian CLI…").
3. **Extra options.** `socketPath` (and `$QSP_SOCKET`) overrides the socket path. Overriding `XDG_RUNTIME_DIR` to fake a bogus socket would also change where the fallback `obsidian` command looks, so that isn't a safe test method. There's also `evaluate` (replaces the transport: for tests and custom transports) and the test hooks `connect` and `execFile`.
4. **QS++ can throw while rendering its (hidden) list.** With an empty query, the recent-files list contained a file outside the vault (`file:/home/…/README.md`, `parent === null`). QS++'s `renderPath` throws on it inside `updateSuggestions()`, after `chooser.values` was set. The bridge catches the error and continues if new values were set. It rethrows if the values are still the previous query's array, so stale results are never returned. The per-result `renderSuggestion` was already wrapped in `try/catch`, as in the reference.
5. **Newlines in queries are stripped.** `inputEl` is an `<input>`, whose value sanitisation removes line breaks (`"a\nb"` becomes `"ab"`). The same happens when typing in QS++, so this is left alone. All other characters (quotes, backslashes, `$&`, backticks, `${}`, `__PLACEHOLDER__` text, U+2028) reach the modal verbatim (verified against the real app).
6. **Placeholder substitution is a single regex pass** (`/__(ACTION|QUERY|INDEX|LIMIT|PLUGIN_ID)__/g` with a function replacer). The reference's sequential `.replace` calls would let a query containing `__INDEX__` capture a later placeholder.
7. **Layout additions.** `src/errors.ts` (error classes) and `src/bin.ts` (the `bin` entry, `dist/bin.js`). `src/cli.ts` exports `main(args, io, lib)`, so it's testable without spawning processes. The tests use `test/fake-obsidian.ts`, which runs the real bridge payload in `node:vm` against a fake `app`.
8. **Human output details.** QS++ types are shortened (`headingsList` → `heading`, `commandList` → `command`). Heading levels show as `(H1)`. The last column is `note`, or `path` if the note is empty. The title column is padded to at most 48 characters. Longer titles overflow, never truncated. Colours (TTY only, `NO_COLOR` respected) are dim index/note and cyan type. Zero results print `qsp: no results` on **stderr** (stdout stays empty; `--json` prints `[]`).
9. **CLI argument details.** Several positionals are joined with spaces (`qsp foo bar` = `qsp "foo bar"`). For `open`, a trailing integer positional is `n`. Use `qsp -- open` to query the literal text "open" (or a query starting with `-`). `--limit` with `open` is a usage error. `open`'s index is checked against the full, unlimited result list.
10. **Modal cache** lives at `window.__obsidianQuickswitcherCli`, separate from the Vicinae extension's `__vicinaeQsp`. It is reset when the QS++ plugin instance changes (plugin reloaded). Concurrent first calls share one modal-creation promise.
11. **Tooling.** `npm i -D typescript` installed TypeScript 7.0. Source files import each other with `.ts` extensions (`rewriteRelativeImportExtensions`), so the tests run straight from `src/` with Node's type stripping (`node --test`, Node ≥22.18). `dist/` needs Node ≥20.
