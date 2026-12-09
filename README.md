# Nexus Gateway

Next.js workspace with verified email sign-in, account security, PostgreSQL-backed chats, and a local routing preview.

## Run the classroom demo

Use Node.js 24. From this repository:

```sh
npm ci
npm run demo
```

Open [Nexus Gateway](http://127.0.0.1:3000). The demo runs on loopback and creates its database and signing key in the ignored `.nexus-local/` directory. Signup, reset, and account notifications go to the demo inbox. Use an address ending in `@example.test`.

1. Choose **Create an account** and register with a password of at least 12 characters. Open **Demo inbox**, use the verification link, and sign in.
2. Send **Write a Python example and then search the web**. Open the routing trace, copy or download the raw code, and rename and pin the conversation. Reload to reopen the saved thread.
3. In **Privacy**, allow document ingestion and indexing. Upload a text or Markdown file you have permission to use under **Documents**. In chat, ask **Find "your term" in my document**. Withdraw indexing and try again to show the processing block.
4. In **Account**, show active sessions or enable an authenticator using the QR code. The app displays ten single-use recovery codes once after activation.
5. Use **Forgot password** from the sign-in screen for the reset flow. The demo inbox receives the reset and password-change messages.

The local router runs deterministic code examples and PostgreSQL term lookup. Search and media routes display provider availability. Billing, gallery, and context migration remain in **Prototype views**.

With the local server running, use `npm run verify:sprint1` to exercise the actual endpoints with synthetic accounts. Those accounts and any demo you create are isolated from Git. The verification report records the tested build and pending acceptance. [Sprint 1 evidence](SPRINT_1_EVIDENCE_REPORT.md)

## Hosted setup

Set `NEXUS_MODE=hosted` and the variables in `.env.example`. Use HTTPS for the app origin and Supabase Auth URL. Set `DATABASE_URL` for a server-only PostgreSQL role that can operate the `nexus` schema and assume `nexus_owner`. Use the database CA when required. Apply the SQL in `supabase/migrations/` in order to a Supabase project. The prototype profiles and avatars are retained under restricted access.

Generate a separate application signing secret with `node -p "require('node:crypto').randomBytes(32).toString('base64url')"` and store it in the deployment's environment. Rotating it signs everyone out. Plan access to the preceding key before rotation because enrolled authenticator secrets are encrypted using an app-derived key.

In Supabase Auth, enable email confirmations, register the exact HTTPS `/auth/callback` redirect URL, and configure Google and GitHub in the provider dashboard if used. Set the email OTP expiry to no more than 24 hours. Configure Supabase mail delivery for verification and reset, plus optional SMTPS for security notifications. Configure the Upstash HTTPS REST variables to enable the shared history cache. PostgreSQL remains authoritative when there is a cache miss or outage.

Use `npm run build` and `npm start` for the hosted server. Validate the mail, OAuth, cache performance, and provider TLS with the configured instance before release.

## Data lifecycle

Conversations are private to their owner. Archiving removes a conversation from active lists and search. A database administrator can purge archived data after the project retention policy is approved. Deleting an owned document also removes its index. Withdrawing indexing removes existing term indexes and prevents new matches. Earlier conversation entries are part of the stored history.

The versioned registry lists which routes are active. This build does no project training and uses no external inference provider. Before enabling a provider, record the exact model and variant, license, user-data terms, and review date in the registry.
