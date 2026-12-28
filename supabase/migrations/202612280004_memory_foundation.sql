-- SM-02 / SM-03 two-tier memory foundation (SCRUM-79, SCRUM-81).
-- Tier 1: exact facts kept verbatim with source provenance and a review
-- status for the SM-07 correction/approval flow. Tier 2: one Structured
-- State Object per thread, refreshed when estimated usage reaches 80%
-- of the token budget (SM-04 will replace the estimate with real counts).
-- Extraction/distillation is deterministic and extractive in this slice;
-- no LLM summary is claimed. Code detects these tables before using
-- them, so deploying code before this migration keeps prior behaviour.
CREATE TABLE IF NOT EXISTS nexus.memory_facts (
  owner_id uuid NOT NULL REFERENCES nexus.accounts ON DELETE CASCADE,
  thread_id uuid NOT NULL,
  fact_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('identifier', 'number', 'date', 'name', 'decision', 'quoted', 'path')),
  value text NOT NULL CHECK (length(value) BETWEEN 1 AND 300),
  source_request_id uuid,
  source_role text NOT NULL CHECK (source_role IN ('user', 'assistant')),
  source_excerpt text NOT NULL DEFAULT '',
  start_offset integer NOT NULL CHECK (start_offset >= 0),
  end_offset integer NOT NULL CHECK (end_offset >= start_offset),
  status text NOT NULL DEFAULT 'extracted'
    CHECK (status IN ('extracted', 'approved', 'corrected', 'rejected')),
  supersedes_fact_id text,
  occurrence_count integer NOT NULL DEFAULT 1 CHECK (occurrence_count >= 1),
  extractor_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, fact_id),
  FOREIGN KEY (owner_id, thread_id) REFERENCES nexus.threads (owner_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS memory_facts_owner_thread_idx
  ON nexus.memory_facts (owner_id, thread_id, created_at);

CREATE TABLE IF NOT EXISTS nexus.thread_state (
  owner_id uuid NOT NULL REFERENCES nexus.accounts ON DELETE CASCADE,
  thread_id uuid NOT NULL,
  sso jsonb NOT NULL,
  state_version integer NOT NULL CHECK (state_version >= 1),
  estimated_tokens integer NOT NULL CHECK (estimated_tokens >= 0),
  token_budget integer NOT NULL CHECK (token_budget >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, thread_id),
  FOREIGN KEY (owner_id, thread_id) REFERENCES nexus.threads (owner_id, id) ON DELETE CASCADE
);

ALTER TABLE nexus.memory_facts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS access_own ON nexus.memory_facts;
CREATE POLICY access_own ON nexus.memory_facts TO nexus_owner
  USING (owner_id = nullif(current_setting('nexus.owner_id', true), '')::uuid)
  WITH CHECK (owner_id = nullif(current_setting('nexus.owner_id', true), '')::uuid);

ALTER TABLE nexus.thread_state ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS access_own ON nexus.thread_state;
CREATE POLICY access_own ON nexus.thread_state TO nexus_owner
  USING (owner_id = nullif(current_setting('nexus.owner_id', true), '')::uuid)
  WITH CHECK (owner_id = nullif(current_setting('nexus.owner_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE, DELETE ON nexus.memory_facts, nexus.thread_state TO nexus_owner;
