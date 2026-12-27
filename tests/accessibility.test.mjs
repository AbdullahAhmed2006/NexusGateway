import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

// Static assertions only: they guard the accessibility/responsive hooks in
// source, they do not replace a browser check at mobile width.
test("skip link targets the main content region", async () => {
  const app = await read("src/App.tsx");
  assert.match(app, /href="#main-content"/);
  assert.match(app, /Skip to main content/);
  assert.match(app, /id="main-content"/);
  assert.match(app, /focus:not-sr-only/);
});

test("streaming and loading status are announced politely", async () => {
  const app = await read("src/App.tsx");
  const workspace = await read("src/views/WorkspaceView.tsx");
  assert.match(app, /role="status" aria-live="polite"/);
  assert.match(workspace, /Receiving response/);
  assert.ok((workspace.match(/aria-live="polite"/g) ?? []).length >= 2);
});

test("global visible focus and reduced-motion rules exist", async () => {
  const css = await read("src/styles/globals.css");
  assert.match(css, /:focus-visible\s*\{[^}]*outline:/);
  assert.match(css, /prefers-reduced-motion/);
});

test("workspace layout keeps mobile-safe wrapping and shrink guards", async () => {
  const workspace = await read("src/views/WorkspaceView.tsx");
  const app = await read("src/App.tsx");
  assert.match(app, /min-w-0 flex-1/);
  assert.match(workspace, /flex-wrap/);
  assert.match(workspace, /max-w-\[90%\]/);
  assert.match(workspace, /break-words/);
  assert.match(workspace, /sm:px-7/);
});
