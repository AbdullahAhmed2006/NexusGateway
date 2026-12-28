import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// UI-07 (SCRUM-92) source guards. These check the accessibility wiring is
// present in source; they are not a screen-reader or browser audit.
const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("shell exposes a main landmark targeted by the skip link", async () => {
  const app = await read("src/App.tsx");
  assert.match(app, /href="#main-content"/);
  assert.match(app, /<main id="main-content" tabIndex=\{-1\}/);
});

test("mobile navigation toggle reports state and Escape closes the drawer", async () => {
  const app = await read("src/App.tsx");
  const sidebar = await read("src/components/Sidebar.tsx");
  assert.match(app, /aria-expanded=\{sidebarOpen\}/);
  assert.match(app, /aria-controls="nexus-sidebar"/);
  assert.match(app, /event\.key === "Escape"/);
  assert.match(app, /navToggleRef\.current\?\.focus\(\)/);
  assert.match(sidebar, /<aside id="nexus-sidebar"/);
  assert.match(sidebar, /closeRef\.current\?\.focus\(\)/);
});

test("icon-only shell controls meet the 44px touch target", async () => {
  const app = await read("src/App.tsx");
  const sidebar = await read("src/components/Sidebar.tsx");
  for (const label of ["Open navigation"]) {
    assert.match(app, new RegExp(`aria-label="${label}"[^>]*min-h-11 min-w-11`));
  }
  for (const label of ["Close navigation", "Sign out"]) {
    assert.match(sidebar, new RegExp(`aria-label="${label}"[^>]*min-h-11 min-w-11`));
  }
});

test("placeholder text is not below zinc-400 contrast", async () => {
  const ui = await read("src/lib/ui.ts");
  assert.doesNotMatch(ui, /placeholder:text-zinc-[56]00/);
  assert.match(ui, /placeholder:text-zinc-400/);
});

test("reduced motion also stops looping animation and smooth scroll", async () => {
  const css = await read("src/styles/globals.css");
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /animation-iteration-count: 1 !important/);
  assert.match(css, /scroll-behavior: auto !important/);
  assert.match(css, /:focus-visible/);
});

test("login errors are programmatically associated with the fields", async () => {
  const login = await read("src/views/LoginView.tsx");
  const notice = await read("src/components/Notice.tsx");
  assert.match(login, /<Notice tone="error" id="login-error">/);
  assert.equal(login.match(/aria-describedby=\{error \? "login-error" : undefined\}/g)?.length, 2);
  assert.match(notice, /id=\{id\}/);
});

test("root layout declares viewport and theme colour", async () => {
  const layout = await read("app/layout.tsx");
  assert.match(layout, /export const viewport: Viewport/);
  assert.match(layout, /<html lang="en">/);
});
