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
    redirect: "manual", signal: AbortSignal.timeout(25000),
  });
  assert.equal(response.status, status, method + " " + path.split("?")[0]);
  const cookie = response.headers.get("set-cookie");
  if (cookie) client.cookie = cookie.split(";")[0];
  if (stream) {
    assert.match(response.headers.get("content-type"), /^text\/event-stream\b/);
    return (await response.text()).trim().split("\n\n").map((frame, index) => {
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
  return linkData((await inbox(address))[0]);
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
  assert.equal((await inbox(email)).length, 1);
  await login(email, password, a, 403);
  assert.equal((await post("/api/auth/verify", link)).result, "verified");
  await post("/api/auth/verify", link, guest, 400);
  await post("/api/auth/verify", await signUp(secondEmail));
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
  assert.match(new TextDecoder().decode((await reader.read()).value), /event: turn/);
  await reader.cancel();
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
  assert.deepEqual((await call("/api/documents", { client: b })).documents, []);
  await patch("/api/documents", { id: document.id, action: "delete" }, b, 404);
  const query = 'Find "zirconium" in my document';
  const chunks = (events) => events.filter((event) => event.event === "delta").map((event) => event.data.text).join("");
  assert.match(chunks(await run(query)), /Matched notes.txt/);
  await save("vectorization", false);
  assert.match(chunks(await run(query)), /Document matching is off/);
  assert.equal((await call("/api/documents", { client: a })).documents[0].indexed, false);
  assert.equal((await call("/api/consents", { client: a })).history.length, 3);
  await save("ingestion", false);
  await post("/api/documents", draft(), a, 403);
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

console.log(passes + " local verification groups passed.");
