# ML-01 Routing Dataset

> In the repo on `master`: `routing-dataset.jsonl` holds 890 unique human-reviewed records (pilot 100 + batch 02 400 + Huzaifa 90 on 2027-01-01 + Umar 150 on 2027-01-02 + Huzaifa 150 on 2027-01-02). The first 500 were merged via PR #28; human review of those was completed by Umar Abdullah on 2026-12-28. The 90 records (`ml01-huzaifa-001` to `ml01-huzaifa-090`) were human-reviewed by Syed Huzaifa Amjad on 2027-01-01. The additional 150 records (`ml01-20270102-001` to `ml01-20270102-150`) were human-reviewed by Umar Abdullah in chat batches A-H on 2027-01-02. A further 150 records (`ml01-huzaifa-091` to `ml01-huzaifa-240`, chat batches 91-120, 121-180, 181-240) were human-reviewed by Syed Huzaifa Amjad on 2027-01-02. Approver: Abdullah Ahmed.

## Files
In this repo: `routing-dataset.jsonl` and this README, plus `scripts/validate_ml01.py` and `docs/ml01-taxonomy.md`. The pre-review and parallel-check copies listed below were retained locally for provenance and are not committed in this repo.

- `pilot-100-draft.jsonl` — exactly 100 synthetic draft records as originally prepared, reviewer fields `null`. Kept as the pre-review original.
- `pilot-100-human-reviewed.jsonl` — the same 100 pilot records after Umar Abdullah's human review in chat, batch by batch, on 2026-12-28 (approx 18:17–18:20 PKT, interleaved with other messages). `reviewer: Umar Abdullah`, `reviewer_type: human`, `reviewed_at: 2026-12-28`, `approver: Abdullah Ahmed`.
- `pilot-100-ai-assisted.jsonl` — the same 100 pilot records with Spidey's separate AI-assisted automated check (`reviewer_type: ai-assisted`, approver pending). This is a parallel check of the same records, **not** 100 additional records, and does not add to the human-reviewed count.
- `batch-02-draft-400.jsonl` — original 400 synthetic draft records (single 160, compound 100, ambiguous 80, adversarial 60), reviewer fields `null`, kept as pre-review original.
- `batch-02-human-reviewed-400.jsonl` — same 400 records after Umar Abdullah's human review in chat batch-by-batch on 2026-12-28 approx 18:23–18:24 PKT (1–40, 41–100, 101–160, 161–210, 211–260, 261–340, 341–400). `reviewer_type: human`, `approver: Abdullah Ahmed`, `reviewed_at: 2026-12-28`.
- `routing-dataset.jsonl` — combined 890 unique human-reviewed records (pilot 100 + batch 02 400 + Huzaifa 90 + Umar 2027-01-02 150 + Huzaifa 2027-01-02 150: single 92, compound 38, ambiguous 20).
- Validator: `scripts/validate_ml01.py` — run `python3 scripts/validate_ml01.py data/ml01/routing-dataset.jsonl`.
- Dataset path: `data/ml01/routing-dataset.jsonl` + this README; splits are Huzaifa's ML-02 (70/15/15 with hashes/seeds).

## Counts
- Unique records: 890 (100 pilot + 400 batch 02 + 90 Huzaifa reviewed 2027-01-01 + 150 Umar reviewed 2027-01-02 + 150 Huzaifa reviewed 2027-01-02)
- Combined categories: single 398, compound 233, ambiguous 162, adversarial 97; 1124 sub-tasks
- Pilot categories: single 40, compound 25, ambiguous 20, adversarial 15
- Pilot sub-task label counts (126 sub-tasks): code 13, document 17, search 17, media 14, voice 13, chat/general 32, ambiguous/clarify 20
- Batch 02 categories: single 160, compound 100, ambiguous 80, adversarial 60

Note: `chat/general` is the largest pilot label mainly because all 15 adversarial records are labelled with the safe refusal route (`chat/general`), plus general single/compound sub-tasks.

## Human vs AI-assisted counts (honest, no double-counting)
- Human-reviewed records: **890 unique** (650 reviewed by Umar Abdullah: 500 on 2026-12-28 + 150 on 2027-01-02; 240 reviewed by Syed Huzaifa Amjad: 90 on 2027-01-01 + 150 on 2027-01-02; approver Abdullah Ahmed)
- AI-assisted checked records: **100** (the same pilot records, checked separately by Spidey; approver field left pending in that separate AI-assisted copy, so validator flags missing approver there; it is not part of combined dataset)
- Draft/unreviewed records in the combined dataset: **0** (original draft files retained locally for provenance, not committed)
- The human-reviewed and AI-assisted copies cover the same 100 pilot records; do not add them together as 200 unique records.

## Pilot timing (approximate)
Umar reviewed the 100 pilot records in chat in batches (1–10, 11–40, 41–65, 66–85, 86–100) over roughly 18:17–18:20 PKT on 2026-12-28, interleaved with other messages and approvals. That is approximately 3 minutes elapsed for 100 records, but it was not a clean timed session, so treat any per-record rate derived from it as approximate only — do not quote an exact minutes/record figure or a firm 5,000-record timeline from this alone.

## Validator results (2026-12-28)
- `pilot-100-human-reviewed.jsonl`: **PASS**, 0 errors/warnings, human-reviewed=100, duplicate prompt rate 0.0%.
- `batch-02-human-reviewed-400.jsonl`: **PASS**, 0 errors/warnings, human-reviewed=400, duplicate prompt rate 0.0%.
- `routing-dataset.jsonl` (500-record version, 2026-12-28): **PASS**, 0 errors/warnings, human-reviewed=500, draft=0, duplicate prompt rate 0.0%, categories single 200 / compound 125 / ambiguous 100 / adversarial 75, 626 sub-tasks.
- `routing-dataset.jsonl` (590-record version, 2027-01-02): **PASS**, 0 errors/warnings, human-reviewed=590, draft=0, duplicate prompt rate 0.0%, categories single 246 / compound 157 / ambiguous 112 / adversarial 75, 748 sub-tasks.
- `routing-dataset.jsonl` (740-record version, 2027-01-02): **PASS**, 0 errors/warnings, human-reviewed=740, ai-assisted=0, draft=0, duplicate prompt rate 0.0%, categories single 306 / compound 195 / ambiguous 142 / adversarial 97, 936 sub-tasks.
- `pilot-100-ai-assisted.jsonl`: FAIL only on the 100 expected missing-approver errors (approver pending Abdullah/Elo; none invented).

## Adjusted requirement wording (honest mixed dataset)
Original ML-01 wording targeted 5,000 human-reviewed records. Per Abdullah's decision relayed by Elo on 2026-12-28 ("Honest mixed dataset rakho, requirement adjust document karo"), this dataset is an honest mixed dataset: human-reviewed and AI-assisted records are counted and reported separately, AI-assisted records do not count toward the human-reviewed total, and the human-reviewed count includes only Umar's and Huzaifa's human-reviewed records. Do not claim 5,000 human-reviewed records unless that human-reviewed count is actually reached; always publish the exact human vs AI-assisted counts alongside any total.

## Provenance / screening
Pilot and batch-02 sources are synthetic only, provenance noted per record in `notes`. No real user data, no secrets (`contains_secret: false`), consent cleared (`consent_cleared: true`), no copied copyrighted text. Any future public-cleared record needs a per-record licence/provenance note.
- `routing-dataset.jsonl` (890-record version, 2027-01-02): **PASS**, 0 errors/warnings, human-reviewed=890, ai-assisted=0, draft=0, duplicate prompt rate 0.0%, categories single 398 / compound 233 / ambiguous 162 / adversarial 97, 1124 sub-tasks.
