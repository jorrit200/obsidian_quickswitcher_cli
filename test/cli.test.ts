import assert from "node:assert/strict";
import { test } from "node:test";
import { EXIT, formatOpened, formatResults, main, parseCommand, typeLabel, UsageError } from "../src/cli.ts";
import { IndexOutOfRangeError, ObsidianError, ObsidianUnavailableError, QspNotInstalledError, type Result } from "../src/index.ts";

const RESULTS: Result[] = [
  { index: 0, type: "file", title: "Projects", note: "Templates/", path: "Templates/Projects.md", level: null },
  { index: 1, type: "headingsList", title: "project status", note: "", path: "Main.md", level: 1 },
  { index: 2, type: "commandList", title: "Workspaces: Manage", note: "", path: "", level: null },
];

function io(color = false) {
  const out = { stdout: "", stderr: "" };
  return {
    out,
    io: { stdout: (s: string) => void (out.stdout += s), stderr: (s: string) => void (out.stderr += s), color },
  };
}

type Lib = Parameters<typeof main>[2];
const ok: Lib = {
  query: async () => RESULTS,
  open: async (_q, n = 0) => RESULTS[n]!,
};

test("parseCommand: list, open, n, options", () => {
  assert.deepEqual(parseCommand(["#projects"]), { kind: "query", query: "#projects", json: false, opts: {} });
  assert.deepEqual(parseCommand(["two", "words"]).kind === "query" && parseCommand(["two", "words"]), {
    kind: "query",
    query: "two words",
    json: false,
    opts: {},
  });
  assert.deepEqual(parseCommand(["--json", "--vault", "v", "--limit", "5", "--transport", "cli", "x"]), {
    kind: "query",
    query: "x",
    json: true,
    opts: { vault: "v", limit: 5, transport: "cli" },
  });
  assert.deepEqual(parseCommand(["open", "#projects", "1"]), { kind: "open", query: "#projects", index: 1, json: false, opts: {} });
  assert.deepEqual(parseCommand(["open", "--json", "proj"]), { kind: "open", query: "proj", index: 0, json: true, opts: {} });
  assert.deepEqual(parseCommand(["open", "note 2"]), { kind: "open", query: "note 2", index: 0, json: false, opts: {} });
  // `--` makes "open" a query, and lets queries start with "-".
  assert.deepEqual(parseCommand(["--", "open"]), { kind: "query", query: "open", json: false, opts: {} });
  assert.deepEqual(parseCommand(["--", "-x"]), { kind: "query", query: "-x", json: false, opts: {} });
  assert.deepEqual(parseCommand([""]), { kind: "query", query: "", json: false, opts: {} });
  assert.deepEqual(parseCommand(["-h"]), { kind: "help" });
});

test("parseCommand: usage errors", () => {
  for (const args of [
    [],
    ["open"],
    ["--bogus", "x"],
    ["--limit", "0", "x"],
    ["--limit", "abc", "x"],
    ["--transport", "http", "x"],
    ["--switcher", "Core", "x"],
    ["--switcher", "", "x"],
    ["--vault", "", "x"],
    ["open", "x", "-1"],
    ["open", "x", "y", "1.5"],
    ["open", "--limit", "3", "x"],
  ]) {
    assert.throws(() => parseCommand(args), UsageError, JSON.stringify(args));
  }
});

test("typeLabel shortens QS++ types", () => {
  assert.equal(typeLabel("file"), "file");
  assert.equal(typeLabel("headingsList"), "heading");
  assert.equal(typeLabel("commandList"), "command");
  assert.equal(typeLabel("symbolList"), "symbol");
  assert.equal(typeLabel("bookmarksList"), "bookmark");
});

test("formatResults: aligned columns, heading level, note else path, no colour by default", () => {
  assert.equal(
    formatResults(RESULTS),
    [
      "0  file     Projects             Templates/",
      "1  heading  project status (H1)  Main.md",
      "2  command  Workspaces: Manage",
      "",
    ].join("\n"),
  );
  assert.doesNotMatch(formatResults(RESULTS), /\x1b/);
  assert.match(formatResults(RESULTS, true), /\x1b\[36mfile/);
  assert.equal(formatResults([]), "");
});

test("formatResults pads wide indexes", () => {
  const many = Array.from({ length: 11 }, (_, i) => ({ ...RESULTS[0]!, index: i }));
  const lines = formatResults(many).trimEnd().split("\n");
  assert.equal(lines[0], " 0  file  Projects  Templates/");
  assert.equal(lines[10], "10  file  Projects  Templates/");
});

test("formatResults caps the title column; long titles overflow without truncation", () => {
  const long = "x".repeat(60);
  const lines = formatResults([
    { ...RESULTS[0]!, title: long },
    { ...RESULTS[0]!, index: 1, title: "short" },
  ])
    .trimEnd()
    .split("\n");
  assert.equal(lines[0], `0  file  ${long}  Templates/`);
  assert.equal(lines[1], `1  file  ${"short".padEnd(48)}  Templates/`);
});

test("formatOpened", () => {
  assert.equal(formatOpened(RESULTS[1]!), "opened heading project status (H1)  Main.md\n");
  assert.equal(formatOpened(RESULTS[2]!), "opened command Workspaces: Manage\n");
});

test("main: human output to stdout, exit 0", async () => {
  const { out, io: x } = io();
  assert.equal(await main(["proj"], x, ok), EXIT.OK);
  assert.equal(out.stdout, formatResults(RESULTS));
  assert.equal(out.stderr, "");
});

test("main --json prints only parseable JSON on stdout; logs go to stderr", async () => {
  const { out, io: x } = io();
  const lib: Lib = {
    ...ok,
    query: async (_q, o) => {
      o?.log?.("qsp: socket unavailable (ENOENT /x), falling back to obsidian CLI");
      return RESULTS;
    },
  };
  assert.equal(await main(["--json", "proj"], x, lib), EXIT.OK);
  assert.deepEqual(JSON.parse(out.stdout), RESULTS);
  assert.match(out.stderr, /falling back/);
});

test("main: zero results is exit 0; --json prints []", async () => {
  const empty: Lib = { ...ok, query: async () => [] };
  let r = io();
  assert.equal(await main(["zzqxjv"], r.io, empty), EXIT.OK);
  assert.equal(r.out.stdout, "");
  r = io();
  assert.equal(await main(["--json", "#zzqxjv"], r.io, empty), EXIT.OK);
  assert.deepEqual(JSON.parse(r.out.stdout), []);
});

test("main open: passes query and n, prints the opened result", async () => {
  const seen: unknown[] = [];
  const lib: Lib = {
    ...ok,
    open: async (q, n, o) => {
      seen.push(q, n, o?.vault);
      return RESULTS[1]!;
    },
  };
  const { out, io: x } = io();
  assert.equal(await main(["open", "--vault", "v", "#proj", "1"], x, lib), EXIT.OK);
  assert.deepEqual(seen, ["#proj", 1, "v"]);
  assert.equal(out.stdout, formatOpened(RESULTS[1]!));
  const j = io();
  assert.equal(await main(["open", "--json", "#proj", "1"], j.io, lib), EXIT.OK);
  assert.deepEqual(JSON.parse(j.out.stdout), RESULTS[1]);
});

test("main exit codes: 1 usage, 2 unreachable/Obsidian error, 3 QS++ missing, 4 out of range", async () => {
  const failing = (err: Error): Lib => ({
    query: async () => {
      throw err;
    },
    open: async () => {
      throw err;
    },
  });
  const cases: [string[], Lib, number, RegExp][] = [
    [[], ok, EXIT.USAGE, /missing <query>/],
    [["x"], failing(new ObsidianUnavailableError("Obsidian unreachable")), EXIT.UNAVAILABLE, /unreachable/],
    [["x"], failing(new ObsidianError("Obsidian: Vault not found.")), EXIT.UNAVAILABLE, /Vault not found/],
    [["--json", "x"], failing(new QspNotInstalledError()), EXIT.QSP_NOT_INSTALLED, /not installed[\s\S]*--switcher core or QSP_SWITCHER=core/],
    [["x"], failing(new RangeError('$QSP_SWITCHER must be one of plus, core, got "x"')), EXIT.USAGE, /QSP_SWITCHER must be/],
    [["open", "x", "9"], failing(new IndexOutOfRangeError(9, 2)), EXIT.INDEX_OUT_OF_RANGE, /out of range/],
  ];
  for (const [args, lib, code, msg] of cases) {
    const { out, io: x } = io();
    assert.equal(await main(args, x, lib), code, JSON.stringify(args));
    assert.equal(out.stdout, "", "nothing on stdout on failure");
    assert.match(out.stderr, msg);
  }
  assert.equal(EXIT.USAGE, 1);
  assert.equal(EXIT.UNAVAILABLE, 2);
  assert.equal(EXIT.QSP_NOT_INSTALLED, 3);
  assert.equal(EXIT.INDEX_OUT_OF_RANGE, 4);
});

test("main --help prints usage to stdout", async () => {
  const { out, io: x } = io();
  assert.equal(await main(["--help"], x, ok), EXIT.OK);
  assert.match(out.stdout, /qsp open \[options\] <query> \[n\]/);
});

test("main without --vault or $QSP_VAULT is a usage error before contacting Obsidian", async () => {
  const saved = process.env.QSP_VAULT;
  delete process.env.QSP_VAULT;
  try {
    for (const args of [["x"], ["open", "x"]]) {
      const { out, io: x } = io();
      assert.equal(await main(args, x), EXIT.USAGE, JSON.stringify(args));
      assert.equal(out.stdout, "");
      assert.match(out.stderr, /no vault configured.*--vault.*QSP_VAULT/);
    }
  } finally {
    if (saved !== undefined) process.env.QSP_VAULT = saved;
  }
});

test("parseCommand: --switcher for list and open; passed to the library", async () => {
  assert.deepEqual(parseCommand(["--switcher", "core", "x"]), { kind: "query", query: "x", json: false, opts: { switcher: "core" } });
  assert.deepEqual(parseCommand(["open", "--switcher", "plus", "x", "2"]), {
    kind: "open",
    query: "x",
    index: 2,
    json: false,
    opts: { switcher: "plus" },
  });
  const seen: (string | undefined)[] = [];
  const lib: Lib = {
    query: async (_q, o) => (seen.push(o?.switcher), RESULTS),
    open: async (_q, n = 0, o) => (seen.push(o?.switcher), RESULTS[n]!),
  };
  await main(["--switcher", "core", "x"], io().io, lib);
  await main(["open", "--switcher", "core", "x"], io().io, lib);
  await main(["x"], io().io, lib);
  assert.deepEqual(seen, ["core", "core", undefined], "unset leaves the choice to the library ($QSP_SWITCHER)");
});
