# Provider pool and IR-03 multi-provider routing

Implementation of the provider-pool architecture (design 2026-12-28):
any number of users share any number of API keys across Gemini, Groq and
OpenRouter. If 3 keys are busy with 3 users and a 4th request arrives, it
is assigned to the least-loaded eligible key, or queued fairly until a
key frees up instead of failing.

Code: `src/lib/server/provider-pool.ts` (registry, scheduler, queue,
quota interface, metering), wired into the chat path in
`src/lib/server/providers.ts` (`generateCodeViaPool`) and
`src/lib/server/chat.ts` (`produceCode`). Mock-provider tests:
`tests/provider-pool.test.mjs`.

## Configuration

Keys come only from comma-separated server environment lists. Enter them
in the hosting secret store / server env only — never in chat, GitHub, or
logs. Rotation is an env change plus restart/redeploy.

```text
NEXUS_GEMINI_KEYS=key1,key2,key3
NEXUS_GROQ_KEYS=key1,key2
NEXUS_OPENROUTER_KEYS=key1
```

With none of these set, the pool is inert and behaviour is unchanged
(on-premises Ollama, optional external Ollama fallback, curated local
examples). Key values are never logged or returned by any API; logs,
metering, traces and the status snapshot carry only masked key ids such
as `gemini-2-1a2b3c4d` (provider, position, short hash).

## Consent

Pool providers are external services, so they sit behind the same
explicit per-owner "allow external providers" preference as external
Ollama, re-checked before every dispatch attempt. The stored consent is
bound to a fingerprint of the configured external destinations
(external Ollama endpoint/digest and/or the pool's provider/model/masked
key ids). Adding or rotating pool keys therefore invalidates earlier
consent until the owner allows the new set — consent given for one
external destination never silently extends to another. With no pool
keys, the consent binding is byte-identical to the previous release.

On-premises Ollama keeps priority: the pool is used when no Ollama
provider is selected, or when the Ollama path fails as unavailable or
unparseable, within the per-step dispatch budget (3 dispatches reserved
per code task when pool keys and consent are present, otherwise 2).
Document contents and account data are never sent to pool providers;
only the coding-task text, exactly as with external Ollama.

## Registry, scheduling, retries

The registry lists each provider's model, OpenAI-compatible base URL,
capabilities (code/chat/document), cost tier, context limit and
conservative per-key RPM/RPD/max-in-flight defaults:

| Provider   | Model                                   | RPM | RPD  | In-flight |
|------------|-----------------------------------------|-----|------|-----------|
| Gemini     | `gemini-2.5-flash`                      | 15  | 1500 | 2         |
| Groq       | `llama-3.3-70b-versatile`               | 30  | 1000 | 2         |
| OpenRouter | `openrouter/free` | 20 | 50   | 2         |

These defaults are starting points, not verified account limits — check
them against each provider dashboard for the actual keys and adjust in
`providerRegistry` if needed.

Each key tracks in-flight count, requests in the current minute window
(RPM), requests today UTC (RPD), cooldown expiry, consecutive failures
and last error category. The scheduler picks the eligible key (healthy,
not cooling down, under RPM/RPD/in-flight limits, capability match) with
the least load: in-flight ratio dominates, then minute and day usage.

Dispatch retries are bounded (default 3 attempts, capped by the chat
dispatch budget and the number of capable keys):

- HTTP 429: the key cools down, honouring `Retry-After` (default 60s),
  and the request retries on the next key.
- HTTP 5xx or network failure: the key cools down briefly (15s,
  escalating with consecutive failures) and the retry prefers a
  different provider.
- Other 4xx (retired model, no free tier for that model, bad key) retry
  the next provider; malformed-output errors are not retried on another key.

## Fair queue

When no key is eligible, requests queue (max 100) instead of failing,
up to a queue timeout (default 15s, bounded by the turn deadline in the
chat path). Ordering is per-user fair: the user granted least recently
goes first, so one user's burst cannot monopolise freed keys; waiters
older than 5s are served strictly in arrival order so nobody starves
behind a stream of new users. A queue timeout returns an honest
"all configured model providers are busy" message. Wake-ups are
scheduled for the earliest cooldown/RPM-window expiry, and every lease
release re-runs the scheduler.

## Per-user quota and metering

Quota is checked before any pool allocation through the
`UserQuotaChecker` interface (`check(userId)` → allowed, or denied with
a reason; implementations may record on allow). The wired default is an
in-memory burst guard of 20 pool requests per minute per user; the
existing database daily model-call allowance remains authoritative. A
wallet-balance checker can implement the same interface later.

Every attempt is metered with provider, model, masked key id, hashed
user reference, latency, status (`ok`, `rate-limited`, `server-error`,
`client-error`, `error`, `quota-denied`, `queue-timeout`), HTTP status
and token usage when the provider reports it. The default sink writes
one JSON line per attempt to the server log; the last 500 events are
also kept in memory. Masked pool status (per-key load, windows,
cooldowns, health, queue length) is returned as `pool` from
`GET /api/routing-preferences` for the owner-facing health view.

## Known limits

- Pool state is in-memory per server instance. Multiple instances each
  schedule against their own view of RPM/RPD/cooldowns; a shared store
  (e.g. the existing Upstash Redis) is the multi-instance follow-up.
- Not yet tested with real Gemini/Groq/OpenRouter keys: request/response
  handling follows the OpenAI-compatible chat-completions shape and is
  covered by mock-provider tests only. Model names and free-tier limits
  must be confirmed against live accounts before relying on them.
- BYOK (users supplying their own keys) remains future scope.
