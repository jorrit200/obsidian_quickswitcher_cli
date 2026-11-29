import { bridgeCode, type BridgeRequest, type SwitcherKind } from "./bridge.ts";
import { IndexOutOfRangeError, ObsidianError, QspNotInstalledError } from "./errors.ts";
import { evaluate, socketPath, type Connect, type ExecFile, type TransportKind } from "./transport.ts";

export { IndexOutOfRangeError, ObsidianError, ObsidianUnavailableError, QspNotInstalledError } from "./errors.ts";
export { socketPath, type TransportKind } from "./transport.ts";
export type { SwitcherKind } from "./bridge.ts";

export type Result = {
  index: number;
  /**
   * The switcher's suggestion type. Quick Switcher++: e.g. "file", "headingsList", "symbolList", "commandList".
   * Core switcher: "file", "alias", "unresolved" or "bookmark".
   */
  type: string;
  title: string;
  note: string;
  path: string;
  /** Heading level for heading results, else null. */
  level: number | null;
};

export type Options = {
  /** Vault name. Default: `$QSP_VAULT`. Required: there is no implicit vault. */
  vault?: string;
  /**
   * "plus" (Quick Switcher++, must be installed) or "core" (Obsidian's built-in Quick Switcher).
   * Default: `$QSP_SWITCHER`, then "plus".
   */
  switcher?: SwitcherKind;
  /** "auto" (socket, falling back to the `obsidian` command), "socket" or "cli". Default "auto". */
  transport?: TransportKind;
  /** Max results for `query`. Default 50. */
  limit?: number;
  /** Receives fallback/diagnostic messages. Default `console.error`. */
  log?: (msg: string) => void;
  /** Timeout per transport attempt. Default 10000 ms. */
  timeoutMs?: number;
  /** Socket path override. Default: `$QSP_SOCKET`, then Obsidian's default path. */
  socketPath?: string;
  /**
   * Replace the transport entirely: receives the code to evaluate and returns the eval value.
   * For tests and custom transports.
   */
  evaluate?: (code: string, ctx: { vault: string; idempotent: boolean }) => Promise<string>;
  /** Test hooks for the built-in transports. */
  connect?: Connect;
  execFile?: ExecFile;
};

export const DEFAULT_LIMIT = 50;
export const DEFAULT_TIMEOUT_MS = 10_000;

function isNonNegInt(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0;
}

/**
 * The vault to target. Never left to Obsidian: without `vault=` it picks the vault containing
 * the working directory (opening it if needed), else the active one.
 */
function resolveVault(opts: Options): string {
  const vault = opts.vault || process.env.QSP_VAULT;
  if (!vault) throw new RangeError("no vault configured: use --vault <name> (library: the vault option) or set $QSP_VAULT");
  return vault;
}

export const SWITCHERS: readonly SwitcherKind[] = ["plus", "core"];

function resolveSwitcher(opts: Options): SwitcherKind {
  const [value, from] = opts.switcher !== undefined ? [opts.switcher, "switcher"] : [process.env.QSP_SWITCHER || "plus", "$QSP_SWITCHER"];
  if (!SWITCHERS.includes(value as SwitcherKind)) {
    throw new RangeError(`${from} must be one of ${SWITCHERS.join(", ")}, got ${JSON.stringify(value)}`);
  }
  return value as SwitcherKind;
}

async function run(req: BridgeRequest, opts: Options): Promise<unknown> {
  const vault = resolveVault(opts);
  const switcher = resolveSwitcher(opts);
  const idempotent = req.action === "query";
  const code = bridgeCode({ ...req, switcher });
  const value = opts.evaluate
    ? await opts.evaluate(code, { vault, idempotent })
    : await evaluate(code, {
        vault,
        idempotent,
        transport: opts.transport ?? "auto",
        socketPath: opts.socketPath || process.env.QSP_SOCKET || socketPath(),
        timeoutMs: opts.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        log: opts.log ?? ((msg) => console.error(msg)),
        connect: opts.connect,
        execFile: opts.execFile,
      });

  let data: any;
  try {
    data = JSON.parse(value);
  } catch {
    throw new ObsidianError(`unexpected output from Obsidian: ${value.slice(0, 200)}`);
  }
  if (data === null || typeof data !== "object") throw new ObsidianError(`unexpected output from Obsidian: ${value.slice(0, 200)}`);
  if (data.error === "QSP_NOT_INSTALLED") throw new QspNotInstalledError(!!data.installed);
  if (data.error === "INDEX_OUT_OF_RANGE") throw new IndexOutOfRangeError(data.index, data.count);
  if (data.error) throw new ObsidianError(String(data.message ?? data.error));
  return data;
}

/** Run a switcher query (Quick Switcher++ unless `switcher` says otherwise). Zero matches is `[]`, not an error. */
export async function query(q: string, opts: Options = {}): Promise<Result[]> {
  const limit = opts.limit ?? DEFAULT_LIMIT;
  if (!isNonNegInt(limit) || limit === 0) throw new RangeError(`limit must be a positive integer, got ${limit}`);
  const data = (await run({ action: "query", query: String(q), limit }, opts)) as { results?: Result[] };
  if (!Array.isArray(data.results)) throw new ObsidianError("unexpected output from Obsidian: no results array");
  return data.results;
}

/**
 * Run the query and open result `index` (default 0) in the same call. Returns the opened result.
 * Doesn't focus the Obsidian window; that's up to the caller.
 */
export async function open(q: string, index = 0, opts: Options = {}): Promise<Result> {
  if (!isNonNegInt(index)) throw new RangeError(`index must be a non-negative integer, got ${index}`);
  const data = (await run({ action: "open", query: String(q), index }, opts)) as { result?: Result };
  if (!data.result) throw new ObsidianError("unexpected output from Obsidian: no result");
  return data.result;
}
