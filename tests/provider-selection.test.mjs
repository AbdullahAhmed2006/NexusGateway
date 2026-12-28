import assert from "node:assert/strict";
import test from "node:test";
import { chooseCodeProvider } from "../src/lib/server/provider-selection.ts";

const provider = (id, environment = "on-premises") => ({ entry: { id, environment } });
const local = provider("ollama-on-premises");
const external = provider("ollama-external", "external");

test("SCRUM-16 single-provider mode skips external provider", async () => {
  const pinged = [];
  const selected = await chooseCodeProvider([local, external], false, async (candidate) => {
    pinged.push(candidate.entry.id);
    return candidate.entry.id === "ollama-external";
  });
  assert.equal(selected, null);
  assert.deepEqual(pinged, ["ollama-on-premises"]);
});

test("SCRUM-16 ordered selection prefers on-premises provider", async () => {
  const selected = await chooseCodeProvider([local, external], true, async () => true);
  assert.equal(selected.entry.id, "ollama-on-premises");
});

test("SCRUM-16 fallback selection excludes failed provider and can choose external with consent", async () => {
  const selected = await chooseCodeProvider(
    [local, external], true, async () => true, "ollama-on-premises",
  );
  assert.equal(selected.entry.id, "ollama-external");
});

test("SCRUM-16 unhealthy providers are skipped and null candidates ignored", async () => {
  const pinged = [];
  const selected = await chooseCodeProvider([null, local, external], true, async (candidate) => {
    pinged.push(candidate.entry.id);
    return candidate.entry.id === "ollama-external";
  });
  assert.equal(selected.entry.id, "ollama-external");
  assert.deepEqual(pinged, ["ollama-on-premises", "ollama-external"]);
});
