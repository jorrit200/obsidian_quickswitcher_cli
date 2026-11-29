import assert from "node:assert/strict";
import { test } from "node:test";
import { bridgeCode } from "../src/bridge.ts";
import { FakeObsidian, projectSuggestions } from "./fake-obsidian.ts";

const NASTY = [
  `it's "quoted"`,
  String.raw`back\slash \n \\ A`,
  "$& $' $` $1 $$",
  "line1\nline2\r\nline3",
  "__QUERY__ __INDEX__ __LIMIT__ __ACTION__",
  "`${alert(1)}` ${x}",
  '"); app.vault.delete(x); ("',
  "   tab\t nul\u0000",
  "</script> <b>",
  "émoji 🦊 日本語",
  "",
];

test("query text reaches the modal verbatim (injection safety)", async () => {
  for (const q of NASTY) {
    const fake = new FakeObsidian();
    const out = JSON.parse(await fake.eval(bridgeCode({ action: "query", query: q, limit: 50 })));
    assert.deepEqual(out, { results: [] }, `query ${JSON.stringify(q)}`);
    assert.deepEqual(fake.inputs, [q], `query ${JSON.stringify(q)}`);
  }
});

test("placeholders inside the query don't capture later values", () => {
  const code = bridgeCode({ action: "open", query: "__INDEX__", index: 7 });
  assert.match(code, /const QUERY = "__INDEX__";/);
  assert.match(code, /const INDEX = 7;/);
  assert.doesNotMatch(code, /__(ACTION|INDEX|LIMIT|PLUGIN_ID)__;/);
});

test("null placeholder is filtered: no matches is an empty list", async () => {
  const fake = new FakeObsidian({ suggest: () => [null] });
  const out = JSON.parse(await fake.eval(bridgeCode({ action: "query", query: "zzqxjv", limit: 50 })));
  assert.deepEqual(out, { results: [] });
});

test("results carry index, type, title, note, path, level", async () => {
  const fake = new FakeObsidian({ suggest: projectSuggestions });
  const out = JSON.parse(await fake.eval(bridgeCode({ action: "query", query: "#proj", limit: 50 })));
  assert.deepEqual(out.results, [
    { index: 0, type: "file", title: "Projects", note: "Templates/", path: "Templates/Projects.md", level: null },
    { index: 1, type: "headingsList", title: "project status", note: "", path: "Main.md", level: 1 },
    { index: 2, type: "file", title: "todo", note: "Projects/", path: "Projects/todo.md", level: null },
  ]);
});

test("a suggestion QS++ fails to render doesn't break the query", async () => {
  const fake = new FakeObsidian({ suggest: projectSuggestions, renderThrowsFor: "todo" });
  const out = JSON.parse(await fake.eval(bridgeCode({ action: "query", query: "proj", limit: 50 })));
  assert.equal(out.results.length, 3);
  assert.deepEqual(out.results[2], { index: 2, type: "file", title: "todo", note: "", path: "Projects/todo.md", level: null });
});

test("an error before suggestions are set propagates (no stale results)", async () => {
  let fail = false;
  const fake = new FakeObsidian({
    suggest: (input) => {
      if (fail) throw new Error("getSuggestions failed");
      return projectSuggestions(input);
    },
  });
  await fake.eval(bridgeCode({ action: "query", query: "proj", limit: 50 }));
  fail = true;
  await assert.rejects(fake.eval(bridgeCode({ action: "query", query: "proj", limit: 50 })), /getSuggestions failed/);
});

test("limit truncates results", async () => {
  const fake = new FakeObsidian({ suggest: projectSuggestions });
  const out = JSON.parse(await fake.eval(bridgeCode({ action: "query", query: "proj", limit: 2 })));
  assert.equal(out.results.length, 2);
});

test("modal is captured without showing it, cached, and open() is restored", async () => {
  const fake = new FakeObsidian({ suggest: projectSuggestions });
  await fake.eval(bridgeCode({ action: "query", query: "a", limit: 50 }));
  await fake.eval(bridgeCode({ action: "query", query: "b", limit: 50 }));
  assert.equal(fake.commandRuns, 1, "command run once, modal reused");
  assert.equal(fake.openCalls, 0, "real open() never called");
  assert.equal(fake.Modal.prototype.open, fake.origOpen, "prototype.open restored");
  assert.deepEqual(fake.inputs, ["a", "b"]);
});

test("modal is recreated when the plugin instance changes (plugin reloaded)", async () => {
  const fake = new FakeObsidian();
  await fake.eval(bridgeCode({ action: "query", query: "a", limit: 50 }));
  fake.plugin = {};
  await fake.eval(bridgeCode({ action: "query", query: "a", limit: 50 }));
  assert.equal(fake.commandRuns, 2);
});

test("QS++ missing or disabled is reported before anything else", async () => {
  for (const [plugin, installed] of [["missing", false], ["disabled", true]] as const) {
    const fake = new FakeObsidian({ plugin });
    const out = JSON.parse(await fake.eval(bridgeCode({ action: "query", query: "x", limit: 50 })));
    assert.deepEqual(out, { error: "QSP_NOT_INSTALLED", installed });
    assert.equal(fake.commandRuns, 0);
  }
});

test("open re-runs the query and chooses result n in the same eval", async () => {
  const fake = new FakeObsidian({ suggest: projectSuggestions });
  const out = JSON.parse(await fake.eval(bridgeCode({ action: "open", query: "#proj", index: 1 })));
  assert.equal(out.result.title, "project status");
  assert.equal(out.result.index, 1);
  assert.deepEqual(fake.inputs, ["#proj"]);
  assert.deepEqual(fake.chosen, [{ title: "project status", key: "Enter" }]);
});

test("open out of range chooses nothing", async () => {
  const fake = new FakeObsidian({ suggest: projectSuggestions });
  const out = JSON.parse(await fake.eval(bridgeCode({ action: "open", query: "#proj", index: 3 })));
  assert.deepEqual(out, { error: "INDEX_OUT_OF_RANGE", index: 3, count: 3 });
  assert.deepEqual(fake.chosen, []);
});
