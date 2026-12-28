# Nexus Gateway

Next.js workspace with verified email sign-in, account security, PostgreSQL-backed chats, and coding tasks routed to an approved Ollama model when configured.

## Run locally

Use Node.js 24. From this repository:

```sh
npm ci
npm run demo
```

Open [Nexus Gateway](http://127.0.0.1:3000). The loopback demo creates its PostgreSQL data and signing key in the ignored `.nexus-local/` directory. Use an address ending in `@example.test`. Verification and password reset messages go to **Demo inbox**.

For live local inference, serve the reviewed `gemma4:e4b` model with Ollama. In `.env.local` set `NEXUS_OLLAMA_URL=http://127.0.0.1:11434` and `NEXUS_OLLAMA_MODEL=gemma4:e4b`. The registry checks the installed model digest before using it. With the server running, send **Write a short Python function named square that returns the square of an integer**. Open the trace and inspector to see the model and result. Curated examples remain available in the local demo when no model is configured.

With the local server running, use `npm run verify:sprint1` to exercise authentication, ownership, consent, storage, routing, and retry with synthetic accounts. Set `NEXUS_VERIFY_MODEL=1` in the test terminal to include a live model assertion.

## Deploy with hosted services

1. Use Supabase for Auth and PostgreSQL. Apply the SQL files in `supabase/migrations/` in order as a migration administrator. Set a password for the `nexus_runtime` role, enable its login, and use its server-side TLS connection string for `DATABASE_URL`. Set `NEXUS_DATABASE_CA` when the database certificate needs a custom CA. Upload environment values through the hosting dashboard's secret entry.
2. Set `NEXUS_MODE=hosted` and `NEXUS_APP_URL` to the exact deployed HTTPS origin. Set the Supabase URL and its publishable or anon key. Generate a separate signing secret with `node -p "require('node:crypto').randomBytes(32).toString('base64url')"` for `NEXUS_AUTH_SECRET`. Rotating this secret signs out existing sessions and requires a migration for enrolled authenticator secrets.
3. In Supabase Auth, set the site URL to `NEXUS_APP_URL`, allow its exact `/auth/callback` URL, enforce email confirmation and a 12-character minimum password, and configure mail delivery. Use an email OTP expiry of at most 24 hours. Add Google and GitHub OAuth clients to the project. Each provider's redirect target is the Supabase project's **Auth callback URL**.
4. Set the Upstash HTTPS REST variables for cached history. Set `NEXUS_SMTP_URL` to an SMTPS connection and `NEXUS_MAIL_FROM` to the verified sender for account security notices.
5. Run the approved model on an always-on machine. Set a separate `NEXUS_OLLAMA_TOKEN` using a 32-byte random base64url value and launch `node scripts/serve-ollama.mjs` on that machine. The relay listens on `127.0.0.1:11435` and accepts authenticated model inventory and chat requests. Point a TLS gateway at this relay. Set `NEXUS_OLLAMA_URL` to its HTTPS URL and `NEXUS_OLLAMA_TOKEN` to the matching secret in the hosting dashboard. Use the remote variables only for an explicitly approved external fallback. Each account starts in on-premises mode. Consent applies to the configured endpoint and model digest.
6. Import this repository into the authorized Vercel project or use a Node.js 24 deployment with `npm ci`, `npm run build`, and `npm start`. Set environment variables before deploying. Run `npm run verify:hosted -- https://YOUR-APP-HOST`. Then exercise verification and reset email delivery, Google and GitHub sign-in and cancellation, MFA, two-account isolation, real coding and document results, and Redis fallback on that deployed revision.

Email verification supports a typed 6-digit code and a confirmation link. In Supabase's **Confirm signup** template, include the code token so users can type it on the verification screen:

```html
<p>Your Nexus Gateway verification code is <strong>{{ .Token }}</strong></p>
```

For cross-device email verification, also keep this link in the same template as a fallback:

```html
<a href="{{ .SiteURL }}/auth/confirm#purpose=verify&amp;token={{ .TokenHash }}">Verify your email</a>
```

Use this link in the **Reset password** template:

```html
<a href="{{ .SiteURL }}/auth/confirm#purpose=reset&amp;token={{ .TokenHash }}">Reset your password</a>
```

The readiness endpoint returns success only when the hosted origin and signing configuration, Supabase Auth, the owner-scoped schema, Redis, SMTP, and the approved model endpoint pass their checks. A running local server remains a loopback environment. Track remaining acceptance separately. [Release verification](SPRINT_1_EVIDENCE_REPORT.md)

## Data lifecycle

Conversations, documents, provider preferences, and run results are owner scoped. Archiving hides a conversation from active lists and search. A database administrator can purge archived data after the project retention policy is approved. Document removal first flags the document as deleting and clears its index so it is excluded from search and citation preview immediately, then clears the stored content and records a verified cleanup report (a tombstone row with the document name and cleanup report is retained). Repeating removal retries an unfinished cleanup and is idempotent once deleted. Citation previews recheck ownership on every request and return an unavailable response after removal. Withdrawing indexing clears the term and chunk indexes and stops later matches.

Two-tier memory (SM-02/SM-03) records exact facts from each completed turn into owner-scoped PostgreSQL tables (`nexus.memory_facts`, `nexus.thread_state`; migration `202612280004_memory_foundation.sql`). Tier 1 extraction is deterministic: identifiers, dates, numbers with units, explicitly introduced names, paths, quoted strings and decision sentences are stored verbatim with source-turn provenance and a review status for the SM-07 correction/approval flow, so no fact is invented beyond the source text. Tier 2 distils an extractive Structured State Object (summary, goals, decisions, open questions, entities) once estimated thread usage reaches 80% of the token budget; token estimation sits behind a monitor interface for SM-04. This slice claims no LLM extraction or summarisation quality. Code detects the memory tables before using them, so deploying before the migration keeps the previous chat behaviour. SM-07 fact correction and approval (SCRUM-80) adds an owner-scoped review panel under Privacy: approve keeps a fact, reject removes it from rendered memory context, and correct stores a new approved fact that supersedes the original (kept, marked `corrected`, for provenance). Corrections pass the same secret-context filter as extraction, so passwords and tokens cannot be stored through review either. SM-09 conflict resolution detects when a new labelled fact contradicts a live one (same kind and label, e.g. "deadline is …", different value) and surfaces it in the Context Migration view; resolving accepts the new value by superseding the old fact through the SM-07 flow, or keeps the existing value and rejects the incoming one — nothing is silently overwritten, and unlabelled facts never conflict. SM-08 checkpoints (migration `202612280006_memory_checkpoints.sql`, owner-scoped `nexus.memory_checkpoints`) snapshot a thread's facts and SSO under a label and can restore that memory state later; conversation turns are not rewound, and the routes report unavailable until the migration is applied. SM-05 context-preserving model migration exports a checksummed package of the thread SSO plus approved facts only (with provenance, no owner id) and imports it into a new thread labelled for the target model, remapping SSO fact references and reporting any conflicts inside the package; the target model is provenance, since per-turn routing still selects the serving model. APIs: `/api/memory/conflicts`, `/api/memory/checkpoints`, `/api/memory/migration`.

Document retrieval (VR-02) splits indexed documents into overlapping chunks (target 200 words, 35-word overlap, stable chunk IDs with section/line provenance) stored owner-scoped in PostgreSQL, and ranks them with a hybrid of BM25 and cosine similarity over a local deterministic hashed n-gram vector (384 dimensions, reciprocal-rank fusion). Grounded excerpts carry their chunk ID, and citation preview can resolve a chunk directly. Honest scope: the vector is lexical, not all-MiniLM — there is no transformer embedding model and no ChromaDB/pgvector yet, true synonyms are not matched, and no semantic-retrieval quality is claimed. Chunk vectors are stored per chunk when migration `202612280005_document_chunk_embeddings.sql` is applied and computed on the fly otherwise. `npm run evaluate:retrieval` reports Recall@5 for BM25-only, vector-only and hybrid on a synthetic labelled fixture, including paraphrase queries. The embedding provider seam, the all-MiniLM assessment and the hosted swap path are in [docs/vr02-embeddings.md](docs/vr02-embeddings.md); the embedding hosting decision (pgvector, ChromaDB service or embedding API) and the remaining external production steps are tracked in [docs/production-readiness-checklist.md](docs/production-readiness-checklist.md). Earlier quoted excerpts remain part of the saved chat history.

The model service receives only the selected code task's text. The router reserves up to two attempts per coding task against an account allowance of 40 calls in 24 hours. A malformed response gets one repair attempt. If the on-premises service becomes unavailable, the remaining attempt can use the configured external service with the account's permission. Unused reservations are returned when the run finishes. A connection retry replays the saved result with the original request ID. Document matches preserve the source and excerpt in the conversation and include a plain-text export. Search, media, wallet billing, and project training are disabled in this release candidate.
