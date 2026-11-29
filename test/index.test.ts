import assert from "node:assert/strict";
import { test } from "node:test";
import {
  IndexOutOfRangeError,
  ObsidianError,
  ObsidianUnavailableError,
  QspNotInstalledError,
  open,
  query,
  type Options,
} from "../src/index.ts";
import { FakeObsidian, projectSuggestions, type FakeOptions } from "./fake-obsidian.ts";

// Tests choose the switcher explicitly; don't let the developer's shell pick it.
delete process.env.QSP_SWITCHER;

/** Options whose transport is a fake Obsidian running the real bridge code. */
function withFake(fakeOpts: FakeOptions = {}): { fake: FakeObsidian; opts: Options; vaults: string[] } {
  const fake = new FakeObsidian(fakeOpts);
  const vaults: string[] = [];
  return {
    fake,
    vaults,
    opts: {
      vault: "test-vault",
      evaluate: async (code, ctx) => {
        vaults.push(ctx.vault);
        return fake.eval(code);
      },
    },
  };
}

test("query returns results; zero matches is []", async () => {
  const { opts } = withFake({ suggest: projectSuggestions });
  const results = await query("#proj", opts);
  assert.equal(results.length, 3);
  assert.equal(results[1]!.level, 1);
  assert.deepEqual(await query("zzqxjv", opts), []);
});

test("vault: option, then $QSP_VAULT, otherwise an error", async () => {
  const { opts, vaults } = withFake();
  const { vault: _, ...noVault } = opts;
  const saved = process.env.QSP_VAULT;
  try {
    delete process.env.QSP_VAULT;
    await assert.rejects(query("x", noVault), (e) => e instanceof RangeError && /no vault/.test(e.message));
    await assert.rejects(query("x", { ...noVault, vault: "" }), RangeError);
    await assert.rejects(open("x", 0, noVault), RangeError);
    process.env.QSP_VAULT = "from-env";
    await query("x", noVault);
    await query("x", { ...noVault, vault: "explicit" });
  } finally {
    if (saved === undefined) delete process.env.QSP_VAULT;
    else process.env.QSP_VAULT = saved;
  }
  assert.deepEqual(vaults, ["from-env", "explicit"]);
});

test("QS++ not installed / disabled throws QspNotInstalledError", async () => {
  await assert.rejects(query("x", withFake({ plugin: "missing" }).opts), (e) => e instanceof QspNotInstalledError && !e.installed);
  await assert.rejects(
    open("x", 0, withFake({ plugin: "disabled" }).opts),
    (e) => e instanceof QspNotInstalledError && e.installed && /not enabled/.test(e.message),
  );
});

test("open returns the opened result; out of range throws IndexOutOfRangeError", async () => {
  const { opts, fake } = withFake({ suggest: projectSuggestions });
  const r = await open("#proj", 2, opts);
  assert.equal(r.title, "todo");
  assert.deepEqual(fake.chosen.map((c) => c.title), ["todo"]);
  await assert.rejects(open("#proj", 3, opts), (e) => e instanceof IndexOutOfRangeError && e.count === 3);
  await assert.rejects(open("zzqxjv", 0, opts), (e) => e instanceof IndexOutOfRangeError && /no results/.test(e.message));
  assert.equal(fake.chosen.length, 1);
});

test("open defaults to result 0", async () => {
  const { opts } = withFake({ suggest: projectSuggestions });
  assert.equal((await open("proj", undefined, opts)).title, "Projects");
});

test("limit is passed through and validated", async () => {
  const { opts } = withFake({ suggest: projectSuggestions });
  assert.equal((await query("proj", { ...opts, limit: 1 })).length, 1);
  await assert.rejects(query("proj", { ...opts, limit: 0 }), RangeError);
  await assert.rejects(query("proj", { ...opts, limit: 1.5 }), RangeError);
  await assert.rejects(open("proj", -1, opts), RangeError);
});

test("garbage from Obsidian is an ObsidianError; transport errors propagate", async () => {
  await assert.rejects(query("x", { vault: "test-vault", evaluate: async () => "not json" }), ObsidianError);
  await assert.rejects(query("x", { vault: "test-vault", evaluate: async () => "null" }), ObsidianError);
  await assert.rejects(query("x", { vault: "test-vault", evaluate: async () => '{"ok":true}' }), ObsidianError);
  await assert.rejects(query("x", { vault: "test-vault", evaluate: async () => '{"error":"WEIRD","message":"m"}' }), /m/);
  await assert.rejects(
    query("x", {
      vault: "test-vault",
      evaluate: async () => {
        throw new ObsidianUnavailableError("down");
      },
    }),
    ObsidianUnavailableError,
  );
});

test("built-in transport: bogus socket path falls back to the CLI, logged via the log hook", async () => {
  const fake = new FakeObsidian({ suggest: projectSuggestions });
  const logs: string[] = [];
  const calls: string[][] = [];
  const results = await query("proj", {
    vault: "test-vault",
    socketPath: "/nonexistent/qsp-test.sock",
    log: (m) => logs.push(m),
    execFile: async (_file, args) => {
      calls.push(args);
      const code = args.find((a) => a.startsWith("code="))!.slice(5);
      return { stdout: `=> ${await fake.eval(code)}\n`, stderr: "" };
    },
  });
  assert.equal(results.length, 3);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]![1], "eval");
  assert.equal(logs.length, 1);
  assert.match(logs[0]!, /socket unavailable \(ENOENT \/nonexistent\/qsp-test\.sock\), falling back to obsidian CLI/);
});

test("switcher: option, then $QSP_SWITCHER, then plus; invalid values are a RangeError", async () => {
  const saved = process.env.QSP_SWITCHER;
  const run = async (switcherOpt: Options["switcher"], env: string | undefined) => {
    if (env === undefined) delete process.env.QSP_SWITCHER;
    else process.env.QSP_SWITCHER = env;
    const { opts, fake } = withFake({ plugin: "missing", suggest: projectSuggestions });
    try {
      await query("proj", switcherOpt === undefined ? opts : { ...opts, switcher: switcherOpt });
      return fake.coreConstructed.length ? "core" : "plus";
    } catch (e) {
      return e instanceof QspNotInstalledError ? "plus" : e;
    }
  };
  try {
    assert.equal(await run(undefined, undefined), "plus");
    assert.equal(await run(undefined, ""), "plus");
    assert.equal(await run(undefined, "core"), "core");
    assert.equal(await run("plus", "core"), "plus");
    assert.equal(await run("core", "plus"), "core");
    const badEnv = await run(undefined, "Core");
    assert.ok(badEnv instanceof RangeError && /\$QSP_SWITCHER must be one of plus, core, got "Core"/.test(badEnv.message));
    const badOpt = await run("nope" as Options["switcher"], undefined);
    assert.ok(badOpt instanceof RangeError && /^switcher must be one of/.test(badOpt.message));
  } finally {
    if (saved === undefined) delete process.env.QSP_SWITCHER;
    else process.env.QSP_SWITCHER = saved;
  }
});

test("core switcher works without QS++ for query and open", async () => {
  const { opts, fake } = withFake({ plugin: "missing", suggest: projectSuggestions });
  const results = await query("proj", { ...opts, switcher: "core" });
  assert.deepEqual(results.map((r) => r.title), ["Projects", "project status", "todo"]);
  assert.equal((await open("proj", 2, { ...opts, switcher: "core" })).title, "todo");
  assert.deepEqual(fake.chosen.map((c) => c.title), ["todo"]);
});
