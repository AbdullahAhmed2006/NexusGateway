# NFR-01 / NFR-02 / NFR-04 / NFR-05 verification

Run `npm run benchmark:nfr`.

- **NFR-01 routing/cache latency:** routing plan latency is measured below (NFR-02 bound); history-cache reads record measured hit/miss/error counts and read-latency p50/p95/max per process (`historyCacheStats()` in `src/lib/server/history-cache.ts`, pure aggregation in `src/lib/server/cache-latency.ts`). `npm run benchmark:nfr` exercises real warm-hit and cold-miss cache reads and prints the measured summary. With no measured reads, hit ratio and latency are `null`, never a fake zero. This is per-instance evidence only: not hosted Redis latency, not fleet-wide p95, and no latency target is claimed as met without a hosted measurement.
- **NFR-02 bounded routing latency:** deterministic local `planPrompt` + `validatePlan` samples with p50/p95/max and a 50 ms local bound. This is not hosted or load-test p95.
- **NFR-04 maintainable modular architecture:** server module inventory and local import map for routing, dispatch, providers, provider recovery/selection, documents, document index/ingestion, memory, consent, diagnostics, session and release modules.
- **NFR-05 observable diagnostics:** `summarizeTrace` reports version, manual/repaired flags, step/status counts, duration, providers/models and slowest step while excluding prompt, answer, document content, detail text and secrets. Existing UI trace shows per-step status/duration; `/api/ready` reports readiness mode/status.

Limits: no production log aggregation, alerting, hosted latency, or load claim is made here. Hosted cache/routing latency still needs measurement in the deployed environment before any target is claimed.
