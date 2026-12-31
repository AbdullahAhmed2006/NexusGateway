import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const read = (p) => readFile(new URL(`../${p}`, import.meta.url), "utf8");
test("public privacy page exists and is linked", async () => {
  const page = await read("app/privacy/page.tsx");
  assert.match(page, /Privacy Policy/); assert.match(page, /External AI providers/);
  assert.match(await read("src/views/LoginView.tsx"), /href="\/privacy"/);
});
test("ask-bar touch targets are 44px", async () => {
  const w = await read("src/views/WorkspaceView.tsx");
  assert.doesNotMatch(w, /size-9 shrink-0 place-items-center rounded-full text-(zinc-100|black)/);
  assert.match(w, /Reset routing to Auto-route.*size-11/s);
  assert.match(await read("src/components/VoiceCapture.tsx"), /size-11 shrink-0/);
});
test("retention cron is secret-protected and scheduled", async () => {
  assert.match(await read("app/api/cron/retention/route.ts"), /CRON_SECRET/);
  assert.match(await read("vercel.json"), /\/api\/cron\/retention/);
  assert.match(await read("src/lib/server/token-usage.ts"), /purgeAllExpiredUsageEvents/);
});
