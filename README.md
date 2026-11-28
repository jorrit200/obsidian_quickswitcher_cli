# obsidian-quickswitcher-cli (`qsp`)

Query and open [Quick Switcher++](https://github.com/darlal/obsidian-switcher-plus) results in a running Obsidian, from the terminal or from Node. It uses QS++'s own query syntax (`#` headings, `@` symbols, `>` commands, …) and ranking.

```
qsp "#fleeting"             # list results
qsp --json "fleet"          # JSON output
qsp open "#fleeting" 1      # open result 1 in Obsidian
```

```
$ qsp --limit 3 "#fleeting"
0  file     Fleeting             Templates/Fleeting.md
1  heading  fleeting notes (H1)  Home.md
2  file     sdfs                 Fleeting/
```

## Requirements

- Obsidian ≥1.12 with the CLI enabled, running.
- The Quick Switcher++ plugin (`darlal-switcher-plus`) installed **and enabled** in the vault. Without it, `qsp` exits with code 3.
- Node ≥20 (≥22.18 to run the tests).

## Install / build

```
npm install        # also builds dist/ (prepare script)
npm run build
node dist/bin.js "#fleeting"
```

From another package, as a local dependency: `"obsidian-quickswitcher-cli": "file:../obsidian_quickswitcher_cli"`.

## CLI

```
qsp [options] <query>              list results
qsp open [options] <query> [n]     open result n (default 0)

  --vault <name>      vault name (default $QSP_VAULT or "unbrain")
  --json              JSON output
  --limit <n>         max results (default 50)
  --transport <t>     auto | socket | cli (default auto)
  -h, --help          show this help
```

- Results go to stdout; logs and errors go to stderr, so `--json` output is always parseable.
- `qsp -- open` queries the text "open". Several words are joined: `qsp foo bar` is the same as `qsp "foo bar"`.
- `open` doesn't focus the Obsidian window. That's up to the caller.

Exit codes:

| code | meaning |
| ---- | ------- |
| 0 | ok (including zero results) |
| 1 | usage error |
| 2 | Obsidian unreachable (socket and fallback both failed), or Obsidian reported an error (e.g. unknown vault) |
| 3 | Quick Switcher++ not installed or disabled |
| 4 | index out of range for `open` |

## Library

```ts
import { query, open, QspNotInstalledError, ObsidianUnavailableError } from "obsidian-quickswitcher-cli";

const results = await query("#fleeting", { vault: "unbrain", limit: 20 });
// [{ index: 0, type: "file", title: "Fleeting", note: "Templates/Fleeting.md", path: "Templates/Fleeting.md", level: null }, …]
const opened = await open("#fleeting", 1); // re-runs the query and opens result 1 in the same call
```

Options: `vault`, `transport` (`"auto" | "socket" | "cli"`), `limit`, `log` (receives fallback messages, default `console.error`), `timeoutMs` (default 10000), `socketPath` (default `$QSP_SOCKET`, then Obsidian's socket), `evaluate` (replace the transport, e.g. in tests).

Errors: `QspNotInstalledError` (`.installed` is true if the plugin is only disabled), `ObsidianUnavailableError`, `ObsidianError` (Obsidian answered with an error), `IndexOutOfRangeError`, and `RangeError` for invalid arguments.

## How it works

It writes one JSON line to Obsidian's CLI socket (`$XDG_RUNTIME_DIR/.obsidian-cli.sock`, ~2 ms per query), asking it to `eval` a small script. The script runs a hidden Quick Switcher++ modal and returns its suggestions. If the socket is unavailable, it falls back to the `obsidian` command (~200 ms) and logs that to stderr. The socket protocol is undocumented and may change with Obsidian updates.

See [docs/PLAN.md](docs/PLAN.md) for the design, the protocol, and the deviations found during implementation.

## Development

```
npm test           # typecheck + node:test unit tests (no Obsidian needed)
```
