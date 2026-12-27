import { readFile } from "node:fs/promises";
import { planPrompt } from "../src/lib/server/routing.ts";

// IR-01 accuracy report for the deterministic rule classifier. This is a
// synthetic labelled set (tests/fixtures/classifier-eval.json), not the ML-01
// training dataset; no SLM/ML accuracy is claimed.
const fixture = JSON.parse(await readFile(new URL("../tests/fixtures/classifier-eval.json", import.meta.url), "utf8"));
const intents = ["code", "document", "search", "media"];
const stats = Object.fromEntries(intents.map((intent) => [intent, { tp: 0, fp: 0, fn: 0 }]));
const categories = new Map();
const misses = [];
let exact = 0;

for (const testCase of fixture.cases) {
  const predicted = planPrompt(testCase.prompt, null).steps.map((step) => step.task.intent);
  const ok = JSON.stringify(predicted) === JSON.stringify(testCase.expected);
  if (ok) exact++;
  else misses.push({ ...testCase, predicted });
  const category = categories.get(testCase.category) ?? { total: 0, correct: 0 };
  category.total++;
  if (ok) category.correct++;
  categories.set(testCase.category, category);
  for (const intent of intents) {
    const expectedCount = testCase.expected.filter((item) => item === intent).length;
    const predictedCount = predicted.filter((item) => item === intent).length;
    stats[intent].tp += Math.min(expectedCount, predictedCount);
    stats[intent].fp += Math.max(0, predictedCount - expectedCount);
    stats[intent].fn += Math.max(0, expectedCount - predictedCount);
  }
}

const total = fixture.cases.length;
console.log(`IR-01 rule classifier: ${exact}/${total} exact-sequence matches (${(100 * exact / total).toFixed(1)}%)`);
for (const [category, value] of categories) {
  console.log(`  ${category}: ${value.correct}/${value.total}`);
}
for (const intent of intents) {
  const { tp, fp, fn } = stats[intent];
  const precision = tp + fp ? tp / (tp + fp) : 1;
  const recall = tp + fn ? tp / (tp + fn) : 1;
  console.log(`  ${intent}: precision ${precision.toFixed(3)} recall ${recall.toFixed(3)} (tp=${tp} fp=${fp} fn=${fn})`);
}
if (misses.length) {
  console.log("Misses:");
  for (const miss of misses) {
    console.log(`  [${miss.category}] ${JSON.stringify(miss.prompt)} expected ${JSON.stringify(miss.expected)} got ${JSON.stringify(miss.predicted)}`);
  }
}
if (exact / total < 0.9) process.exitCode = 1;
