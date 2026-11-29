# Requirements

`qsp` runs [Quick Switcher++](https://github.com/darlal/obsidian-switcher-plus) (QS++, plugin id `darlal-switcher-plus`) queries against a running Obsidian instance from outside the app, and opens results. Optionally it uses Obsidian's built-in Quick Switcher instead (the core switcher), for vaults without QS++. It ships as a CLI and as a Node library.

## External constraints

- Obsidian exposes no API to other processes except its built-in CLI (Obsidian ≥1.12, enabled in settings): the `obsidian` command, which forwards to the running app over a local socket. qsp must go through that interface. The socket's wire format is Obsidian's, not ours.
- Neither QS++ nor the core Quick Switcher has a public API. Query parsing, ranking and opening behaviour must be reused from the switchers themselves, not reimplemented.

## Functional requirements

### Core behaviour

- **FR-1 Query.** Given a vault and a query string, qsp returns the results the selected switcher (FR-20) would show for that exact input in that vault, in the same order. With QS++ that includes all of its modes and syntax (`#` headings, `@` symbols, `>` commands, …).
- **FR-2 Result shape.** Each result has `index` (0-based position in the list), `type` (the switcher's suggestion type: for QS++ e.g. `file`, `headingsList`, `commandList`; for the core switcher `file`, `alias`, `unresolved` or `bookmark`), `title` and `note` (the display text the switcher shows), `path` (vault-relative file path, `""` if none) and `level` (heading level 1–6 for heading results, else `null`). The shape is the same for both switchers. Where the core switcher shows a nested file's folder in its title (`Daily/2026-11-12`), qsp lays it out like QS++: the file name as `title` and the folder (`Daily/`) as `note`.
- **FR-3 No matches is success.** A query with no matches returns an empty list and is not an error.
- **FR-4 Limit.** At most `limit` results are returned (default 50, must be a positive integer).
- **FR-5 Open.** Given a vault, a query and `n` (default 0), qsp opens the `n`th result exactly as choosing it in the switcher would, and returns that result. Query and open happen in one operation, independent of any earlier call.
- **FR-6 No UI side effects from querying.** A query shows nothing in Obsidian and changes no visible state. Only open changes state (whatever choosing the result does in the switcher). Open does not focus or raise the Obsidian window.
- **FR-7 Explicit vault.** Every operation targets an explicitly configured vault: the `vault` option or `--vault`, else `$QSP_VAULT`. Without one, qsp fails before contacting Obsidian. qsp never lets Obsidian pick the vault.
- **FR-8 QS++ required for the QS++ switcher.** With the `plus` switcher, if QS++ isn't installed in the vault, or is installed but disabled, the operation fails with an error saying which, and nothing else is attempted. qsp never silently falls back to the core switcher. The CLI's error message points to `--switcher core`. The `core` switcher doesn't need QS++ and doesn't touch it.
- **FR-9 Errors are distinguishable.** Callers can tell apart: no vault configured / invalid arguments; Obsidian unreachable; Obsidian reached but reporting an error (e.g. unknown vault); QS++ missing or disabled; open index out of range (which opens nothing).
- **FR-10 Fallback is reported.** If qsp can't use its preferred way of reaching Obsidian and falls back to another, every fallback is reported on the log channel (stderr for the CLI, the `log` callback for the library). A failed fallback is an "Obsidian unreachable" error.
- **FR-11 Bounded waiting.** Every attempt to reach Obsidian is bounded by a timeout (default 10 s, configurable in the library). Hitting it is an "Obsidian unreachable" error.
- **FR-12 No double open.** An open is never executed twice, even when a fallback happens after Obsidian may already have received the request.
- **FR-20 Switcher choice.** The switcher is `plus` (QS++) or `core` (Obsidian's built-in Quick Switcher): the `switcher` option or `--switcher`, else `$QSP_SWITCHER`, else `plus`. Any other value, including from `$QSP_SWITCHER`, is a usage error (`RangeError` in the library), raised before contacting Obsidian. The core switcher works whether or not the core Quick Switcher plugin is enabled.

### CLI

```
qsp [options] <query>              list results
qsp open [options] <query> [n]     open result n (default 0)

  --vault <name>      vault name (required unless $QSP_VAULT is set)
  --json              JSON output
  --limit <n>         max results (default 50)
  --switcher <s>      plus | core (default $QSP_SWITCHER, else plus)
  --transport <t>     auto | socket | cli (default auto)
  -h, --help          show usage on stdout, exit 0
```

- **FR-13 Arguments.** Several positionals are joined with single spaces into one query. `open` is the subcommand only as the first positional before `--`; `qsp -- open` queries the text "open". For `open`, a trailing non-negative integer positional is `n`. `--limit` with `open` is a usage error.
- **FR-14 Human output.** One line per result on stdout: index, short type label (`file`, `heading`, `command`, …), title (with ` (Hn)` for headings), and note (or path if the note is empty), in aligned columns. Colour only when stdout is a TTY and `NO_COLOR` is unset. No matches prints nothing on stdout and `qsp: no results` on stderr. A successful open prints `opened <type> <title>  <path>`.
- **FR-15 JSON output.** With `--json`, stdout contains only a JSON array of results (FR-2) for a query, or the single opened result for `open`. No matches is `[]`.
- **FR-16 Streams.** Results go only to stdout. Logs, warnings and errors go only to stderr. On failure, stdout is empty.
- **FR-17 Exit codes.**

  | code | meaning |
  |---|---|
  | 0 | success, including zero results |
  | 1 | usage error: bad arguments, no vault configured, invalid `$QSP_SWITCHER` |
  | 2 | Obsidian unreachable, or Obsidian reported an error |
  | 3 | QS++ not installed or not enabled (`plus` switcher) |
  | 4 | `open` index out of range |

### Library

```ts
query(q: string, opts?: Options): Promise<Result[]>
open(q: string, n?: number, opts?: Options): Promise<Result>
```

- **FR-18 Options.** `vault`, `switcher` (`"plus" | "core"`, FR-20), `limit`, `transport` (`"auto" | "socket" | "cli"`), `log` (default `console.error`), `timeoutMs`, `socketPath` (default `$QSP_SOCKET`, then Obsidian's location), and `evaluate` (replaces the transport, for tests and custom transports).
- **FR-19 Typed errors.** Failures reject with: `RangeError` (no vault, invalid `switcher`, `limit` or `n`), `ObsidianUnavailableError`, `ObsidianError`, `QspNotInstalledError` (`.installed` is true when the plugin is disabled), and `IndexOutOfRangeError` (`.index`, `.count`). Each error class has a stable `.code`.

## Non-functional requirements

| ID | Requirement | Importance | Target | Expected (first draft) | Measured by |
|---|---|---|---|---|---|
| NFR-1 | Query latency, library, in-process, warm, either switcher | must | ≤ 10 ms median | 3–5 ms | `QSP_VAULT=<vault> npm run measure` |
| NFR-2 | CLI end-to-end latency, `qsp <query>` | should | ≤ 50 ms median | 60–75 ms (Node startup alone is 40–50 ms) | `npm run measure` (cli process) |
| NFR-3 | Latency when falling back to the `obsidian` command | nice-to-have | ≤ 300 ms | ~300 ms (Electron startup per call) | `npm run measure` (transport cli) |
| NFR-4 | Runtime dependencies | should | none | none | `package.json` |
| NFR-5 | Platforms | Linux: must; macOS, Windows: nice-to-have | Linux, macOS, Windows | Linux only verified | manual |
| NFR-6 | Supported versions | must | Node ≥20; Obsidian ≥1.12 with CLI enabled; current QS++ | tested: Node 24, Obsidian 1.15.1, QS++ 6.2.0 | manual |
