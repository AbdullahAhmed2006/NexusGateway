import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  PoolHttpError,
  PoolQuotaError,
  PoolQueueTimeoutError,
  PoolUnavailableError,
} from "../src/lib/server/provider-pool.ts";
import { ProviderFailure } from "../src/lib/server/provider-recovery.ts";
import { consentNotice, describePoolStepError } from "../src/lib/server/pool-step-errors.ts";

// Regression: live chat on 2026-12-30 answered a general prompt with the
// generic "This step could not be completed" because producePoolStep
// rethrew every error it did not explicitly handle (PoolUnavailableError,
// plain consent-check / body-read failures) into runStep's generic catch.

test("consent-off chat gives the actionable Privacy notice, never generic", () => {
  const failure = describePoolStepError(new ProviderFailure("consent"), "chat");
  assert.equal(failure.status, "blocked");
  assert.equal(failure.summary, consentNotice);
  assert.match(failure.summary, /Enable external providers in Privacy/);
  assert.doesNotMatch(failure.summary, /could not be completed/);
});

test("provider HTTP failures surface status in summary and trace detail", () => {
  const limited = describePoolStepError(new PoolHttpError(429), "chat");
  assert.equal(limited.status, "failed");
  assert.match(limited.detail, /rate limited/);

  const down = describePoolStepError(new PoolHttpError(503), "chat");
  assert.match(down.summary, /HTTP 503/);
  assert.match(down.detail, /HTTP 503/);

  const network = describePoolStepError(new PoolHttpError(0), "chat");
  assert.match(network.detail, /network/);
});

test("pool unavailable is blocked with an actionable message", () => {
  const failure = describePoolStepError(
    new PoolUnavailableError("No configured provider supports this capability."),
    "chat",
  );
  assert.equal(failure.status, "blocked");
  assert.match(failure.summary, /Privacy \(Provider preferences\)/);
  assert.match(failure.detail, /No configured provider/);
});

test("quota and queue timeout keep their honest notices", () => {
  const quota = describePoolStepError(new PoolQuotaError("quota reason"), "chat");
  assert.equal(quota.status, "blocked");
  assert.equal(quota.summary, "quota reason");

  const busy = describePoolStepError(new PoolQueueTimeoutError(), "chat");
  assert.equal(busy.status, "failed");
  assert.match(busy.summary, /providers are busy/);
});

test("unknown plain errors keep their class name, never the generic notice alone", () => {
  const failure = describePoolStepError(new TypeError("db host secret detail"), "chat");
  assert.equal(failure.status, "failed");
  assert.match(failure.summary, /TypeError/);
  assert.match(failure.detail, /Unexpected TypeError during chat step/);
  // Error messages can carry internals; only the class name is surfaced.
  assert.doesNotMatch(failure.summary + failure.detail, /secret detail/);
});

test("chat step routes every pool failure through the mapper", async () => {
  const chat = await readFile(new URL("../src/lib/server/chat.ts", import.meta.url), "utf8");
  assert.match(chat, /describePoolStepError\(error, task\.intent\)/);
  assert.match(chat, /consent-check-failed/);
  assert.doesNotMatch(chat, /throw error;\n  }\n}\n\nasync function produce\(/);
});
