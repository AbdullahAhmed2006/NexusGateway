# Sprint 1/2 Partials — Evidence & Remaining Live Steps (31 Dec 2026)

## AM-03 OAuth
- Google login live-verified (Abdullah/Umar/Huzaifa). GitHub button -> `/api/auth/oauth?provider=github`, Supabase GitHub provider enabled, callback configured; full GitHub login completion still needs one live click-through by a team member.
- Public privacy page now at `/privacy` (app/privacy/page.tsx), linked from landing footer. Next (Abdullah, dashboard): Google Cloud consent screen Branding -> homepage https://nexusgateway.vercel.app, privacy https://nexusgateway.vercel.app/privacy, then Publish app.

## AM-06 Password reset
- Code + Brevo SMTP live; OTP signup email proven 31 Dec. Remaining: one password-reset email test to a non-owner inbox (Huzaifa), confirm arrival + reset completes.

## DP-03 Encryption / secret protection
- TLS in transit: Vercel + Supabase endpoints, DB driver `ssl.rejectUnauthorized=true` (src/lib/server/db.ts).
- At rest: Supabase/Postgres managed encryption; documents/chunks owner-scoped with RLS.
- Secrets: provider/SMTP keys only in server env (Vercel/Supabase), never in repo/chat/logs; masked key IDs use scrypt KDF; CodeQL alerts fixed (SSRF, weak hash, ReDoS, clear-text logging).
- Remaining (Abdullah only): rotate screenshot-exposed Google OAuth client secret + change Nexus password, paste new secret in Supabase himself.

## NFR-04 / UI-07 Browser & accessibility
- Touch targets fixed 31 Dec: ask-bar +/mic/send/stop 44px, Reset-routing X 44px hit area, plus-menu rows 44px. Contrast AA verified (primary 20.38:1). Reduced-motion, focus-visible, aria labels present.
- Responsive verified desktop + 390px mobile screenshots. Honest gap: real Firefox/Safari render + screen-reader pass still manual (Umar), cannot be claimed from code alone.

## NFR-05 / IR-03 / DP-07 Providers & consent
- Pool: Gemini primary (chat/code/image/search grounding), Groq + OpenRouter fallback, 429 cooldown, quota, masked metering. Consent gate: external dispatch blocked until user allows in Privacy; masked-ID change invalidates old consent, re-allow flow shows actionable notice + header switches to "Gemini routing" without reload.
- Remaining live proof (Abdullah, 2 min): Privacy -> allow external providers -> chat prompt, image prompt, search prompt; screenshot trace naming Gemini. Groq-only proof optional.

## SM-04 Token budget / retention
- Meter, 100% block, 90-day purge helper existed. Scheduler now wired: `vercel.json` cron daily 03:17 UTC -> `/api/cron/retention`, CRON_SECRET bearer required, `purgeAllExpiredUsageEvents`.
- Remaining (Abdullah dashboard): apply hosted migration `202612290008_usage_retention.sql` in Supabase SQL editor + set CRON_SECRET env in Vercel. Until then purge no-ops safely (0) and budget never falsely blocks.
