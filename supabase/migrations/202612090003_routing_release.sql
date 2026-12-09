ALTER TABLE nexus.turns ADD COLUMN IF NOT EXISTS results jsonb;

CREATE TABLE IF NOT EXISTS nexus.routing_preferences (
  owner_id uuid PRIMARY KEY REFERENCES nexus.accounts(id) ON DELETE CASCADE,
  allow_remote boolean NOT NULL DEFAULT false,
  remote_key text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS nexus.turn_jobs (
  owner_id uuid NOT NULL,
  thread_id uuid NOT NULL,
  request_id uuid NOT NULL,
  request_digest text NOT NULL,
  state text NOT NULL CHECK (state IN ('running', 'complete', 'failed')),
  model_calls smallint NOT NULL DEFAULT 0 CHECK (model_calls >= 0),
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, thread_id, request_id),
  FOREIGN KEY (owner_id, thread_id) REFERENCES nexus.threads (owner_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS turn_jobs_owner_created_idx ON nexus.turn_jobs (owner_id, created_at DESC);

ALTER TABLE nexus.routing_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE nexus.turn_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS access_own ON nexus.routing_preferences;
CREATE POLICY access_own ON nexus.routing_preferences TO nexus_owner
  USING (owner_id = nullif(current_setting('nexus.owner_id', true), '')::uuid)
  WITH CHECK (owner_id = nullif(current_setting('nexus.owner_id', true), '')::uuid);

DROP POLICY IF EXISTS access_own ON nexus.turn_jobs;
CREATE POLICY access_own ON nexus.turn_jobs TO nexus_owner
  USING (owner_id = nullif(current_setting('nexus.owner_id', true), '')::uuid)
  WITH CHECK (owner_id = nullif(current_setting('nexus.owner_id', true), '')::uuid);

GRANT SELECT, INSERT, UPDATE ON nexus.routing_preferences, nexus.turn_jobs TO nexus_owner;
