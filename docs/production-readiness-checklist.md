# Nexus Gateway production-readiness checklist

External configuration that code alone cannot finish, in the order it should
be done. No secret values belong in this file, in chat, or in the repo: every
secret is entered only in the provider dashboard / secure entry flow for that
service. Do not claim production-ready until every box is checked on the
deployed revision.

Last reconciled against `master` at `06f1e9f` (merge of PR #16,
28 December 2026). At that revision the code for Sprints 1–3 is merged and
the local test suite is 94/94, but the hosted items below — in particular
migrations `202612280001`–`202612280007`, custom SMTP, live OAuth, and an
HTTPS model host — are still pending. Merged code is not production
evidence until these boxes are checked on the deployed revision.

## 1. Supabase database migrations

- [ ] Apply every file in `supabase/migrations/` in filename order as a
      migration administrator, including the newest ones:
      `202612280001_email_otp.sql` (typed OTP),
      `202612280002_document_removal_preview.sql` (VR-05/VR-07 lifecycle),
      `202612280003_document_chunks.sql` (VR-02 chunk index),
      `202612280004_memory_foundation.sql` (SM-02/SM-03 memory),
      `202612280005_document_chunk_embeddings.sql` (VR-02 chunk vectors;
      ranking computes vectors on the fly until this is applied),
      `202612280006_memory_checkpoints.sql` (SM-08 memory checkpoints,
      PR #14; checkpoint routes report unavailable until this is applied),
      `202612280007_token_usage.sql` (SM-04 / SCRUM-82 measured token
      usage, PRs #15–#16; until this is applied no usage events are
      recorded and the usage API reports `available: false` with null
      totals — unknown, never fake zeros).
- [ ] Confirm which migrations hosted already has before re-applying; code
      detects the lifecycle columns, chunk table, embedding columns,
      memory tables, checkpoint table and usage table and falls back
      safely, but production should run with all migrations applied. The
      five earlier migrations (`20261115…` and `202612090001`–`…0004`)
      were applied to the hosted database; `202612280001`–`202612280007`
      still need a migration administrator on hosted.
- [ ] Set a password for the `nexus_runtime` role, enable its login, and use
      its server-side TLS connection string for `DATABASE_URL`. Set
      `NEXUS_DATABASE_CA` if the database certificate needs a custom CA.
- [ ] After the chunk migration, re-index existing documents (Documents →
      Index) so pre-migration uploads get chunks; new uploads index
      automatically when indexing consent is on.

## 2. Supabase Auth: SMTP and email templates

- [ ] Configure custom SMTP in Supabase Auth (sender domain verified:
      SPF/DKIM/DMARC) so confirmation, OTP and reset mail actually delivers.
- [ ] Site URL = exact deployed HTTPS origin (`NEXUS_APP_URL`); allow the
      exact `/auth/callback` URL. Enforce email confirmation and the
      12-character minimum password. Email OTP expiry at most 24 hours.
- [ ] **Confirm signup** template includes the typed 6-digit code token
      `{{ .Token }}` and keeps the confirmation-link fallback
      `{{ .SiteURL }}/auth/confirm#purpose=verify&token={{ .TokenHash }}`.
- [ ] **Reset password** template uses
      `{{ .SiteURL }}/auth/confirm#purpose=reset&token={{ .TokenHash }}`.
- [ ] App-side security mail: set `NEXUS_SMTP_URL` (SMTPS) and
      `NEXUS_MAIL_FROM` (verified sender) in the hosting dashboard.
- [ ] Live test: signup → OTP code arrives and verifies; confirmation link
      verifies on another device; password reset mail arrives and works.

## 3. Google and GitHub OAuth clients

- [ ] Create a Google OAuth client and a GitHub OAuth app; register each
      provider's redirect target as the Supabase project's Auth callback URL.
- [ ] Add both clients (ID + secret) in Supabase Auth providers. Secrets go
      only into Supabase/provider dashboards.
- [ ] Live test on the deployed origin: Google sign-in, GitHub sign-in,
      cancellation at each provider, and TOTP challenge after OAuth for an
      account with an authenticator enrolled.

## 4. Model HTTPS host

- [ ] Run the approved `gemma4:e4b` model (digest-pinned in the registry) on
      an always-on machine; launch `node scripts/serve-ollama.mjs` there with
      a separate `NEXUS_OLLAMA_TOKEN` (32-byte random base64url).
- [ ] Put a TLS gateway in front of the relay; set `NEXUS_OLLAMA_URL` to the
      HTTPS URL and the matching `NEXUS_OLLAMA_TOKEN` in the hosting
      dashboard. Set `NEXUS_OLLAMA_MODEL=gemma4:e4b`.
- [ ] Remote fallback variables (`NEXUS_REMOTE_OLLAMA_URL`,
      `NEXUS_REMOTE_OLLAMA_TOKEN`) only for an explicitly approved external
      service; otherwise leave unset.
- [ ] Live test: a coding prompt returns a real model answer (not a curated
      example) and the trace shows the approved model/digest.

## 5. Hosting environment and protection (Vercel or Node host)

- [ ] Set before deploying: `NEXUS_MODE=hosted`, `NEXUS_APP_URL` (exact HTTPS
      origin), `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`,
      `NEXUS_AUTH_SECRET` (fresh 32-byte random; rotating it signs out
      sessions), `DATABASE_URL`, `NEXUS_DATABASE_CA` if needed,
      `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `NEXUS_SMTP_URL`,
      `NEXUS_MAIL_FROM`, `NEXUS_OLLAMA_URL`, `NEXUS_OLLAMA_TOKEN`,
      `NEXUS_OLLAMA_MODEL`. Leave `NEXT_PUBLIC_NEXUS_SHOW_PROTOTYPES` unset so
      prototype views stay hidden.
- [ ] Optional, only with approved keys entered in the hosting secret
      store: provider-pool lists `NEXUS_GEMINI_KEYS`, `NEXUS_GROQ_KEYS`,
      `NEXUS_OPENROUTER_KEYS` (IR-03, PR #12; see docs/provider-pool.md).
      With none set the pool is inert. The pool is mock-tested only — no
      real Gemini/Groq/OpenRouter key has been exercised yet — so verify
      model names and per-key RPM/RPD defaults against each provider
      dashboard before relying on them, and note pool state is in-memory
      per server instance. Adding or rotating keys changes the external
      destination set, so owners must re-allow external providers.
- [ ] Optional: `NEXUS_DAILY_TOKEN_BUDGET` (SM-04; default 200,000
      tokens/day, warning at 80%). At `06f1e9f` this only reports usage;
      100% blocking/enforcement is a later slice, not yet merged.
- [ ] Deploy the reviewed revision (`npm ci`, `npm run build`, `npm start`
      on Node 24, or the authorized Vercel project).
- [ ] Remove Vercel deployment protection only when the above is verified,
      so the public production URL is reachable for evaluation.

## 6. Hosted verification

- [ ] `npm run verify:hosted -- https://YOUR-APP-HOST` passes, including
      `/api/ready` returning success (origin/signing, Supabase Auth with
      email/Google/GitHub and autoconfirm off, owner-scoped schema, Redis,
      SMTP, model endpoint).
- [ ] Two-account isolation on hosted: documents, chunks, threads,
      citation previews, memory facts, checkpoints and token-usage totals
      of account A are invisible/404 to account B.
- [ ] Document flow on hosted: upload → chunk count shown → chat match
      returns a grounded excerpt with chunk ID → View source resolves the
      chunk → removal makes preview unavailable and clears chunks.
- [ ] Memory flow on hosted (after migrations `…0004` and `…0006`):
      facts/state are recorded, a checkpoint can be created, listed,
      restored and deleted, and restoring rewinds memory state only —
      conversation turns are not rewound.
- [ ] Token usage on hosted (after migration `…0007`): a real model
      dispatch records measured input/output tokens, replaying the same
      request does not double-count, a dispatch with no reported counts
      stays unknown (null, not zero), and `tokenUsage` in
      `GET /api/routing-preferences` shows measured totals, unknown
      dispatches, budget and the 80% warning state correctly.
- [ ] Redis fallback: history still loads when cache is unavailable.

## 7. Browser matrix

- [ ] Current Chrome, Edge, Firefox and Safari/WebKit on desktop; one
      Android Chrome and one iOS Safari pass.
- [ ] Each: signup + OTP, login, OAuth, document upload/search/preview,
      coding prompt, trace/inspector, mobile-width layout, keyboard-only
      navigation and visible focus.
- [ ] Record browser/version/date/result per row; file bugs as issues, do
      not mark acceptance from a single browser.

## 8. Decisions still needed from the team/department

- [ ] **ML-03 GPU decision:** where routing-SLM training/inference would run
      (local GPU, rented GPU, or deferred). Until decided and measured, no
      trained-SLM accuracy or latency claim is made; IR-01 remains the rule
      classifier with its synthetic evaluation set.
- [ ] **ML-01/ML-02 dataset:** the routing dataset is not in the repo at
      `06f1e9f`. The 100-record pilot pack is synthetic draft data with
      0 human-reviewed records; AI-assisted review does not count toward
      the 5,000 human-reviewed target. Record exact human-reviewed vs
      AI-assisted counts in the dataset README when it lands, then ML-02
      leakage-safe splits/baselines before any ML-03 training claim.
- [ ] **SM-04 remaining slices:** at `06f1e9f` capture/persist (PR #15) and
      the usage API (PR #16) are merged. Still to land/verify: real
      measured-data Analytics UI replacing the mock, budget enforcement,
      the calibrated token-budget monitor, provider-pool usage capture
      (currently Ollama dispatches only), and the 90-day
      purge/daily-aggregate job for `nexus.model_usage_events`.
- [ ] **Embedding hosting decision (VR-02 follow-up):** pgvector in Supabase,
      a ChromaDB service, or an embedding API. The current index is hybrid
      BM25 + a local deterministic hashed n-gram vector (384-dimensional,
      lexical — not all-MiniLM, no ChromaDB/pgvector, cosine in-app); see
      docs/vr02-embeddings.md for the provider seam and swap path. Hosted
      schemas also need migration 202612280005 applied for stored vectors
      (ranking computes them on the fly until then).
- [ ] **Department cloud confirmation:** written confirmation that the
      chosen cloud deployment (frontend + backend + database + model host)
      satisfies the FYP-I deployment requirement, since local-only or
      frontend-only hosting was recorded as insufficient.
- [ ] Exact FYP-I evaluation date/slot once the department shares it, then
      freeze the deployed revision and rehearse the demo on production.

Deployment note 2026-12-28: Supabase project resumed; production sync triggered.


Deployment update 2026-12-28: hosted migrations 202612280001-007 applied; Vercel production deploy triggered.

