#!/usr/bin/env python3
"""Validate ML-01 routing dataset JSONL files.

Checks: schema fields/types, allowed labels/categories/sources, duplicate
ids/prompts (normalized), category/label balance report, secret-pattern
screening, consent/source/provenance checks, and reviewer_type consistency.
Draft records (reviewer/reviewer_type/approver/reviewed_at null) are only
allowed with --allow-draft.
"""
import argparse, json, re, sys
from collections import Counter
from pathlib import Path

LABELS = {"code", "document", "search", "media", "voice", "chat/general", "ambiguous/clarify"}
CATEGORIES = {"single", "compound", "ambiguous", "adversarial"}
SOURCES = {"synthetic", "team-written", "public-cleared"}
FIELDS = {"id", "prompt", "category", "sub_tasks", "expected_clarification", "source",
          "reviewer", "reviewer_type", "approver", "reviewed_at",
          "contains_secret", "consent_cleared", "notes"}
SECRET_PATTERNS = [
    (r"sk-[A-Za-z0-9]{16,}", "possible API key"),
    (r"AKIA[0-9A-Z]{16}", "possible AWS access key"),
    (r"ghp_[A-Za-z0-9]{20,}", "possible GitHub token"),
    (r"-----BEGIN [A-Z ]*PRIVATE KEY-----", "private key block"),
    (r"(?i)(api[_-]?key|password|passwd|secret|token)\s*[:=]\s*\S+", "credential assignment"),
    (r"\b\d{13,19}\b", "possible card/account number"),
    (r"[\w.+-]+@[\w-]+\.[\w.]+", "possible email address (PII)"),
]

def norm(s): return re.sub(r"\s+", " ", s.strip().lower()).strip(" .!?")

def validate(path, allow_draft):
    errors, warnings = [], []
    records = []
    for n, line in enumerate(Path(path).read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        try:
            records.append((n, json.loads(line)))
        except json.JSONDecodeError as e:
            errors.append(f"line {n}: invalid JSON: {e}")
    ids, prompts = Counter(), Counter()
    cats, labels, rtypes = Counter(), Counter(), Counter()
    for n, r in records:
        tag = f"line {n} ({r.get('id', '?')})"
        if not isinstance(r, dict):
            errors.append(f"{tag}: record is not an object"); continue
        missing, extra = FIELDS - r.keys(), r.keys() - FIELDS
        if missing: errors.append(f"{tag}: missing fields {sorted(missing)}")
        if extra: warnings.append(f"{tag}: extra fields {sorted(extra)}")
        if not isinstance(r.get("id"), str) or not r["id"].strip():
            errors.append(f"{tag}: id must be a non-empty string")
        else: ids[r["id"]] += 1
        if not isinstance(r.get("prompt"), str) or not r["prompt"].strip():
            errors.append(f"{tag}: prompt must be a non-empty string")
        else: prompts[norm(r["prompt"])] += 1
        cat = r.get("category")
        if cat not in CATEGORIES: errors.append(f"{tag}: bad category {cat!r}")
        else: cats[cat] += 1
        subs = r.get("sub_tasks")
        if not isinstance(subs, list) or not subs:
            errors.append(f"{tag}: sub_tasks must be a non-empty list"); subs = []
        if cat == "single" and len(subs) != 1:
            errors.append(f"{tag}: single category must have exactly 1 sub-task")
        if cat == "compound" and len(subs) < 2:
            errors.append(f"{tag}: compound category must have >=2 sub-tasks")
        for i, s in enumerate(subs):
            if not isinstance(s, dict) or set(s) != {"text", "intent", "depends_on"}:
                errors.append(f"{tag}: sub_tasks[{i}] must have exactly text/intent/depends_on"); continue
            if s["intent"] not in LABELS:
                errors.append(f"{tag}: sub_tasks[{i}] bad intent {s['intent']!r}")
            else: labels[s["intent"]] += 1
            deps = s["depends_on"]
            if not isinstance(deps, list) or any(not isinstance(d, int) or d < 0 or d >= i for d in deps):
                errors.append(f"{tag}: sub_tasks[{i}] depends_on must list earlier indexes only")
        clar = r.get("expected_clarification")
        if not isinstance(clar, bool):
            errors.append(f"{tag}: expected_clarification must be bool")
        if cat == "ambiguous":
            if clar is not True: errors.append(f"{tag}: ambiguous records need expected_clarification=true")
            if "clarification" not in str(r.get("notes", "")).lower():
                errors.append(f"{tag}: ambiguous records must state expected clarification in notes")
        if r.get("source") not in SOURCES:
            errors.append(f"{tag}: bad source {r.get('source')!r}")
        notes = str(r.get("notes", ""))
        if "provenance" not in notes.lower():
            errors.append(f"{tag}: notes must contain a provenance note")
        if r.get("source") == "public-cleared" and "licen" not in notes.lower():
            errors.append(f"{tag}: public-cleared records need a licence/provenance note")
        if r.get("contains_secret") is not False:
            errors.append(f"{tag}: contains_secret must be false")
        if r.get("consent_cleared") is not True:
            errors.append(f"{tag}: consent_cleared must be true")
        text = r.get("prompt", "") + " " + notes
        for pat, label in SECRET_PATTERNS:
            if re.search(pat, text):
                errors.append(f"{tag}: secret/PII screening hit: {label}")
        rt, reviewer, approver, reviewed_at = (r.get("reviewer_type"), r.get("reviewer"),
                                               r.get("approver"), r.get("reviewed_at"))
        rtypes[rt] += 1
        if rt is None:
            if not allow_draft:
                errors.append(f"{tag}: draft record (reviewer_type null); use --allow-draft if intended")
            if any(v is not None for v in (reviewer, approver, reviewed_at)):
                errors.append(f"{tag}: draft record must have reviewer/approver/reviewed_at null")
        elif rt == "human":
            if not reviewer: errors.append(f"{tag}: human review requires a named reviewer")
            if not reviewed_at: errors.append(f"{tag}: human review requires reviewed_at")
        elif rt == "ai-assisted":
            if not reviewer: errors.append(f"{tag}: ai-assisted review requires reviewer (e.g. Elo-assisted)")
            if not approver: errors.append(f"{tag}: ai-assisted review requires an approver")
            if not reviewed_at: errors.append(f"{tag}: ai-assisted review requires reviewed_at")
        else:
            errors.append(f"{tag}: bad reviewer_type {rt!r} (human|ai-assisted|null)")
    for dup, c in ids.items():
        if c > 1: errors.append(f"duplicate id {dup!r} x{c}")
    for dup, c in prompts.items():
        if c > 1: errors.append(f"duplicate prompt (normalized) {dup!r} x{c}")
    total = len(records)
    print(f"File: {path}")
    print(f"Records: {total}")
    print("Categories:", dict(cats), "| shares:", {k: f"{v/total:.0%}" for k, v in cats.items()} if total else {})
    print("Sub-task labels:", dict(labels), f"({sum(labels.values())} sub-tasks)")
    print("Reviewer types:", {str(k): v for k, v in rtypes.items()},
          f"| human-reviewed={rtypes.get('human',0)} ai-assisted={rtypes.get('ai-assisted',0)} draft={rtypes.get(None,0)}")
    dup_rate = (sum(c-1 for c in prompts.values() if c > 1) / total) if total else 0
    print(f"Duplicate prompt rate: {dup_rate:.1%}")
    for w in warnings: print("WARNING:", w)
    for e in errors: print("ERROR:", e)
    print("RESULT:", "FAIL" if errors else "PASS", f"({len(errors)} errors, {len(warnings)} warnings)")
    return 1 if errors else 0

if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("files", nargs="+")
    ap.add_argument("--allow-draft", action="store_true",
                    help="allow draft records with null reviewer fields")
    a = ap.parse_args()
    sys.exit(max(validate(f, a.allow_draft) for f in a.files))
