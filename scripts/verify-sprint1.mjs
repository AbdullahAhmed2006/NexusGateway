import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Secret, TOTP } from "otpauth";
import sharp from "sharp";

const base = new URL(process.env.NEXUS_TEST_URL || "http://127.0.0.1:3000");
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(base.hostname), "Run against the loopback demo.");
const password = randomBytes(18).toString("base64url");
const nextPassword = randomBytes(18).toString("base64url");
const email = "verification-" + randomUUID() + "@example.test";
const secondEmail = "verification-" + randomUUID() + "@example.test";
const otpEmail = "verification-" + randomUUID() + "@example.test";
const a = { cookie: "" };
const b = { cookie: "" };
const anotherDevice = { cookie: "" };
const guest = { cookie: "" };
let passes = 0;

async function call(path, { client = guest, method = "GET", data, status = 200, stream = false, binary = false } = {}) {
  const headers = { Origin: base.origin, "User-Agent": "Nexus local verification" };
  if (client.cookie) headers.Cookie = client.cookie;
  const isMultipart = data instanceof FormData;
  if (data && !isMultipart) headers["Content-Type"] = "application/json";
  const response = await fetch(new URL(path, base), {
    headers, method, body: isMultipart ? data : data && JSON.stringify(data),
    redirect: "manual", signal: AbortSignal.timeout(60_000),
  });
  assert.equal(response.status, status, method + " " + path.split("?")[0]);
  const cookie = response.headers.get("set-cookie");
  if (cookie) client.cookie = cookie.split(";")[0];
  if (stream) {
    assert.match(response.headers.get("content-type"), /^text\/event-stream\b/);
    return (await response.text()).trim().split("\n\n").filter((frame) => frame.startsWith("id: ")).map((frame, index) => {
      const [id, event, payload] = frame.split("\n");
      assert.equal(id, "id: " + (index + 1));
      return { event: event.slice(7), data: JSON.parse(payload.slice(6)) };
    });
  }
  if (binary) return new Uint8Array(await response.arrayBuffer());
  return response.json();
}

async function test(name, action) {
  await action();
  passes++;
  console.log("PASS " + name);
}

const post = (path, data, client = guest, status = 200) => call(path, { client, method: "POST", data, status });
const patch = (path, data, client, status = 200) => call(path, { client, method: "PATCH", data, status });
const inbox = async (address) => (await call("/api/demo-inbox?email=" + encodeURIComponent(address))).mail;
const login = (address, value, client, status = 200) => post("/api/auth/login", { email: address, password: value }, client, status);
const linkData = (message) => Object.fromEntries(new URLSearchParams(new URL(message.action_url).hash.slice(1)));

async function signUp(address) {
  await post("/api/auth/signup", { email: address, password, full_name: "Nexus Tester" }, guest, 202);
  return linkData((await inbox(address)).find((message) => message.action_url));
}

function upload(name, contents, type) {
  const data = new FormData();
  data.set("document", new File([contents], name, { type }));
  data.set("rights", "yes");
  return data;
}

const registry = await call("/api/auth/session");
assert.equal(registry.mode, "local", "Start the local demo before running this suite.");
await test("AM-01 email and password validation", async () => {
  await post("/api/auth/signup", { email: "invalid-address", password }, guest, 400);
  await post("/api/auth/signup", { email, password: "short" }, guest, 400);
});

await test("AM-01 verification, duplicate registration and one-time link", async () => {
  const link = await signUp(email);
  await post("/api/auth/signup", { email, password: nextPassword }, guest, 202);
  assert.equal((await inbox(email)).length, 2);
  await login(email, password, a, 403);
  assert.equal((await post("/api/auth/verify", link)).result, "verified");
  await post("/api/auth/verify", link, guest, 400);
  await post("/api/auth/verify", await signUp(secondEmail));
});

await test("AM-01 typed 6-digit email OTP code (SCRUM-9)", async () => {
  await post("/api/auth/signup", { email: otpEmail, password, full_name: "Nexus Tester" }, guest, 202);
  const codeMail = (await inbox(otpEmail)).find((message) => message.subject.includes("verification code is"));
  assert.ok(codeMail, "OTP code mail present in demo inbox");
  const code = codeMail.subject.match(/\b(\d{6})\b/)[1];
  const wrong = code === "000000" ? "000001" : "000000";
  await post("/api/auth/verify", { email: otpEmail, code: wrong }, guest, 400);
  await post("/api/auth/verify", { email: otpEmail, code: "12345" }, guest, 400);
  assert.equal((await post("/api/auth/verify", { email: otpEmail, code })).result, "verified");
  await post("/api/auth/verify", { email: otpEmail, code }, guest, 400);
  assert.equal((await login(otpEmail, password, { cookie: "" })).level, "full");
});

await test("AM-02 protected session and secure login", async () => {
  await call("/api/threads", { status: 401 });
  await call("/api/threads", { client: { cookie: "nexus-local-session=invalid-session" }, status: 401 });
  await login(email, "incorrect-password", a, 401);
  assert.equal((await login(email, password, a)).level, "full");
  await login(secondEmail, password, b);
  assert.equal((await call("/api/auth/session", { client: a })).email, email);
  const denied = await fetch(new URL("/api/threads", base), {
    method: "POST", headers: { Origin: "https://example.test", "Content-Type": "application/json", Cookie: a.cookie }, body: "{}",
  });
  assert.equal(denied.status, 403);
});

await test("AM-05 durable Unicode profile and image validation", async () => {
  const updated = await patch("/api/user/profile", { name: "عبداللہ", bio: "Nexus demo" }, a);
  assert.equal(updated.profile.name, "عبداللہ");
  const png = await sharp({ create: { width: 16, height: 16, channels: 4, background: "#6963eb" } }).png().toBuffer();
  const data = new FormData();
  data.set("avatar", new File([png], "avatar.png", { type: "image/png" }));
  assert.ok((await post("/api/user/avatar", data, a)).profile.has_avatar);
  const invalid = new FormData();
  invalid.set("avatar", new File(["invalid"], "avatar.png", { type: "image/png" }));
  await post("/api/user/avatar", invalid, a, 400);
  assert.ok((await call("/api/user/avatar", { client: a, binary: true })).length > 50);
  await call("/api/user/avatar", { client: b, status: 404 });
  await call("/api/user/avatar", { status: 401 });
});

let threadId;
await test("SM-06 thread creation, rename, pin, search and owner isolation", async () => {
  const id = randomUUID();
  const first = await post("/api/threads", { id, title: "Initial thread" }, a, 201);
  const repeated = await post("/api/threads", { id, title: "Initial thread" }, a);
  assert.equal(repeated.thread.id, first.thread.id);
  threadId = first.thread.id;
  await patch("/api/threads/" + threadId, { title: "Lecture notes", pinned: true }, a);
  const found = await call("/api/threads?q=Lecture", { client: a });
  assert.deepEqual(found.threads.map((item) => item.id), [threadId]);
  assert.equal(found.threads[0].pinned, true);
  assert.deepEqual((await call("/api/threads?q=Lecture", { client: b })).threads, []);
  await call("/api/threads/" + threadId, { client: b, status: 404 });
  await patch("/api/threads/" + threadId, { title: "Outsider change" }, b, 404);
});

async function run(prompt, requestId = randomUUID(), client = a, intent = null) {
  return call("/api/threads/" + threadId + "/turns", {
    client, method: "POST", data: { requestId, prompt, intent }, stream: true,
  });
}

await test("UI-01, IR-04 and UI-06 ordered SSE and idempotent retry", async () => {
  const prompt = "Write Python code and then search the web";
  const id = randomUUID();
  const results = await run(prompt, id);
  assert.equal(results[0].event, "turn");
  const trace = results.filter((event) => event.event === "trace").map((event) => event.data);
  assert.deepEqual(trace.map((step) => step.intent), ["code", "search"]);
  assert.deepEqual(trace[1].dependsOn, [trace[0].id]);
  assert.equal(trace[1].status, "blocked");
  assert.equal(results.at(-1).event, "done");
  assert.equal(results.at(-1).data.requestId, id);
  assert.deepEqual(await run(prompt, id), results);
  await post("/api/threads/" + threadId + "/turns", { requestId: id, prompt: "Alter the prompt" }, a, 409);

  const cutRequestId = randomUUID();
  const response = await fetch(new URL("/api/threads/" + threadId + "/turns", base), {
    method: "POST", headers: { Origin: base.origin, Cookie: a.cookie, "Content-Type": "application/json" },
    body: JSON.stringify({ requestId: cutRequestId, prompt: "Write a CSS example" }),
  });
  const reader = response.body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /event: turn|: processing/);
  await reader.cancel();
  const savedPath = "/api/threads/" + threadId;
  const stopAt = Date.now() + 48_000;
  while (!(await call(savedPath, { client: a })).turns.some((turn) => turn.request_id === cutRequestId)) {
    assert.ok(Date.now() < stopAt, "A disconnected request should finish and save its response");
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  assert.equal((await run("Write a CSS example", cutRequestId)).at(-1).event, "done");
  const history = await call("/api/threads/" + threadId, { client: a });
  assert.equal(history.turns.length, 2);
  assert.equal(history.turns.filter((turn) => turn.request_id === cutRequestId).length, 1);
});

await test("SM-01 durable history, read-through cache, and another device", async () => {
  const path = "/api/threads/" + threadId;
  await login(email, password, anotherDevice);
  const warm = await call(path, { client: anotherDevice });
  assert.equal(warm.source, "cache");
  await run("Write a SQL example");
  const cold = await call(path, { client: anotherDevice });
  assert.equal(cold.source, "postgres");
  assert.equal(cold.turns.length, 3);
  assert.deepEqual((await call(path, { client: a })).turns, cold.turns);
});

await test("DP-01 and DP-02 consent, document matching, withdrawal and isolation", async () => {
  const choices = await call("/api/consents", { client: a });
  assert.deepEqual(Object.values(choices.current), [null, null, null]);
  const save = (purpose, accepted) => post("/api/consents", { purpose, accepted, version: choices.version }, a);
  const draft = () => upload("notes.txt", "The test milestone is zirconium.", "text/plain");
  await post("/api/documents", draft(), a, 403);
  await save("ingestion", true);
  await save("vectorization", true);
  const { document } = await post("/api/documents", draft(), a, 201);
  assert.equal(document.indexed, true);
  assert.ok(document.chunk_count >= 1);
  assert.deepEqual((await call("/api/documents", { client: b })).documents, []);
  await patch("/api/documents", { id: document.id, action: "delete" }, b, 404);
  const query = 'Find "zirconium" in my document';
  const chunks = (events) => events.filter((event) => event.event === "delta").map((event) => event.data.text).join("");
  const requestId = randomUUID();
  const response = await run(query, requestId);
  assert.match(chunks(response), /Matched notes.txt/);
  const [evidence, artifact] = response.find((frame) => frame.event === "results").data;
  assert.equal(evidence.kind, "evidence");
  assert.equal(artifact.kind, "artifact");
  assert.equal(artifact.taskId, evidence.taskId);
  assert.ok(artifact.file.text.includes(evidence.source.excerpt));
  assert.ok(artifact.file.text.includes(document.id));
  assert.deepEqual(await run(query, requestId), response);
  assert.equal(evidence.source.location.line, 1);
  assert.ok(evidence.source.chunkId.startsWith(document.id + "#chunk-"));
  assert.ok(evidence.sources.length >= 1);
  assert.equal(evidence.sources[0].chunkId, evidence.source.chunkId);
  assert.ok(artifact.file.text.includes(evidence.source.chunkId));
  const { preview: chunkPreview } = await call(
    "/api/documents/" + document.id + "/preview?chunk=" + encodeURIComponent(evidence.source.chunkId),
    { client: a },
  );
  assert.equal(chunkPreview.chunkId, evidence.source.chunkId);
  assert.match(chunkPreview.excerpt, /zirconium/);
  await call("/api/documents/" + document.id + "/preview?chunk=" + encodeURIComponent(evidence.source.chunkId), { client: b, status: 404 });
  const previewPath = "/api/documents/" + document.id + "/preview?q=zirconium";
  const { preview } = await call(previewPath, { client: a });
  assert.equal(preview.title, "notes.txt");
  assert.match(preview.excerpt, /zirconium/);
  assert.equal(preview.state, "active");
  await call(previewPath, { client: b, status: 404 });
  await call(previewPath, { status: 401 });
  const history = await call("/api/threads/" + threadId, { client: anotherDevice });
  assert.deepEqual(history.turns.find((turn) => turn.request_id === requestId).results, [evidence, artifact]);
  await save("vectorization", false);
  assert.match(chunks(await run(query)), /Document matching is off/);
  assert.equal((await call("/api/documents", { client: a })).documents[0].indexed, false);
  assert.equal((await call("/api/consents", { client: a })).history.length, 3);
  await save("ingestion", false);
  await post("/api/documents", draft(), a, 403);
});

await test("VR-05 and VR-07 document removal lifecycle and unavailable preview", async () => {
  const choices = await call("/api/consents", { client: b });
  const save = (purpose, accepted) => post("/api/consents", { purpose, accepted, version: choices.version }, b);
  await save("ingestion", true);
  await save("vectorization", true);
  const { document } = await post("/api/documents",
    upload("removal.md", "# Removal\n\n## State\nThe removable term is quartz.", "text/markdown"), b, 201);
  assert.equal(document.state, "active");
  const previewPath = "/api/documents/" + document.id + "/preview?q=quartz";
  const { preview } = await call(previewPath, { client: b });
  assert.equal(preview.location.section, "State");
  await call(previewPath, { client: a, status: 404 });
  const removed = await patch("/api/documents", { id: document.id, action: "delete" }, b);
  assert.equal(removed.state, "deleted");
  assert.equal(removed.cleanup.contentRemoved, true);
  assert.equal(removed.cleanup.indexRemoved, true);
  const listed = (await call("/api/documents", { client: b })).documents.find((item) => item.id === document.id);
  assert.equal(listed.state, "deleted");
  assert.equal(listed.indexed, false);
  assert.equal(listed.cleanup_report.attempts, 1);
  await call(previewPath, { client: b, status: 410 });
  await call(previewPath, { client: a, status: 404 });
  await patch("/api/documents", { id: document.id, action: "index" }, b, 404);
  const again = await patch("/api/documents", { id: document.id, action: "delete" }, b);
  assert.equal(again.state, "deleted");
  assert.equal(again.cleanup.attempts, 1);
});

await test("AM-07 owner session inventory and per-device revocation", async () => {
  const { devices } = await call("/api/auth/sessions", { client: a });
  assert.equal(devices.length, 2);
  const remote = devices.find((device) => !device.current);
  await post("/api/auth/sessions", { id: remote.id }, b, 404);
  await post("/api/auth/sessions", { id: remote.id }, a);
  await call("/api/threads", { client: anotherDevice, status: 401 });
});

await test("AM-06 private reset, one-time link, notification and revocation", async () => {
  const known = await post("/api/auth/reset-password", { email }, guest, 202);
  const unknown = await post("/api/auth/reset-password", { email: randomUUID() + "@example.test" }, guest, 202);
  assert.deepEqual(known, unknown);
  const link = linkData((await inbox(email)).find((message) => message.subject.includes("Reset")));
  const recoveryClient = { cookie: "" };
  assert.equal((await post("/api/auth/verify", link, recoveryClient)).result, "reset");
  await post("/api/auth/verify", link, guest, 400);
  await call("/api/threads", { client: recoveryClient, status: 403 });
  await patch("/api/auth/reset-password", { password: nextPassword }, recoveryClient);
  assert.ok((await inbox(email)).some((message) => message.subject.includes("password changed")));
  await call("/api/threads", { client: a, status: 401 });
  await login(email, password, a, 401);
  await login(email, nextPassword, a);
});

await test("AM-04 and AM-08 authenticators, recovery and forced re-enrollment", async () => {
  await post("/api/auth/2fa", { action: "enroll" }, guest, 401);
  const setup = await post("/api/auth/2fa", { action: "enroll" }, a);
  assert.match(setup.qr, /^data:image\/png;base64,/);
  const otp = new TOTP({ secret: Secret.fromBase32(setup.secret) });
  const step = Date.now();
  const code = otp.generate({ timestamp: step });
  await post("/api/auth/2fa", { action: "activate", code: "invalid" }, a, 400);
  const { recoveryCodes } = await post("/api/auth/2fa", { action: "activate", code }, a);
  assert.equal(new Set(recoveryCodes).size, 10);
  assert.equal((await call("/api/auth/session", { client: a })).authenticator, true);
  await post("/api/auth/logout", undefined, a);
  assert.equal((await login(email, nextPassword, a)).level, "challenge");
  await call("/api/threads", { client: a, status: 403 });
  await post("/api/auth/2fa", { action: "verify", code }, a, 400);
  const next = otp.generate({ timestamp: step + 30_000 });
  await post("/api/auth/2fa", { action: "verify", code: next }, a);
  assert.equal((await call("/api/auth/session", { client: a })).level, "full");
  await post("/api/auth/logout", undefined, a);
  await login(email, nextPassword, a);
  await login(email, nextPassword, anotherDevice);
  assert.equal((await post("/api/auth/2fa", { action: "recover", code: recoveryCodes[0] }, a)).level, "reenroll");
  await call("/api/threads", { client: a, status: 403 });
  await post("/api/auth/2fa", { action: "recover", code: recoveryCodes[0] }, anotherDevice, 401);
  assert.equal((await login(email, nextPassword, anotherDevice)).level, "challenge");
  await post("/api/auth/2fa", { action: "enroll" }, anotherDevice, 403);
  await post("/api/auth/2fa", { action: "recover", code: recoveryCodes[0] }, anotherDevice, 400);
  const replacement = await post("/api/auth/2fa", { action: "enroll" }, a);
  const replacementOtp = new TOTP({ secret: Secret.fromBase32(replacement.secret) });
  await post("/api/auth/2fa", { action: "activate", code: replacementOtp.generate() }, a);
  assert.equal((await call("/api/auth/session", { client: a })).level, "full");
  assert.ok((await inbox(email)).some((message) => message.subject.includes("recovery started")));
});

await test("SM-06 archive removal and AM-07 sign out everywhere", async () => {
  await patch("/api/threads/" + threadId, { archived: true }, a);
  assert.deepEqual((await call("/api/threads?q=Lecture", { client: a })).threads, []);
  await call("/api/threads/" + threadId, { client: a, status: 404 });
  await post("/api/auth/sessions", { action: "all" }, a);
  await call("/api/threads", { client: a, status: 401 });
});

await test("IR-06 versioned model registry and retirement", async () => {
  const { version, models } = await call("/api/models", { client: b });
  assert.equal(models.find((entry) => entry.active).version, version);
  assert.ok(models.some((entry) => !entry.active && entry.status === "retired"));
});

await test("DP-07 provider privacy defaults and authenticated preferences", async () => {
  await call("/api/routing-preferences", { status: 401 });
  const before = await call("/api/routing-preferences", { client: b });
  assert.equal(before.preference.allow_remote, false);
  await patch("/api/routing-preferences", { allowRemote: "yes" }, b, 400);
  if (!before.providers.some((provider) => provider.environment === "external" && provider.active)) {
    await patch("/api/routing-preferences", { allowRemote: true }, b, 409);
  }
  assert.equal((await patch("/api/routing-preferences", { allowRemote: false }, b)).preference.allow_remote, false);
});

await test("IR-07 and IR-08 oversized plan rejection and clarification without model usage", async () => {
  const { thread } = await post("/api/threads", { title: "Routing verification" }, b, 201);
  threadId = thread.id;
  const limit = (await call("/api/routing-preferences", { client: b })).callsReserved;
  await post("/api/threads/" + threadId + "/turns", {
    requestId: randomUUID(), prompt: Array(9).fill("Write Python code").join(" and then "),
  }, b, 422);
  const result = await run("Do the thing please", randomUUID(), b);
  assert.equal(result[0].data.trace.steps.length, 0);
  assert.match(result.filter((frame) => frame.event === "delta").map((frame) => frame.data.text).join(""), /Which task/);
  const strict = await run("Write Python code and then do the thing", randomUUID(), b);
  assert.equal(strict[0].data.trace.steps.length, 0);
  const repaired = await run('Find "milestone" in my document\nReturn an exact quote.', randomUUID(), b);
  assert.equal(repaired[0].data.trace.repairedPlan, true);
  assert.deepEqual(repaired[0].data.trace.steps.map((step) => step.intent), ["document"]);
  assert.equal((await call("/api/routing-preferences", { client: b })).callsReserved, limit);
});

await test("SM-07 fact correction and approval is owner-scoped", async () => {
  await call("/api/memory/facts", { status: 401 });
  await run("We decided SCRUM-80 must keep the Rs 149 discount exact.", randomUUID(), b);
  const mine = await call("/api/memory/facts", { client: b });
  assert.equal(mine.available, true);
  const discount = mine.facts.find((fact) => fact.value === "Rs 149");
  assert.ok(discount, "extracted fact listed for owner");
  const other = { cookie: "" };
  const otherEmail = "verification-" + randomUUID() + "@example.test";
  await post("/api/auth/verify", await signUp(otherEmail));
  await login(otherEmail, password, other);
  assert.ok(!(await call("/api/memory/facts", { client: other })).facts
    .some((fact) => fact.factId === discount.factId));
  await post("/api/memory/facts", { factId: discount.factId, action: "approve" }, other, 404);
  await post("/api/memory/facts",
    { factId: discount.factId, action: "correct", value: 'password is "hunter2abc"' }, b, 400);
  const corrected = await post("/api/memory/facts",
    { factId: discount.factId, action: "correct", value: "Rs 199" }, b);
  assert.equal(corrected.fact.supersedesFactId, discount.factId);
  const after = await call("/api/memory/facts", { client: b });
  assert.equal(after.facts.find((fact) => fact.factId === discount.factId).status, "corrected");
  assert.ok(after.facts.some((fact) => fact.value === "Rs 199" && fact.status === "approved"));
  await post("/api/memory/facts", { factId: discount.factId, action: "reject" }, b, 409);
});

await test("SM-09/SM-08/SM-05 conflicts, checkpoints and context migration are owner-scoped", async () => {
  await call("/api/memory/conflicts", { status: 401 });
  await call("/api/memory/checkpoints", { status: 401 });
  await call("/api/memory/migration?threadId=" + threadId, { status: 401 });

  // SM-09: a later labelled fact contradicting an approved one surfaces.
  await run("The budget is Rs 5000.", randomUUID(), b);
  const budgetFacts = (await call("/api/memory/facts", { client: b })).facts;
  const budget = budgetFacts.find((fact) => fact.value === "Rs 5000");
  assert.ok(budget, "budget fact extracted");
  await post("/api/memory/facts", { factId: budget.factId, action: "approve" }, b);
  await run("The budget is Rs 6000.", randomUUID(), b);
  const conflicts = (await call("/api/memory/conflicts", { client: b })).conflicts;
  const conflict = conflicts.find((item) => item.key === "budget");
  assert.ok(conflict, "budget conflict surfaced");
  assert.equal(conflict.existing.value, "Rs 5000");
  assert.equal(conflict.incoming.value, "Rs 6000");
  const other = { cookie: "" };
  const otherEmail = "verification-" + randomUUID() + "@example.test";
  await post("/api/auth/verify", await signUp(otherEmail));
  await login(otherEmail, password, other);
  assert.deepEqual((await call("/api/memory/conflicts", { client: other })).conflicts, []);
  await post("/api/memory/conflicts", {
    existingFactId: conflict.existing.factId,
    incomingFactId: conflict.incoming.factId,
    choice: "accept-incoming",
  }, other, 404);
  const resolved = await post("/api/memory/conflicts", {
    existingFactId: conflict.existing.factId,
    incomingFactId: conflict.incoming.factId,
    choice: "accept-incoming",
  }, b);
  assert.equal(resolved.fact.value, "Rs 6000");
  assert.equal(resolved.fact.supersedesFactId, budget.factId);
  assert.ok(!(await call("/api/memory/conflicts", { client: b })).conflicts
    .some((item) => item.key === "budget"));

  // SM-08: checkpoint, move memory on, restore.
  const { checkpoint } = await post("/api/memory/checkpoints",
    { action: "create", threadId, label: "Verify checkpoint" }, b, 201);
  assert.ok(checkpoint.factCount > 0);
  assert.equal((await call("/api/memory/checkpoints?threadId=" + threadId, { client: b }))
    .checkpoints.length, 1);
  assert.deepEqual((await call("/api/memory/checkpoints", { client: other })).checkpoints, []);
  await run("The deadline is 10 Jan 2027.", randomUUID(), b);
  await post("/api/memory/checkpoints",
    { action: "restore", checkpointId: checkpoint.checkpointId }, other, 404);
  const { restored } = await post("/api/memory/checkpoints",
    { action: "restore", checkpointId: checkpoint.checkpointId }, b);
  assert.equal(restored.threadId, threadId);
  assert.ok(!(await call("/api/memory/facts", { client: b })).facts
    .some((fact) => fact.value === "10 Jan 2027"));

  // SM-05: export carries approved facts + checksum; migrate to a new thread.
  const exported = (await call(
    "/api/memory/migration?threadId=" + threadId + "&targetModel=verify-model",
    { client: b },
  )).package;
  assert.equal(exported.kind, "nexus-context-migration");
  assert.equal(exported.targetModel, "verify-model");
  assert.ok(exported.facts.some((fact) => fact.value === "Rs 6000"));
  assert.ok(exported.checksum.length === 64);
  const { migration } = await post("/api/memory/migration",
    { action: "migrate", threadId, targetModel: "verify-model" }, b, 201);
  assert.notEqual(migration.threadId, threadId);
  assert.ok(migration.importedFacts >= 1);
  assert.equal(migration.provenance.sourceThreadId, threadId);
  await post("/api/memory/migration",
    { action: "import", package: { ...exported, checksum: "0".repeat(64) } }, b, 400);
});

if (process.env.NEXUS_VERIFY_MODEL === "1") {
  await test("IR-04, IR-05, IR-06 and UI-06 real Ollama code, ordered results and single persisted run", async () => {
    const prompt = "Write a short Python function named square that returns the square of an integer.";
    const requestId = randomUUID();
    const before = await call("/api/routing-preferences", { client: b });
    const result = await run(prompt, requestId, b);
    const routes = result.filter((frame) => frame.event === "trace").map((frame) => frame.data);
    assert.equal(routes[0].provider, "Ollama");
    assert.equal(routes[0].model, "gemma4:e4b");
    assert.equal(routes[0].status, "complete", routes[0].detail);
    const code = result.find((frame) => frame.event === "results").data[0];
    assert.equal(code.language, "python");
    assert.match(code.code, /def square\(/);
    assert.equal(result.at(-1).event, "done");
    const after = await call("/api/routing-preferences", { client: b });
    const callsUsed = after.callsReserved - before.callsReserved;
    assert.ok(callsUsed === 1 || callsUsed === 2);
    assert.deepEqual(await run(prompt, requestId, b), result);
    assert.equal((await call("/api/routing-preferences", { client: b })).callsReserved, after.callsReserved);
    const history = await call("/api/threads/" + threadId, { client: b });
    assert.deepEqual(history.turns.filter((turn) => turn.request_id === requestId).map((turn) => turn.results[0]), [code]);
  });
}

console.log(passes + " verification groups passed against the loopback server.");
