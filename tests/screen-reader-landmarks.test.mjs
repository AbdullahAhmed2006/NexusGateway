import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read=(p)=>readFileSync(new URL(`../${p}`,import.meta.url),"utf8");
test("workspace shell has single main landmark, no nested main in views",()=>{
  for(const f of ["src/views/WorkspaceView.tsx","src/views/ModelsView.tsx"]) assert.ok(!read(f).includes("<main"),f);
  assert.equal((read("src/App.tsx").match(/<main id="main-content"/g)||[]).length,1);
});
test("help heading is h2 inside shell, h1 standalone, no duplicate h1",()=>{
  const help=read("src/views/HelpView.tsx");
  assert.ok(help.includes('onBack ? "h1" : "h2"'));
  assert.ok(!help.includes("<h1"));
});
test("main does not remount on view change; focus moves explicitly",()=>{
  const app=read("src/App.tsx");
  assert.ok(!app.includes("key={effectiveView}"));
  assert.ok(app.includes("mainRef.current?.focus"));
});
