# obsidian-quickswitcher-cli (`qsp`)

Run [Quick Switcher++](https://github.com/darlal/obsidian-switcher-plus) queries against a running [Obsidian](https://obsidian.md) instance from the terminal or from Node, and open the results. It uses Quick Switcher++'s own query syntax and ranking: `#` headings, `@` symbols, `>` commands, and so on. Without Quick Switcher++, `--switcher core` uses Obsidian's built-in Quick Switcher instead. Though I highly recommend installing Quick Switcher++, instead of using that option. [darlal](https://github.com/darlal) did amazing work with this plugin, and much of the value of this project is lost when using the built in switcher.

```
$ qsp --vault notes "#roadmap"
0  file     Roadmap             Projects/Roadmap.md
1  heading  Roadmap 2027 (H2)   Planning.md

$ qsp --vault notes --json "#roadmap"     # JSON instead
$ qsp --vault notes open "#roadmap" 1     # open result 1 in Obsidian
```

```ts
import { query, open } from "obsidian-quickswitcher-cli";

const results = await query("#roadmap", { vault: "notes" });
await open("#roadmap", 1, { vault: "notes" });
```

## Requirements

- Obsidian ≥1.12, running, with its command line interface enabled in the settings.
- The Quick Switcher++ plugin installed **and enabled** in the vault, unless you use `--switcher core`.
- Node ≥20.

Tested on Linux with Obsidian 1.15.1 and Quick Switcher++ 6.2.0. macOS and Windows are supported in the code but untested.

> **Undocumented internals.** Obsidian has no public API for other processes, and Quick Switcher++ has no API at all. qsp talks to Obsidian's CLI socket directly, falling back to the official `obsidian` command if that fails, and drives Quick Switcher++'s own (hidden) switcher. Updates to either can break it. See [docs/DESIGN.md](docs/DESIGN.md).

## Install

```
npm install -g obsidian-quickswitcher-cli
```

Or from a clone: `npm install`, then `node dist/bin.js`.

## CLI

```
qsp [options] <query>              list results
qsp open [options] <query> [n]     open result n (default 0)

  --vault <name>      vault name (required unless $QSP_VAULT is set)
  --json              JSON output
  --limit <n>         max results (default 50)
  --switcher <s>      plus (Quick Switcher++) | core (Obsidian's Quick Switcher)
                      (default $QSP_SWITCHER, else plus)
  --transport <t>     auto | socket | cli (default auto)
  -h, --help          show this help
```

A vault is always required. Without one, Obsidian would pick a vault from the working directory, or open one.

`--switcher core` (or `QSP_SWITCHER=core`) queries Obsidian's built-in Quick Switcher, which works whether or not its core plugin is enabled. Its results have the same shape and layout. They're just what that switcher finds: files, aliases, unresolved links and bookmarks, with no headings, symbols or commands. qsp never falls back to it on its own: with the default `plus`, a missing Quick Switcher++ is an error (exit 3).

Results go to stdout. Logs and errors go to stderr, so `--json` output is always parseable. Several words form one query (`qsp foo bar` = `qsp "foo bar"`), and `qsp -- open` queries the text "open". `open` doesn't focus the Obsidian window.

| exit code | meaning |
|---|---|
| 0 | success, including zero results |
| 1 | usage error, no vault configured, or invalid `$QSP_SWITCHER` |
| 2 | Obsidian unreachable, or Obsidian reported an error (e.g. unknown vault) |
| 3 | Quick Switcher++ not installed or not enabled (`plus` switcher) |
| 4 | `open` index out of range |

## Library

```ts
query(q: string, opts?: Options): Promise<Result[]>
open(q: string, n?: number, opts?: Options): Promise<Result>   // runs the query and opens result n

type Result = { index: number; type: string; title: string; note: string; path: string; level: number | null };
```

Options: `vault` (default `$QSP_VAULT`), `switcher` (`"plus" | "core"`, default `$QSP_SWITCHER`, then `"plus"`), `limit`, `transport` (`"auto" | "socket" | "cli"`), `log` (receives fallback messages, default `console.error`), `timeoutMs` (default 10000), `socketPath` (default `$QSP_SOCKET`, then Obsidian's location), and `evaluate` (replaces the transport, e.g. in tests).

Errors: `RangeError` (no vault, invalid arguments or switcher), `ObsidianUnavailableError`, `ObsidianError`, `QspNotInstalledError` (`.installed` is true when the plugin is only disabled), and `IndexOutOfRangeError`.

## Development

```
npm test                              # type check + unit tests, no Obsidian needed (Node ≥22.18)
QSP_VAULT=<vault> npm run measure     # latency against a running Obsidian instance
```

Requirements: [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md). Design: [docs/DESIGN.md](docs/DESIGN.md).

## License

MIT. Not affiliated with Obsidian or Quick Switcher++. Quick Switcher++ is by [darlal](https://github.com/darlal).
