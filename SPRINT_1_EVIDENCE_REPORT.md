# Nexus Gateway release verification

## Current status

Reviewed against the 19 Sprint 1 stories and 21 implementation tasks in Jira. The `nexus-gateway` Vercel project uses Next.js on Node.js 24 with Supabase PostgreSQL and Auth and an Upstash Redis instance in the Mumbai region. The five SQL migrations were applied. A scoped `nexus_runtime` connection negotiated TLS 1.3 and could query documents only after entering the owner-scoped role. The loopback workspace uses Next.js 16.5.1, Node.js 24.14.0, PGlite and Ollama 0.40.6.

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
