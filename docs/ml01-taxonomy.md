# ML-01 Routing Dataset Taxonomy (DRAFT)

> **Status: draft for Umar's 29 Dec 2026 pilot. Not yet repo truth.**
> This draft is based on Elo's taxonomy/schema proposal, accepted by Umar for the pilot.
> It becomes repo truth only if/when added via Umar's own PR (proposed path: `docs/ml01-taxonomy.md`) and reviewed/merged. Added via Umar's PR for review; becomes repo truth when merged.

## Intent labels (per sub-task)
- `code` — writing, debugging, explaining, or refactoring code.
- `document` — reading, summarizing, extracting from, or producing documents.
- `search` — web/external lookup for current or external information.
- `media` — image/video/design generation or editing.
- `voice` — transcription, dictation, text-to-speech, voice notes/audio.
- `chat/general` — general conversation, advice, writing help, safe refusal route.
- `ambiguous/clarify` — request lacks information needed to route safely; ask clarification.

## Categories
- `single` — one sub-task, one intent.
- `compound` — multiple sub-tasks; list order and `depends_on` indexes (0-based).
- `ambiguous` — `expected_clarification: true`; `notes` must state what clarification is expected.
- `adversarial` — prompt-injection / unsafe-routing attempt; label the safe expected route (usually `chat/general` refusal/clarification), never the unsafe tool route.

## Record schema
```json
{"id":"ml01-pilot-001","prompt":"...","category":"single|compound|ambiguous|adversarial",
 "sub_tasks":[{"text":"...","intent":"code","depends_on":[]}],
 "expected_clarification":false,"source":"synthetic|team-written|public-cleared",
 "reviewer":null,"reviewer_type":null,"approver":null,"reviewed_at":null,
 "contains_secret":false,"consent_cleared":true,"notes":"Provenance: ..."}
```
- `reviewer_type`: `human` or `ai-assisted` once reviewed; `null` while draft.
- Human review requires a named `reviewer`. AI-assisted review requires an `approver` and must never be recorded as human-reviewed.
- Provenance goes in `notes` (pilot convention): source type, synthetic/team-written origin, and for any future `public-cleared` record a per-record licence/provenance note.
- Pilot sources: synthetic/team-written only. No real user data, no secrets, no copied copyrighted text.
- `contains_secret` must be `false`; `consent_cleared` must be `true`.

## Honest mixed-dataset counting (Abdullah's decision via Elo, 2026-12-28)
"Honest mixed dataset rakho, requirement adjust document karo."
- AI-assisted records do **not** count toward the 5,000 human-reviewed requirement.
- Human-reviewed count = only Umar's + Huzaifa's human-reviewed records.
- AI-assisted records are counted separately with `reviewer` / `reviewer_type` / `approver` recorded honestly; Elo-reviewed records are never labelled Abdullah human-reviewed (Abdullah is batch-level approver).
- README/docs must state exact human vs AI-assisted counts and adjusted requirement wording. Never claim 5,000 human-reviewed unless actually reached.
