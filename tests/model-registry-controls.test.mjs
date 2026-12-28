import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  defaultRegistryFilters,
  filterRegistry,
  registryOptions,
  registryResultLabel,
  registrySummary,
} from "../src/lib/model-registry-controls.ts";

const models = [
  { id: "ollama-on-premises", version: "2", provider: "Ollama", model: "gemma4:e4b", intents: ["code"], status: "active", environment: "on-premises" },
  { id: "postgres-document-index", version: "2", provider: "PostgreSQL", model: "Hybrid index", intents: ["document"], status: "active", environment: "local" },
  { id: "nexus-local-preview", version: "0.1.0", provider: "Nexus Gateway", model: "Legacy examples", intents: ["code"], status: "retired", environment: "local" },
];

test("UI-06 options come only from registry data present", () => {
  assert.deepEqual(registryOptions(models, "intents"), ["code", "document"]);
  assert.deepEqual(registryOptions(models, "status"), ["active", "retired"]);
  assert.deepEqual(registryOptions([], "environment"), []);
});

test("UI-06 filters combine query, intent, status and environment", () => {
  const shown = filterRegistry(models, { ...defaultRegistryFilters, query: "ollama", intent: "code", status: "active", environment: "on-premises" });
  assert.deepEqual(shown.map((m) => m.id), ["ollama-on-premises"]);
  assert.deepEqual(filterRegistry(models, { ...defaultRegistryFilters, status: "retired" }).map((m) => m.id), ["nexus-local-preview"]);
  assert.equal(filterRegistry(models, { ...defaultRegistryFilters, query: "no-such-model" }).length, 0);
});

test("UI-06 sort is stable by profile, provider or status", () => {
  assert.deepEqual(filterRegistry(models, defaultRegistryFilters).map((m) => m.id),
    ["nexus-local-preview", "ollama-on-premises", "postgres-document-index"]);
  assert.equal(filterRegistry(models, { ...defaultRegistryFilters, sort: "provider" })[0].provider, "Nexus Gateway");
  assert.equal(filterRegistry(models, { ...defaultRegistryFilters, sort: "status" })[0].status, "active");
});

test("UI-06 summary counts describe the full registry, shown is filtered size", () => {
  const summary = registrySummary(models, 1);
  assert.equal(summary.total, 3);
  assert.equal(summary.shown, 1);
  assert.deepEqual(summary.byStatus, [{ label: "active", count: 2 }, { label: "retired", count: 1 }]);
  assert.deepEqual(summary.intentsCovered, ["code", "document"]);
  assert.equal(registryResultLabel(summary), "Showing 1 of 3 routing profiles.");
  assert.equal(registryResultLabel(registrySummary([], 0)), "No routing profiles in the registry.");
});

test("UI-06 view has real controls, loading/empty states and no fake admin/billing claims", async () => {
  const source = await readFile(new URL("../src/views/ModelsView.tsx", import.meta.url), "utf8");
  assert.match(source, /Registry controls/);
  assert.match(source, /Loading routing profiles/);
  assert.match(source, /No routing profiles match these controls/);
  assert.match(source, /aria-live="polite"/);
  assert.match(source, /no admin role or billing control/);
  assert.doesNotMatch(source, /380_000|MODEL_USAGE|PLANS|nx_live_/);
});
