import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { ObsidianError, ObsidianUnavailableError } from "../src/errors.ts";
import { evaluate, parseEvalOutput, sendSocket, socketPath, type EvalOptions, type ExecFile } from "../src/transport.ts";

let dir: string;
before(() => {
  dir = mkdtempSync(join(tmpdir(), "qsp-test-"));
});
after(() => rmSync(dir, { recursive: true, force: true }));

/** A fake Obsidian CLI socket server. `handler` gets the parsed request line and the connection. */
async function fakeServer(handler: (req: any, conn: Socket) => void): Promise<{ path: string; server: Server; requests: any[] }> {
  const path = join(dir, `sock-${Math.random().toString(36).slice(2)}`);
  const requests: any[] = [];
  const server = createServer((conn) => {
    let buf = "";
    conn.on("data", (d) => {
      buf += d;
      const nl = buf.indexOf("\n");
      if (nl >= 0) {
        const req = JSON.parse(buf.slice(0, nl));
        requests.push(req);
        handler(req, conn);
      }
    });
  });
  await new Promise<void>((r) => server.listen(path, r));
  return { path, server, requests };
}

function opts(over: Partial<EvalOptions> = {}): EvalOptions & { logs: string[] } {
  const logs: string[] = [];
  return {
    vault: "unbrain",
    transport: "auto",
    socketPath: join(dir, "does-not-exist.sock"),
    timeoutMs: 2000,
    idempotent: true,
    log: (m) => logs.push(m),
    logs,
    ...over,
  };
}

function mockExec(stdout: string): ExecFile & { calls: { file: string; args: string[] }[] } {
  const calls: { file: string; args: string[] }[] = [];
  const fn: ExecFile = async (file, args) => {
    calls.push({ file, args });
    return { stdout, stderr: "" };
  };
  return Object.assign(fn, { calls });
}

test("socketPath: Linux uses XDG_RUNTIME_DIR, else homedir; macOS homedir; Windows named pipe", () => {
  assert.equal(socketPath("linux", { XDG_RUNTIME_DIR: "/run/user/1000" }, "/home/u"), "/run/user/1000/.obsidian-cli.sock");
  assert.equal(socketPath("linux", {}, "/home/u"), "/home/u/.obsidian-cli.sock");
  assert.equal(socketPath("darwin", { XDG_RUNTIME_DIR: "/x" }, "/Users/u"), "/Users/u/.obsidian-cli.sock");
  assert.equal(socketPath("win32", {}, "C:\\Users\\u", () => "u"), "\\\\.\\pipe\\obsidian-cli-u");
});

test("parseEvalOutput: value, error, and unrecognised output", () => {
  assert.equal(parseEvalOutput("=> {\"results\":[]}\n"), '{"results":[]}');
  assert.equal(parseEvalOutput("=> a\nb\n"), "a\nb");
  assert.equal(parseEvalOutput("some electron warning\n=> 42\n"), "42");
  assert.throws(() => parseEvalOutput("Error: boom\n"), (e) => e instanceof ObsidianError && /boom/.test(e.message));
  assert.throws(() => parseEvalOutput("Vault not found.\n"), (e) => e instanceof ObsidianError && /Vault not found/.test(e.message));
  assert.throws(() => parseEvalOutput("(no output)\n"), ObsidianError);
  assert.throws(() => parseEvalOutput(""), ObsidianError);
});

test("sendSocket writes one JSON line {argv, tty, cwd} and reads until the server closes", async () => {
  const { path, server, requests } = await fakeServer((_req, conn) => {
    conn.write("=> par");
    setTimeout(() => conn.end("t two\n"), 10);
  });
  try {
    const out = await sendSocket(path, ["vault=v", "eval", "code=1"], { timeoutMs: 2000, cwd: "/tmp" });
    assert.equal(out, "=> part two\n");
    assert.deepEqual(requests, [{ argv: ["vault=v", "eval", "code=1"], tty: false, cwd: "/tmp" }]);
  } finally {
    server.close();
  }
});

test("evaluate over the socket: no fallback, no log", async () => {
  const { path, server, requests } = await fakeServer((_req, conn) => conn.end("=> ok\n"));
  try {
    const exec = mockExec("=> from cli\n");
    const o = opts({ socketPath: path, execFile: exec });
    assert.equal(await evaluate("1+1", o), "ok");
    assert.deepEqual(requests[0].argv, ["vault=unbrain", "eval", "code=1+1"]);
    assert.equal(exec.calls.length, 0);
    assert.deepEqual(o.logs, []);
  } finally {
    server.close();
  }
});

test("missing socket falls back to `obsidian vault=… eval code=…` and logs it", async () => {
  const exec = mockExec("=> from cli\n");
  const o = opts({ execFile: exec });
  assert.equal(await evaluate("x = '$&'", o), "from cli");
  assert.deepEqual(exec.calls, [{ file: "obsidian", args: ["vault=unbrain", "eval", "code=x = '$&'"] }]);
  assert.equal(o.logs.length, 1);
  assert.match(o.logs[0]!, /^qsp: socket unavailable \(ENOENT .*does-not-exist\.sock\), falling back to obsidian CLI$/);
});

test("a path that isn't a listening socket falls back too", async () => {
  const exec = mockExec("=> from cli\n");
  const o = opts({ socketPath: dir, execFile: exec }); // a directory
  assert.equal(await evaluate("1", o), "from cli");
  assert.equal(o.logs.length, 1);
});

test("transport=cli skips the socket and logs that", async () => {
  const { path, server, requests } = await fakeServer((_req, conn) => conn.end("=> socket\n"));
  try {
    const exec = mockExec("=> cli\n");
    const o = opts({ transport: "cli", socketPath: path, execFile: exec });
    assert.equal(await evaluate("1", o), "cli");
    assert.equal(requests.length, 0);
    assert.equal(o.logs.length, 1);
    assert.match(o.logs[0]!, /obsidian CLI/);
  } finally {
    server.close();
  }
});

test("transport=socket never falls back", async () => {
  const exec = mockExec("=> cli\n");
  const o = opts({ transport: "socket", execFile: exec });
  await assert.rejects(evaluate("1", o), ObsidianUnavailableError);
  assert.equal(exec.calls.length, 0);
});

test("fallback failing too is a hard ObsidianUnavailableError", async () => {
  const exec: ExecFile = async () => {
    throw Object.assign(new Error("spawn obsidian ENOENT"), { code: "ENOENT" });
  };
  const o = opts({ execFile: exec });
  await assert.rejects(evaluate("1", o), (e) => e instanceof ObsidianUnavailableError && /not found/.test(e.message));
  assert.equal(o.logs.length, 1, "the fallback attempt is still logged");
});

test("CLI exiting non-zero with eval output is Obsidian's answer, not unavailability", async () => {
  const exec: ExecFile = async () => {
    throw Object.assign(new Error("exit 1"), { code: 1, stdout: "Error: Vault not found\n", stderr: "" });
  };
  await assert.rejects(evaluate("1", opts({ transport: "cli", execFile: exec })), ObsidianError);
});

test("eval errors over the socket surface as ObsidianError (no fallback)", async () => {
  const { path, server } = await fakeServer((_req, conn) => conn.end("Error: boom\n"));
  try {
    const exec = mockExec("=> cli\n");
    await assert.rejects(evaluate("1", opts({ socketPath: path, execFile: exec })), ObsidianError);
    assert.equal(exec.calls.length, 0);
  } finally {
    server.close();
  }
});

test("socket failing after the request was sent: query falls back, open does not (no double open)", async () => {
  const { path, server } = await fakeServer((_req, conn) => conn.destroy());
  try {
    const exec = mockExec("=> cli\n");
    // Server destroys after reading: client sees an empty response. That is "no output", not a transport error.
    await assert.rejects(evaluate("1", opts({ socketPath: path, execFile: exec, idempotent: false })), ObsidianError);
    assert.equal(exec.calls.length, 0);
  } finally {
    server.close();
  }

  const silent = await fakeServer(() => {}); // never answers
  try {
    const exec = mockExec("=> cli\n");
    const q = opts({ socketPath: silent.path, execFile: exec, timeoutMs: 100, idempotent: true });
    assert.equal(await evaluate("1", q), "cli");
    assert.match(q.logs[0]!, /ETIMEDOUT/);

    const o = opts({ socketPath: silent.path, execFile: exec, timeoutMs: 100, idempotent: false });
    await assert.rejects(evaluate("1", o), (e) => e instanceof ObsidianUnavailableError && /not retrying/.test(e.message));
    assert.equal(exec.calls.length, 1, "only the idempotent call fell back");
  } finally {
    silent.server.close();
  }
});
