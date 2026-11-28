# obsidian-quickswitcher-cli (`qsp`)

Query and open [Quick Switcher++](https://github.com/darlal/obsidian-switcher-plus) results in a running Obsidian, from the terminal or from Node.

```
qsp "#fleeting"             # list results
qsp --json "fleet"          # JSON output
qsp open "#fleeting" 1      # open result 1 in Obsidian
```

```ts
import { query, open } from "obsidian-quickswitcher-cli";
const results = await query("#fleeting", { vault: "unbrain" });
```

It talks to Obsidian's CLI socket directly (~3 ms), and falls back to the `obsidian` command (logged to stderr) if the socket is unavailable. It requires Obsidian ≥1.12 with the CLI enabled and the Quick Switcher++ plugin installed and enabled; without the plugin it exits with code 3.

See [docs/PLAN.md](docs/PLAN.md) for the design, the socket protocol, output formats and exit codes.

> Status: in development.
