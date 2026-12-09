import assert from "node:assert/strict";

const target = process.argv[2] || process.env.NEXUS_APP_URL;
assert.ok(target, "Provide the deployment HTTPS origin.");
const base = new URL(target);
assert.equal(base.protocol, "https:", "Use the deployed HTTPS origin.");
assert.ok(!["localhost", "127.0.0.1", "[::1]"].includes(base.hostname), "Use the deployed host.");
const get = (path) => fetch(new URL(path, base), { redirect: "manual", signal: AbortSignal.timeout(20000) });

const [home, readiness, inbox, guest, thread] = await Promise.all([
  get("/"), get("/api/ready"), get("/api/demo-inbox"), get("/api/auth/session"), get("/api/threads"),
]);
assert.equal(home.status, 200, "Homepage");
assert.equal(home.headers.get("x-content-type-options"), "nosniff", "Security headers");
assert.equal(inbox.status, 404, "Loopback mail is disabled");
assert.deepEqual(await guest.json(), { mode: "hosted", level: "guest" });
assert.equal(thread.status, 401, "Protected conversations reject an anonymous request");
assert.equal(readiness.status, 200, "Hosted dependencies did not pass readiness");
assert.deepEqual(await readiness.json(), { ready: true, mode: "hosted" });
console.log("Hosted readiness and unauthenticated boundaries passed. Run the provider and two-account acceptance scenarios before sign-off.");
