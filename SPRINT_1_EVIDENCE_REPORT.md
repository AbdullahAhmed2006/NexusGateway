# Nexus Gateway Sprint 1 verification

Verified on 9 December 2026 in Pakistan Standard Time. The production build ran locally on Windows with Node.js 24.14.0, Next.js 16.5.1, React 19.3.1, Tailwind CSS 3.4.19, and embedded PostgreSQL through PGlite 0.6.3. Test accounts used reserved `example.test` addresses.

## Build and execution

- `npm run build` passed the production build and TypeScript checks.
- `npm run verify:sprint1` passed all 13 API verification groups against the local production build.
- Chrome 158.0.8127.108 and Microsoft Edge 158.0.4370.61 passed the browser walkthrough at 360, 768, and 1440 px. The walkthrough covered account creation, email confirmation, sign-in, help search, chat streaming, code copy and download, thread rename and pin, reload, navigation, and document upload.
- The production dependency audit reported zero advisories. A scan for local secret values in browser JavaScript found zero matches. Production file trace manifests excluded local data and environment files.

## Sprint 1 acceptance evidence

| Product backlog | Jira | Verified in this build | Remaining acceptance |
| --- | --- | --- | --- |
| AM-01 | SCRUM-52 | Two accounts verified using single-use email links. Weak passwords, invalid addresses, and pre-verification access were rejected. A repeated signup retained the original password and profile. | Hosted Supabase registration and email delivery. |
| AM-02 | SCRUM-53 | Signed session, protected access, invalid cookie and wrong password rejection, cross-origin write rejection, and session revocation. | Peer review. |
| AM-03 | SCRUM-55 | Configurable Supabase PKCE route and a fixed application callback. | Enable Google and GitHub in Supabase and test successful, cancelled, and rejected redirects. |
| AM-04 | SCRUM-54 | QR enrollment, bad-code rejection, TOTP replay denial, and protected workspace behind the authenticator challenge. | Peer review. |
| AM-05 | SCRUM-58 | Unicode display name and bio persisted. PNG upload was decoded and re-encoded. Invalid image data and other-owner access were rejected. | Peer review. |
| AM-06 | SCRUM-57 | Matching reset responses for known and unknown accounts, one-time reset link, new password, notification, and revocation of earlier sessions. | Hosted mail delivery and configured OTP expiry. |
| AM-07 | SCRUM-56 | Review owned devices, revoke one or all, and reject the revoked device and cross-account revocation. | Peer review. |
| AM-08 | SCRUM-61 | Ten recovery codes issued once. Password plus a fresh recovery code started mandatory re-enrollment, revoked other sessions, and notified the account. Code replay failed. | Peer review. |
| UI-01 | SCRUM-60 | Ordered SSE events, interruption and replay with the same request ID, and responsive browser flow. | Peer review against the interaction flows. |
| UI-02 | SCRUM-59 | Safe text rendering, syntax highlighting and line numbers, raw clipboard content, and downloaded source. | Peer review. |
| UI-05 | SCRUM-64 | Search and examples available from sign-in. Help covers account access, documents, permissions, audio fallback, planned billing, and removal. | Peer review. |
| DP-01 | SCRUM-63 | Versioned permissions for ingestion, indexing, and training. Withdrawal removed term indexes and blocked later matching. | Peer review. |
| DP-02 | SCRUM-62 | Two accounts exercised owner boundaries on threads, document operations, avatars, and sessions. SQL applies owner row-level policies to workspace data. | Hosted service isolation. Chroma, wallets, and external job stores remain outside this build. |
| DP-03 | SCRUM-65 | Signed HTTP-only cookies, separated derived keys for signing and TOTP encryption, TLS configuration for hosted database connections, and a client build and file trace check. | Underlying hosted at-rest encryption and negotiated service TLS. |
| DP-05 | SCRUM-66 | Content rights notice, upload-rights acknowledgement, and independent training consent. Training remains disabled. | Review external provider data terms before activation. |
| SM-01 | SCRUM-69 | Ordered history from PostgreSQL on another device, cache hit, and database fallback after cache revision changed. | Live Upstash loss and P95 latency measurement. |
| SM-06 | SCRUM-67 | Create, search, rename, pin, and archive. Search excluded archived and other-owner threads. | Peer review. |
| NFR-04 | SCRUM-68 | Chrome and Edge browser walkthrough passed. Help offers a typed alternative for audio input. | Firefox browser download failed. Safari and microphone input require further testing. |
| NFR-05 | SCRUM-70 | Local execution uses the packages below. Search, media, and external inference providers are inactive. | Review the exact license and terms of each model variant before activation. |

## Selected Sprint 2 evidence

- The registry returns an active and a retired profile with explicit version, provider, capability, limits, environment, billing, and review date.
- Local rules assign code, document, search, and media intents. A compound prompt exposes ordered steps, dependencies, provider availability, elapsed time, and error reasons. Search and media requests report unavailable providers before sending data.
- An interrupted response can retry with the same request ID. A changed prompt requires a new request ID. In live verification a retry produced one persisted response.
- The local rules and plan validation support the demo. Model accuracy and latency against held-out data, durable distributed dispatch, and provider benchmarking remain separate Sprint 2 acceptance work.

## Integration catalog

Reviewed package metadata on 9 December 2026. PGlite, Sharp, and Tailwind's published packages provide the local database, image handling, and styling. PGlite and Sharp publish Apache-2.0 licenses. Tailwind, Next.js, React, Prism, JOSE, OTPAuth, QRCode, pg, Supabase JS, and Upstash Redis JS publish MIT licenses. Nodemailer publishes MIT-0. Hosted Supabase Auth, Upstash, SMTP, and OAuth clients require configured services and a project review of service terms.

The routing registry uses no Llama or FLUX model. The Llama community license and individual FLUX variant terms must be reviewed before enabling those models. [Llama model license](https://www.llama.com/llama-downloads/) · [FLUX.1 dev](https://huggingface.co/black-forest-labs/FLUX.1-dev) · [FLUX.1 schnell](https://huggingface.co/black-forest-labs/FLUX.1-schnell)

Jira review status records readiness for peer review. Acceptance by a teammate or supervisor is still pending.
