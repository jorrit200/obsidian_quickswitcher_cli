import { execFile as nodeExecFile } from "node:child_process";
import { createConnection, type Socket } from "node:net";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { ObsidianError, ObsidianUnavailableError } from "./errors.ts";

export type TransportKind = "auto" | "socket" | "cli";

/**
 * Path of Obsidian's CLI socket (undocumented, read from Obsidian 1.15.1's main process).
 * Linux: `$XDG_RUNTIME_DIR/.obsidian-cli.sock` (homedir if unset); macOS: homedir; Windows: a named pipe.
 */
export function socketPath(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
  username: () => string = () => userInfo().username,
): string {
  if (platform === "win32") return `\\\\.\\pipe\\obsidian-cli-${username()}`;
  if (platform === "darwin") return join(home, ".obsidian-cli.sock");
  return join(env.XDG_RUNTIME_DIR || home, ".obsidian-cli.sock");
}

/** The argv passed to `obsidian` (or sent over the socket) to evaluate `code` in `vault`. */
export function evalArgv(vault: string, code: string): string[] {
  return [`vault=${vault}`, "eval", `code=${code}`];
}

/**
 * Parse the output of `obsidian eval`: `=> <value>\n` on success, `Error: <message>\n` on failure.
 * Anything else (`Vault not found.`, `(no output)`, …) is an error too.
 * Lines before the first `=> `/`Error: ` line are ignored (the `obsidian` command may print noise).
 */
export function parseEvalOutput(raw: string): string {
  const lines = raw.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith("=> ") || line === "=>") {
      const rest = [line.slice(3), ...lines.slice(i + 1)].join("\n");
      return rest.endsWith("\n") ? rest.slice(0, -1) : rest;
    }
    if (line.startsWith("Error: ")) {
      throw new ObsidianError(`Obsidian: ${lines.slice(i).join("\n").trim().slice("Error: ".length)}`);
    }
  }
  const text = raw.trim();
  throw new ObsidianError(text ? `Obsidian: ${text}` : "Obsidian returned no output");
}

/** A failure talking to the socket. `sent` tells whether the request may have reached Obsidian. */
export class SocketError extends Error {
  readonly errno: string;
  readonly sent: boolean;
  constructor(errno: string, message: string, sent: boolean) {
    super(message);
    this.name = "SocketError";
    this.errno = errno;
    this.sent = sent;
  }
}

export type Connect = (path: string) => Socket;

/** Send one request over the CLI socket and return the raw output (everything until the server closes). */
export function sendSocket(
  path: string,
  argv: string[],
  opts: { timeoutMs: number; cwd?: string; connect?: Connect },
): Promise<string> {
  const connect = opts.connect ?? ((p: string) => createConnection(p));
  return new Promise((resolve, reject) => {
    let sent = false;
    let done = false;
    const chunks: Buffer[] = [];
    const sock = connect(path);
    const finish = (err: SocketError | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sock.destroy();
      if (err) reject(err);
      else resolve(Buffer.concat(chunks).toString("utf8"));
    };
    const timer = setTimeout(
      () => finish(new SocketError("ETIMEDOUT", `no response within ${opts.timeoutMs} ms`, sent)),
      opts.timeoutMs,
    );
    sock.on("connect", () => {
      sent = true;
      sock.write(JSON.stringify({ argv, tty: false, cwd: opts.cwd ?? process.cwd() }) + "\n");
    });
    sock.on("data", (d: Buffer) => chunks.push(d));
    sock.on("end", () => finish(null));
    sock.on("close", () => {
      if (!sent) finish(new SocketError("ECONNRESET", "connection closed", false));
      else finish(null);
    });
    sock.on("error", (e: NodeJS.ErrnoException) => finish(new SocketError(e.code ?? "EUNKNOWN", e.message, sent)));
  });
}

export type ExecFile = (
  file: string,
  args: string[],
  opts: { timeout: number; maxBuffer: number },
) => Promise<{ stdout: string; stderr: string }>;

const defaultExecFile: ExecFile = (file, args, opts) =>
  new Promise((resolve, reject) => {
    nodeExecFile(file, args, { ...opts, encoding: "utf8" }, (err, stdout, stderr) => {
      if (err) reject(Object.assign(err, { stdout, stderr }));
      else resolve({ stdout, stderr });
    });
  });

/** Run `obsidian <argv>` (no shell) and return the parsed eval value. */
export async function runCli(
  argv: string[],
  opts: { timeoutMs: number; command?: string; execFile?: ExecFile },
): Promise<string> {
  const exec = opts.execFile ?? defaultExecFile;
  const command = opts.command ?? "obsidian";
  let stdout: string;
  try {
    ({ stdout } = await exec(command, argv, { timeout: opts.timeoutMs, maxBuffer: 64 * 1024 * 1024 }));
  } catch (e) {
    const err = e as NodeJS.ErrnoException & { stdout?: string; stderr?: string; killed?: boolean };
    // A non-zero exit with recognisable eval output (e.g. "Vault not found.") is Obsidian's answer, not a transport failure.
    if (err.stdout && /^(=> |Error: )/m.test(err.stdout)) return parseEvalOutput(err.stdout);
    const why =
      err.code === "ENOENT"
        ? `\`${command}\` not found`
        : err.killed
          ? `\`${command}\` timed out after ${opts.timeoutMs} ms`
          : `\`${command}\` failed: ${(err.stderr || err.stdout || err.message).trim()}`;
    throw new ObsidianUnavailableError(`Obsidian unreachable: socket and fallback failed (${why}). Is Obsidian running?`, {
      cause: e,
    });
  }
  return parseEvalOutput(stdout);
}

export type EvalOptions = {
  vault: string;
  transport: TransportKind;
  socketPath: string;
  timeoutMs: number;
  log: (msg: string) => void;
  /**
   * Whether re-running the code is harmless. If false (e.g. `open`), a socket failure after the request
   * was sent doesn't fall back to the CLI, so the action never runs twice.
   */
  idempotent: boolean;
  connect?: Connect;
  execFile?: ExecFile;
  command?: string;
};

/** Evaluate `code` in Obsidian and return the eval value (the string after `=> `). */
export async function evaluate(code: string, opts: EvalOptions): Promise<string> {
  const argv = evalArgv(opts.vault, code);
  const cli = () => runCli(argv, { timeoutMs: opts.timeoutMs, command: opts.command, execFile: opts.execFile });

  if (opts.transport === "cli") {
    opts.log("qsp: transport=cli, using obsidian CLI instead of the socket");
    return cli();
  }

  let raw: string;
  try {
    raw = await sendSocket(opts.socketPath, argv, { timeoutMs: opts.timeoutMs, connect: opts.connect });
  } catch (e) {
    if (!(e instanceof SocketError)) throw e;
    const what = `${e.errno} ${opts.socketPath}`;
    if (opts.transport === "socket") {
      throw new ObsidianUnavailableError(`Obsidian unreachable over the socket (${what}: ${e.message})`, { cause: e });
    }
    if (e.sent && !opts.idempotent) {
      throw new ObsidianUnavailableError(
        `socket failed after the request was sent (${what}: ${e.message}); not retrying over the obsidian CLI`,
        { cause: e },
      );
    }
    opts.log(`qsp: socket unavailable (${what}), falling back to obsidian CLI`);
    return cli();
  }
  return parseEvalOutput(raw);
}
