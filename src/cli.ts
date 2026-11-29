import { parseArgs } from "node:util";
import { IndexOutOfRangeError, ObsidianError, ObsidianUnavailableError, QspNotInstalledError } from "./errors.ts";
import { DEFAULT_LIMIT, open, query, SWITCHERS, type Options, type Result, type SwitcherKind } from "./index.ts";
import type { TransportKind } from "./transport.ts";

export const EXIT = { OK: 0, USAGE: 1, UNAVAILABLE: 2, QSP_NOT_INSTALLED: 3, INDEX_OUT_OF_RANGE: 4 } as const;

export const USAGE = `usage:
  qsp [options] <query>              list results
  qsp open [options] <query> [n]     open result n (default 0)

options:
  --vault <name>      vault name (required unless $QSP_VAULT is set)
  --json              JSON output
  --limit <n>         max results (default ${DEFAULT_LIMIT})
  --switcher <s>      plus (Quick Switcher++) | core (Obsidian's Quick Switcher)
                      (default $QSP_SWITCHER, else plus)
  --transport <t>     auto | socket | cli (default auto)
  -h, --help          show this help

exit codes: 0 ok (also for zero results), 1 usage error, 2 Obsidian unreachable or
reported an error, 3 Quick Switcher++ not installed or disabled, 4 index out of range`;

export type Io = {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  /** Use colours on stdout (TTY and NO_COLOR unset). */
  color: boolean;
};

export type Command =
  | { kind: "help" }
  | { kind: "query"; query: string; json: boolean; opts: Options }
  | { kind: "open"; query: string; index: number; json: boolean; opts: Options };

export class UsageError extends Error {}

const TRANSPORTS: readonly TransportKind[] = ["auto", "socket", "cli"];

function parseIntArg(name: string, s: string, min: number): number {
  if (!/^\d+$/.test(s) || Number(s) < min) throw new UsageError(`${name} must be an integer >= ${min}, got "${s}"`);
  return Number(s);
}

/** Parse CLI arguments (without node and script path). Throws UsageError. */
export function parseCommand(args: string[]): Command {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      strict: true,
      tokens: true,
      options: {
        vault: { type: "string" },
        json: { type: "boolean" },
        limit: { type: "string" },
        transport: { type: "string" },
        switcher: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
  const { values, tokens } = parsed;
  if (values.help) return { kind: "help" };

  // "open" is the subcommand only as the first positional before any "--" (so `qsp -- open` queries "open").
  const positionals: { value: string; afterTerminator: boolean }[] = [];
  let afterTerminator = false;
  for (const t of tokens) {
    if (t.kind === "option-terminator") afterTerminator = true;
    else if (t.kind === "positional") positionals.push({ value: t.value, afterTerminator });
  }
  const isOpen = positionals.length > 0 && positionals[0]!.value === "open" && !positionals[0]!.afterTerminator;
  const rest = (isOpen ? positionals.slice(1) : positionals).map((p) => p.value);

  const opts: Options = {};
  if (values.vault !== undefined) {
    if (!values.vault) throw new UsageError("--vault must not be empty");
    opts.vault = values.vault;
  }
  if (values.transport !== undefined) {
    if (!TRANSPORTS.includes(values.transport as TransportKind)) {
      throw new UsageError(`--transport must be one of ${TRANSPORTS.join(", ")}, got "${values.transport}"`);
    }
    opts.transport = values.transport as TransportKind;
  }
  if (values.switcher !== undefined) {
    if (!SWITCHERS.includes(values.switcher as SwitcherKind)) {
      throw new UsageError(`--switcher must be one of ${SWITCHERS.join(", ")}, got "${values.switcher}"`);
    }
    opts.switcher = values.switcher as SwitcherKind;
  }
  if (values.limit !== undefined) {
    if (isOpen) throw new UsageError("--limit only applies to listing results");
    opts.limit = parseIntArg("--limit", values.limit, 1);
  }
  const json = !!values.json;

  if (!isOpen) {
    if (rest.length === 0) throw new UsageError("missing <query>");
    return { kind: "query", query: rest.join(" "), json, opts };
  }
  if (rest.length === 0) throw new UsageError("missing <query> for open");
  let index = 0;
  if (rest.length >= 2) {
    index = parseIntArg("n", rest.pop()!, 0);
  }
  return { kind: "open", query: rest.join(" "), index, json, opts };
}

/** Short human label for a QS++ suggestion type ("headingsList" -> "heading"). */
export function typeLabel(type: string): string {
  const base = type.replace(/List$/, "");
  return ({ headings: "heading", bookmarks: "bookmark", relatedItems: "related" } as Record<string, string>)[base] ?? base;
}

function displayTitle(r: Result): string {
  return r.level != null ? `${r.title} (H${r.level})` : r.title;
}

const MAX_TITLE_WIDTH = 48;

/** One aligned line per result: index, type, title, note (or path). */
export function formatResults(results: Result[], color = false): string {
  if (results.length === 0) return "";
  const rows = results.map((r) => [String(r.index), typeLabel(r.type), displayTitle(r), r.note || r.path]);
  const widths = [0, 1, 2].map((c) => Math.max(...rows.map((row) => row[c]!.length)));
  // Don't let one very long title push every row's note far right; longer titles just overflow.
  widths[2] = Math.min(widths[2]!, MAX_TITLE_WIDTH);
  const paint = (code: string, s: string) => (color && s ? `\x1b[${code}m${s}\x1b[0m` : s);
  return (
    rows
      .map(([i, type, title, note]) => {
        const cols = [
          paint("2", i!.padStart(widths[0]!)),
          paint("36", type!.padEnd(widths[1]!)),
          note ? title!.padEnd(widths[2]!) : title!,
        ];
        if (note) cols.push(paint("2", note));
        return cols.join("  ").trimEnd();
      })
      .join("\n") + "\n"
  );
}

export function formatOpened(r: Result): string {
  const where = r.path && r.path !== r.title ? `  ${r.path}` : "";
  return `opened ${typeLabel(r.type)} ${displayTitle(r)}${where}\n`;
}

function exitCodeFor(e: unknown): number {
  if (e instanceof QspNotInstalledError) return EXIT.QSP_NOT_INSTALLED;
  if (e instanceof IndexOutOfRangeError) return EXIT.INDEX_OUT_OF_RANGE;
  if (e instanceof ObsidianUnavailableError || e instanceof ObsidianError) return EXIT.UNAVAILABLE;
  if (e instanceof UsageError || e instanceof RangeError) return EXIT.USAGE;
  return EXIT.UNAVAILABLE;
}

/** Run the CLI. Returns the exit code. Results go to stdout; logs and errors only to stderr. */
export async function main(args: string[], io: Io, lib: { query: typeof query; open: typeof open } = { query, open }): Promise<number> {
  let cmd: Command;
  try {
    cmd = parseCommand(args);
  } catch (e) {
    io.stderr(`qsp: ${(e as Error).message}\n\n${USAGE}\n`);
    return EXIT.USAGE;
  }
  if (cmd.kind === "help") {
    io.stdout(USAGE + "\n");
    return EXIT.OK;
  }
  const opts: Options = { ...cmd.opts, log: (msg) => io.stderr(msg + "\n") };
  try {
    if (cmd.kind === "query") {
      const results = await lib.query(cmd.query, opts);
      if (cmd.json) io.stdout(JSON.stringify(results, null, 2) + "\n");
      else if (results.length === 0) io.stderr("qsp: no results\n");
      else io.stdout(formatResults(results, io.color));
    } else {
      const result = await lib.open(cmd.query, cmd.index, opts);
      io.stdout(cmd.json ? JSON.stringify(result, null, 2) + "\n" : formatOpened(result));
    }
    return EXIT.OK;
  } catch (e) {
    const code = exitCodeFor(e);
    const msg = e instanceof Error ? e.message : String(e);
    io.stderr(`qsp: ${msg}\n`);
    if (code === EXIT.QSP_NOT_INSTALLED) {
      io.stderr(
        "qsp: install and enable Quick Switcher++ (Settings → Community plugins), " +
          "or use Obsidian's own Quick Switcher with --switcher core or QSP_SWITCHER=core\n",
      );
    }
    return code;
  }
}
