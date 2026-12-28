import { readdir, readFile } from "node:fs/promises";
import { planPrompt, validatePlan } from "../src/lib/server/routing.ts";
import { percentile, summarizeTrace } from "../src/lib/server/diagnostics.ts";

// NFR-02 bounded routing latency + NFR-04 modular architecture inventory +
// NFR-05 diagnostics summary. Local deterministic evidence only; this is
// not hosted p95, load testing, or production observability.
const prompts = [
  "Write a Python function to sort tasks",
  "Search latest Nexus Gateway sources and then write code",
  "Summarize my uploaded document",
  "Generate an image poster for the demo",
  "hello there",
];
const samples = [];
for (let i = 0; i < 1000; i++) {
  const start = performance.now();
  const plan = planPrompt(prompts[i % prompts.length], null);
  validatePlan(plan.steps.map((step) => step.task));
  samples.push(performance.now() - start);
}
const serverDir = new URL("../src/lib/server/", import.meta.url);
const modules = (await readdir(serverDir)).filter((name) => name.endsWith(".ts")).sort();
const imports = {};
for (const name of modules) {
  const text = await readFile(new URL(name, serverDir), "utf8");
  imports[name] = [...text.matchAll(/from "\.\/([a-z-]+)"/g)].map((m) => `${m[1]}.ts`);
}
const trace = summarizeTrace({ version: "2.1.0", manual: null, repairedPlan: true, steps: [
  { id: "task-1", intent: "code", dependsOn: [], profile: "local", provider: "ollama", model: "gemma4:e4b", status: "complete", durationMs: 12, detail: "ok" },
  { id: "task-2", intent: "search", dependsOn: ["task-1"], profile: "none", provider: "none", status: "blocked", durationMs: 1, detail: "blocked" },
]});
console.log(JSON.stringify({
  nfr02RoutingLatencyMs: { samples: samples.length, p50: percentile(samples, .5), p95: percentile(samples, .95), max: Math.max(...samples), boundMs: 50 },
  nfr04Modules: modules,
  nfr04LocalImports: imports,
  nfr05TraceSummary: trace,
  limits: ["Local deterministic routing only", "No hosted/load p95 claimed", "Trace summary excludes prompt/answer/content/secrets"],
}, null, 2));
