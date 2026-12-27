import assert from "node:assert/strict";
import test from "node:test";
import { excerptWithLocation, verifiedCleanupReport } from "../src/lib/server/documents.ts";

const content = "# Project Plan\nIntro line.\n\n## Milestones\nThe zirconium milestone is due Friday.\nFinal line.";

test("VR-07 excerpt location reports section, line and offset", () => {
  const { excerpt, location } = excerptWithLocation(content, "zirconium");
  assert.match(excerpt, /zirconium milestone/);
  assert.equal(location.section, "Milestones");
  assert.equal(location.line, 5);
  assert.equal(content.slice(location.characterOffset, location.characterOffset + 9), "zirconium");
});

test("VR-07 exact excerpt lookup finds the cited passage", () => {
  const { location } = excerptWithLocation(content, "The zirconium milestone is due Friday.");
  assert.equal(location.section, "Milestones");
  assert.equal(location.line, 5);
});

test("VR-07 missing term falls back to the document start", () => {
  const { excerpt, location } = excerptWithLocation(content, "nonexistent");
  assert.match(excerpt, /Project Plan/);
  assert.equal(location.characterOffset, 0);
  assert.equal(location.line, 1);
});

test("VR-05 cleanup report records verified removal honestly", () => {
  const report = verifiedCleanupReport(2);
  assert.equal(report.contentRemoved, true);
  assert.equal(report.indexRemoved, true);
  assert.equal(report.externalCopies, "none-configured");
  assert.equal(report.metadataRetained, "tombstone");
  assert.equal(report.attempts, 2);
  assert.ok(!Number.isNaN(Date.parse(report.verifiedAt)));
});
