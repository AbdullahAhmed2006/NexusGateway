import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// SM-04 Slice 3: usage UI must show measured data only. These
// source checks guard against the old Analytics mock returning.
const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("SM-04 Analytics shows measured usage, no mock token data", async () => {
  const view = await read("../src/views/AnalyticsView.tsx");
  assert.match(view, /\/api\/routing-preferences/);
  assert.match(view, /measured tokens/);
  assert.match(view, /not available on this deployment yet/);
  assert.doesNotMatch(view, /380_000|4_200|MODEL_USAGE|MODEL_CONSUMPTION|PLANS/);
  assert.doesNotMatch(view, /Claude|DeepSeek|Gemini|FLUX/);
});

test("SM-04 data.ts no longer carries fake model/plan arrays", async () => {
  const data = await read("../src/lib/data.ts");
  assert.doesNotMatch(data, /MODEL_USAGE|MODEL_CONSUMPTION|export const PLANS|export const MODELS/);
});

test("SM-04 ProviderPreference panel is honest about unknown/unavailable", async () => {
  const panel = await read("../src/components/ProviderPreference.tsx");
  assert.match(panel, /measured tokens in the last 24 hours/);
  assert.match(panel, /at or above 80% of the daily budget/);
  assert.match(panel, /no token count reported by the provider/);
  assert.match(panel, /not available on this deployment yet/);
  assert.doesNotMatch(panel, /\$[0-9]|Pro Tier|Free Tier/);
});
