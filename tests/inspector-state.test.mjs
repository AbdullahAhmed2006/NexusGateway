import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  documentStateLabel,
  evidenceProvenanceLabel,
  liveStateLabel,
  traceStepLabel,
} from "../src/lib/inspector-state.ts";

test("UI-03 live state label reflects busy/saved/waiting honestly", () => {
  assert.equal(liveStateLabel(true, undefined), "Processing");
  assert.equal(liveStateLabel(false, { request_id: "r1" }), "Saved");
  assert.equal(liveStateLabel(false, undefined), "Waiting for a prompt");
});

test("UI-03 trace step label shows only recorded provider/model/duration", () => {
  assert.equal(
    traceStepLabel({ intent: "code", status: "complete", provider: "Ollama", model: "gemma4:e4b", durationMs: 120 }),
    "code · complete · Ollama · gemma4:e4b · 120 ms",
  );
  assert.equal(
    traceStepLabel({ intent: "document", status: "blocked", provider: "", durationMs: 0 }),
    "document · blocked",
  );
});

test("UI-03 document label includes real chunk count only when present", () => {
  assert.equal(documentStateLabel({ state: "active", indexed: true, chunk_count: 3 }), "Indexed · 3 chunks");
  assert.equal(documentStateLabel({ state: "active", indexed: true, chunk_count: 1 }), "Indexed · 1 chunk");
  assert.equal(documentStateLabel({ state: "active", indexed: false }), "Stored");
  assert.equal(documentStateLabel({ state: "deleting", indexed: true, chunk_count: 0 }), "Removing");
});

test("UI-03 evidence provenance never invents a location", () => {
  assert.equal(
    evidenceProvenanceLabel({ location: { section: "Intro", line: 4 }, chunkId: "c1", score: 0.876 }),
    "Intro · line 4 · chunk c1 · score 0.88",
  );
  assert.equal(evidenceProvenanceLabel({}), "Location not recorded");
});

test("UI-03 inspector distinguishes loading from empty and shows live steps", async () => {
  const source = await readFile(new URL("../src/components/WorkspaceInspector.tsx", import.meta.url), "utf8");
  assert.match(source, /Loading documents/);
  assert.match(source, /documents !== null && !documents\.length/);
  assert.match(source, /aria-live="polite"/);
  assert.match(source, /traceStepLabel/);
  assert.match(source, /evidenceProvenanceLabel/);
});
