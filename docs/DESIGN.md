# Design

Two parts: a **transport** that runs JavaScript inside a running Obsidian instance, and a **bridge**, the JavaScript that drives a switcher there: Quick Switcher++ (`plus`, default) or Obsidian's built-in Quick Switcher (`core`). The CLI (`src/cli.ts`) is a thin layer over the library (`src/index.ts`).

```
qsp CLI ─┐
         ├─ library: query/open ─ bridge code ─ transport ─▶ Obsidian (eval) ─▶ QS++ or core modal (hidden)
caller ──┘
```

## Transport (`src/transport.ts`)

Everything goes through Obsidian's built-in CLI command `eval code=<js>`, which evaluates JS in the app and prints `=> <value>` or `Error: <message>`.

### Socket (preferred)

The `obsidian` command is a launcher that starts Electron (~200 ms) only to forward its arguments to the running app over a local socket. qsp talks to that socket directly (~2 ms).

- Path: `$XDG_RUNTIME_DIR/.obsidian-cli.sock` on Linux (the home directory if `XDG_RUNTIME_DIR` is unset), `~/.obsidian-cli.sock` on macOS, and the named pipe `\\.\pipe\obsidian-cli-<username>` on Windows. Override with `socketPath` / `$QSP_SOCKET`.
- Request: one line, `JSON.stringify({ argv, tty: false, cwd }) + "\n"`, where `argv` is what the `obsidian` command would get, e.g. `["vault=<name>", "eval", "code=<js>"]`.
- Response: the command's output, until the server closes the connection.

The protocol is **undocumented**. It was read from Obsidian 1.15.1's main-process code and may change.

### Fallback: the `obsidian` command

If connecting to the socket fails (`ENOENT`, `ECONNREFUSED`, not a socket, …), qsp runs `obsidian vault=<name> eval code=<js>` via `execFile` (no shell). Every fallback is logged.

If the socket fails **after** the request was written (a timeout or reset), only `query` falls back. It's read-only, so repeating it is safe. `open` fails instead, so a slow Obsidian can't open the result twice.

`transport: "socket"` never falls back. `transport: "cli"` skips the socket (and logs that).

### Parsing

`=> <value>` is success, and `Error: <message>` is an eval error. Anything else (`Vault not found.`, `(no output)`) is also an error reported by Obsidian (`ObsidianError`), as opposed to Obsidian being unreachable (`ObsidianUnavailableError`).

### Vault selection

`vault=` is always sent. Without it, Obsidian picks the vault containing the request's working directory, opening that vault if it isn't open yet, else the active vault. That's why a vault is required.

## Bridge (`src/bridge.ts`)

Neither switcher has an API, so the bridge reuses their UI code without showing it. Both use the core `QuickSwitcherModal` class (`app.internalPlugins.getPluginById("switcher").instance.QuickSwitcherModal`), which QS++ extends.

### Getting a modal

**`core`.** Construct the class directly: `new QuickSwitcherModal(app, switcherInstance.options)`. That needs no command and no interception, and it works even when the core Quick Switcher plugin is disabled. It's cached on `window.__obsidianQuickswitcherCli` and recreated if the class changes. QS++ isn't checked or touched.

**`plus`:**

1. **Check the plugin.** `app.plugins.plugins["darlal-switcher-plus"]` (enabled plugins). If it's missing, `app.plugins.manifests[...]` tells "installed but disabled" from "not installed".
2. **Capture a hidden modal.** QS++ extends the core `QuickSwitcherModal`. The bridge temporarily replaces `QuickSwitcherModal.prototype.open` with a function that captures `this`, runs the command `darlal-switcher-plus:switcher-plus:open`, and restores `open` in `finally`. The modal is fully set up but never opened. `modal.exMode.onOpen()` initialises QS++'s session state.
3. **Cache it.** The modal is stored on `window.__obsidianQuickswitcherCli` and reused until the QS++ plugin instance changes (plugin reloaded). Concurrent first calls share one creation promise.

### Querying and opening (both switchers)

1. **Query.** Set `modal.inputEl.value`, call `modal.updateSuggestions()`, then, for QS++, `modal.exMode.debouncedGetSuggestions.run()` to flush headings mode's 250 ms debounce. Read `modal.chooser.values`.
   - With no matches, the core switcher returns `[null]` (its "create note" placeholder), so falsy entries are filtered out.
   - QS++ can throw while rendering its own list (e.g. a recent file outside the vault). If new values were set anyway, the bridge continues. If the values are still the previous query's, it rethrows, so stale results are never returned.
2. **Display text.** Each suggestion is rendered with `modal.renderSuggestion(v, div)` into a detached element, and `.suggestion-title` / `.suggestion-note` are read from it. That way titles match what the switcher shows. One exception keeps both switchers' output alike: the core switcher titles a nested file `Folder/name`, so when a core title equals the file's path without its extension, it's split into `name` (title) and `Folder/` (note), as QS++ shows it.
3. **Open.** In the same eval as the query: `modal.onChooseSuggestion(values[n], new KeyboardEvent("keydown", { key: "Enter" }))`. The index is checked against the full, unlimited list.

### Code injection

The bridge is a template with `__ACTION__`, `__QUERY__`, `__INDEX__`, `__LIMIT__`, `__PLUGIN_ID__` and `__SWITCHER__`. They're replaced in **one** regex pass, with a function replacer and `JSON.stringify` values. Query text therefore can't break out of its string, `$&` isn't expanded, and placeholder-like text in a query isn't substituted.

The modal's `<input>` strips newlines from the query, like typing in QS++ does. Every other character reaches the switcher verbatim.

## CLI (`src/cli.ts`, `src/bin.ts`)

`parseArgs` from `node:util`, with no dependencies. `main(args, io, lib)` returns the exit code and takes injected IO and library, so it's testable without spawning processes. Output formatting is described in [REQUIREMENTS.md](REQUIREMENTS.md) (FR-13–FR-17).

## Tests

`npm test` needs no Obsidian. `test/fake-obsidian.ts` runs the **real** bridge code in `node:vm` against a fake `app`, a fake core modal and a QS++ subclass of it. The transport tests use a real Unix-socket server in a temp dir and a mocked `execFile`.

## Constraints and risks

- The socket protocol (Obsidian) and the modal internals (QS++ and the core switcher) are undocumented. Obsidian changes are absorbed by the fallback. Modal changes surface as errors.
- Only verified on Linux with Obsidian 1.15.1 and QS++ 6.2.0.
