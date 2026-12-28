-- SM-04 token-budget monitoring (SCRUM-82), Slice 1: capture + persist.
-- One row per model dispatch attempt (initial, format repair, external
-- fallback), owner-scoped. Measured counts come from Ollama's final
-- stream frame (prompt_eval_count / eval_count); when the provider does
-- not report counts the token columns stay NULL (unknown, not zero).
-- Prompt/answer text is never stored here. Code detects this table
-- before using it (hasUsageTable), so deploying code before an admin
-- applies this hosted migration keeps prior behaviour.
-- Retention decision: detailed events 90 days, daily aggregates
-- indefinite; the purge/aggregate job is a later slice, nothing is
-- deleted by this migration.
CREATE TABLE IF NOT EXISTS nexus.model_usage_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES nexus.accounts ON DELETE CASCADE,
  thread_id uuid NOT NULL,
  request_id uuid NOT NULL,
  attempt_index smallint NOT NULL CHECK (attempt_index >= 0),
  provider_profile text NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  environment text NOT NULL,
  repair boolean NOT NULL DEFAULT false,
  outcome text NOT NULL CHECK (outcome IN ('complete', 'failed')),
  input_tokens integer CHECK (input_tokens >= 0),
  output_tokens integer CHECK (output_tokens >= 0),
  input_chars integer NOT NULL CHECK (input_chars >= 0),
  source text CHECK (source IN ('ollama')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, request_id, attempt_index),
  -- Measured counts are stored whole or not at all: no half data.
  CHECK ((input_tokens IS NULL) = (output_tokens IS NULL)),
  CHECK ((input_tokens IS NULL) = (source IS NULL)),
  FOREIGN KEY (owner_id, thread_id) REFERENCES nexus.threads (owner_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS model_usage_events_owner_created_idx
  ON nexus.model_usage_events (owner_id, created_at DESC);

ALTER TABLE nexus.model_usage_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS access_own ON nexus.model_usage_events;
CREATE POLICY access_own ON nexus.model_usage_events TO nexus_owner
  USING (owner_id = nullif(current_setting('nexus.owner_id', true), '')::uuid)
  WITH CHECK (owner_id = nullif(current_setting('nexus.owner_id', true), '')::uuid);

GRANT SELECT, INSERT ON nexus.model_usage_events TO nexus_owner;
GRANT USAGE, SELECT ON SEQUENCE nexus.model_usage_events_id_seq TO nexus_owner;
