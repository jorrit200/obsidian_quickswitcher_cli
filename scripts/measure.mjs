// Measures the latency requirements (docs/REQUIREMENTS.md, NFR-1..3) against a running Obsidian instance.
// Usage: QSP_VAULT=<vault> npm run measure [-- --query <q>] [-- --json]
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { query } from "../dist/index.js";

const { values } = parseArgs({
  options: {
    query: { type: "string", default: "a" },
    json: { type: "boolean", default: false },
  },
});

if (!process.env.QSP_VAULT) {
  console.error("measure: set QSP_VAULT to the vault to measure against");
  process.exit(1);
}

const bin = fileURLToPath(new URL("../dist/bin.js", import.meta.url));
const silent = () => {};

async function timeRuns(runs, fn) {
  await fn(); // warm-up: the first call creates the hidden modal in Obsidian
  const ms = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    await fn();
    ms.push(performance.now() - t0);
  }
  ms.sort((a, b) => a - b);
  const at = (p) => ms[Math.min(ms.length - 1, Math.floor(p * ms.length))];
  return { runs, median: at(0.5), p95: at(0.95), max: ms[ms.length - 1] };
}

const results = [
  {
    id: "NFR-1",
    name: "library query, socket, in-process",
    target: 10,
    ...(await timeRuns(50, () => query(values.query, { transport: "socket", switcher: "plus", log: silent }))),
  },
  {
    id: "NFR-1",
    name: "library query, socket, in-process, core switcher",
    target: 10,
    ...(await timeRuns(50, () => query(values.query, { transport: "socket", switcher: "core", log: silent }))),
  },
  {
    id: "NFR-2",
    name: "CLI process, qsp --json <query>",
    target: 50,
    ...(await timeRuns(20, () => execFileSync(process.execPath, [bin, "--json", "--switcher", "plus", values.query], { stdio: "ignore" }))),
  },
  {
    id: "NFR-3",
    name: "library query, obsidian command fallback",
    target: 300,
    ...(await timeRuns(10, () => query(values.query, { transport: "cli", switcher: "plus", log: silent }))),
  },
];

if (values.json) {
  console.log(JSON.stringify(results, null, 2));
} else {
  const f = (n) => `${n.toFixed(1)} ms`.padStart(9);
  console.log(`query ${JSON.stringify(values.query)}, vault ${JSON.stringify(process.env.QSP_VAULT)}\n`);
  console.log("id     median      p95      max   target  runs  measurement");
  for (const r of results) {
    console.log(`${r.id}  ${f(r.median)}${f(r.p95)}${f(r.max)}  ${`≤${r.target}`.padStart(6)}  ${String(r.runs).padStart(4)}  ${r.name}`);
  }
}
