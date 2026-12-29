import test from "node:test"; import assert from "node:assert/strict";
import { parseCodeOutput } from "../src/lib/server/providers.ts";
test("bare JSON",()=>assert.equal(parseCodeOutput('{"summary":"s","language":"python","code":"print(1)"}').code,"print(1)"));
test("fenced JSON",()=>assert.equal(parseCodeOutput('```json\n{"summary":"s","language":"python","code":"print(1)"}\n```').language,"python"));
test("prose wrapped JSON",()=>assert.equal(parseCodeOutput('Here:\n{"summary":"s","language":"c++","code":"int main(){}"}\nDone').language,"c++"));
test("fenced code fallback",()=>assert.match(parseCodeOutput('```python\nprint(2)\n```').code,/print/));
test("long summary truncated",()=>assert.equal(parseCodeOutput(JSON.stringify({summary:"x".repeat(900),language:"python",code:"x=1"})).summary.length,500));
test("invalid rejected",()=>assert.throws(()=>parseCodeOutput("no code here")));
