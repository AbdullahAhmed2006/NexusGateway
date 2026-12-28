# NFR-02 / NFR-04 / NFR-05 verification

Run `npm run benchmark:nfr`.

- **NFR-02 bounded routing latency:** deterministic local `planPrompt` + `validatePlan` samples with p50/p95/max and a 50 ms local bound. This is not hosted or load-test p95.
- **NFR-04 maintainable modular architecture:** server module inventory and local import map for routing, dispatch, providers, provider recovery/selection, documents, document index/ingestion, memory, consent, diagnostics, session and release modules.
- **NFR-05 observable diagnostics:** `summarizeTrace` reports version, manual/repaired flags, step/status counts, duration, providers/models and slowest step while excluding prompt, answer, document content, detail text and secrets. Existing UI trace shows per-step status/duration; `/api/ready` reports readiness mode/status.

Limits: no production log aggregation, alerting, hosted latency, or load claim is made here.
