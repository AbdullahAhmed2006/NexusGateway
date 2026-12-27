import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { planPrompt } from "../src/lib/server/routing.ts";

const fixture = JSON.parse(
  await readFile(new URL("./fixtures/classifier-eval.json", import.meta.url), "utf8"),
);

test("IR-01 labelled evaluation set meets the accuracy threshold", () => {
  assert.ok(fixture.cases.length >= 60, "evaluation set stays broad enough to be meaningful");
  const misses = [];
  for (const testCase of fixture.cases) {
    const predicted = planPrompt(testCase.prompt, null).steps.map((step) => step.task.intent);
    if (JSON.stringify(predicted) !== JSON.stringify(testCase.expected)) {
      misses.push({ prompt: testCase.prompt, expected: testCase.expected, predicted });
    }
  }
  const accuracy = (fixture.cases.length - misses.length) / fixture.cases.length;
  assert.ok(
    accuracy >= 0.9,
    `classifier exact-sequence accuracy ${(accuracy * 100).toFixed(1)}% below 90%; misses: ${JSON.stringify(misses)}`,
  );
});

test("IR-01 evaluation set covers every intent, compounds and ambiguity", () => {
  const categories = new Set(fixture.cases.map((testCase) => testCase.category));
  for (const category of ["single-code", "single-document", "single-search", "single-media", "compound", "ambiguous"]) {
    assert.ok(categories.has(category), `missing category ${category}`);
  }
});
