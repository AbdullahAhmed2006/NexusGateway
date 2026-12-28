# Nexus Gateway Sprint 1–3 evidence report

Filename retained from the Sprint 1 report; content now covers Sprints 1–3.
Last reconciled against `master` at `06f1e9f` (merge of PR #16,
28 December 2026).

## Sprint 1–3 status at `06f1e9f`

- **Tests:** `npm test` — **94/94 passing** on master `06f1e9f`
  (17 test files under `tests/`). TypeScript and production build were
  reported clean on the merged tree through PR #14, with PRs #15–#16
  adding the token-usage tests that bring the suite to 94. The local
  `verify:sprint1` suite was last reported at 18/18 groups (PRs #9–#10).
  These are local/synthetic results, not hosted production evidence.
- **Merged:** PRs #1–#12 and #14–#16 (see traceability table below).
  PR #13 was closed unmerged and replaced by the rebased PR #14; it is
  not part of master. Anything merged after `06f1e9f` is outside this
  report until it is reconciled again.
- **Not yet production:** hosted migrations `202612280001`–`202612280007`
  (including `202612280006_memory_checkpoints.sql` and
  `202612280007_token_usage.sql`), Supabase custom SMTP and email
  templates, live Google/GitHub OAuth, an HTTPS host for the approved
  model, `verify:hosted`, and the hosted browser matrix remain pending —
  see `docs/production-readiness-checklist.md`. Code detects the missing
  hosted tables/columns and falls back or reports unavailable rather
  than faking data.
- **Honest limits** are listed in their own section below; in short: no
  trained routing SLM (ML-01 dataset still draft, ML-02/ML-03 not done),
  memory extraction is deterministic/extractive (no LLM summarisation
  claim), VR-02 vectors are a local hashed lexical vector (not
  all-MiniLM/ChromaDB/pgvector), the provider pool is mock-tested only
  (no real provider keys exercised), and SM-04 token usage covers
  measured Ollama dispatches only with enforcement/UI slices still to
  land.

## Current status (Sprint 1 baseline, historical)

Reviewed against the 19 Sprint 1 stories and 21 implementation tasks in Jira. The `nexus-gateway` Vercel project uses Next.js on Node.js 24 with Supabase PostgreSQL and Auth and an Upstash Redis instance in the Mumbai region. The five SQL migrations were applied. A scoped `nexus_runtime` connection negotiated TLS 1.3 and could query documents only after entering the owner-scoped role. The loopback workspace uses Next.js 16.5.1, Node.js 24.14.0, PGlite and Ollama 0.40.6.

> Update at `06f1e9f`: the five applied migrations are the
> `20261115…`/`202612090001`–`…0004` set. Seven further migrations
> (`202612280001`–`202612280007`) exist in the repo and are applied by
> local PGlite, but still need a migration administrator on hosted
> Supabase before hosted OTP columns, document lifecycle/chunks/vectors,
> memory, checkpoints and token usage activate there.

On 12 December 2026 a protected Vercel deployment passed hosted password sign-in for two confirmed test accounts, protected conversation and document access, ordered SSE, and idempotent replay. It denied anonymous conversation access and disabled the demo inbox. `/api/ready` returned `503`. Custom mail delivery, Google and GitHub OAuth, and an HTTPS endpoint for the approved model remain pending. Public production is pending. [Protected Vercel deployment](https://vercel.com/abdullahaa1516-6820s-projects/nexus-gateway/ERutepuVyhZ6XoDaNjvGXndZcjdL)

Supabase Auth now uses the verified Vercel domain `https://nexus-gateway-fyp-abdullah.vercel.app`, with the exact `/auth/callback` allowlist, a 12-character minimum password, email confirmation and a one-hour code expiry. The default Vercel domain is configured to redirect to the canonical domain. Supabase requires custom SMTP on this plan before it accepts the confirmation and recovery email templates.

## Current build evidence

- `npm run build` passed compilation and TypeScript checks. The production dependency audit returned zero advisories.
- `NEXUS_VERIFY_MODEL=1 npm run verify:sprint1` passed 16 verification groups against the loopback production build. The suite used distinct synthetic accounts. The real Gemma 4 call returned a typed Python function and its route trace. Retrying the same request replayed the saved result without reserving another model call.
- A separate PostgreSQL migration test exercised the restricted runtime role, profile provisioning, and tenant-scoped routing preferences. A direct document read outside the owner role was denied.
- In Chrome the inspector stayed usable during a real code request. Closing and reopening it during generation preserved the result. The inspector changed to Saved and the trace named `gemma4:e4b`.
- The revised router passed a synthetic HTTPS provider test. Two accounts exercised opt-in isolation, withdrawal during on-premises failure, minimal fallback payloads, one format repair, zero model calls when no provider qualified, and no extra calls on replay.
- Hosted history recovered from PostgreSQL after targeted eviction of the synthetic Upstash cache entry. The cache read measured **3.29 ms P95** from 20 authenticated cache hits on the protected Mumbai deployment. The target was under 50 ms.
- Hosted document upload and matching preserved the exact cited excerpt. The SSE stream sent a separate text export with the document reference. Replay and reloading the thread preserved both stored results. The second account could see neither the document nor the conversation.
- The hosted app redeemed Supabase-generated confirmation and recovery tokens once, rejected unverified sign-in, revoked sessions after a password change, and routed OAuth cancellation to the configured origin. The tests used generated links. Mail delivery and successful Google/GitHub sign-in remain pending.
- Hosted authenticator enrollment, challenge, replay rejection, recovery and mandatory reenrollment passed on a synthetic account.
- The loopback Ollama relay refused anonymous requests, unsupported routes and oversized requests, then streamed valid code from the installed `gemma4:e4b` model.
- Vercel's source manifest was checked before upload. It excludes local environment files, demo account data, generated output and signing keys.
- The protected deployment served HTTPS and the expected browser protection headers. Eight initial client bundles were checked against ten configured credential types. No matching credential was found in those bundles.
- WebKit 26.5 on Windows passed local sign-in, document upload, SSE, inspector, evidence download and persisted reload at 390 pixels. The Firefox runner timed out while creating a blank test page. Safari device coverage remains pending.

## Sprint 1 stories

| Story | Jira | Development evidence | Pending production evidence |
| --- | --- | --- | --- |
| AM-01 Email registration | SCRUM-52 | Email and minimum password validation, duplicate-safe profile creation and one-time redemption of a hosted Supabase confirmation token. | Hosted signup and inbox delivery. |
| AM-02 Secure sign-in | SCRUM-53 | Signed sessions, owner-scoped resources, revocation and negative checks. Two confirmed test accounts signed in on the protected deployment. | Sign-in on the public release. |
| AM-03 Federated sign-in | SCRUM-55 | Google and GitHub PKCE initiation and tested hosted cancellation redirect to the configured origin. | Provider credentials, live sign-in, cancellation at the providers, and account linking. |
| AM-04 Authenticator | SCRUM-54 | Hosted QR enrollment, authenticator-only challenge, bad-code and replay rejection. | Public release. |
| AM-05 Profile and avatar | SCRUM-58 | Unicode profile, file validation, private avatar and two-account check. | Hosted database and image flow. |
| AM-06 Password reset | SCRUM-57 | Non-enumerating response, single-use link and reset tested. The hosted reset revoked existing sessions and accepted the new password. | Supabase email delivery and expiry and security notification delivery. |
| AM-07 Session review | SCRUM-56 | View devices and revoke one or all. Owner and revocation checks. | Second device on the hosted site. |
| AM-08 Two-factor recovery | SCRUM-61 | Hosted single-use recovery, session revocation, and mandatory TOTP re-enrollment. | Hosted security mail delivery. |
| UI-01 Streaming workspace | SCRUM-60 | Ordered SSE, persisted results after a lost connection, and desktop/mobile workspace. | HTTPS streaming through the selected host. |
| UI-02 Code blocks | SCRUM-59 | Highlighting, line numbers, raw copy, and source download. Real model code remains typed source data. | Browser acceptance on the hosted build. |
| UI-05 Help and examples | SCRUM-64 | Searchable pages before authentication. | Hosted walkthrough. |
| DP-01 Purpose-specific consent | SCRUM-63 | Versioned consent with owner-scoped upload, match and withdrawal checks. | Hosted database and retention check. |
| DP-02 Tenant isolation | SCRUM-62 | Owner checks and RLS for threads, preferences, documents, profiles, and avatars. Tested separate runtime role and owner role. | Hosted Redis and data-service isolation. Chroma, wallets, and external job stores remain outside this release candidate. |
| DP-03 Encryption and secrets | SCRUM-65 | TLS configuration, restricted database role, signed cookies, encrypted factor secrets, and browser security headers. | Negotiated TLS, hosted at-rest controls and deployment secret scans. |
| DP-05 Content rights | SCRUM-66 | Rights notice, explicit upload acknowledgement, separate training consent. | External provider data-use agreements before authorization. |
| SM-01 Persistent history | SCRUM-69 | Ordered history, reload on another authenticated session, recovery after Upstash eviction, and 3.29 ms P95 across 20 hosted cache reads. | Retention policy and public release. |
| SM-06 Thread organization | SCRUM-67 | Create, rename, pin, search, and archive with ownership. | Hosted multi-device walkthrough. |
| NFR-04 Browser compatibility | SCRUM-68 | Chromium coverage in Chrome and Edge and the WebKit 26.5 mobile-width flow on Windows. | Firefox, Safari on an Apple device, and the hosted browser matrix. |
| NFR-05 Approved integrations | SCRUM-70 | Pinned Gemma model, separated provider configuration and an opt-in fallback. Installed Ollama model reports Apache-2.0. | Service terms and licensed model inventory for the actual deployment. |

## Sprint 1 implementation tasks

| Jira | Task | Current verification |
| --- | --- | --- |
| SCRUM-8 | Reproducible setup and migrations | Production build and SQL for the local and least-privilege paths. Hosted migration execution pending. |
| SCRUM-9 | Signup and verification screens | Working loopback screens. Confirmation links mask the token after opening. |
| SCRUM-10 | Supabase registration | Callback and token implementation present. Live signup, email, and confirmation pending. |
| SCRUM-11 | JWT and session guard | Local signed-session and rejection tests. Hosted cookie and redirect test pending. |
| SCRUM-12 | Protected workspace shell | Local sign-in and protected workspace endpoints pass. |
| SCRUM-13 | OAuth | Both provider flows wired. Live IDP configuration and testing pending. |
| SCRUM-14 | Authenticator enrollment | QR enrollment, required challenge, and replay checks pass locally. |
| SCRUM-15 | Profile and avatar | Edits, PNG validation and unauthorized reads checked locally. |
| SCRUM-16 | Password reset and notifications | Local reset passes. Live Supabase mail and SMTP notices pending. |
| SCRUM-17 | Session review and revocation | Device list, individual revocation and sign out everywhere checked locally. |
| SCRUM-18 | Recovery codes | Protected one-time codes and forced re-enrollment checked locally. |
| SCRUM-19 | Consent interface | Settings and purpose controls present. |
| SCRUM-20 | Consent enforcement | Versioned writes and withdrawal block verified locally. |
| SCRUM-21 | Owner isolation | Two-account checks, restricted hosted PostgreSQL role and hosted conversation denial tested. |
| SCRUM-22 | TLS and secret protection | Server-only configuration, HTTPS enforcement and managed PostgreSQL TLS 1.3 tested. Live service checks remain. |
| SCRUM-34 | History and Redis recovery | Hosted cache hit, targeted eviction and recovery from the durable conversation verified. |
| SCRUM-39 | Thread organization | Local durable create, rename, pin, search, archive and reload. |
| SCRUM-44 | Ordered SSE workspace | Local ordered events and interrupted response recovery. Hosted proxy behavior pending. |
| SCRUM-45 | Code display and raw copy | Typed code plus existing highlighter and raw-code export. |
| SCRUM-47 | Figma interaction flows | Prior FigJam reference attached to Jira. Team design sign-off pending. |
| SCRUM-50 | UI, streaming and errors | Automated local cases and prior Chromium walkthrough. Hosted browsers and outstanding Firefox/Safari coverage pending. |

## Sprint 2 delivery slice

The selected slice contains eight of the 15 stories and seven corresponding implementation tasks including the coding adapter.

| Jira story | Application work | Remaining verification |
| --- | --- | --- |
| SCRUM-71 IR-06 | Versioned registry with pinned model digest, installed-model check, retired profile and bounded output. | Model verification on the hosted service. |
| SCRUM-75 IR-07 | Owner-checked plans reject unknown intents, excessive fan-out, out-of-order dependencies and more than eight tasks. Model calls reserve allowance before dispatch. | Hosted quota and policy verification. |
| SCRUM-76 IR-04 | Trace reports the service, model, version, duration, blocked reason and dependencies. The trace itself carries no source prompt or credentials. | Hosted trace. |
| SCRUM-77 IR-08 | Clarification before generation, one repair of a split prompt, one model format repair, and an eligible fallback after on-premises failure. | External fallback on the hosted services. |
| SCRUM-78 IR-05 | Ordered, separately typed code, document evidence, export artifacts and notices. The protected hosted stream, replay and history preserved the original citation and export. Real code output passed locally. | Hosted code generation and public release. |
| SCRUM-83 UI-03 | Collapsible inspector with run status, saved excerpts and document references, suggested code, and document status. | Hosted browser walkthrough. |
| SCRUM-85 DP-07 | On-premises default and explicit external authorization bound to the endpoint and model digest. The isolated test checked payload scope and revocation at dispatch. | External service approval and data-flow verification. |
| SCRUM-86 UI-06 | Durable reservation and replay using the same request ID. An edited prompt opens a new run. Model allowances do not increment for replay. | Hosted disconnect, quota and retry verification. Wallet billing remains outside the slice. |

Implementation tasks included SCRUM-26, SCRUM-29, SCRUM-30, SCRUM-31, SCRUM-32, SCRUM-33 and SCRUM-46. Benchmarked routing by free and Pro cost, held-out model accuracy, Redis Streams worker dispatch, and advanced fact memory remain outside this slice.

## Sprint 2–3 delivery since the slice above

The "Sprint 2 delivery slice" section above is the earlier baseline and is
superseded by the merged work below (all on master at `06f1e9f`):

- **Routing (IR):** IR-01 rule classifier with a 72-case synthetic
  evaluation (72/72, regression guard — not an ML accuracy claim);
  IR-02 parallel dispatch of independent plan steps with dependency
  ordering and failure isolation; IR-03 provider pool (Gemini/Groq/
  OpenRouter registry, least-loaded key scheduling, fair queue, bounded
  retries, consent-gated, masked key ids — mock-tested only, inert with
  no keys configured); IR-08 provider-failure recovery and consent-gated
  provider selection extracted and unit-tested with simulated failures.
- **Memory (SM):** SM-02 Tier 1 verbatim exact-fact extraction with
  grounding check and secret filtering; SM-03 Tier 2 extractive
  Structured State Object refreshed at 80% of the token budget; SM-07
  fact correction/approval (corrections supersede, provenance kept);
  SM-05 checksummed context export/import for model migration; SM-08
  memory checkpoints (create/list/restore/delete; memory state only,
  turns are not rewound); SM-09 labelled-fact conflict resolution;
  SM-04 Slices 1–2 measured token-usage capture/persist and the
  `tokenUsage` usage API (unknown counts stay null, replays do not
  double-count). NFR-03 long-conversation benchmark: synthetic
  100 sessions × 35 turns, extraction/recall 500/500, 0 secret leaks,
  0 stale corrections.
- **Documents (VR):** VR-01 large-file ingestion up to a visible 5 MB
  limit (text/Markdown/source/text-based PDF; unsupported, oversized,
  encrypted and scanned/compressed PDFs rejected clearly — no OCR);
  VR-02 hybrid BM25 + local hashed-vector retrieval (synthetic fixture
  Recall@5: main 1.000, paraphrase 0.923 hybrid vs 0.769 BM25-only, with
  the true-synonym miss reported, not hidden); VR-05 document removal
  lifecycle; VR-07 owner-checked citation preview by chunk ID.
- **NFR verification:** NFR-02 local routing-latency benchmark
  (1,000 deterministic samples, p95 ≈ 0.005 ms against a 50 ms local
  bound — not a hosted/load p95), NFR-04 module inventory/import map,
  NFR-05 trace diagnostics excluding prompt/answer/content/secrets
  (`docs/nfr-verification.md`). Accessibility basics: skip link,
  aria-live announcements, visible focus, reduced motion.
- **Auth:** typed 6-digit email OTP with resend and confirmation-link
  fallback (hosted delivery still needs custom SMTP + template).

## Pull-request traceability (master at `06f1e9f`)

Each member's work landed from their own GitHub account. "Tests" is the
suite size reported in that PR; the cumulative suite at `06f1e9f` is
94/94. Jira status is tracked separately — a merged PR is code evidence,
not by itself a Jira Done claim.

| PR | Merge | Author | Scope | Evidence / limit |
| --- | --- | --- | --- | --- |
| #1 | `b23d959` | AbdullahAhmed2006 | SCRUM-9 typed email OTP, prototype gating, router tests | 9/9 tests, verify:sprint1 16/16 local; hosted OTP needs SMTP + template + migration |
| #2 | `98e905e` | AbdullahAhmed2006 | IR-02 parallel dispatch, IR-01 eval, VR-05/VR-07, accessibility | 23/23 tests, IR-01 synthetic 72/72, verify:sprint1 17/17; hosted migration `…0002` pending |
| #3 | `229c090` | AbdullahAhmed2006 | SCRUM-88 VR-02 chunk index + BM25, production checklist | 27/27 tests, synthetic Recall@5 1.000; no embeddings/ChromaDB claim then |
| #4 | `b515589` | syedhuzaifa62 | SCRUM-79/81 SM-02/SM-03 two-tier memory foundation | Deterministic extractive memory, migration `…0004`; no LLM extraction claim, hosted migration pending |
| #5 | `b338f2d` | syedhuzaifa62 | SCRUM-57/77 provider-failure recovery tests | 43/43 tests, verify:sprint1 17/17; simulated failures only |
| #6 | `e4cfd0b` | syedhuzaifa62 | SCRUM-16 provider-selection tests | 47/47 tests, verify:sprint1 17/17; real Ollama endpoint not exercised |
| #7 | `78a49cd` | syedhuzaifa62 | SCRUM-99 NFR-03 long-conversation benchmark | Synthetic 500/500 extraction/recall, 0 leaks; extractive memory only |
| #8 | `392d6e8` | syedhuzaifa62 | SCRUM-87 VR-01 large-file ingestion (5 MB) | 47/47 tests, verify:sprint1 17/17; PDF is uncompressed-text extraction, no OCR |
| #9 | `1c594e5` | AbdullahAhmed2006 | SCRUM-80 SM-07 fact correction/approval | 44/44 tests, verify:sprint1 18/18; API unavailable on hosted until `…0004` |
| #10 | `e2390c4` | syedhuzaifa62 | SCRUM-66/68/70 NFR-02/04/05 verification | 55/55 tests, verify:sprint1 18/18; local deterministic only, no hosted/load claim |
| #11 | `f108f69` | AbdullahAhmed2006 | SCRUM-88 VR-02 hybrid BM25 + hashed-vector retrieval | 62/62 tests, paraphrase Recall@5 0.923 synthetic; not MiniLM/ChromaDB/pgvector, migration `…0005` hosted pending |
| #12 | `0729868` | AbdullahAhmed2006 | IR-03 provider pool, multi-provider routing | 72/72 tests incl. 17 mock-provider tests; no real provider keys tested, in-memory per instance |
| #13 | — closed, not merged | AbdullahAhmed2006 | SM-05/SM-08/SM-09 (first attempt) | Closed due to conflict; replaced by rebased PR #14 — do not cite as merged |
| #14 | `eb439b5` | AbdullahAhmed2006 | SM-05 context migration, SM-08 checkpoints, SM-09 conflicts | 85/85 tests, tsc/build clean; migration `…0006` checkpoints, hosted pending |
| #15 | `7c3890c` | umarwritescode07 | SCRUM-82 SM-04 Slice 1 token-usage capture/persist | Migration `…0007`; measured Ollama counts only, unknown ≠ zero, hosted pending |
| #16 | `06f1e9f` | umarwritescode07 | SCRUM-82 SM-04 Slice 2 usage API `tokenUsage` | Suite reaches 94/94; pre-migration API reports `available: false`, null totals |

## Honest limits (what is NOT claimed at `06f1e9f`)

- **Production/hosted:** public production is not live. Hosted migrations
  `202612280001`–`202612280007`, custom SMTP + `{{ .Token }}` template,
  live Google/GitHub OAuth sign-in, HTTPS model host, deployment
  protection removal, `verify:hosted` and the full browser matrix are
  pending (checklist). Earlier hosted evidence was a protected Vercel
  deployment with `/api/ready` returning `503`.
- **ML:** no trained routing SLM exists. IR-01 is a rule classifier
  (synthetic 72/72). ML-01's 100-record pilot is synthetic draft data
  with 0 human-reviewed records and is not in the repo; AI-assisted
  review does not count toward the 5,000 human-reviewed target. ML-02
  splits/baselines and ML-03 QLoRA training/serving are not done, and
  the GPU/host decision is still open — no SLM accuracy/latency claim.
- **Memory:** SM-02/SM-03 extraction is deterministic and extractive
  (verbatim facts + extractive state object, chars/4 token estimate
  labelled as an estimate); no LLM extraction/summarisation quality is
  claimed. Checkpoints restore memory state only, not conversation
  turns. Context migration's target model is provenance; per-turn
  routing still selects the serving model.
- **SM-04:** token usage is measured Ollama dispatches only;
  provider-pool dispatches do not record usage events yet, unreported
  counts stay unknown (null), and at `06f1e9f` the budget only reports
  (80% warning) — enforcement, real-data Analytics UI, calibrated
  monitor and the retention purge/aggregate job are later slices.
- **Retrieval:** VR-02's vector is a local deterministic hashed n-gram
  lexical vector (384-dim) — not all-MiniLM, no transformer, no
  ChromaDB/pgvector; cosine runs in-app over the owner's chunks, and
  Recall@5 numbers are from a small synthetic fixture, including a
  reported true-synonym miss. VR-01 PDF support is uncompressed
  text-stream extraction only; scanned/compressed PDFs are rejected,
  not OCRed.
- **Provider pool:** mock-provider tests only; no real
  Gemini/Groq/OpenRouter keys, model names or free-tier limits have
  been verified against live accounts. Pool state is in-memory per
  server instance (shared-store follow-up), and BYOK is future scope.
- **Performance/NFR:** latency and benchmark numbers are local and
  deterministic/synthetic (routing p95, NFR-03 retention, Redis cache
  P95 from 20 hosted hits). No hosted load-test p95, production log
  aggregation or alerting is claimed.
- **Tests:** 94/94 is the local unit suite at `06f1e9f`; several suites
  use synthetic fixtures and simulated provider failures. It does not
  substitute for hosted verification, real-key/provider testing, or
  browser-matrix acceptance.
