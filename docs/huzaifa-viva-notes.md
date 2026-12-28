# Huzaifa viva notes — Nexus Gateway
- SM-02 exact facts: deterministic extractive, verbatim grounding, provenance, secret-context filtering; no LLM extraction claim.
- SM-03 distillation: extractive Structured State Object, 80% token-budget trigger, TokenBudgetMonitor seam for SM-04.
- Provider failure: format repair retry, consent-gated external fallback, honest failure traces; simulated tests.
- Single-provider: ordered consent-gated selection, external skipped when remote not allowed; real Ollama endpoint still config-dependent.
- NFR-03: synthetic 100x35 benchmark, extraction/recall measured, secret leaks checked.
- VR-01: 5 MB text/code/PDF-text ingestion, rights/consent retained, scanned/compressed PDF rejected clearly.
- NFR-02/04/05: local routing latency benchmark, module inventory, trace summary excluding content/secrets.
- ML-02: grouped near-duplicates prevent leakage, reproducible 70/15/15 split, frozen test hash, rules baseline; rerun on full dataset.
- ML-03: QLoRA on Colab/Kaggle, train split only, provider-pool serving, versioned rollback; dry-run is not trained-model evidence.
